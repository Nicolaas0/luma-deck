// Folder card: a short plain-text picture of a folder on this computer, sent with a @folder-N reference
// so the agent knows what it is looking at before it opens anything: name and path, git branch and
// origin, the tree two levels deep, and the head of README.md and CLAUDE.md. Built at send time,
// read with fs only (no child process). Never throws.
import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'out', 'coverage', '__pycache__', '.venv', 'venv', '.cache', '.turbo']);
const SKIP_PREFIX = 'sebelum-';   // this machine's backup folders
const MAX_ENTRIES = 40;           // per folder in the tree
const HEAD_LINES = 40;            // of README.md and CLAUDE.md
const MAX_CARD = 12_000;          // characters of the whole card

export function isFolder(target) {
  try { return fs.statSync(String(target)).isDirectory(); } catch { return false; }
}

const skipped = (name) => SKIP.has(name) || name.startsWith(SKIP_PREFIX);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.name < b.name ? -1 : 1);

function readDir(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
}

function gitLine(dir) {
  const dotGit = path.join(dir, '.git');
  let st;
  try { st = fs.statSync(dotGit); } catch { return 'git: no git'; }
  if (!st.isDirectory()) return 'git: worktree';
  let branch = 'unknown';
  try {
    const head = fs.readFileSync(path.join(dotGit, 'HEAD'), 'utf8').trim();
    const m = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    branch = m ? m[1] : `detached at ${head.slice(0, 7)}`;
  } catch {}
  let origin = '';
  try {
    const config = fs.readFileSync(path.join(dotGit, 'config'), 'utf8');
    let inOrigin = false;
    for (const line of config.split(/\r?\n/)) {
      const sec = line.match(/^\s*\[(.+)\]\s*$/);
      if (sec) { inOrigin = /^remote\s+"origin"$/.test(sec[1].trim()); continue; }
      const url = inOrigin && line.match(/^\s*url\s*=\s*(.+?)\s*$/);
      if (url) { origin = url[1]; break; }
    }
  } catch {}
  return `git: branch ${branch}${origin ? `, origin ${origin}` : ', no origin remote'}`;
}

// Entries of one folder, folders first then files, each sorted; skipped names go into `skips`.
function listLevel(dir, skips) {
  const entries = readDir(dir);
  if (!entries) return null;
  const kept = [];
  for (const e of entries) {
    if (e.isDirectory() && skipped(e.name)) { skips.push(e.name); continue; }
    kept.push(e);
  }
  const dirs = kept.filter((e) => e.isDirectory()).sort(byName);
  const files = kept.filter((e) => !e.isDirectory()).sort(byName);
  return [...dirs, ...files];
}

function treeLines(dir, skips) {
  const out = [];
  const top = listLevel(dir, skips);
  if (!top) return ['  (cannot read this folder)'];
  if (!top.length) return ['  (empty)'];
  for (const e of top.slice(0, MAX_ENTRIES)) {
    if (!e.isDirectory()) { out.push(`  ${e.name}`); continue; }
    out.push(`  ${e.name}/`);
    const inner = listLevel(path.join(dir, e.name), skips);
    if (!inner) { out.push('    (cannot read)'); continue; }
    for (const c of inner.slice(0, MAX_ENTRIES)) out.push(`    ${c.name}${c.isDirectory() ? '/' : ''}`);
    if (inner.length > MAX_ENTRIES) out.push(`    +${inner.length - MAX_ENTRIES} more`);
  }
  if (top.length > MAX_ENTRIES) out.push(`  +${top.length - MAX_ENTRIES} more`);
  return out;
}

// "skipped: node_modules, .git, sebelum-* (12)": fixed names once each, backup folders counted.
function skippedLine(skips) {
  if (!skips.length) return null;
  const names = [...new Set(skips.filter((n) => !n.startsWith(SKIP_PREFIX)))];
  const backups = skips.filter((n) => n.startsWith(SKIP_PREFIX)).length;
  if (backups) names.push(`${SKIP_PREFIX}* (${backups})`);
  return `skipped: ${names.join(', ')}`;
}

function headOf(dir, entries, wanted) {
  const e = entries.find((x) => !x.isDirectory() && x.name.toLowerCase() === wanted);
  if (!e) return null;
  try {
    const lines = fs.readFileSync(path.join(dir, e.name), 'utf8').replace(/\s+$/, '').split(/\r?\n/);
    const head = lines.slice(0, HEAD_LINES).join('\n');
    return `${e.name} (first ${Math.min(HEAD_LINES, lines.length)} of ${lines.length} lines):\n${head}`;
  } catch { return null; }
}

// One line about a folder, for knowledge items and project files: they ride along in every first message, where the
// whole card (tree and README head) cost thousands of tokens each time. "git: branch main, no origin remote; 8 folders,
// 12 files at the top; README.md, CLAUDE.md". Never throws.
export function folderLine(target) {
  const dir = String(target || '');
  try {
    let st;
    try { st = fs.statSync(dir); } catch { return 'not found when this session started'; }
    if (!st.isDirectory()) return 'not a folder (it is a file)';
    const top = listLevel(dir, []);
    if (!top) return 'cannot read this folder';
    const nd = top.filter((e) => e.isDirectory()).length, nf = top.length - nd;
    const docs = top.filter((e) => !e.isDirectory() && ['readme.md', 'claude.md'].includes(e.name.toLowerCase())).map((e) => e.name);
    return `${gitLine(dir)}; ${nd} folder${nd === 1 ? '' : 's'}, ${nf} file${nf === 1 ? '' : 's'} at the top${docs.length ? `; ${docs.join(', ')}` : ''}`;
  } catch (e) {
    return `cannot read (${e.message})`;
  }
}

export function folderCard(target) {
  const dir = String(target || '');
  try {
    let st;
    try { st = fs.statSync(dir); } catch { return `${dir}: not found`; }
    if (!st.isDirectory()) return `${dir}: not a folder (it is a file)`;
    const parts = [`Folder: ${path.basename(dir) || dir}`, `Path: ${dir}`, gitLine(dir), '', 'Tree (two levels, folders first):'];
    const skips = [];
    parts.push(...treeLines(dir, skips));
    const skipLine = skippedLine(skips);
    if (skipLine) parts.push(skipLine);
    const entries = readDir(dir) || [];
    for (const name of ['readme.md', 'claude.md']) {
      const head = headOf(dir, entries, name);
      if (head) parts.push('', head);
    }
    const card = parts.join('\n');
    return card.length > MAX_CARD ? card.slice(0, MAX_CARD - 8) + '...(cut)' : card;
  } catch (e) {
    return `${dir}: cannot read (${e.message})`;
  }
}
