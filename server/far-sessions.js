// The sessions of the Luma on the owner's server, for the session list here (owner, 2 Jan 2027). To look at only: nothing is copied into
// the sessions of this computer, a click opens the one on the server (ui/js/far-sessions.js). Two Lumas count S-1, S-2 by themselves and a
// session goes on only where its conversation is kept, so the two lists are never made one.
//
// 1. Asked once a minute over the connection that is open anyway (`w`, server/server-watch.js), sent only when something changed there.
//    With an auto sync on, that one asks the same: then its answer is used (server/sync-auto.js).
// 2. Kept in data/far-sessions.json: while the server does not answer the list of last time shows, with `up` false.
// 3. What comes from there goes into the page, so each field is checked and only what a row shows is passed on.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { inFolder } from './sync-who.js';

const LOOK_MS = 60_000;
const ID = /^[\w-]{1,64}$/;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : Date.parse(v) || 0);

// pairs: the projects there with the one here each is the same as (sync.js pairs).
export function farRows(sessions, pairs, projects) {
  const names = new Map(projects.map((p) => [String(p?.id), str(p?.name, 60)]));
  return sessions.filter((s) => s && ID.test(s.id)).map((s) => {
    const p = pairs.find((x) => x.key === s.projectId) || pairs.find((x) => inFolder(s.cwd, x.dir, false));
    return {
      id: s.id, code: Math.floor(num(s.code)), title: str(s.title, 200), status: str(s.status, 30), kind: s.kind === 'chat' ? 'chat' : '',
      parentId: ID.test(s.parentId) ? s.parentId : null, createdAt: num(s.createdAt), updatedAt: num(s.updatedAt),
      model: str(s.modelResolved || s.model, 60), provider: str(s.provider, 20), nakamaName: str(s.nakamaName || s.roleName, 60),
      projectId: p?.id || null, projectName: p?.name || names.get(String(s.projectId)) || '',
    };
  });
}

export class FarSessions extends EventEmitter {
  // sync: the ProjectSync (its watch, its pairs). auto: the AutoSync. ms: for the check.
  constructor(sync, auto, { dataDir, ms = LOOK_MS } = {}) {
    super();
    Object.assign(this, { sync, watch: sync.watch, auto, ms, file: path.join(dataDir, 'far-sessions.json') });
    this.up = false; this.stamp = ''; this.kept = { host: '', at: 0, list: [] };
    try { const k = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (Array.isArray(k.list)) this.kept = k; } catch {}
    this.said = JSON.stringify(this.public());
  }
  start() {
    this.timer = setInterval(() => this.tick(), this.ms); this.timer.unref();
    this.watch.on('change', () => { if (this.ready() !== this.up || this.kept.host !== this.watch.host) this.tick(); });
    this.tick();
  }
  stop() { clearInterval(this.timer); if (this.up) this.save(); } // with the time it was last seen

  public() {
    const host = this.watch.host, mine = !!host && this.kept.host === host;
    return { host, up: mine && this.up, at: mine ? this.kept.at : 0, list: mine ? this.kept.list : [] };
  }
  // The connection is there and Luma runs: with Luma stopped its file still says "running".
  ready() { const w = this.watch; return !!w.host && w.phase === 'up' && !w.sample?.units.some((u) => u.name === 'luma' && u.state !== 'active'); }

  async tick() {
    if (this.busy) return;
    const was = this.up; this.busy = true;
    try { this.up = this.ready() && await this.look(); } catch { this.up = false; } finally { this.busy = false; }
    if (was && !this.up) this.save();
    const now = JSON.stringify({ ...this.public(), at: 0 }); // the time alone is no news while it is up
    if (now !== this.said) { this.said = now; this.emit('change', this.public()); }
  }
  async look() {
    const host = this.watch.host; let far;
    if (this.kept.host !== host) { this.kept = { host, at: 0, list: [] }; this.stamp = ''; }
    if (this.auto?.ids().length) {
      if (!this.auto.far || Date.now() - this.auto.looked >= this.ms) await this.auto.look();
      far = this.auto.far;
    } else {
      const lines = await this.watch.ask(`w ${this.stamp || '-'}`), stamp = /^stamp=(.+)$/.exec(lines[1] || '')?.[1];
      if (!stamp) return false; // no Luma there
      if (lines[2]) { const [projects, sessions] = zlib.gunzipSync(Buffer.from(lines[2], 'base64')).toString('utf8').split('\0'); far = { stamp, projects, sessions: JSON.parse(sessions) }; }
    }
    if (host !== this.watch.host) return false; // another server was picked meanwhile
    this.kept.at = Date.now();
    if (!far || far.stamp === this.stamp) return true;
    const all = JSON.parse(far.projects), list = farRows(far.sessions, this.sync.pairs(far.projects, true).list, Array.isArray(all) ? all : all.projects || []);
    this.stamp = far.stamp;
    if (JSON.stringify(list) !== JSON.stringify(this.kept.list)) { this.kept.list = list; this.save(); }
    return true;
  }
  save() {
    try { fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.kept)); fs.renameSync(`${this.file}.tmp`, this.file); } catch (e) { console.error('far sessions', e.message); }
  }
}
