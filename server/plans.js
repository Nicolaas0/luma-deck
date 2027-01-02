// Plans (20 Dec 2026): big work is written down as a checklist in <working folder>/plans/<topic>.md and done one phase per
// session, so no session grows long (the long-session mark: 50 steps or 200k context, runner.js). The nakama writes and ticks
// the file (PLAN_RULES in classes.js); Luma Deck only reads it: the session head shows the phase and its progress, the
// Projects tree has a Plans node, and the next phase starts in a new session from a button (runner.js startPhase).
//
// The format, as PLAN_RULES teaches it:
//   # Title
//   Made by: S-750                                            (Dibuat:/Made by:/Created by:, before the first phase; the session
//                                                              that wrote the plan, so its sidebar shows it before any phase starts)
//   Goal: one or two lines.                                  (the first plain line before the first phase)
//   ## Phase 1 · Name (medium)                                (Fase/Phase/Tahap; size kecil|sedang|besar or small|medium|big)
//   Session: S-712                                            (Sesi:/Session:, one or more codes, added when a session starts)
//   After: 1                                                  (Sesudah:/Setelah:/After:, the phases that must be done first; "-" for none)
//   Files: server/, ui/js/plans.js                            (File:/Files:/Berkas:, what the phase changes; "-" for nothing)
//   - [ ] an item   - [x] done   - [-] skipped                (indent nests; * and + work too)
//
// Phases side by side (2 Jan 2027): two phases may run at once when neither waits for the other and both say which files they
// change, with no file in common (`needs` and `apart` below). A phase without those lines comes after every phase before it and
// runs alone, as all did before. While they run, server/phase-locks.js keeps one session out of the other's files.
import fs from 'node:fs';
import path from 'node:path';
import { LIVE } from './common.js';

export const PLANS_DIR = 'plans';
const MAX_FILES = 60;
const MAX_BYTES = 256 * 1024;
const SIZES = { kecil: 'small', small: 'small', sedang: 'medium', medium: 'medium', besar: 'big', big: 'big', large: 'big', heavy: 'big' };

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---- the files a phase changes
// "server/, `ui/js/plans.js` (new)" -> ['server', 'ui/js/plans.js']; "-" -> []; anything that is not plainly a list of paths -> null,
// so words like "the whole screen" make a phase run alone instead of passing for a file nobody else has.
const NONE = /^(?:[-–—]|none|nothing|tidak ada|nggak ada|kosong)\.?$/i;
function fileList(value, dir) {
  const v = value.trim();
  if (NONE.test(v)) return [];
  const ticked = [...v.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const rest = v.replace(/`[^`]+`/g, '').replace(/\([^)]*\)/g, '').split(/,(?![^{]*\})/).map((x) => x.trim()).filter(Boolean);
  const bare = ticked.length ? rest.filter((x) => !/^(?:dan|and|&|serta|plus)$/i.test(x)) : rest;
  if (bare.some((x) => /\s/.test(x) || !/[\\/.*]/.test(x))) return null;
  const out = [...ticked, ...bare].map((x) => cleanPath(x, dir));
  return out.length ? [...new Set(out)] : null;
}
// A path as written, made relative to the working folder; "" is the whole folder.
function cleanPath(p, dir) {
  let x = p.trim();
  if (dir && path.isAbsolute(x)) x = path.relative(dir, x);
  return x.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\.$/, '').replace(/\/+$/, '').replace(/\{[^}]*\}|\?/g, '*');
}
const fold = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
function segMeets(a, b) {
  const wa = a.includes('*'), wb = b.includes('*');
  if (!wa && !wb) return a === b;
  const ends = (s, w) => (w ? [s.slice(0, s.indexOf('*')), s.slice(s.lastIndexOf('*') + 1)] : [s, s]);
  const [pa, ea] = ends(a, wa), [pb, eb] = ends(b, wb);
  return (pa.startsWith(pb) || pb.startsWith(pa)) && (ea.endsWith(eb) || eb.endsWith(ea));
}
// Could these two paths (files, folders, or with *) mean the same file? When in doubt: yes.
export function pathsMeet(a, b) {
  const x = fold(a).split('/').filter(Boolean), y = fold(b).split('/').filter(Boolean);
  for (let i = 0; i < x.length && i < y.length; i++) {
    if (x[i].includes('**') || y[i].includes('**')) return true;
    if (!segMeets(x[i], y[i])) return false;
  }
  return true; // the same path, or one is a folder the other is in
}
// As above, for two lists in a plan: a bare file name also meets that name in any folder, since a plan may leave the folder out.
function listsMeet(as, bs) {
  const bare = (x) => !x.includes('/') && x.includes('.') && !x.includes('*'), last = (x) => fold(x.split('/').pop());
  return as.some((a) => bs.some((b) => pathsMeet(a, b) || ((bare(a) || bare(b)) && last(a) === last(b))));
}
// "1, 3", "Phase 1 to 3" -> numbers; "-" -> []; no number in it -> null
function afterList(value) {
  const v = value.replace(/\([^)]*\)/g, '').trim();
  if (NONE.test(v)) return [];
  const out = new Set();
  const rest = v.replace(/(\d{1,3})\s*(?:-|–|sampai|to)\s*(\d{1,3})/gi, (all, a, b) => { for (let n = Number(a); n <= Number(b); n++) out.add(n); return ' '; });
  for (const m of rest.matchAll(/(?<!\d)\d{1,3}(?!\d)/g)) out.add(Number(m[0]));
  return out.size ? [...out] : null;
}

// The phases that can start now, in order, all of them at once. live: a Set of phase indexes a session is working.
// The page does the same in ui/js/plans.js (planGo): keep them in step.
export function phasesToStart(plan, live = new Set()) {
  const picks = [];
  plan.phases.forEach((p, i) => {
    if (p.status === 'done' || live.has(i) || !p.needs.every((j) => plan.phases[j].status === 'done' && !live.has(j))) return;
    if ([...live, ...picks].every((j) => p.apart.includes(j))) picks.push(i);
  });
  // phases that wait for each other in a circle: the first open one, rather than nothing for ever
  return picks.length || live.size || plan.current < 0 ? picks : [plan.current];
}

// Markdown text in, a plan out. Never throws: a file that is not a plan gives no phases. dir: the working folder, for full paths in "Files:".
export function parsePlan(text, dir = '') {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
  const plan = { title: '', goal: '', by: [], phases: [] };
  let cur = null, fence = false;
  for (const raw of lines) {
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence) continue;
    let m;
    if (!plan.title && !plan.phases.length && (m = raw.match(/^#\s+(.+?)\s*#*\s*$/))) { plan.title = clip(m[1], 160); continue; }
    if ((m = raw.match(/^##\s+(.+?)\s*#*\s*$/))) {
      cur = phaseHead(m[1], plan.phases.length + 1);
      plan.phases.push(cur);
      continue;
    }
    if (/^#{3,}\s/.test(raw)) continue;
    if (!cur && (m = raw.match(/^\s*(?:[-*]\s+)?(?:\*\*)?(?:dibuat(?:\s+oleh)?|made\s+by|created\s+by|written\s+by)(?:\*\*)?\s*:(?:\*\*)?\s*(.+)$/i))) {
      for (const c of m[1].matchAll(/\bS-(\d{1,7})\b/gi)) { const n = Number(c[1]); if (!plan.by.includes(n)) plan.by.push(n); }
      continue;
    }
    if ((m = raw.match(/^\s*(?:[-*]\s+)?(?:\*\*)?(?:sesi|session|sessions)(?:\*\*)?\s*:(?:\*\*)?\s*(.+)$/i)) && cur) {
      for (const c of m[1].matchAll(/\bS-(\d{1,7})\b/gi)) { const n = Number(c[1]); if (!cur.sessions.includes(n)) cur.sessions.push(n); }
      continue;
    }
    if (cur && (m = raw.match(/^\s*(?:[-*]\s+)?(?:\*\*)?(sesudah|setelah|after|files?|berkas)(?:\*\*)?\s*:(?:\*\*)?\s*(.+)$/i))) {
      // a second line adds to the first; a line that cannot be read makes the whole answer unknown
      const key = /^[fb]/i.test(m[1]) ? 'files' : 'after', got = key === 'files' ? fileList(m[2], dir) : afterList(m[2]);
      cur[key] = cur[key] === undefined ? got : cur[key] && got && [...cur[key], ...got];
      continue;
    }
    if ((m = raw.match(/^(\s*)[-*+]\s+\[( |x|X|-|~)\]\s*(.*)$/))) {
      if (!cur) continue; // items before the first phase are not counted
      const indent = m[1].replace(/\t/g, '  ').length;
      const state = m[2] === ' ' ? 'todo' : m[2] === '-' || m[2] === '~' ? 'skip' : 'done';
      cur.items.push({ text: clip(m[3].trim(), 400), state, depth: Math.min(3, Math.floor(indent / 2)) });
      continue;
    }
    if (!cur && !plan.goal && raw.trim() && !/^\s*[-*>|]/.test(raw)) {
      plan.goal = clip(raw.trim().replace(/^(?:\*\*)?(?:tujuan|goal)(?:\*\*)?\s*:\s*(?:\*\*)?/i, ''), 400);
    } else if (!cur && !plan.goal && (m = raw.match(/^\s*>\s*(.+)$/))) {
      plan.goal = clip(m[1].trim().replace(/^(?:\*\*)?(?:tujuan|goal)(?:\*\*)?\s*:\s*(?:\*\*)?/i, ''), 400);
    }
  }
  let done = 0, total = 0;
  for (const p of plan.phases) {
    p.total = p.items.length;
    p.done = p.items.filter((i) => i.state !== 'todo').length;
    p.status = p.total && p.done === p.total ? 'done' : p.done || p.sessions.length ? 'active' : 'todo';
    done += p.done; total += p.total;
  }
  plan.done = done; plan.total = total;
  // needs: the phases that must be done before this one. apart: the phases it may run beside. twin: another phase has the same number (6 A, 6 B).
  plan.phases.forEach((p, i) => {
    p.files ??= null; p.after ??= null;
    const named = p.after?.map((n) => plan.phases.flatMap((q, j) => (q.n === n && j !== i ? [j] : [])));
    p.needs = named && named.every((x) => x.length) ? [...new Set(named.flat())] : plan.phases.slice(0, i).map((q, j) => j);
    p.apart = plan.phases.flatMap((q, j) => (j !== i && p.files && q.files && !listsMeet(p.files, q.files) ? [j] : []));
    if (plan.phases.some((q) => q !== p && q.n === p.n)) p.twin = true;
  });
  // The phase to work next: the first that is not done.
  const next = plan.phases.findIndex((p) => p.status !== 'done');
  plan.current = next;
  plan.status = !plan.phases.length ? 'empty' : next < 0 ? 'done' : done || plan.phases.some((p) => p.sessions.length) ? 'active' : 'todo';
  return plan;
}

// "Fase 2 · Server (sedang)" -> { n: 2, name: 'Server', size: 'medium' }
function phaseHead(text, index) {
  let t = text.replace(/\*\*/g, '').trim(), size = '';
  const sm = t.match(/\s*[([]\s*(kecil|sedang|besar|small|medium|big|large|heavy)\s*[)\]]\s*$/i);
  if (sm) { size = SIZES[sm[1].toLowerCase()]; t = t.slice(0, sm.index).trim(); }
  let n = index;
  const nm = t.match(/^(?:fase|phase|tahap|step|langkah)\s*(\d{1,3})\s*[·:.\-–—|]?\s*/i);
  if (nm) { n = Number(nm[1]); t = t.slice(nm[0].length).trim(); }
  return { n, name: clip(t || `Phase ${n}`, 120), size, sessions: [], after: undefined, files: undefined, items: [] };
}

// Every plan in <dir>/plans, newest first. A file that cannot be read is listed with its error.
export function listPlans(dir) {
  if (!dir) return [];
  const folder = path.join(dir, PLANS_DIR);
  let names;
  try { names = fs.readdirSync(folder).filter((f) => /\.md$/i.test(f)); } catch { return []; }
  const out = [];
  for (const name of names) {
    const file = path.join(folder, name);
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      if (st.size > MAX_BYTES) { out.push({ file, name, mtime: st.mtimeMs, error: 'File is too large to read as a plan', phases: [] }); continue; }
      const plan = parsePlan(fs.readFileSync(file, 'utf8'), dir);
      out.push({ file, name, mtime: st.mtimeMs, ...plan, title: plan.title || name.replace(/\.md$/i, '') });
    } catch (e) { out.push({ file, name, mtime: 0, error: e.message, phases: [] }); }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, MAX_FILES);
}

// The plans of many folders without their checklists, for the session list (ui/js/plan-groups.js): which session worked which phase.
export function planIndex(dirs) {
  const out = [];
  for (const dir of dirs) {
    for (const p of listPlans(dir)) {
      if (p.error || !p.phases.length) continue;
      out.push({ file: p.file, title: p.title, by: p.by, status: p.status, done: p.done, total: p.total,
        current: p.current, phases: p.phases.map(({ n, name, status, done, total, sessions, needs, apart, twin }) => ({ n, name, status, done, total, sessions, needs, apart, ...(twin ? { twin } : {}) })) });
    }
  }
  return out;
}

// A session is still on its phase while it is live, and after a restart of Luma while its hand-in or question waits for the owner.
export const stillOn = (s) => LIVE.has(s.status) || (s.status === 'detached' && !!s.pendingReviewId);

// Does session `s` work phase `ph` of the plan in `file`? By its code in the file, or because the button started it for that phase.
export const worksPhase = (s, file, ph) => ph.sessions.includes(s.code)
  || (!!s.plan?.file && dirKey(s.plan.file) === dirKey(file) && s.plan.phase === ph.n && (!ph.twin || !s.plan.name || s.plan.name === ph.name));

// The plan file, checked to be a .md inside <dir>/plans.
export function planFile(dir, file) {
  const folder = path.resolve(dir || '', PLANS_DIR);
  const f = path.resolve(folder, String(file || ''));
  if (!dir || path.dirname(f).toLowerCase() !== folder.toLowerCase() || !/\.md$/i.test(f)) throw new Error('That is not a plan in this folder');
  if (!fs.existsSync(f)) throw new Error(`Plan not found: ${path.basename(f)}`);
  return f;
}

export const dirKey = (dir) => { const d = path.resolve(dir); return process.platform === 'win32' ? d.toLowerCase() : d; };

// Watches the plans folders the page has asked about, and calls onChange(dir) a moment after a file there changes.
// A folder with no plans/ yet is watched for plans/ to appear. At most MAX_WATCH folders; the oldest is dropped.
const MAX_WATCH = 24;
export class PlanWatcher {
  constructor(onChange) { this.onChange = onChange; this.w = new Map(); this.timers = new Map(); }

  watch(dir) {
    if (!dir) return;
    const key = dirKey(dir);
    const had = this.w.get(key);
    const folder = path.join(dir, PLANS_DIR);
    const has = fs.existsSync(folder);
    if (had && had.on === has) { this.w.delete(key); this.w.set(key, had); return; } // touched: newest
    if (had) this.close(key);
    let handle = null;
    try {
      handle = has
        ? fs.watch(folder, () => this.soon(dir))
        : fs.watch(dir, (ev, name) => { if (String(name || '').toLowerCase() === PLANS_DIR) { this.watch(dir); this.soon(dir); } });
      handle.on('error', () => this.close(key));
    } catch { return; }
    this.w.set(key, { handle, on: has });
    while (this.w.size > MAX_WATCH) this.close(this.w.keys().next().value);
  }

  soon(dir) {
    const key = dirKey(dir);
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(() => { this.timers.delete(key); this.onChange(path.resolve(dir)); }, 300));
  }

  close(key) {
    const w = this.w.get(key);
    try { w?.handle?.close(); } catch {}
    this.w.delete(key);
  }

  closeAll() { for (const k of [...this.w.keys()]) this.close(k); for (const t of this.timers.values()) clearTimeout(t); }
}
