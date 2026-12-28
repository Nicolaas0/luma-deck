// The Claude connection of this computer (setup and Settings > Claude): is there a Claude Code login, a saved API key
// or a key already in the environment, and the environment every Claude process of the deck runs with.
//
// A key is used only because the user typed it here. It is kept encrypted for this Windows user (DPAPI) in
// data/claude-key.dpapi, is never put in process.env (so agy and the deck's other children do not get it) and is
// handed only to the Claude processes, in their environment. With no saved key they get process.env as it is.
// Nothing here starts a login: the deck only recognises the one Claude Code already has.
import { EventEmitter } from 'node:events';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const STATUS_MS = 20000;
const KEY_CHECK_MS = 20000;
const DPAPI_MS = 20000;
const KEY_FILE = 'claude-key.dpapi';
const KEY_URL = 'https://api.anthropic.com/v1/models?limit=1'; // lists models: no model runs, nothing is billed
const API_VERSION = '2026-10-21';
const KEY_SHAPE = /^[\w.~+/=-]{20,300}$/;
const KEY_HEAD = 20; // scrub() also hides a key that was cut short, when this much of its start is left

// What outranks ANTHROPIC_API_KEY in Claude Code (code.claude.com/docs/en/authentication, "Authentication precedence")
// or would send the key somewhere else. Left out of a Claude process only while a saved key is active.
export const ROUTE_VARS = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_UNIX_SOCKET',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_GATEWAY',
  'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST', 'CLAUDE_CODE_HOST_AUTH_ENV_VAR',
];
// Ranked under a key but over a login: also left out to find out whether a login exists underneath.
const OVER_LOGIN = [...ROUTE_VARS, 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID'];

// Windows names are not case sensitive and a copy of process.env is, so names are compared in capitals.
function without(env, names) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !names.includes(k.toUpperCase())));
}

export const unpacked = (file) => file.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
const isScript = (file) => /\.[cm]?js$/i.test(file || '');

// The SDK's own platform binary. In the packaged app it lies in app.asar.unpacked: a program inside the archive
// cannot be started. LUMA_CLAUDE points at another one, or at a .js stand-in (tools/claude-fake.cjs).
function sdkExe() {
  try {
    const fromSdk = createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk'));
    return unpacked(fromSdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`));
  } catch {
    return '';
  }
}
export function claudeExe() {
  return process.env.LUMA_CLAUDE ? path.resolve(process.env.LUMA_CLAUDE) : sdkExe();
}

// The sign-in command setup shows to copy (GET /api/state, meta.claudeLogin). The user runs it in their own terminal: nothing
// here does. The short name only when a claude program is on the PATH (npm's claude.ps1 is often blocked by Windows), else the
// one that came with Luma, by its full path, for PowerShell.
export function loginCommand() {
  const exe = claudeExe(), win = process.platform === 'win32';
  const onPath = (process.env.PATH || '').split(path.delimiter).some((dir) => dir && fs.existsSync(path.join(dir, win ? 'claude.exe' : 'claude')));
  if (onPath || !exe || isScript(exe) || !fs.existsSync(exe)) return 'claude auth login';
  return win ? `& '${exe.replace(/'/g, "''")}' auth login` : `'${exe.replace(/'/g, "'\\''")}' auth login`;
}

// Under the desktop app process.execPath is Electron: a .js stand-in then needs this to run as Node.
const asNode = (env) => (process.versions.electron ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env);

// ---- the key check ---------------------------------------------------------------------------------------------
// LUMA_CLAUDE_KEY_URL lets a fake on this computer accept or reject a key. Only an http address on 127.0.0.1 or
// [::1] is taken (a name could be pointed elsewhere), and an override that is refused sends nothing.
export function keyCheckUrl(set = process.env.LUMA_CLAUDE_KEY_URL) {
  if (!set) return new URL(KEY_URL);
  let url = null;
  try { url = new URL(set); } catch {}
  if (url?.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) {
    throw new Error('The test address for key checks must be on this computer (127.0.0.1), so nothing was sent.');
  }
  return url;
}

// node:http follows no redirect, so the key goes to that one host only. The override gets its own agent, so a
// proxy from the environment never sees it.
function askModels(url, key, signal, ms) {
  return new Promise((resolve, reject) => {
    const local = url.protocol === 'http:';
    const mod = local ? http : https;
    const req = mod.request(url, { ...(local ? { agent: new http.Agent() } : {}), signal, headers: { 'x-api-key': key, 'anthropic-version': API_VERSION } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; if (text.length > 1e6) req.destroy(new Error('answer too large')); });
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, text }); });
    });
    const timer = setTimeout(() => req.destroy(new Error('timeout')), ms);
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

// '' = accepted, else why not. The answer's own text is never repeated: it could hold what was sent.
function keyRefusal({ status, text }) {
  if (status === 401) return 'Claude did not accept that key (401). Check it and paste it again.';
  if (status === 403) return 'Claude refused that key (403). It may not be allowed to use the API.';
  if (status === 200) {
    try { if (Array.isArray(JSON.parse(text).data)) return ''; } catch {}
  }
  return `Claude could not check that key (${status}), so it was not saved. Try again.`;
}

// ---- DPAPI -----------------------------------------------------------------------------------------------------
// Text goes in on stdin and comes out on stdout, both base64, never as an argument. No cmdlets, so a PSModulePath
// from PowerShell 7 cannot break it. The full path, so a powershell.exe in the working folder is never run.
function powershell(op) {
  const script = `$ErrorActionPreference = 'Stop'
$null = [Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$salt = [Text.Encoding]::UTF8.GetBytes('LumaDeck.ClaudeKey.v1')
$out = [Security.Cryptography.ProtectedData]::${op}($bytes, $salt, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($out))`;
  return {
    file: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    options: { windowsHide: true, timeout: DPAPI_MS, encoding: 'utf8' },
  };
}

function dpapi(op, base64, signal) {
  return new Promise((resolve, reject) => {
    const { file, args, options } = powershell(op);
    const child = execFile(file, args, { ...options, signal }, (err, out) => (err || !out.trim() ? reject(new Error(`DPAPI ${op} failed`)) : resolve(out.trim())));
    child.stdin.on('error', () => {}); // gone before it read: the callback reports it
    child.stdin.end(base64);
  });
}

// At start only, and only when a key is saved: the first Claude process must already get it.
function unprotectSync(base64) {
  const { file, args, options } = powershell('Unprotect');
  const r = spawnSync(file, args, { ...options, input: base64 });
  return r.status === 0 ? keyFrom(r.stdout.trim()) : '';
}

function keyFrom(base64) {
  const key = Buffer.from(base64, 'base64').toString('utf8');
  return KEY_SHAPE.test(key) ? key : '';
}

// ---- the status ------------------------------------------------------------------------------------------------
// `claude auth status` prints JSON and exits 1 when signed out, so stdout decides and the exit code does not.
function authStatus(env, ms) {
  return new Promise((resolve) => {
    const exe = claudeExe();
    if (!exe || !fs.existsSync(exe)) return resolve({ error: 'Claude Code was not found on this computer, so it could not be checked.' });
    const script = isScript(exe);
    const [file, args] = script ? [process.execPath, [exe, 'auth', 'status']] : [exe, ['auth', 'status']];
    try {
      execFile(file, args, { cwd: os.homedir(), env: script ? asNode(env) : env, timeout: ms, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
        if (err?.killed) return resolve({ error: 'Claude Code did not answer in time. Check again.' });
        if (err && typeof err.code !== 'number') return resolve({ error: 'Claude Code could not be started, so it could not be checked.' });
        let out = null;
        try { out = JSON.parse(stdout); } catch {}
        if (typeof out?.loggedIn !== 'boolean') return resolve({ error: 'Claude Code gave an answer Luma could not read. Check again.' });
        resolve({ out });
      });
    } catch {
      resolve({ error: 'Claude Code could not be started, so it could not be checked.' });
    }
  });
}

const isLogin = (s) => !!s?.loggedIn && (s.authMethod === 'claude.ai' || (s.authMethod === 'api_key' && s.apiKeySource === '/login managed key'));
const planName = (v) => (typeof v === 'string' && v ? v[0].toUpperCase() + v.slice(1, 40) : '');
const OFF = { connected: false, via: null, email: '', plan: '', login: false };

export class ClaudeConnection extends EventEmitter {
  constructor({ statusMs = STATUS_MS, keyCheckMs = KEY_CHECK_MS } = {}) {
    super();
    this.statusMs = statusMs;
    this.keyCheckMs = keyCheckMs;
    this.file = '';
    this.key = '';
    this.hasKey = false;
    this.seen = new Set(); // every key saved while this server runs: a session started earlier may still hold one
    this.status = { checked: false, checking: false, ...OFF, error: '' };
    this.verifying = null; // the AbortController of the key check
    this.running = null;
    this.version = 0; // goes up when the key changes, so an older check cannot answer for the new key
  }

  // Before anything starts a Claude process. A key that cannot be read is said so by check().
  open(dataDir) {
    this.file = path.join(dataDir, KEY_FILE);
    this.hasKey = fs.existsSync(this.file);
    if (!this.hasKey) return;
    try { this.key = unprotectSync(fs.readFileSync(this.file, 'utf8')); } catch {}
    if (this.key) this.seen.add(this.key);
  }

  public() {
    return { ...this.status, hasKey: this.hasKey, verifying: !!this.verifying };
  }

  changed() {
    this.emit('change', this.public());
  }

  // SDK 0.3.318: options.env replaces the process environment, it does not merge, so it is always the whole of it.
  env() {
    if (!this.key) return { ...process.env };
    return { ...without(process.env, ROUTE_VARS), ANTHROPIC_API_KEY: this.key };
  }

  // What every query() adds to its options.
  options() {
    const exe = claudeExe();
    const out = { env: this.env() };
    if (exe) out.pathToClaudeCodeExecutable = exe;
    // The SDK starts a .cjs as if it were a program: run a stand-in with this Node.
    if (process.env.LUMA_CLAUDE && isScript(exe)) {
      out.spawnClaudeCodeProcess = ({ command, args, cwd, env, signal }) =>
        spawn(process.execPath, command === exe ? [exe, ...args] : args, { cwd, env: asNode(env), signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    }
    return out;
  }

  // Takes a saved key out of text on its way to the page or a file, also one that was cut short.
  scrub(text) {
    let out = text;
    for (const key of this.seen) out = out.split(key).join('[Claude API key]');
    for (const key of this.seen) {
      const head = key.slice(0, KEY_HEAD);
      for (let at = out.indexOf(head); at >= 0; at = out.indexOf(head, at)) {
        let n = head.length;
        while (n < key.length && out[at + n] === key[n]) n++;
        out = `${out.slice(0, at)}[Claude API key]${out.slice(at + n)}`;
      }
    }
    return out;
  }

  // A message of a Claude process, before any part of it is cut short for a log or a title.
  scrubValue(value) {
    return this.seen.size ? JSON.parse(this.scrub(JSON.stringify(value))) : value;
  }

  check() {
    if (this.running) return this.running;
    this.status = { ...this.status, checking: true };
    this.changed();
    this.running = this.runCheck();
    return this.running;
  }

  async runCheck() {
    let found;
    for (;;) {
      const version = this.version;
      try { found = await this.readStatus(version); } catch { found = { ...OFF, error: 'Claude could not be checked. Check again.' }; }
      if (version === this.version) break;
    }
    this.running = null;
    this.status = { checked: true, checking: false, ...found };
    this.changed();
    return this.public();
  }

  async readStatus(version) {
    await null; // check() stores the promise before anything here can finish
    if (this.hasKey && !this.key) {
      let key = '';
      try { key = keyFrom(await dpapi('Unprotect', fs.readFileSync(this.file, 'utf8'))); } catch {}
      if (key && version === this.version) { this.key = key; this.seen.add(key); this.emit('route'); }
    }
    const key = this.key;
    const env = this.env();
    const bare = without(process.env, OVER_LOGIN);
    const covered = !!key || Object.keys(bare).length !== Object.keys(process.env).length;
    // `under`: the same question without what outranks a login, to say whether a login exists beneath it.
    const [active, under] = await Promise.all([authStatus(env, this.statusMs), covered ? authStatus(bare, this.statusMs) : null]);
    if (active.error) return { ...OFF, error: active.error };
    const s = active.out;
    const found = { ...OFF, login: isLogin(s) || isLogin(under?.out), connected: s.loggedIn, error: '' };
    if (key) {
      if (s.loggedIn && s.authMethod === 'api_key' && s.apiKeySource === 'ANTHROPIC_API_KEY') return { ...found, via: 'key' };
      // A settings file's `env` is applied inside Claude Code, over what the deck hands it.
      found.error = s.loggedIn ? 'Claude Code settings on this computer override the saved key, so it is not in use.' : 'Claude Code did not take the saved key. Paste it again or remove it.';
    } else if (this.hasKey) {
      found.error = 'The saved key cannot be read by this Windows user. Paste it again or remove it.';
    }
    if (!s.loggedIn) return found;
    const login = isLogin(s);
    return { ...found, via: login ? 'login' : 'env', email: typeof s.email === 'string' ? s.email : '', plan: login ? planName(s.subscriptionType) : '' };
  }

  // The key changed: what is cached about the old route is out of date.
  async keyChanged() {
    this.version++;
    this.emit('route');
    return this.check();
  }

  async connectKey(raw) {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!KEY_SHAPE.test(key)) throw new Error('That does not look like an API key. Copy the whole key and paste it again.');
    if (this.verifying) throw new Error('A key is already being checked.');
    if (process.platform !== 'win32') throw new Error('A key can only be saved on Windows, where it is encrypted for your user. Here, sign in with Claude Code, or set ANTHROPIC_API_KEY before you start Luma.');
    const url = keyCheckUrl();
    const ctrl = new AbortController();
    this.verifying = ctrl;
    this.changed();
    try {
      let answer;
      try { answer = await askModels(url, key, ctrl.signal, this.keyCheckMs); } catch {
        if (ctrl.signal.aborted) return this.public();
        throw new Error('Claude could not be reached to check that key, so it was not saved. Check the internet connection and try again.');
      }
      const refused = keyRefusal(answer);
      if (refused) throw new Error(refused);
      try {
        const sealed = await dpapi('Protect', Buffer.from(key, 'utf8').toString('base64'), ctrl.signal);
        if (ctrl.signal.aborted) return this.public();
        fs.writeFileSync(`${this.file}.tmp`, sealed);
        fs.renameSync(`${this.file}.tmp`, this.file);
        this.seen.add(key);
        this.key = key;
        this.hasKey = true;
      } catch {
        if (ctrl.signal.aborted) return this.public();
        throw new Error('Windows could not save the key securely, so it was not saved. Try again.');
      }
    } finally {
      if (this.verifying === ctrl) { this.verifying = null; this.changed(); } // not a check started after a cancel
    }
    await this.keyChanged();
    return this.public();
  }

  cancel() {
    if (this.verifying) {
      this.verifying.abort();
      this.verifying = null;
      this.changed();
    }
    return this.public();
  }

  async removeKey() {
    this.cancel();
    try {
      fs.rmSync(this.file, { force: true });
      fs.rmSync(`${this.file}.tmp`, { force: true });
    } catch {
      throw new Error('The saved key could not be removed. Try again.');
    }
    this.key = '';
    this.hasKey = false;
    await this.keyChanged();
    return this.public();
  }
}

// One per server: runner, title, usage and mcp take their options from it. index.js opens it on the data folder.
export const claude = new ClaudeConnection();
