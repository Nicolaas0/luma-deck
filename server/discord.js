// Discord Rich Presence: what Luma is doing, on the owner's Discord profile. Off until it is turned on in Settings > Discord.
// Talks to the Discord app on this computer over its local pipe (discord-ipc-0..9): a frame is a 4-byte opcode, a 4-byte length
// and JSON. No package, no bot, no sign-in; Discord drops the status by itself when this process ends.
// What others can read is chosen line by line in settings.discord. Names of projects and sessions are off unless picked.
import { EventEmitter } from 'node:events';
import net from 'node:net';
import path from 'node:path';

const HANDSHAKE = 0, FRAME = 1, CLOSE = 2, PING = 3, PONG = 4;
const RETRY = 30000; // Discord is closed: look again
const GAP = 5000;    // Discord takes about five updates in 20 s
const MAX_FRAME = 1 << 20;
const WAITING = ['waiting_review', 'waiting_answer', 'waiting_permission'];
const DEFAULTS = { on: false, appId: '', running: true, waiting: false, time: true, project: false, title: false, idle: false };
// shown in the Settings preview while nothing runs
const SAMPLE = { running: 3, waiting: 1, project: 'Project name', title: 'Session title', since: 0 };

export function cleanDiscord(v) {
  const out = {};
  for (const [k, d] of Object.entries(DEFAULTS)) out[k] = typeof d === 'boolean' ? (typeof v?.[k] === 'boolean' ? v[k] : d) : String(v?.[k] ?? '').trim();
  if (out.appId && !/^\d{17,20}$/.test(out.appId)) throw new Error('An Application ID is 17 to 20 digits.');
  return out;
}

// Discord refuses a line under 2 or over 128 characters.
const line = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(), c = [...t]; return c.length < 2 ? '' : c.length > 120 ? c.slice(0, 119).join('') + '…' : t; };
// The two lines and the clock, or null when nothing is to be shown. work: { running, waiting, project, title, since }
export function compose(cfg, work) {
  if (!work.running && !cfg.idle) return null;
  const what = work.running ? [cfg.project && work.project, cfg.title && work.title].filter(Boolean).join(': ') : 'Idle';
  const counts = [cfg.running && work.running && `${work.running} session${work.running === 1 ? '' : 's'} working`, cfg.waiting && work.waiting && `${work.waiting} waiting for a reply`].filter(Boolean).join(' · ');
  const [details = '', state = ''] = [line(what), line(counts)].filter(Boolean);
  return { details, state, since: cfg.time && work.running ? work.since : 0 };
}

function pipes() {
  if (process.env.LUMA_DISCORD_PIPE) return [process.env.LUMA_DISCORD_PIPE]; // tools/discord-check.cjs
  const e = process.env, dir = process.platform === 'win32' ? '\\\\?\\pipe' : e.XDG_RUNTIME_DIR || e.TMPDIR || e.TMP || e.TEMP || '/tmp';
  return Array.from({ length: 10 }, (_, i) => path.join(dir, `discord-ipc-${i}`));
}
const open = (file) => new Promise((ok, no) => { const s = net.createConnection(file); s.once('connect', () => { s.off('error', no); ok(s); }); s.once('error', no); });

export class DiscordPresence extends EventEmitter {
  // offline: a test server on a temp data folder, which must not write on the owner's real profile
  constructor(store, { scrub = (t) => t, offline = false } = {}) {
    super();
    Object.assign(this, { store, scrub, offline: offline && !process.env.LUMA_DISCORD_PIPE });
    // link: off | search (Discord is not open) | on | error (Discord said no to this ID)
    Object.assign(this, { link: 'off', user: '', error: '', socket: null, appId: '', sent: '', sentAt: 0, since: 0, timer: null, retry: null });
    store.on('session', () => this.later());
    store.on('session-deleted', () => this.later());
    store.on('projects', () => this.later());
    store.on('settings', () => this.apply());
    this.apply();
  }
  get cfg() { try { return cleanDiscord(this.store.settings.discord); } catch { return { ...DEFAULTS }; } }

  // As the seats in Settings > Sessions count them: at work now, not in the queue, no chats.
  work() {
    const all = this.store.sessions.filter((s) => s.kind !== 'chat'), on = all.filter((s) => !s.queued && (s.status === 'starting' || s.status === 'running'));
    this.since = on.length ? this.since || Date.now() : 0;
    const first = on.reduce((a, b) => (a && a.createdAt <= b.createdAt ? a : b), null); // the oldest, so the name does not jump about
    return { running: on.length, waiting: all.filter((s) => WAITING.includes(s.status)).length, since: this.since, title: this.scrub(first?.title || ''), project: this.scrub(this.store.projects.find((p) => p.id === first?.projectId)?.name || '') };
  }
  public() {
    const cfg = this.cfg, work = this.work(), sample = !work.running;
    return { link: this.link, user: this.user, error: this.error, sample, preview: compose(cfg, sample ? SAMPLE : work) };
  }
  tell() { const now = JSON.stringify(this.public()); if (now !== this.told) { this.told = now; this.emit('change', this.public()); } }

  // The settings changed: connect, leave, or only say something else.
  apply() {
    const { on, appId } = this.cfg, want = on && !this.offline ? appId : '';
    if (want !== this.appId) {
      this.appId = want; this.drop();
      this.link = want ? 'search' : 'off'; this.error = this.user = '';
      if (want) this.connect();
    }
    this.later(100);
  }
  drop() {
    clearTimeout(this.retry); this.retry = null;
    if (this.link === 'on') this.write(FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: 'off' });
    const s = this.socket; this.socket = null; this.sent = '';
    if (s) s.end();
  }
  again() { clearTimeout(this.retry); this.retry = setTimeout(() => this.connect(), RETRY); this.retry.unref(); }

  async connect() {
    const id = this.appId;
    for (const file of pipes()) {
      let s; try { s = await open(file); } catch { continue; }
      if (id !== this.appId || this.socket) return void s.destroy(); // changed while the pipe opened
      this.socket = s;
      let buf = Buffer.alloc(0);
      s.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 8) {
          const op = buf.readUInt32LE(0), len = buf.readUInt32LE(4);
          if (len > MAX_FRAME) return void s.destroy();
          if (buf.length < 8 + len) return;
          let msg = null; try { msg = JSON.parse(buf.toString('utf8', 8, 8 + len)); } catch {}
          buf = buf.subarray(8 + len);
          if (s === this.socket) this.heard(op, msg);
        }
      });
      s.on('error', () => {});
      s.on('close', () => {
        if (s !== this.socket) return;
        this.socket = null; this.sent = '';
        if (this.link !== 'error') { this.link = 'search'; this.again(); }
        this.tell();
      });
      this.write(HANDSHAKE, { v: 1, client_id: id });
      return;
    }
    if (id === this.appId && id && !this.socket) { this.link = 'search'; this.again(); this.tell(); }
  }
  write(op, data) {
    const body = Buffer.from(JSON.stringify(data)), head = Buffer.alloc(8);
    head.writeUInt32LE(op, 0); head.writeUInt32LE(body.length, 4);
    this.socket?.write(Buffer.concat([head, body]));
  }
  heard(op, msg) {
    if (op === PING) return this.write(PONG, msg);
    if (op === CLOSE) { this.link = 'error'; this.error = String(msg?.message || 'Discord closed the connection.').slice(0, 200); this.socket?.end(); return this.tell(); }
    if (op !== FRAME) return;
    if (msg?.evt === 'READY') { this.link = 'on'; this.error = ''; this.user = String(msg.data?.user?.global_name || msg.data?.user?.username || ''); this.later(0); return this.tell(); }
    if (msg?.evt === 'ERROR') { this.error = String(msg.data?.message || 'Discord did not take the status.').slice(0, 200); this.tell(); }
    else if (msg?.cmd === 'SET_ACTIVITY' && this.error) { this.error = ''; this.tell(); }
  }

  // Sessions change many times a second: one look a second at most, and one message to Discord every GAP.
  later(ms = 1000) {
    if (this.timer && ms >= 1000) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.push(); this.tell(); }, ms);
    this.timer.unref();
  }
  push() {
    if (this.link !== 'on' || !this.socket) return;
    const show = compose(this.cfg, this.work()), text = JSON.stringify(show);
    if (text === this.sent) return;
    const wait = GAP - (Date.now() - this.sentAt);
    if (wait > 0) return void (this.timer ||= setTimeout(() => { this.timer = null; this.push(); this.tell(); }, wait).unref());
    this.sent = text; this.sentAt = Date.now();
    const activity = show && { type: 0, ...(show.details && { details: show.details }), ...(show.state && { state: show.state }), ...(show.since && { timestamps: { start: show.since } }) };
    this.write(FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(this.sentAt) });
  }
}
