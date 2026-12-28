// JSON-file persistence for classes, nakama, sessions, reviews and settings, plus an
// in-memory per-session log that is also appended to data/logs/<id>.ndjson.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { DEFAULT_CLASSES, NAKAMA_COLORS, OLD_ICONS, ORCHESTRATOR_PROMPT, STARTER_ICONS, defaultNakama, defaultTeams } from './classes.js';
import { fileSessions, projectForFolder, nextColor, findLogo } from './projects.js';
import { migrateKnowledge } from './mods.js';

const LOG_CAP = 600;

// Saving (12 Nov 2026): sessions.json is ~1.3 MB and used to be rewritten, pretty-printed and
// synchronously, 150 ms after every patch, which froze the server while 6+ sessions ran.
// Now a save is queued per file and written off the main path. The first change schedules it
// SAVE_DELAY ahead (later changes ride along, so a busy stream cannot postpone it for ever), and a
// patch that only moves counters or the status line (VOLATILE) waits LAZY_DELAY unless something
// else asks for an earlier save. Whatever is still pending is written when the server exits.
const SAVE_DELAY = 1000;
const LAZY_DELAY = 15000;
const RETRY_DELAY = 5000; // after a save that failed even with rename retries
const RENAME_WAITS = [50, 100, 200]; // EPERM/EBUSY: another program (antivirus, indexer) holds the file for a moment
const SLOW_SAVE_MS = 50; // a save slower than this is noted in server.log
const VOLATILE = new Set(['liveCost', 'tokens', 'activity', 'tool', 'updatedAt', 'steps', 'ctx']);
const SMALL_FILES = new Set(['classes', 'nakama', 'teams', 'settings', 'projects', 'mods']); // kept indented: small, and read by eye now and then
// History (12 Nov 2026): half of sessions.json was text nobody reads while the list is on screen: the brief
// (task), the frozen settings with the full prompts (config) and the last answer (lastResult). They now live
// in data/sessions-cold.json, written only when one of them changes (a new session, the end of a turn), and
// sessions.json keeps only the light fields, which change all the time. In memory a session is still whole,
// so the rest of the server does not notice; the browser gets the light form.
const COLD = ['task', 'config', 'lastResult'];
export const lean = (s) => { const out = { ...s }; for (const k of COLD) delete out[k]; return out; };
// Decided reviews (26 Dec 2026): 85% of what a page load fetched was the text of hand-ins decided long ago. The page gets them light,
// marked `cold`, and asks for the rest when one is opened (ui/js/inbox.js reviewWarm). What still waits always goes whole.
const REVIEW_COLD = ['summary', 'changes', 'verification', 'visuals', 'questions', 'stats', 'input'];
// The summary's shape without its text: the lines that may be a label, and a dot for every point and sentence. Enough for the
// page to count the risks in a row (ui/js/inbox-review.js badCounts, which keeps the rules).
const summaryOutline = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('```'))
  .map((l) => (/^([-*+]|\d+[.)])\s+/.test(l) ? '- .' : l.slice(0, 48).includes(':') ? l.slice(0, 60) : '.')).join('\n');
export const leanReview = (r) => {
  if (r.status === 'pending') return r;
  const out = { ...r, cold: true };
  for (const k of REVIEW_COLD) delete out[k];
  if (r.type !== 'permission') out.outline = summaryOutline(r.summary);
  return out;
};
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const busy = (e) => e && (e.code === 'EPERM' || e.code === 'EBUSY');

export class Store extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dir = dataDir;
    this.scrub = (text) => text; // index.js sets it: what is written never holds the saved Claude key (server/claude.js)
    this.logDir = path.join(dataDir, 'logs');
    fs.mkdirSync(this.logDir, { recursive: true });
    this.classes = this.readJson('classes.json', null);
    this.nakama = this.readJson('nakama.json', null);
    this.teams = this.readJson('teams.json', null);
    this.projects = this.readJson('projects.json', null); // null = not filed yet (server/projects.js)
    this.mods = this.readJson('mods.json', []); // the mod library (server/mods.js)
    this.sessions = this.readJson('sessions.json', []);
    this._coldDirty = false; // heavy fields changed since sessions-cold.json was written
    this.reviews = this.readJson('reviews.json', []);
    this.settings = this.readJson('settings.json', {});
    this.logs = new Map();
    this._timers = {}; // file name -> { t, due }
    this._chain = {}; // file name -> the write in line for it
    this._dirty = new Map(); // file name -> change counter, until a write that includes the change has finished
    this._ver = 0;
    for (const n of ['classes', 'nakama', 'teams', 'projects', 'mods', 'sessions', 'sessions-cold', 'reviews', 'settings']) {
      try { fs.unlinkSync(path.join(dataDir, n + '.json.tmp')); } catch {} // left behind by a crash mid-write
    }
    this.decideOnboarded(); // before loadCold and migrate: both write files
    this.loadCold();
    this.migrate();
    // Sessions that were running when the server last stopped are now detached.
    for (const s of this.sessions) {
      if (['starting', 'running', 'waiting_review', 'waiting_answer', 'waiting_permission'].includes(s.status)) {
        if (s.provider === 'gemini' && s.owed?.length && this.restoreOwed(s)) continue;
        // A Gemini session between turns has no process to lose: it keeps waiting for the answer or the sessions.
        if (s.provider === 'gemini' && !s.inTurn && !s.queued) {
          if (s.status === 'waiting_review' || s.status === 'waiting_answer') continue;
          if (s.status === 'running' && s.waitFor) continue;
        }
        if (s.inTurn) s.inTurn = false;
        s.status = 'detached';
        s.activity = 'Server restarted. Resume to continue.';
        s.tool = null;
        if (s.queued) s.queued = false;
      }
    }
    this.writeJson('sessions.json', this.sessions);
  }

  // First-run setup (22 Nov 2026, design/onboarding-2026-11-22/spec.md, the gate). An install from before it has no
  // flag and some of its files, and never sees setup. An empty data folder saves false at once: the files that
  // migrate() writes next would look like an existing install at the next start.
  decideOnboarded() {
    if (typeof this.settings.onboarded === 'boolean') return;
    const had = (name) => fs.existsSync(path.join(this.dir, name));
    this.settings.onboarded = had('settings.json') || this.sessions.length > 0 || had('nakama.json') || had('teams.json');
    this.writeJson('settings.json', this.settings);
  }

  // At start: a live Gemini session that the last server still owed a decision or a wait's result. The decision is
  // asked again, the wait is watched again. False = nothing to wait on, so the session is detached like any other.
  restoreOwed(s) {
    let asked = null, waits = null;
    for (const o of s.owed) {
      if (o.waitFor) waits = o.waitFor;
      else if (o.reviewId) asked = this.reopenReview(o.reviewId) || asked;
    }
    if (!asked && !waits) return false;
    Object.assign(s, { owed: [], inTurn: false, queued: false, tool: null, lastDecision: null });
    if (waits) s.waitFor = waits;
    if (asked) Object.assign(s, { pendingReviewId: asked.id, status: asked.type === 'review' ? 'waiting_review' : 'waiting_answer', activity: 'The answer did not reach Antigravity: answer again' });
    else Object.assign(s, { status: 'running', activity: `Waiting for ${waits.ids.length} session(s)` });
    return true;
  }

  // Put each session's heavy fields back from sessions-cold.json. Sessions that still carry them inside
  // sessions.json (the old layout) are moved there now, and the old file is kept once as sessions.json.before-split.
  loadCold() {
    const cold = this.readJson('sessions-cold.json', {});
    let moved = 0;
    for (const s of this.sessions) {
      if (cold[s.id]) Object.assign(s, cold[s.id]);
      else if (COLD.some((k) => s[k] !== undefined)) moved++;
    }
    if (!moved) return;
    const file = path.join(this.dir, 'sessions.json');
    try { if (!fs.existsSync(file + '.before-split')) fs.copyFileSync(file, file + '.before-split'); } catch {}
    this.writeJson('sessions-cold.json', this.coldMap());
    this.serverLog(`history: moved the heavy fields of ${moved} sessions into sessions-cold.json`);
  }

  coldMap() {
    const out = {};
    for (const s of this.sessions) if (COLD.some((k) => s[k] !== undefined)) out[s.id] = Object.fromEntries(COLD.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]));
    return out;
  }

  // Roles became Classes on 5 Nov 2026. roles.json is read once and left in place;
  // ids carry over so old sessions (roleId) still find their Class.
  migrate() {
    if (!this.classes) {
      const roles = this.readJson('roles.json', null);
      this.classes = (roles || DEFAULT_CLASSES.map((c) => ({ ...c, builtin: true }))).map((r) => {
        const c = { ...r, id: r.id || randomUUID() };
        // The old orchestrator prompt spawned by role; swap it for the crew-aware one unless it was edited.
        if (c.id === 'orchestrator' && /spawn_session with the right role/.test(c.systemPrompt || '')) c.systemPrompt = ORCHESTRATOR_PROMPT;
        if (c.id === 'orchestrator' && /runs worker sessions by role/.test(c.description || '')) c.description = DEFAULT_CLASSES[0].description;
        c.deepSubagentModel = c.deepSubagentModel || 'opus';
        return c;
      });
      this.writeJson('classes.json', this.classes);
    }
    if (!this.nakama) {
      this.nakama = defaultNakama(this.classes);
      this.writeJson('nakama.json', this.nakama);
    }
    // Icons arrived after the crew did: give starters theirs once, never overwrite a choice.
    let iconed = false;
    for (const n of this.nakama) if (n.icon === undefined) { n.icon = STARTER_ICONS[n.id] || ''; iconed = true; }
    // Replaced faces (creatures 16 Dec, marks, robots and sigils 18 Dec 2026): each nakama gets what its face turned into, following the chain.
    for (const n of this.nakama) for (let i = 0; i < 5 && OLD_ICONS[n.icon]; i++) { n.icon = OLD_ICONS[n.icon]; iconed = true; }
    if (iconed) this.writeJson('nakama.json', this.nakama);
    // Outside MCP servers became a per-nakama setting on 12 Nov 2026 (default: none). The design crew keeps
    // FigCraft and VectorCraft, given once; after that the owner's choice is never overwritten.
    if (!this.settings.mcpSeeded) {
      for (const n of this.nakama) {
        if (['Vony', 'Mochi', 'Nyx'].includes(n.name) && n.overrides?.mcpServers === undefined) n.overrides = { ...n.overrides, mcpServers: 'figcraft,vectorcraft' };
      }
      this.settings.mcpSeeded = true;
      this.writeJson('nakama.json', this.nakama);
      this.writeJson('settings.json', this.settings);
    }
    // Teams arrived 5 Nov 2026: seed two from the current crew once.
    if (!this.teams) {
      this.teams = defaultTeams(this.nakama);
      this.writeJson('teams.json', this.teams);
    }
    for (const s of this.sessions) {
      if (!s.classId && s.roleId) { s.classId = s.roleId; s.className = s.className || s.roleName; }
    }
    // Session codes (S-1, S-2, ...) arrived 11 Nov 2026: older sessions are numbered once, oldest first.
    // The counter only goes up, so a deleted session's code is never given to another.
    const late = this.sessions.filter((s) => !s.code).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (late.length) {
      let seq = Math.max(Number(this.settings.sessionSeq) || 0, ...this.sessions.map((s) => s.code || 0));
      for (const s of late) s.code = ++seq;
      this.settings.sessionSeq = seq;
      this.writeJson('settings.json', this.settings);
      this.writeJson('sessions.json', this.sessions);
    }
    // Projects arrived 20 Nov 2026 (design/projects-2026-11-20/spec.md). Every session belongs to one; old ones are
    // filed once, whole trees by where their spawned sessions worked. Only sessions without a project are touched.
    const first = !this.projects;
    if (first) {
      this.projects = [];
      const f = path.join(this.dir, 'sessions.json'); // data/ is not in git: keep one copy as it was
      try { if (fs.existsSync(f) && !fs.existsSync(f + '.before-projects')) fs.copyFileSync(f, f + '.before-projects'); } catch {}
    }
    const filed = fileSessions(this.projects, this.sessions, { defaultCwd: this.settings.defaultCwd });
    if (first || filed) this.writeJson('projects.json', this.projects);
    if (filed) { this.writeJson('sessions.json', this.sessions); this.serverLog(`projects: filed ${filed} sessions`); }
    // Projects v2 (design/projects-2026-11-20/v2/spec.md): folders and a logo. Only adds what is missing; the logo is
    // looked for once here (projects made from now on look for theirs when they are made).
    let v2 = false;
    const pf = path.join(this.dir, 'projects.json');
    const keepV1 = () => { try { if (!v2 && fs.existsSync(pf) && !fs.existsSync(pf + '.before-v2')) fs.copyFileSync(pf, pf + '.before-v2'); } catch {} v2 = true; };
    for (const p of this.projects) {
      if (!Array.isArray(p.folders)) { keepV1(); p.folders = []; }
      for (const f of p.files || []) if (typeof f.folder !== 'string') { keepV1(); f.folder = ''; }
      if (!p.logo) { keepV1(); const hit = findLogo(p.cwd), at = Date.now(); p.logo = hit ? { kind: 'auto', ...hit, at } : { kind: 'none', source: '', at }; }
    }
    if (v2) { this.writeJson('projects.json', this.projects); this.serverLog('projects: v2 fields added'); }
    // Mods arrived 18 Dec 2026 (reports/knowledge-mods-concept-2026-11-27.md): the knowledge each nakama carried
    // becomes one mod. After the projects, so a mod can be tied to the project of the same name. mods.json is written
    // first: a stop between the two writes makes the same mods again (their ids come from the nakama).
    if (this.nakama.some((n) => ['projectName', 'projectAbout', 'projectContext', 'projectCounts'].some((k) => n[k] !== undefined))) {
      const nf = path.join(this.dir, 'nakama.json');
      try { if (fs.existsSync(nf) && !fs.existsSync(nf + '.before-mods')) fs.copyFileSync(nf, nf + '.before-mods'); } catch {}
      const lines = migrateKnowledge({ nakama: this.nakama, mods: this.mods, projects: this.projects, refsRoot: path.join(this.dir, 'refs'), colors: NAKAMA_COLORS });
      this.writeJson('mods.json', this.mods);
      this.writeJson('nakama.json', this.nakama);
      for (const l of lines) this.serverLog(l);
    }
    if (!this.projects.some((p) => p.id === this.settings.lastProjectId)) {
      const last = projectForFolder(this.projects, this.settings.defaultCwd)?.id || this.projects[0]?.id || null;
      // With no project at all the old value is never valid: write only a real change, not on every start.
      if (last !== this.settings.lastProjectId) { this.settings.lastProjectId = last; this.writeJson('settings.json', this.settings); }
    }
  }

  readJson(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
    } catch {
      return fallback;
    }
  }

  // For start-up and exit, where waiting is fine: write a temp file, then rename it over the real one.
  writeJson(name, value) {
    const file = path.join(this.dir, name);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, this.serialize(name, value));
    for (let i = 0; ; i++) {
      try { return fs.renameSync(tmp, file); } catch (e) {
        if (!busy(e) || i >= RENAME_WAITS.length) throw e;
        sleepSync(RENAME_WAITS[i]);
      }
    }
  }

  // sessions.json and reviews.json are big and only the program reads them, so they are written compact.
  serialize(name, value) {
    if (name.replace(/.json$/, '') === 'sessions') value = value.map(lean);
    return this.scrub(JSON.stringify(value, null, SMALL_FILES.has(name.replace(/\.json$/, '')) ? 2 : 0));
  }

  // One line in data/server.log (the file the desktop app sends the server's output to).
  serverLog(line) {
    fs.appendFile(path.join(this.dir, 'server.log'), `[${new Date().toISOString()}] ${this.scrub(String(line))}\n`, () => {});
  }

  // Ask for a save of one file. See the note at the top for how the delay works.
  save(name, delay = SAVE_DELAY) {
    this._dirty.set(name, ++this._ver);
    const due = Date.now() + delay;
    const cur = this._timers[name];
    if (cur && cur.due <= due) return;
    clearTimeout(cur?.t);
    const t = setTimeout(() => { delete this._timers[name]; this.flush(name); }, delay);
    this._timers[name] = { t, due };
  }

  // Write one file after any write already in line for it. A failure is logged (never swallowed)
  // and tried again in a few seconds.
  flush(name) {
    const run = () => this.persist(name).catch((err) => {
      const text = `could not save ${name}.json: ${err.code || ''} ${err.message || err}`;
      console.error(text);
      this.serverLog(text);
      this.save(name, RETRY_DELAY);
    });
    return (this._chain[name] = (this._chain[name] || Promise.resolve()).then(run));
  }

  // Write one file now and report a failure to the caller (setup writes `onboarded` only after the rest is on disk).
  saveNow(name) {
    this.save(name);
    const write = (this._chain[name] || Promise.resolve()).then(() => this.persist(name));
    this._chain[name] = write.catch(() => {});
    return write;
  }

  async persist(name) {
    const mark = this._dirty.get(name);
    if (mark === undefined) return; // flushSync or an earlier write already covered it
    const file = path.join(this.dir, name + '.json');
    const tmp = file + '.tmp';
    const t0 = performance.now();
    if (name === 'sessions' && this._coldDirty) await this.persistCold();
    const text = this.serialize(name, this[name]);
    await fs.promises.writeFile(tmp, text);
    for (let i = 0; ; i++) {
      try { await fs.promises.rename(tmp, file); break; } catch (e) {
        if (!busy(e) || i >= RENAME_WAITS.length) throw e;
        await new Promise((r) => setTimeout(r, RENAME_WAITS[i]));
      }
    }
    if (this._dirty.get(name) === mark) this._dirty.delete(name);
    const ms = performance.now() - t0;
    if (ms > SLOW_SAVE_MS) this.serverLog(`slow save: ${name}.json ${Math.round(ms)} ms, ${Math.round(text.length / 1024)} KB`);
  }

  // The heavy fields go first, so a crash between the two files never leaves a session without them.
  async persistCold() {
    this._coldDirty = false;
    try {
      const file = path.join(this.dir, 'sessions-cold.json');
      await fs.promises.writeFile(file + '.tmp', this.serialize('sessions-cold.json', this.coldMap()));
      for (let i = 0; ; i++) {
        try { await fs.promises.rename(file + '.tmp', file); break; } catch (e) {
          if (!busy(e) || i >= RENAME_WAITS.length) throw e;
          await new Promise((r) => setTimeout(r, RENAME_WAITS[i]));
        }
      }
    } catch (err) {
      this._coldDirty = true; // tried again with the next save
      throw err;
    }
  }

  // Write everything still waiting, in one go, before the process ends.
  flushSync() {
    if (this._coldDirty) {
      try { this.writeJson('sessions-cold.json', this.coldMap()); this._coldDirty = false; } catch (err) {
        try { fs.appendFileSync(path.join(this.dir, 'server.log'), `[${new Date().toISOString()}] could not save sessions-cold.json on exit: ${err.code || ''} ${err.message || err}
`); } catch {}
      }
    }
    for (const name of [...this._dirty.keys()]) {
      clearTimeout(this._timers[name]?.t);
      delete this._timers[name];
      try {
        this.writeJson(name + '.json', this[name]);
        this._dirty.delete(name);
      } catch (err) {
        try { fs.appendFileSync(path.join(this.dir, 'server.log'), `[${new Date().toISOString()}] could not save ${name}.json on exit: ${err.code || ''} ${err.message || err}\n`); } catch {}
      }
    }
  }

  // Once a minute while sessions run, note how long the event loop was held up (p95 and worst, in ms)
  // in server.log, so a frozen server can be told from a slow model.
  monitorLoop(running) {
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    setInterval(() => {
      const n = running();
      if (n) this.serverLog(`event loop delay, last minute: p95 ${(h.percentile(95) / 1e6).toFixed(1)} ms, max ${(h.max / 1e6).toFixed(1)} ms, ${n} session(s) running`);
      h.reset();
    }, 60000).unref();
  }

  // ---- classes
  getClass(idOrName) {
    const key = String(idOrName || '').toLowerCase();
    return this.classes.find((c) => c.id === idOrName) || this.classes.find((c) => c.name.toLowerCase() === key);
  }
  upsertClass(cls) {
    const clash = this.classes.find((c) => c.id !== cls.id && c.name.toLowerCase() === cls.name.toLowerCase());
    if (clash) throw new Error(`There is already a class called ${clash.name}`);
    const existing = cls.id && this.classes.find((c) => c.id === cls.id);
    if (existing) Object.assign(existing, cls);
    else {
      cls.id = cls.id || randomUUID();
      this.classes.push(cls);
    }
    this.save('classes');
    this.emit('classes', this.classes);
    return existing || cls;
  }
  deleteClass(id) {
    const members = this.nakama.filter((n) => n.classId === id);
    if (members.length) throw new Error(`Move or delete its auras first: ${members.map((n) => n.name).join(', ')}`);
    this.classes = this.classes.filter((c) => c.id !== id);
    this.save('classes');
    this.emit('classes', this.classes);
  }

  // ---- nakama
  getNakama(idOrName) {
    const key = String(idOrName || '').trim().toLowerCase();
    return this.nakama.find((n) => n.id === idOrName) || this.nakama.find((n) => n.name.toLowerCase() === key);
  }
  upsertNakama(n) {
    if (!this.getClass(n.classId)) throw new Error('Pick a class for this aura');
    const clash = this.nakama.find((x) => x.id !== n.id && x.name.toLowerCase() === n.name.toLowerCase());
    if (clash) throw new Error(`There is already an aura called ${clash.name}`);
    const existing = n.id && this.nakama.find((x) => x.id === n.id);
    if (existing) Object.assign(existing, n);
    else {
      n.id = n.id || randomUUID();
      n.createdAt = Date.now();
      this.nakama.push(n);
    }
    this.save('nakama');
    this.emit('nakama', this.nakama);
    return existing || n;
  }
  deleteNakama(id) {
    this.nakama = this.nakama.filter((n) => n.id !== id);
    this.save('nakama');
    this.emit('nakama', this.nakama);
    // A deleted nakama leaves its seats; a team that loses its lead hands the lead to the next seat.
    let changed = false;
    for (const t of this.teams) {
      if (!t.seats.some((s) => s.nakamaId === id)) continue;
      t.seats = t.seats.filter((s) => s.nakamaId !== id);
      if (t.leadId === id) t.leadId = t.seats[0]?.nakamaId || null;
      changed = true;
    }
    if (changed) { this.save('teams'); this.emit('teams', this.teams); }
  }

  // ---- teams
  getTeam(idOrName) {
    const key = String(idOrName || '').trim().toLowerCase();
    return this.teams.find((t) => t.id === idOrName) || this.teams.find((t) => t.name.toLowerCase() === key);
  }
  upsertTeam(t) {
    const clash = this.teams.find((x) => x.id !== t.id && x.name.toLowerCase() === t.name.toLowerCase());
    if (clash) throw new Error(`There is already a team called ${clash.name}`);
    for (const s of t.seats) if (!this.getNakama(s.nakamaId)) throw new Error('A seat names an aura that no longer exists');
    if (!t.seats.some((s) => s.nakamaId === t.leadId)) throw new Error('Pick a lead from the lineup');
    const existing = t.id && this.teams.find((x) => x.id === t.id);
    if (existing) Object.assign(existing, t);
    else {
      t.id = t.id || randomUUID();
      t.createdAt = Date.now();
      this.teams.push(t);
    }
    this.save('teams');
    this.emit('teams', this.teams);
    return existing || t;
  }
  deleteTeam(id) {
    this.teams = this.teams.filter((t) => t.id !== id);
    this.save('teams');
    this.emit('teams', this.teams);
  }

  // ---- projects (server/projects.js holds the rules and the files)
  getProject(idOrName) {
    const key = String(idOrName || '').trim().toLowerCase();
    if (!key) return undefined;
    return this.projects.find((p) => p.id === idOrName) || this.projects.find((p) => p.name.toLowerCase() === key);
  }
  projectsChanged() {
    this.save('projects');
    this.emit('projects', this.projects);
  }
  // The form sends { id?, name, color?, cwd, about }; files, counts, folders and the logo are never taken from it
  // (they have their own routes). A new project starts with initials; the route then looks for a logo (autoLogo).
  upsertProject(p) {
    const clash = this.projects.find((x) => x.id !== p.id && x.name.toLowerCase() === p.name.toLowerCase());
    if (clash) throw new Error(`There is already a project called ${clash.name}`);
    const fields = Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== undefined && k !== 'files' && k !== 'counts' && k !== 'logo' && k !== 'folders'));
    const existing = p.id && this.projects.find((x) => x.id === p.id);
    let out = existing;
    if (existing) Object.assign(existing, fields);
    else {
      const at = Date.now();
      out = { id: randomUUID(), name: fields.name, color: fields.color || nextColor(this.projects), cwd: fields.cwd || '', about: fields.about || '', files: [], counts: {}, createdAt: at, folders: [], logo: { kind: 'none', source: '', at } };
      this.projects.push(out);
    }
    this.projectsChanged();
    return out;
  }
  // Every session belongs to a project, so a project with sessions is deleted only by moving them to another.
  deleteProject(id, moveTo) {
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw new Error('No such project');
    if (this.projects.length <= 1) throw new Error('Keep at least one project: every session belongs to one');
    const mine = this.sessions.filter((s) => s.projectId === id);
    const target = moveTo && moveTo !== id ? this.projects.find((x) => x.id === moveTo) : null;
    if (mine.length && !target) throw new Error(`Pick a project for its ${mine.length} session${mine.length === 1 ? '' : 's'} first`);
    if (mine.length) {
      for (const s of mine) s.projectId = target.id;
      this.save('sessions');
      for (const s of mine) this.emit('session', s);
    }
    this.projects = this.projects.filter((x) => x !== p);
    if (this.settings.lastProjectId === id) {
      this.setSettings({ lastProjectId: target?.id || projectForFolder(this.projects, this.settings.defaultCwd)?.id || this.projects[0]?.id || null });
    }
    this.projectsChanged();
    return { ok: true, moved: mine.length };
  }
  // A session moves with its whole tree: the root and every session under it.
  moveSession(id, projectId) {
    const s = this.getSession(id);
    if (!s) throw new Error('No such session');
    const p = this.projects.find((x) => x.id === projectId);
    if (!p) throw new Error(`Unknown project: ${projectId}`);
    let root = s;
    for (let i = 0; i < 50 && root.parentId; i++) { const up = this.getSession(root.parentId); if (!up) break; root = up; }
    const tree = [root];
    for (let i = 0; i < tree.length; i++) for (const x of this.sessions) if (x.parentId === tree[i].id && !tree.includes(x)) tree.push(x);
    let moved = 0;
    for (const x of tree) if (x.projectId !== p.id) { this.updateSession(x.id, { projectId: p.id }); moved++; }
    return { moved, rootId: root.id, projectId: p.id };
  }

  // Money spent by one team run: the lead's session and everything it spawned.
  runSpent(runId) {
    return this.sessions.filter((s) => s.runId === runId).reduce((a, s) => a + (Number(s.cost) || 0), 0);
  }

  // ---- sessions
  getSession(id) {
    return this.sessions.find((s) => s.id === id);
  }
  addSession(session) {
    session.id = session.id || randomUUID();
    if (!session.code) {
      // never below a code already given: the counter in settings was once reset (23 Nov 2026) and S-1..S-308 came twice
      session.code = Math.max(Number(this.settings.sessionSeq) || 0, ...this.sessions.map((s) => s.code || 0)) + 1;
      this.setSettings({ sessionSeq: session.code });
    }
    session.createdAt = session.createdAt || Date.now();
    session.updatedAt = Date.now();
    this.sessions.unshift(session);
    this._coldDirty = true;
    this.save('sessions');
    this.emit('session', session);
    return session;
  }
  updateSession(id, patch) {
    const s = this.getSession(id);
    if (!s) return null;
    Object.assign(s, patch, { updatedAt: Date.now() });
    if (COLD.some((k) => k in patch)) this._coldDirty = true;
    this.save('sessions', Object.keys(patch).every((k) => VOLATILE.has(k)) ? LAZY_DELAY : SAVE_DELAY);
    this.emit('session', s);
    return s;
  }
  // Like updateSession, but updatedAt (and so the list order and "ago") stays: for numbers read about an old session.
  touchSession(id, patch) {
    const s = this.getSession(id);
    if (!s) return null;
    Object.assign(s, patch);
    this.save('sessions', LAZY_DELAY);
    this.emit('session', s);
    return s;
  }
  deleteSession(id) {
    this.sessions = this.sessions.filter((s) => s.id !== id);
    this.logs.delete(id);
    try { fs.unlinkSync(path.join(this.logDir, id + '.ndjson')); } catch {}
    this._coldDirty = true;
    this.save('sessions');
    this.emit('session-deleted', id);
  }

  // ---- reviews
  getReview(id) {
    return this.reviews.find((r) => r.id === id);
  }
  addReview(review) {
    review.id = review.id || randomUUID();
    review.createdAt = Date.now();
    review.status = 'pending';
    this.reviews.unshift(review);
    this.save('reviews');
    this.emit('review', review);
    return review;
  }
  // Only a question or a hand-in can be answered again; a permission's tool call is gone with its turn.
  reopenReview(id) {
    const r = this.getReview(id);
    if (!r || r.type === 'permission' || r.status !== 'resolved') return null;
    return this.updateReview(id, { status: 'pending', outcome: null, resolvedAt: null });
  }
  updateReview(id, patch) {
    const r = this.getReview(id);
    if (!r) return null;
    Object.assign(r, patch);
    this.save('reviews');
    this.emit('review', r);
    return r;
  }

  // ---- settings
  setSettings(patch) {
    Object.assign(this.settings, patch);
    this.save('settings');
    this.emit('settings', this.settings);
  }

  // ---- logs
  getLog(id) {
    if (!this.logs.has(id)) {
      const entries = [];
      try {
        const raw = fs.readFileSync(path.join(this.logDir, id + '.ndjson'), 'utf8');
        const lines = raw.split('\n').filter(Boolean);
        for (const line of lines.slice(-LOG_CAP)) {
          try { entries.push(JSON.parse(line)); } catch {}
        }
      } catch {}
      this.logs.set(id, entries);
    }
    return this.logs.get(id);
  }
  appendLog(id, entry) {
    entry.t = entry.t || Date.now();
    const list = this.getLog(id);
    list.push(entry);
    if (list.length > LOG_CAP) list.splice(0, list.length - LOG_CAP);
    fs.appendFile(path.join(this.logDir, id + '.ndjson'), this.scrub(JSON.stringify(entry)) + '\n', () => {});
    this.emit('log', { sessionId: id, entry });
    return entry;
  }
}
