// Phases side by side (2 Jan 2027, server/plans.js): while two phases of a plan, or phases of two plans, are being worked at the
// same time, no two of their sessions change the same file. Two ways to hold a file, both until the session has finished:
//   - the phase names it in its "Files:" line;
//   - the session was the first to change it.
// Asked before every Write or Edit (the PreToolUse hook in runner.js, onPermission in gemini-runner.js) and before a phase starts.
// Only sessions that work a phase are kept apart; a session you start yourself on something else goes its own way. A file changed
// from the terminal is not seen here: the brief and PLAN_RULES forbid that.
import path from 'node:path';
import { dirKey, listPlans, pathsMeet, stillOn, worksPhase, PLANS_DIR } from './plans.js';
import { changedBefore } from './handin.js';

const FRESH = 1500; // ms a folder's plans are remembered: an aura edits many files in a row

export class PhaseLocks {
  constructor(store) {
    this.store = store;
    this.held = new Map();  // session id -> Map(file key -> the file)
    this.plans = new Map(); // folder key -> { at, list }
    store.on('session', (s) => { if (!stillOn(s)) this.held.delete(s.id); });
    // Luma was restarted under a session that waits for the owner: it still holds what it changed.
    for (const s of store.sessions) if (stillOn(s)) for (const f of changedBefore(store.dir, s.id)) this.hold(s.id, f);
  }

  hold(id, file) { (this.held.get(id) || this.held.set(id, new Map()).get(id)).set(dirKey(file), file); }

  plansIn(dir) {
    const key = dirKey(dir), had = this.plans.get(key);
    if (had && Date.now() - had.at < FRESH) return had.list;
    const list = listPlans(dir).filter((p) => !p.error);
    this.plans.set(key, { at: Date.now(), list });
    return list;
  }

  // The phase a session works: { s, dir, file, n, name, title, files }, or null. A session it spawned counts as that session.
  phaseOf(session) {
    for (let s = session, k = 0; s && k < 6; s = s.parentId && this.store.getSession(s.parentId), k++) {
      const dir = s.plan?.file ? path.dirname(path.dirname(s.plan.file)) : s.cwd;
      if (!dir) continue;
      for (const plan of this.plansIn(dir)) {
        const mine = plan.phases.filter((ph) => worksPhase(s, plan.file, ph));
        if (!mine.length) continue;
        const ph = mine.find((x) => x.status !== 'done') || mine[mine.length - 1];
        return { s, dir, file: plan.file, n: ph.n, name: ph.name, title: plan.title, files: ph.files };
      }
    }
    return null;
  }

  // Every phase being worked now, except the one of session `but`.
  atWork(but) {
    const out = new Map();
    for (const s of this.store.sessions) {
      if (!stillOn(s)) continue;
      const at = this.phaseOf(s);
      if (at && at.s.id !== but && stillOn(at.s)) out.set(at.s.id, at);
    }
    return [...out.values()];
  }

  // `session` is about to change `file`: '' when it may (it holds the file from now on), else the reason it may not.
  take(session, file, cwd) {
    const me = file && this.phaseOf(this.store.getSession(session.id) || session);
    if (!me) return '';
    const abs = path.resolve(cwd || session.cwd || me.dir, String(file)), key = dirKey(abs);
    if (this.held.get(me.s.id)?.has(key)) return '';
    if (/\.md$/i.test(abs) && dirKey(path.dirname(abs)) === dirKey(path.join(me.dir, PLANS_DIR))) return ''; // every phase ticks its own lines in the plan
    const claims = (at) => !!at.files?.some((f) => inside(at.dir, abs, f));
    const mine = claims(me);
    const other = this.atWork(me.s.id).find((o) => this.held.get(o.s.id)?.has(key) || (!mine && claims(o)));
    if (!other) { this.hold(me.s.id, abs); return ''; }
    const name = path.relative(me.dir, abs).replace(/\\/g, '/');
    this.store.appendLog(session.id, { kind: 'status', text: `Kept apart: ${name} belongs to S-${other.s.code} (phase ${other.n}) while it works` });
    return `${name} was not changed: it belongs to S-${other.s.code}, which is working phase ${other.n} "${other.name}" of the plan "${other.title}" at the same time. `
      + 'Do not change it another way (no terminal command, no copy). Do the rest of your phase first and try again later: the file is free once that session has finished. '
      + 'If it is still taken when everything else is done, leave the item open in the plan, write the reason on its line, and say so in your hand-in.';
  }

  // A phase that changes `files` (null: not stated) wants to start in `dir`: '' or who is in the way.
  inTheWay(dir, files) {
    if (!files) return '';
    for (const o of this.atWork()) {
      const own = o.files?.find((f) => dirKey(o.dir) === dirKey(dir) && files.some((x) => pathsMeet(x, f)));
      const hit = own ?? [...(this.held.get(o.s.id)?.values() || [])].find((abs) => files.some((f) => inside(dir, abs, f)));
      if (hit !== undefined) return `S-${o.s.code} (phase ${o.n} of "${o.title}") is changing ${own !== undefined ? own || 'this whole folder' : path.relative(dir, hit).replace(/\\/g, '/')}`;
    }
    return '';
  }
}

function inside(dir, abs, pattern) {
  const rel = path.relative(dir, abs);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && pathsMeet(rel.replace(/\\/g, '/'), pattern);
}
