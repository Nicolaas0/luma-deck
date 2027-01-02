// What a hand-in looks like to the reviewer, beyond its text: the code diff of every changed
// file and the images to look at.
//
// Before copies: the first time a session is about to Write or Edit a file, a PreToolUse hook
// saves the file as it was (data/before/<session id>/). At hand-in the diff is "that copy → the
// file now", so it covers the whole session, subagents included. Files changed some other way
// (a shell command) have no copy; then a backup the agent handed in next to it is used
// (app.sebelum-x.js, backup/app.js …), else the row says there is nothing to compare with.
//
// Freezing: at hand-in the diffs and the images are copied to data/handins/<review id>/, so the
// reviewer sees what was handed in even if the files change afterwards. Older hand-ins, made
// before this existed, are computed from the files as they are now and say so.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const MAX_TEXT = 1.5 * 1024 * 1024; // bigger files are listed, not diffed
const MAX_LINES = 30000;
const MAX_EDIT = 4000; // Myers distance cap: past this the file is shown as rewritten
const MAX_OUT = 4000; // diff lines kept per file
const CONTEXT = 3;
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const BACKUP_WORD = /(sebelum|backup|before|\.bak|\.orig|-old\b|_old\b|copy)/i;
const sameCase = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;

// ---- finding a handed-in path -------------------------------------------------------------
// An agent often lists paths from a folder above its working folder ("luma-deck/ui/app.js" while
// the session runs in another repo). Try the working folder, then a file the session touched that ends
// with the same path, then each folder above it. Falls back to the plain working-folder path.
export function resolveHandinPath(cwd, rawPath, index) {
  const p = String(rawPath || '');
  const base = path.resolve(cwd || '.');
  const first = path.resolve(base, p);
  if (path.isAbsolute(p)) return first;
  const there = (x) => { try { fs.statSync(x); return true; } catch { return false; } };
  if (there(first) || index?.[sameCase(first)]) return first;
  const tail = sameCase(p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''));
  if (tail && index) {
    for (const e of Object.values(index)) {
      const a = sameCase(String(e.path || '').replace(/\\/g, '/'));
      if (a.endsWith('/' + tail)) return e.path;
    }
  }
  let dir = path.dirname(base);
  for (let i = 0; i < 4 && dir !== path.dirname(dir); i++, dir = path.dirname(dir)) {
    const x = path.resolve(dir, p);
    if (there(x)) return x;
  }
  return first;
}

// ---- before copies ------------------------------------------------------------------------
function beforeDir(dataDir, sessionId) { return path.join(dataDir, 'before', sessionId); }
function readIndex(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')); } catch { return {}; } }

export function snapshotBefore(dataDir, sessionId, rawPath, cwd) {
  if (!rawPath || !sessionId) return;
  const abs = path.resolve(cwd || '.', String(rawPath));
  const dir = beforeDir(dataDir, sessionId);
  const index = readIndex(dir);
  const key = sameCase(abs);
  if (index[key]) return; // the first touch is the "before"
  let entry;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return;
    if (st.size > MAX_TEXT) entry = { path: abs, existed: true, tooBig: true, size: st.size };
    else {
      const file = createHash('sha1').update(key).digest('hex').slice(0, 16) + path.extname(abs);
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(abs, path.join(dir, file));
      entry = { path: abs, existed: true, file, size: st.size };
    }
  } catch { entry = { path: abs, existed: false }; }
  entry.at = Date.now();
  index[key] = entry;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 1));
}

// The files a session has changed or was about to (server/phase-locks.js, after a restart of Luma).
export const changedBefore = (dataDir, sessionId) => Object.values(readIndex(beforeDir(dataDir, sessionId))).map((e) => e.path).filter(Boolean);

// A session that goes on from another (runner.js continueInNew) starts with the other's before copies, so its hand-in
// diff runs from where the work began. Copies inside data/, not of the owner's files.
export function inheritBefore(dataDir, fromId, toId) {
  try { fs.cpSync(beforeDir(dataDir, fromId), beforeDir(dataDir, toId), { recursive: true, force: false, errorOnExist: false }); } catch {}
}

export function removeSessionCopies(dataDir, sessionId, reviewIds = []) {
  try { fs.rmSync(beforeDir(dataDir, sessionId), { recursive: true, force: true }); } catch {}
  for (const id of reviewIds) { try { fs.rmSync(path.join(dataDir, 'handins', id), { recursive: true, force: true }); } catch {} }
}

// ---- line diff (Myers) --------------------------------------------------------------------
function readText(file) {
  const st = fs.statSync(file);
  if (st.size > MAX_TEXT) return { tooBig: true, size: st.size };
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 8000).includes(0)) return { binary: true, size: st.size };
  return { text: buf.toString('utf8').replace(/\r\n/g, '\n'), size: st.size };
}
const splitLines = (t) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));

// Returns ops in order: [' ', oldIndex, newIndex] | ['-', oldIndex] | ['+', newIndex], or null past the cap.
function myers(a, b) {
  const n = a.length, m = b.length, max = n + m, off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  for (let d = 0; d <= Math.min(max, MAX_EDIT); d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, n, m);
    }
  }
  return null;
}
function backtrack(trace, n, m) {
  const ops = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const vd = trace[d]; const at = (k) => vd[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY) { x--; y--; ops.push([' ', x, y]); }
    if (x === prevX) { y--; ops.push(['+', y]); } else { x--; ops.push(['-', x]); }
  }
  while (x > 0 && y > 0) { x--; y--; ops.push([' ', x, y]); }
  return ops.reverse();
}

// The ops for two lists (of lines, or of words). rewritten: too different to follow, so all of one out and all of the other in.
export function listOps(a, b) {
  // Common head and tail are cut first, so Myers only sees the middle.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const am = a.slice(head, a.length - tail), bm = b.slice(head, b.length - tail);
  let mid = myers(am, bm);
  let rewritten = false;
  if (!mid) { rewritten = true; mid = [...am.map((_, i) => ['-', i]), ...bm.map((_, i) => ['+', i])]; }
  const ops = [];
  for (let i = 0; i < head; i++) ops.push([' ', i, i]);
  for (const o of mid) ops.push(o[0] === ' ' ? [' ', o[1] + head, o[2] + head] : [o[0], o[1] + head]);
  for (let i = 0; i < tail; i++) ops.push([' ', a.length - tail + i, b.length - tail + i]);
  return { ops, rewritten };
}

// Unified hunks with CONTEXT lines around each change. Lines: [type, text]; numbering is
// rebuilt in the browser from oldStart/newStart (1-based).
export function diffText(before, after) {
  const a = splitLines(before), b = splitLines(after);
  if (a.length > MAX_LINES || b.length > MAX_LINES) return { tooBig: true };
  const { ops, rewritten } = listOps(a, b);

  let added = 0, removed = 0;
  const hunks = [];
  let cur = null, oldNo = 0, newNo = 0, kept = 0, truncated = false;
  const changeAt = [];
  ops.forEach((o, i) => { if (o[0] !== ' ') changeAt.push(i); });
  let ci = 0;
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    while (ci < changeAt.length && changeAt[ci] < i - CONTEXT) ci++;
    const near = ci < changeAt.length && changeAt[ci] <= i + CONTEXT;
    if (o[0] === '+') added++; else if (o[0] === '-') removed++;
    if (near) {
      if (!cur) { cur = { oldStart: oldNo + 1, newStart: newNo + 1, lines: [] }; hunks.push(cur); }
      if (kept < MAX_OUT) { cur.lines.push([o[0], o[0] === '+' ? b[o[1]] : a[o[1]]]); kept++; } else truncated = true;
    } else cur = null;
    if (o[0] !== '+') oldNo++;
    if (o[0] !== '-') newNo++;
  }
  return { added, removed, hunks, oldLines: a.length, newLines: b.length, truncated, rewritten };
}

// ---- one file -----------------------------------------------------------------------------
function looksLikeBackupOf(c, target) {
  if (c.action !== 'added' || c === target) return false;
  const t = target.path.replace(/\\/g, '/'), p = c.path.replace(/\\/g, '/');
  const tb = t.split('/').pop(), pb = p.split('/').pop();
  const ext = path.extname(tb).toLowerCase();
  if (path.extname(pb).toLowerCase() !== ext) return false;
  const stem = tb.slice(0, tb.length - ext.length);
  const flagged = BACKUP_WORD.test(p) || BACKUP_WORD.test(c.note || '');
  if (!flagged) return false;
  // app.sebelum-x.js beside app.js, or …/sebelum-x/…/app.js
  return pb === tb || pb.startsWith(stem + '.') || pb.startsWith(stem + '-') || pb.startsWith(stem + '_');
}

function fileEntry(change, ctx) {
  const abs = resolveHandinPath(ctx.cwd, change.path, ctx.index);
  const out = { path: change.path, abs, action: change.action, note: change.note || '' };
  try { if (change.action !== 'deleted' && fs.statSync(abs).isDirectory()) { out.kind = 'dir'; return out; } } catch {}
  if (IMAGE_EXT.test(change.path)) { out.kind = 'image'; return out; }
  const snap = ctx.index[sameCase(abs)];
  let before = null, beforeFrom = 'none';
  if (snap) {
    if (snap.tooBig) { out.kind = 'big'; return out; }
    beforeFrom = 'snapshot';
    before = snap.existed ? fs.readFileSync(path.join(ctx.dir, snap.file), 'utf8').replace(/\r\n/g, '\n') : '';
  } else if (change.action === 'added') {
    before = ''; beforeFrom = 'new';
  } else {
    const bk = ctx.changes.filter((c) => looksLikeBackupOf(c, change))
      .sort((x, y) => (path.dirname(x.path) === path.dirname(change.path) ? -1 : 0) - (path.dirname(y.path) === path.dirname(change.path) ? -1 : 0))[0];
    if (bk) {
      try {
        const r = readText(resolveHandinPath(ctx.cwd, bk.path, ctx.index));
        if (r.text !== undefined) { before = r.text; beforeFrom = 'backup'; out.backup = bk.path; }
      } catch {}
    }
  }
  let after = '';
  if (change.action !== 'deleted') {
    try {
      const r = readText(abs);
      if (r.tooBig) { out.kind = 'big'; return out; }
      if (r.binary) { out.kind = 'binary'; return out; }
      after = r.text;
    } catch (e) { out.kind = 'missing'; out.error = String(e.message || e); return out; }
  }
  if (before === null) { out.kind = 'nobefore'; out.lines = splitLines(after).length; return out; }
  out.kind = 'text';
  out.beforeFrom = beforeFrom;
  Object.assign(out, diffText(before, after));
  return out;
}

export function buildFiles({ dataDir, sessionId, cwd, changes }) {
  const dir = beforeDir(dataDir, sessionId);
  const ctx = { cwd, dir, index: readIndex(dir), changes: changes || [] };
  // A backup the agent handed in (app.sebelum-x.js beside a modified app.js) is not diffed
  // against nothing: it is just the old copy, and it may serve as the before.
  const backupOf = new Map();
  for (const c of ctx.changes) {
    if (c.action !== 'added') continue;
    const of = ctx.changes.find((t) => t.action === 'modified' && looksLikeBackupOf(c, t));
    if (of) backupOf.set(c, of.path);
  }
  return ctx.changes.map((c) => {
    if (backupOf.has(c)) return { path: c.path, action: c.action, note: c.note || '', kind: 'text', backupOnly: true, backupOf: backupOf.get(c) };
    try { return fileEntry(c, ctx); } catch (e) { return { path: c.path, action: c.action, note: c.note || '', kind: 'error', error: String(e.message || e) }; }
  });
}

// ---- the files a session changed so far (the session sidebar's Files, ui/js/session-steps.js) ---------------------------
// The before copies plus what its hand-ins listed (a file changed by a shell command has no copy, so it shows from its hand-in
// on). Counts are "that copy → the file now" while the file has not been touched since the session last did something; after
// that the later work would be counted too, so then the numbers of its last hand-in stand, or none.
const COUNTS = new Map(); // before copy + the file's time and size -> { added, removed }
function countChange(entry, st, dir) {
  if (entry.tooBig) return {};
  const key = `${dir}|${entry.path}|${st ? `${st.mtimeMs}|${st.size}` : 'gone'}`;
  let c = COUNTS.get(key);
  if (!c) {
    c = {};
    try {
      const before = entry.existed ? readText(path.join(dir, entry.file)) : { text: '' }, after = st ? readText(entry.path) : { text: '' };
      if (before.text !== undefined && after.text !== undefined) { const d = diffText(before.text, after.text); if (!d.tooBig) c = { added: d.added, removed: d.removed }; }
    } catch {}
    if (COUNTS.size > 2000) COUNTS.clear();
    COUNTS.set(key, c);
  }
  return c;
}
// skip: folders whose files are scratch, not the work (the temp folder), unless the session runs inside one.
export function sessionChanges({ dataDir, session, reviews = [], skip = [] }) {
  const cwd = session.cwd || '', dir = beforeDir(dataDir, session.id), index = readIndex(dir);
  const live = ['starting', 'running'].includes(session.status), until = (session.updatedAt || 0) + 2000;
  const stat = (f) => { try { const st = fs.statSync(f); return st.isFile() ? st : null; } catch { return null; } };
  const root = sameCase(path.resolve(cwd || '.')) + path.sep;
  const hidden = skip.map((d) => sameCase(path.resolve(d)) + path.sep).filter((d) => !root.startsWith(d));
  const out = [];
  const put = (abs, row) => {
    const key = sameCase(abs);
    if (hidden.some((d) => key.startsWith(d))) return;
    out.push({ path: abs, rel: (key.startsWith(root) ? abs.slice(root.length) : abs).replace(/\\/g, '/'), ...row });
  };
  // what its hand-ins listed, the newest one first (store.reviews is in that order)
  const handed = new Map();
  for (const r of reviews) {
    if (r.sessionId !== session.id || !r.changes?.length) continue;
    let files = r.changes;
    try { files = JSON.parse(fs.readFileSync(path.join(handinDir(dataDir, r.id), 'handin.json'), 'utf8')).files || files; } catch {}
    for (const f of files) {
      if (!f.path || f.kind === 'dir' || f.backupOnly) continue;
      const abs = f.abs || resolveHandinPath(cwd, f.path, index), key = sameCase(abs);
      if (!handed.has(key)) handed.set(key, { abs, f, at: r.createdAt || 0 });
    }
  }
  const nums = (f) => (f?.added !== undefined ? { added: f.added, removed: f.removed } : {});
  for (const [key, e] of Object.entries(index)) {
    const st = stat(e.path);
    if (!e.existed && !st) continue; // made and removed again, or never written
    const row = { action: !e.existed ? 'added' : st ? 'modified' : 'deleted', at: st ? Math.min(st.mtimeMs, until) : e.at };
    if (live || !st || st.mtimeMs <= until) {
      const c = countChange(e, st, dir);
      if (e.existed && c.added === 0 && c.removed === 0) continue; // back as it was
      Object.assign(row, c);
    } else Object.assign(row, nums(handed.get(key)?.f));
    put(e.path, row);
  }
  for (const [key, { abs, f, at }] of handed) if (!index[key]) put(abs, { action: f.action || 'modified', at, ...nums(f) });
  return out.sort((a, b) => b.at - a.at);
}

// ---- the files to read (1 Jan 2027, ui/js/inbox-files.js) -------------------------------------------------------------------
// The files a hand-in is about when it is not about code: a report, a page, a sheet, a film. The agent marks them
// (change.main, or change.option for a file that is one of the versions to choose from); without a mark they are told by type
// and place. Read from the files as they are now, so a hand-in from before this has them too; `changed` says the file was
// saved again after the hand-in.
const MAIN_KIND = [['page', /\.html?$/i], ['text', /\.(md|markdown|txt)$/i], ['pdf', /\.pdf$/i], ['office', /\.(docx|xlsx|pptx|csv|tsv)$/i], ['video', /\.(mp4|webm|mov)$/i], ['audio', /\.(mp3|wav|m4a|ogg)$/i], ['other', /\.(docx?|xlsx?|pptx?|odt|ods|zip|psd|dwg|dxf|fig|figcraft|apk)$/i]];
const kindOfMain = (p) => MAIN_KIND.find(([, rx]) => rx.test(p))?.[0];
const CODE = /\.(m?[jt]sx?|cjs|css|scss|py|go|rs|java|cs|php|rb|sql|vue|svelte|ink|ps1|sh)$/i;
const SIDE_TEXT = /(^|\/)((readme|changelog|claude|agents|skill|license)[^/]*|notes?|catatan|todo|design-guide|guide)\.\w+$|(^|\/)(plans|templates|system-prompts|node_modules|\.claude)\//i;
const REPORTS = /(^|\/)(reports?|laporan|docs?|konsep|research|riset|deck)\//i;
export function mainFiles({ review, files, cwd, index = {} }) {
  const list = (review.changes || []).map((c) => ({ c, p: String(c.path || '').replace(/\\/g, '/') })).filter(({ c, p }) => p && c.action !== 'deleted');
  const marked = list.some(({ c }) => c.main || c.option), code = list.some(({ p }) => CODE.test(p));
  const picked = list.filter(({ c, p }) => {
    if (marked) return c.main || c.option;
    const kind = kindOfMain(p);
    if (!kind || SIDE_TEXT.test(p)) return false;
    if (kind === 'text') return REPORTS.test(p) || !code;
    if (kind === 'page') return REPORTS.test(p) || c.action === 'added' || /(^|\/)(design|mock\w*|prototype)\//i.test(p);
    return kind !== 'audio' && kind !== 'other' ? true : c.action === 'added';
  });
  return picked.slice(0, 30).map(({ c, p }) => {
    const abs = files?.find((f) => f.path === c.path)?.abs || resolveHandinPath(cwd, c.path, index);
    const out = { path: c.path, abs, name: p.split('/').pop(), note: c.note || '', kind: kindOfMain(p) || (IMAGE_EXT.test(p) ? 'image' : 'other'), first: !!c.main || REPORTS.test(p) || kindOfMain(p) !== 'page', ...(c.option ? { option: String(c.option) } : {}) };
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) return null;
      Object.assign(out, { size: st.size, changed: st.mtimeMs > (review.createdAt || Date.now()) + 5000 });
    } catch { out.missing = true; }
    return out;
  }).filter(Boolean);
}

// ---- images -------------------------------------------------------------------------------
// The agent's own list first (with captions and before shots), then every image in the changes.
export function collectVisuals(visuals, changes) {
  const out = [];
  const seen = new Set();
  const norm = (p) => sameCase(String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''));
  for (const v of visuals || []) {
    if (!v?.path) continue;
    out.push({ path: v.path, caption: v.caption || '', before: v.before || '', label: v.label || '', ...(v.option ? { option: String(v.option) } : {}), ...(v.baseline ? { baseline: true } : {}) });
    seen.add(norm(v.path)); if (v.before) seen.add(norm(v.before));
  }
  for (const c of changes || []) {
    if (c.action === 'deleted' || !IMAGE_EXT.test(c.path) || seen.has(norm(c.path))) continue;
    out.push({ path: c.path, caption: c.note || '', before: '', label: '' });
    seen.add(norm(c.path));
  }
  return out;
}

// ---- freezing -----------------------------------------------------------------------------
export function handinDir(dataDir, reviewId) { return path.join(dataDir, 'handins', reviewId); }

export function freezeHandin({ dataDir, review, sessionId, cwd }) {
  const dir = handinDir(dataDir, review.id);
  fs.mkdirSync(dir, { recursive: true });
  const files = buildFiles({ dataDir, sessionId, cwd, changes: review.changes });
  let n = 0;
  const index = readIndex(beforeDir(dataDir, sessionId));
  const copy = (p) => {
    if (!p) return '';
    try {
      const abs = resolveHandinPath(cwd, p, index);
      if (!IMAGE_EXT.test(abs) || fs.statSync(abs).size > 25 * 1024 * 1024) return '';
      const name = `img-${++n}${path.extname(abs).toLowerCase()}`;
      fs.copyFileSync(abs, path.join(dir, name));
      return name;
    } catch { return ''; }
  };
  const visuals = collectVisuals(review.visuals, review.changes).map((v) => ({ ...v, file: copy(v.path), beforeFile: copy(v.before) }));
  const data = { at: Date.now(), cwd, files, visuals };
  fs.writeFileSync(path.join(dir, 'handin.json'), JSON.stringify(data));
  return data;
}

export function readHandin({ dataDir, review, cwd }) {
  try { return { ...JSON.parse(fs.readFileSync(path.join(handinDir(dataDir, review.id), 'handin.json'), 'utf8')), frozen: true }; } catch {}
  const files = buildFiles({ dataDir, sessionId: review.sessionId, cwd, changes: review.changes });
  const visuals = collectVisuals(review.visuals, review.changes);
  return { at: Date.now(), cwd, files, visuals, frozen: false };
}

export function handinAsset(dataDir, reviewId, name) {
  if (!/^[\w-]+$/.test(reviewId) || !/^img-\d+\.(png|jpe?g|gif|webp|svg)$/i.test(name)) return null;
  const file = path.join(handinDir(dataDir, reviewId), name);
  return fs.existsSync(file) ? file : null;
}
