// When an auto sync runs (owner, 1 Jan 2027). What it does is auto() in server/sync.js; only the projects turned on there take part.
//
// 1. A session finished, on either side, and the project has been quiet for 2 minutes: that project is synced. Quiet: no session in it is
//    at work, here, on the server, or in Claude Code outside Luma.
// 2. Still not quiet half an hour after the first one finished: only what finished sessions made goes, the rest waits for the quiet.
// 3. What the server is doing is asked once a minute over the connection that is open anyway (`w`, server/server-watch.js): its
//    sessions, sent only when they changed.
// 4. Luma was opened, the computer woke up, or the server can be reached again: once for every project, without waiting for a session.
// 5. before(session): a new session here waits for what is new on the server, if there is anything, and half a minute at most.
// 6. What fails is tried again by itself, each time a little later; an hour without luck is told once. Time without internet does not count.
// 7. The owner hears of three things, each once (`say`): files that need a choice, a sync that stopped before it replaced very many
//    files, and the hour without luck. A project that is new on the server is asked about once, in the footer: join or not.
//    What was said and answered is in data/sync/auto-said.json.
// Without an answer from the server nothing runs: a session could be halfway a file there.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { busy, half, inFolder, over } from './sync-who.js';

const MIN = 60_000;
const TIMES = {
  tick: 15_000,
  look: MIN,          // how often the server is asked
  quiet: 2 * MIN,
  long: 30 * MIN,     // not quiet this long: what is finished goes
  start: 30_000,      // what a new session waits for the server at most
  slept: 90_000,      // a tick this late: the computer was asleep
  again: MIN,         // the first new try, twice as late each time
  againMax: 15 * MIN,
  tell: 60 * MIN,     // failing this long: the owner hears it
};
const WIN = process.platform === 'win32';

export class AutoSync extends EventEmitter {
  // sync: the ProjectSync. outside: () => the folders where Claude Code works outside Luma now. log: one line per sync. times, clock: for the check.
  constructor(sync, { outside = () => [], log = () => {}, times = {}, clock = Date.now } = {}) {
    super();
    Object.assign(this, { sync, store: sync.store, watch: sync.watch, outside, log, clock, ms: { ...TIMES, ...times } });
    this.host = ''; this.far = null; this.down = null; this.looked = 0; this.going = null; this.at = []; this.states = new Map(); this.told = false;
    this.joining = []; this.real = new Map(); this.asked = '';
    this.file = path.join(sync.dir, 'auto-said.json'); this.said = { told: {}, no: {} }; // told: { project id: { files, brake } }, no: { server: [project keys] }
    try { this.said = { ...this.said, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch {}
    this.sync.on('change', (s) => this.byHand(s.phase));
  }
  start() {
    this.timer = setInterval(() => this.tick(), this.ms.tick); this.timer.unref();
    let up = false;
    this.watch.on('change', (s) => { const now = s.phase === 'up'; if (now && !up) { this.looked = 0; this.tick(); } up = now; });
  }
  stop() { clearInterval(this.timer); }

  ids() { return Object.entries(this.sync.autoAll()).filter(([id, a]) => a.on && this.store.projects.some((p) => p.id === id && p.cwd)).map(([id]) => id); }
  // ranAt: the last sync that went through. kick: sync without a finished session. again: files were left behind. waits: the sessions
  // whose files waited. next: not before this, after a failure.
  of(id) { if (!this.states.has(id)) this.states.set(id, { ranAt: 0, kick: true, again: false, waits: [], tries: 0, next: 0, failedAt: 0, error: '', last: null }); return this.states.get(id); }
  kick() { for (const st of this.states.values()) { st.kick = true; st.next = 0; } }

  async tick() {
    const now = this.clock(), slept = this.ticked && now - this.ticked > this.ms.slept; this.ticked = now;
    const ids = this.ids(); for (const id of this.states.keys()) if (!ids.includes(id)) this.states.delete(id); // turned on again it starts anew
    if (!ids.length) { this.far = this.down = null; this.asked = ''; return; }
    if (slept) { this.kick(); this.looked = 0; this.watch.drop(); this.watch.check(); } // the connection from before is dead, only nobody noticed
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (now - this.looked >= this.ms.look) await this.look().catch(() => {});
      await this.whatIsNew();
      if (!this.going) { const due = this.due(); if (due.length) await this.run(due); }
      this.trouble();
    } catch (e) { console.error('auto sync', e); } finally { this.ticking = false; }
  }

  // ---- what both sides are doing -----------------------------------------------------------------------------------------
  look() {
    return this.looking ||= (async () => {
      const host = this.watch.host;
      if (host !== this.host) { this.host = host; this.far = this.down = null; this.states.clear(); this.real.clear(); }
      try {
        const from = this.clock(), lines = await this.watch.ask(`w ${this.far?.stamp || '-'}`), [now, stamp] = lines.slice(0, 2).map((l) => l.replace(/^\w+=/, ''));
        if (!stamp) throw new Error('There is no Luma on this server');
        if (lines[2]) { const [projects, sessions] = zlib.gunzipSync(Buffer.from(lines[2], 'base64')).toString('utf8').split('\0'); this.far = { stamp, projects, sessions: JSON.parse(sessions) }; }
        this.far.ahead = Number(now) - (from + this.clock()) / 2; // its clock against this one
      } catch (e) { this.down ||= { at: this.clock() }; this.down.error = e.message; throw e; }
      if (this.down) { this.down = null; this.kick(); }
    })().finally(() => { this.looking = null; this.looked = this.clock(); });
  }

  // The sessions of a project on both sides. at: when it last did something, by this computer's clock.
  rows(id) {
    const p = this.store.projects.find((x) => x.id === id), t = this.sync.pairs(this.far.projects).list.find((x) => x.id === id), ahead = this.far.ahead;
    const row = (side, off) => (s) => ({ key: `${side} ${s.id}`, side, at: (s.updatedAt || 0) - off, busy: busy(s), half: half(s), over: over(s) });
    return [
      ...this.store.sessions.filter((s) => s.projectId === id || inFolder(s.cwd, p.cwd, WIN)).map(row('here', 0)),
      ...(t ? this.far.sessions.filter((s) => s.projectId === t.key || inFolder(s.cwd, t.dir, false)).map(row('there', ahead)) : []),
      ...this.outside().filter((cwd) => inFolder(cwd, p.cwd, WIN)).map(() => ({ key: 'outside', side: 'here', at: 0, busy: true, half: true, over: false })),
    ];
  }

  // The projects whose turn it is. part: not quiet, so only what is finished.
  due() {
    if (!this.far || this.down) return [];
    const now = this.clock(), out = [];
    for (const id of this.ids()) {
      const st = this.of(id); if (now < st.next) continue;
      const rows = this.rows(id), ends = rows.filter((r) => r.over).map((r) => r.at), news = ends.filter((t) => t > st.ranAt);
      if (!st.kick && !st.again && !news.length && !this.waited(st)) continue;
      if (!rows.some((r) => r.busy)) { if (now - Math.max(0, ...ends) >= this.ms.quiet) out.push({ id, part: false }); }
      else if (st.kick || now - (news.length ? Math.min(...news) : st.ranAt) >= this.ms.long) out.push({ id, part: true });
    }
    return out;
  }
  // The sessions whose files had to wait are all done with them, also one that was deleted or cut off by a restart.
  waited(st) {
    if (!st.waits.length) return false;
    const open = new Set([...this.store.sessions.filter(half).map((s) => `here ${s.id}`), ...this.far.sessions.filter(half).map((s) => `there ${s.id}`)]);
    return !st.waits.some((k) => open.has(k));
  }

  // ---- doing it ----------------------------------------------------------------------------------------------------------
  run(list) {
    return this.going = (async () => {
      const at = this.clock(), open = new Map(list.map(({ id, part }) => [id, part ? this.rows(id).filter((r) => r.half && r.key !== 'outside').map((r) => r.key) : []]));
      this.at = list.map((x) => x.id); this.tell(); const news = [];
      for (const r of await this.sync.auto(this.at, { part: list.filter((x) => x.part).map((x) => x.id) })) {
        const st = this.of(r.id), { waits, asks, stays, ...last } = r;
        if (r.state === 'off' || r.state === 'open') continue; // the merge screen is in use: still due, so the next tick asks again
        st.last = { at, part: list.find((x) => x.id === r.id).part, ...last, failed: r.failed.length };
        const later = () => { st.next = this.clock() + Math.min(this.ms.againMax, this.ms.again * 2 ** st.tries++); };
        if (r.state === 'error') { st.failedAt ||= at; st.error = r.error; later(); } else {
          Object.assign(st, { ranAt: at, kick: false, again: r.failed.length > 0, waits: r.later ? [...new Set([...waits, ...open.get(r.id)])] : [], failedAt: 0, error: '' });
          if (st.again) later(); else st.tries = st.next = 0;
        }
        news.push(...this.newsOf(r));
        if (r.state !== 'same') this.log(`auto sync: ${r.name}: ${[r.state === 'error' ? r.error : r.state === 'brake' ? `stopped, it would replace ${r.over} files` : `${r.done} files`, r.held && `${r.held} to choose`, r.later && `${r.later} still being worked on`, r.failed.length && `${r.failed.length} left as they were`].filter(Boolean).join(', ')}`);
      }
      if (news.length) this.emit('say', news);
    })().finally(() => { this.going = null; this.at = []; this.tell(); });
  }

  // A new session in one of the projects is about to start here. Gives a promise to wait for, or null when it can start.
  before(session) {
    const id = this.ids().find((x) => session.projectId === x || inFolder(session.cwd, this.store.projects.find((p) => p.id === x).cwd, WIN));
    if (!id || !this.watch.host || this.down) return null;
    let timer;
    const work = (async () => {
      await this.look();
      while (this.going) await this.going;
      const st = this.of(id), rows = this.rows(id);
      if (this.clock() >= st.next && (st.kick || rows.some((r) => r.side === 'there' && r.over && r.at > st.ranAt))) await this.run([{ id, part: rows.some((r) => r.busy) }]);
    })().catch(() => {});
    return Promise.race([work, new Promise((yes) => { timer = setTimeout(yes, this.ms.start); })]).finally(() => clearTimeout(timer));
  }

  // ---- what the owner hears ----------------------------------------------------------------------------------------------
  trouble() {
    const now = this.clock(); if (this.down && this.watch.phase === 'offline') this.down.at = now;
    const bad = !!this.failing(); if (bad === this.told) return;
    this.told = bad; const f = this.failing();
    if (f) { this.log(`auto sync: not working for an hour: ${f.error}`); this.emit('say', [{ kind: 'fail', error: f.error }]); }
    this.tell();
  }
  // { since, error, ids } once it has not worked for an hour, else null.
  failing() {
    const ids = this.ids(), long = (at) => at && this.clock() - at >= this.ms.tell;
    if (this.down) return long(this.down.at) ? { since: this.down.at, error: this.down.error, ids } : null;
    const bad = ids.filter((id) => long(this.states.get(id)?.failedAt)), st = bad.map((id) => this.states.get(id));
    return bad.length ? { since: Math.min(...st.map((s) => s.failedAt)), error: st[0].error, ids: bad } : null;
  }
  // What is new to the owner in the result of one project. A file that waits for a session keeps its place, else it would be told twice.
  newsOf(r) {
    if (r.state === 'error') return [];
    const was = this.said.told[r.id] || { files: [], brake: false }, out = [], brake = r.state === 'brake';
    if (brake && !was.brake) out.push({ kind: 'brake', id: r.id, name: r.name, n: r.over });
    const fresh = r.asks.filter((n) => !was.files.includes(n)); if (fresh.length) out.push({ kind: 'choose', id: r.id, name: r.name, n: r.held });
    const files = brake ? was.files : [...r.asks, ...was.files.filter((n) => r.stays.includes(n))];
    if (brake !== was.brake || files.join('\n') !== was.files.join('\n')) { this.said.told[r.id] = { files, brake }; this.keep(); }
    return out;
  }
  keep() { this.sync.save(this.file, JSON.stringify(this.said)); }

  // The owner was on the merge screen: what is settled there is no longer open here, and the next sync looks again.
  byHand(phase) {
    if (phase === this.phase) return; this.phase = phase;
    for (const p of phase === 'ready' || phase === 'done' ? this.sync.list : []) {
      const st = this.states.get(p.id); if (!st?.last) continue;
      const over = phase === 'done' && p.state === 'done'; if (over) st.kick = true;
      if (over || !p.spots.length) st.last.held = 0;
      if ((over || !p.items.length) && st.last.state === 'brake') Object.assign(st.last, { state: 'done', over: 0 });
    }
    this.tell(); // also an Undo, which turns it off
  }

  // ---- what the owner sets -----------------------------------------------------------------------------------------------
  set(id, on) {
    const p = this.store.projects.find((x) => x.id === id); if (!p?.cwd || this.sync.isOwn(p.cwd)) throw new Error('This project cannot be synced');
    this.states.delete(id); delete this.said.told[id]; this.keep(); // turned on it starts anew
    this.sync.setAuto(id, on); this.tell(); this.tick();
    return this.public();
  }
  // The projects only the server has that were not answered yet. Asked only while something is synced: else nobody asks the server.
  fresh() {
    if (!this.far || !this.ids().length) return [];
    const no = this.said.no[this.host] || [];
    return this.onlyThere().filter((p) => !no.includes(p.key) && this.real.get(p.dir) === true);
  }
  onlyThere() { try { return this.sync.pairs(this.far.projects).list.filter((p) => p.isNew); } catch { return []; } }
  async whatIsNew() {
    if (this.far && !this.down && this.ids().length) try { await this.realDirs(); } catch { return; } // the next tick asks again
    const now = this.fresh().map((p) => p.key).join(); if (now !== this.asked) { this.asked = now; this.tell(); }
  }
  // A project whose folder is gone is not asked about. real: { folder: true, or when it was not there }, looked at again after an hour.
  async realDirs() {
    const list = this.onlyThere().filter((p) => { const v = this.real.get(p.dir); return v === undefined || (v !== true && this.clock() - v > 60 * MIN); }); if (!list.length) return;
    const { text } = await this.sync.run('while IFS= read -r d; do [ -d "$d" ] && echo 1 || echo 0; done', { input: list.map((p) => p.dir + '\n').join('') }), got = text.trim().split(/\s+/);
    if (got.length === list.length) list.forEach((p, i) => this.real.set(p.dir, got[i] === '1' || this.clock()));
  }
  async join(key, yes) {
    if (!yes) { const no = this.said.no[this.host] ||= []; if (!no.includes(key)) no.push(key); this.keep(); this.tell(); return this.public(); }
    if (this.joining.includes(key)) return this.public();
    this.joining.push(key); this.tell(); const at = this.clock();
    try { const id = await this.sync.join(key); this.states.delete(id); this.of(id).ranAt = at; this.of(id).kick = false; this.log(`auto sync: ${this.store.projects.find((p) => p.id === id)?.name}: brought here`); }
    finally { this.joining = this.joining.filter((k) => k !== key); this.tell(); }
    return this.public();
  }
  // For the screen with the switches: every project that is on both sides or only on the server.
  async view() {
    let error = ''; const on = this.sync.autoAll();
    if (this.watch.host) try { await this.look(); await this.realDirs(); } catch (e) { error = e.message; }
    const { list, mine, used } = this.far ? this.sync.pairs(this.far.projects) : { list: [], mine: this.store.projects.filter((p) => p.cwd), used: new Set() };
    const row = (p) => ({ id: p.id, key: p.key || '', name: p.name, color: p.color || '', isNew: !!p.isNew, path: p.isNew ? p.dest : '' }), here = mine.filter((p) => !used.has(p.id) && !this.sync.isOwn(p.cwd));
    return { ...this.public(), error, list: [...list.filter((p) => !p.isNew || this.real.get(p.dir) === true), ...here.filter((p) => !this.far || on[p.id]?.on)].map(row).sort((a, b) => a.isNew - b.isNew || a.name.localeCompare(b.name, 'en')), only: this.far ? here.filter((p) => !on[p.id]?.on).map((p) => p.name) : [], history: this.sync.public(true).history };
  }
  public() {
    const all = this.sync.autoAll();
    return { going: this.at, joining: this.joining, failing: this.failing(), fresh: this.fresh().map((p) => ({ key: p.key, name: p.name })), projects: Object.fromEntries(Object.entries(all).map(([id, a]) => [id, { on: a.on, why: a.why || '', last: this.states.get(id)?.last || null }])) };
  }
  tell() { this.emit('change', this.public()); }
}
