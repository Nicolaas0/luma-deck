// A small Agent Client Protocol (ACP v1) client for `agy acp`, Google's own Antigravity CLI: JSON-RPC,
// one message a line, over stdio. The CLI does its own sign-in; the deck never reads or keeps a token.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The deck's own agy data folder (a name under ~/.gemini; agy refuses a path here). It keeps the owner's agy
// settings and MCP servers out of deck sessions, and `strict` makes every file write ask the deck first,
// which is when the copy for the hand-in diff is taken. The sign-in is shared with agy on this computer.
const APP_DIR = 'antigravity-cli-lumadeck';
const CLOSE_MS = 5000;

// LUMA_AGY points at another agy, or at a .js stand-in (tools/gemini-check.cjs).
export function agyCommand() {
  const set = process.env.LUMA_AGY;
  if (set && /\.[cm]?js$/i.test(set)) return { command: process.execPath, args: [set] };
  if (set) return { command: set, args: [] };
  const installed = process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : '';
  return { command: installed && fs.existsSync(installed) ? installed : 'agy', args: [] };
}

export function agyEnv() {
  // Under the desktop app process.execPath is Electron: a .js stand-in then needs this to run as Node.
  return process.env.LUMA_AGY ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env;
}

function prepareAppDir() {
  const dir = path.join(os.homedir(), '.gemini', APP_DIR);
  const file = path.join(dir, 'settings.json');
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (settings.toolPermission === 'strict') return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...settings, toolPermission: 'strict' }, null, 2));
}

export class AcpClient {
  constructor({ cwd, onUpdate, onPermission }) {
    if (!fs.existsSync(cwd)) throw new Error(`The working folder does not exist: ${cwd}`);
    prepareAppDir();
    this.onUpdate = onUpdate || (() => {});
    this.onPermission = onPermission || (async () => ({ outcome: 'cancelled' }));
    this.nextId = 1;
    this.pending = new Map(); // request id -> { resolve, reject, timer }
    this.lastStderr = '';
    this.dead = null; // why the process is gone
    const { command, args } = agyCommand();
    this.proc = spawn(command, [...args, 'acp', '--app-data-dir', APP_DIR], { cwd, env: agyEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.exited = new Promise((resolve) => {
      this.proc.on('error', (e) => { this.fail(e.code === 'ENOENT' ? 'Antigravity CLI (agy) is not installed on this computer' : e.message); resolve(); });
      this.proc.on('close', (code) => { this.fail(`agy stopped (exit ${code})${this.lastStderr ? `\n${this.lastStderr}` : ''}`); resolve(); });
    });
    this.proc.stdin.on('error', () => {}); // a write after exit: the close handler reports it
    createInterface({ input: this.proc.stdout }).on('line', (line) => this.onLine(line));
    createInterface({ input: this.proc.stderr }).on('line', (line) => { if (line.trim()) this.lastStderr = line.trim().slice(-500); });
  }

  fail(why) {
    this.dead ||= why;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(this.dead)); }
    this.pending.clear();
  }

  write(message) {
    if (!this.dead && this.proc.stdin.writable) this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }

  // timeoutMs 0 = no limit (a turn takes as long as it takes).
  request(method, params, timeoutMs = 60000) {
    if (this.dead) return Promise.reject(new Error(this.dead));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(id); reject(new Error(`agy did not answer ${method} in ${Math.round(timeoutMs / 1000)} seconds`)); }, timeoutMs) : null;
      this.pending.set(id, { resolve, reject, timer });
      this.write({ id, method, params });
    });
  }

  notify(method, params) {
    this.write({ method, params });
  }

  initialize() {
    return this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'luma-deck', title: 'Luma', version: '0.1.0' },
    });
  }

  async onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.method && m.id !== undefined) {
      if (m.method !== 'session/request_permission') return this.write({ id: m.id, error: { code: -32601, message: `Luma does not implement ${m.method}` } });
      let outcome;
      try { outcome = await this.onPermission(m.params || {}); } catch (e) { this.lastStderr = String(e.message || e); outcome = { outcome: 'cancelled' }; }
      this.write({ id: m.id, result: { outcome } });
    } else if (m.method === 'session/update') {
      try { this.onUpdate(m.params?.update || {}); } catch (e) { console.error('gemini update', e); }
    } else if (this.pending.has(m.id)) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(Object.assign(new Error([m.error.message, m.error.data?.details || m.error.data?.message].filter(Boolean).join(': ')), { code: m.error.code }));
      else p.resolve(m.result);
    }
  }

  // Ends agy and what it started. Only ever this client's own child, and only while it is still alive.
  kill() {
    const { proc } = this;
    if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => proc.kill());
    else proc.kill();
  }

  async close() {
    if (this.dead) return;
    this.proc.stdin.end();
    const timer = setTimeout(() => this.kill(), CLOSE_MS);
    await this.exited;
    clearTimeout(timer);
  }
}
