// The Gemini connection of this computer (Settings > Gemini): is agy here, did the user connect, which Gemini
// models does their account offer. Saved in data/gemini.json. No token is ever read or saved: agy signs in.
//
// Google's terms allow an app to run the unmodified agy through ACP (clause 6, Dec 2026), but Google can still
// suspend Antigravity access (see docs/GUIDE.md, Gemini), so connecting needs the user's own yes to that risk, and
// nothing here starts agy acp before it.
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpClient, agyCommand, agyEnv } from './gemini-acp.js';

const MIN_VERSION = [1, 5]; // older agy has no `acp`
const SIGN_IN_MS = 5 * 60 * 1000;
const AUTH_REQUIRED = -32000;
const USAGE_FRESH_MS = 60_000;
const USAGE_TIMEOUT_MS = 45_000;
const USAGE_AFTER_TURN_MS = 5_000;

export class GeminiConnection extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dir = dataDir;
    this.file = path.join(dataDir, 'gemini.json');
    this.saved = { connected: false, acceptedAt: null, models: [] };
    try { this.saved = { ...this.saved, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch {}
    this.cli = { checked: false, installed: false, version: '', supported: false };
    this.connecting = false;
    this.client = null;
    this.error = '';
  }

  public() {
    const { connected, acceptedAt, models } = this.saved;
    return { ...this.cli, connected, acceptedAt, models, connecting: this.connecting, error: this.error };
  }

  changed() {
    this.emit('change', this.public());
  }

  save(patch) {
    Object.assign(this.saved, patch);
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.saved, null, 2));
  }

  // Runs `agy --version` only: no sign-in, no account.
  async check() {
    const { command, args } = agyCommand();
    const out = await new Promise((resolve) => {
      execFile(command, [...args, '--version'], { env: agyEnv(), timeout: 15000, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
    });
    const v = /(\d+)\.(\d+)(\.\d+)?/.exec(out || '');
    this.cli = {
      checked: true,
      installed: out !== null,
      version: v ? v[0] : '',
      supported: !!v && (Number(v[1]) > MIN_VERSION[0] || (Number(v[1]) === MIN_VERSION[0] && Number(v[2]) >= MIN_VERSION[1])),
    };
    this.changed();
    return this.public();
  }

  // Uses the sign-in agy already has, or has agy open the browser for one.
  async connect({ accept } = {}) {
    if (this.connecting) throw new Error('Antigravity is already connecting');
    if (accept !== true) throw new Error('Read and accept the account risk first');
    this.connecting = true;
    this.cancelled = false;
    this.error = '';
    this.changed();
    try {
      await this.check();
      if (!this.cli.installed) throw new Error('Install the Antigravity CLI first, then check again');
      if (!this.cli.supported) throw new Error(`Antigravity CLI ${this.cli.version} is too old: update it to 1.5 or newer`);
      const cwd = path.resolve(this.dir, 'gemini-connect');
      fs.mkdirSync(cwd, { recursive: true });
      if (this.cancelled) throw new Error('Cancelled');
      const client = (this.client = new AcpClient({ cwd }));
      await client.initialize();
      const open = () => client.request('session/new', { cwd, mcpServers: [] }, 90000);
      let session;
      try {
        session = await open();
      } catch (e) {
        if (e.code !== AUTH_REQUIRED) throw e;
        await client.request('authenticate', { methodId: 'oauth-personal' }, SIGN_IN_MS);
        session = await open();
      }
      // agy also lists Claude and GPT models, which Google offers to a few named editors only: not offered here.
      const models = (session.models?.availableModels || [])
        .filter((m) => /^gemini-/.test(m.modelId))
        .map((m) => ({ id: m.modelId, label: String(m.name || m.modelId) }));
      if (!models.length) throw new Error('This Google account offers no Gemini models');
      if (this.cancelled) throw new Error('Cancelled');
      this.save({ connected: true, acceptedAt: new Date().toISOString(), models });
      this.usage({ force: true }).catch(() => {});
    } catch (e) {
      this.error = this.cancelled ? '' : String(e.message || e).slice(0, 400);
    } finally {
      await this.client?.close();
      this.client = null;
      this.connecting = false;
      this.changed();
    }
    return this.public();
  }

  cancel() {
    if (this.connecting) {
      this.cancelled = true;
      this.client?.kill();
    }
    return this.public();
  }

  // Only the deck forgets. agy's own sign-in is shared with the user's terminal, so it is left alone.
  disconnect() {
    this.cancel();
    this.save({ connected: false, acceptedAt: null });
    this.error = '';
    this.usageCache = null;
    this.emit('usage', { at: Date.now(), available: false, off: true });
    this.changed();
    return this.public();
  }

  // ---- Antigravity's own limits: the Gemini group's 5-hour and weekly windows, as `agy -p "/usage"` prints them.
  // A read-only slash command: no model turn, no quota spent, no conversation left behind. Only while connected.
  // The same shape as Claude's plan usage (server/usage.js): { at, available, fiveHour, week }, percent = used 0-100.
  usage({ force = false } = {}) {
    if (!this.saved.connected) return Promise.resolve({ at: Date.now(), available: false, off: true });
    const c = this.usageCache;
    if (!force && c && Date.now() - c.at < USAGE_FRESH_MS) return Promise.resolve(c);
    if (!this.usageReading) {
      this.usageReading = readAgyUsage()
        .catch((e) => ({ at: Date.now(), available: false, error: String(e.message || e).slice(0, 200) }))
        .then((u) => {
          // a failed read keeps the last good numbers, marked stale
          this.usageCache = u.available || !this.usageCache?.available ? u : { ...this.usageCache, at: Date.now(), stale: true };
          this.emit('usage', this.usageCache);
          return this.usageCache;
        })
        .finally(() => { this.usageReading = null; });
    }
    return this.usageReading;
  }

  // A Gemini turn ended: read again a little later, once for a burst of turns.
  usageSoon() {
    if (this.usageTimer || !this.saved.connected) return;
    this.usageTimer = setTimeout(() => { this.usageTimer = null; this.usage({ force: true }).catch(() => {}); }, USAGE_AFTER_TURN_MS);
  }

  // Throws the reason a session cannot run on this model.
  assertReady(model) {
    if (!this.saved.connected) throw new Error('Antigravity is not connected on this computer. Connect it in Settings, or pick a Claude model.');
    if (!this.saved.models.some((m) => m.id === model)) throw new Error(`${model} is not a model of the connected Antigravity account. Pick another, or connect again in Settings.`);
  }
}

// `agy -p "/usage" --output-format json` → command.data.groups[]: { name, buckets: [{ id, window: '5h' | 'weekly',
// remaining_fraction, reset_time }] }. Only the Gemini group: the Claude and GPT group is never offered here.
// execFile passes "/usage" as is (no shell, so no Git Bash path rewrite into a prompt that would cost a turn).
async function readAgyUsage() {
  const { command, args } = agyCommand();
  const cwd = os.tmpdir();
  const out = await new Promise((resolve, reject) => {
    execFile(command, [...args, '-p', '/usage', '--output-format', 'json'], { cwd, env: agyEnv(), timeout: USAGE_TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 20 },
      (err, stdout) => (err ? reject(new Error(err.killed ? 'agy took too long to answer' : err.message)) : resolve(String(stdout))));
  });
  const json = JSON.parse(out.slice(out.indexOf('{')));
  if (json.command?.name !== 'usage' || json.num_turns) throw new Error('agy did not answer /usage'); // never a model turn
  const groups = json.command.data?.groups || [];
  const g = groups.find((x) => (x.buckets || []).some((b) => /^gemini-/.test(b.id || ''))) || groups.find((x) => /gemini/i.test(x.name || ''));
  if (!g) return { at: Date.now(), available: false };
  const win = (w) => {
    const b = g.buckets.find((x) => x.window === w);
    if (!b || typeof b.remaining_fraction !== 'number') return null;
    const reset = b.reset_time && !b.reset_time.startsWith('1970') ? b.reset_time : null; // 1970: nothing used, no window running
    return { percent: Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 100))), resetsAt: reset };
  };
  return { at: Date.now(), available: true, fiveHour: win('5h'), week: win('weekly') };
}

// "gemini-3.8-flash-medium" is the model gemini-3.8-flash at thinking level medium.
export function modelConfig(id, effort = '') {
  const m = /^(.+)-(low|medium|high)$/.exec(id);
  if (m) return { model: m[1], thought: m[2] };
  return { model: id, thought: { low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high' }[effort] || '' };
}
