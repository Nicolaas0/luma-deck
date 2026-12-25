// Dev (reports/fitur-dev-di-projects.md, stages 1 and 2, approved 18 Dec 2026): the Dev node of a project.
//
// 1. Git, read only: the branch and its upstream, ahead/behind as of the last fetch, the changed files, the last commits and
//    the branches. Fixed git commands through execFile (no shell, no typed text), GIT_OPTIONAL_LOCKS=0 so a status never
//    takes index.lock from a session that is committing, GIT_TERMINAL_PROMPT=0 so nothing waits for a password.
// 2. One dev server per project: `npm run <script>`, the script picked from the folder's package.json. Its output is kept
//    (last LOG_MAX lines, ANSI codes taken out), the first local address it prints becomes its link. Stop ends the whole
//    process tree by its pid (taskkill /t on Windows, the process group elsewhere), never by a process name. The deck's
//    shutdown and restart stop them all, so none is left holding its port.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

const GIT_TIMEOUT = 8000;
const MAX_FILES = 200;     // changed files sent to the page; the total is counted apart
const MAX_COMMITS = 20;
const MAX_BRANCHES = 40;
const LOG_MAX = 500;       // lines of dev server output kept per project
const LINE_MAX = 2000;     // characters per line
const SCRIPT_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,59}$/;
const US = '\x1f';
const isWin = process.platform === 'win32';

// ---- git -------------------------------------------------------------------------------------------------------
function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', ['-c', 'core.quotepath=off', '-c', 'color.ui=false', ...args], {
      cwd, timeout: GIT_TIMEOUT, windowsHide: true, maxBuffer: 8 << 20, encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: err ? (err.code === 'ENOENT' ? 'ENOENT' : String(stderr || err.message).trim()) : '' }));
  });
}

// "## main...origin/main [ahead 1, behind 2]", "## No commits yet on main", "## HEAD (no branch)".
export function parseBranchLine(line) {
  const out = { branch: '', upstream: '', ahead: 0, behind: 0, detached: false, unborn: false, gone: false };
  let t = String(line || '').replace(/^##\s*/, '');
  const m0 = t.match(/^(?:No commits yet on|Initial commit on)\s+(.+)$/);
  if (m0) { out.branch = m0[1]; out.unborn = true; return out; }
  if (/^HEAD \(no branch\)/.test(t)) { out.detached = true; return out; }
  const track = t.match(/\s\[(.+)\]$/);
  if (track) {
    t = t.slice(0, track.index);
    const a = track[1].match(/ahead (\d+)/), b = track[1].match(/behind (\d+)/);
    out.ahead = a ? Number(a[1]) : 0; out.behind = b ? Number(b[1]) : 0; out.gone = /gone/.test(track[1]);
  }
  const dots = t.indexOf('...');
  out.branch = dots >= 0 ? t.slice(0, dots) : t;
  out.upstream = dots >= 0 ? t.slice(dots + 3) : '';
  return out;
}

// `git status --porcelain=v1 -b -z`: the branch line, then "XY path" entries; a rename or copy carries its old path next.
export function parseStatus(raw) {
  const parts = String(raw || '').split('\0');
  let head = parseBranchLine('');
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.startsWith('## ')) { head = parseBranchLine(p); continue; }
    const x = p[0], y = p[1], file = p.slice(3);
    const f = { x, y, path: file };
    if (x === 'R' || x === 'C') f.from = parts[++i] || '';
    files.push(f);
  }
  return { head, files };
}

// What a file row says: the one word the page shows, and whether it is staged.
export function fileKind(f) {
  const xy = f.x + f.y;
  if (xy === '??') return 'new';
  if (xy === '!!') return 'ignored';
  if (/U/.test(xy) || xy === 'AA' || xy === 'DD') return 'conflict';
  const c = f.x !== ' ' ? f.x : f.y;
  return { M: 'changed', T: 'changed', A: 'added', D: 'deleted', R: 'renamed', C: 'copied' }[c] || 'changed';
}

function fetchedAt(cwd) {
  try {
    const dotGit = path.join(cwd, '.git');
    let dir = dotGit;
    if (fs.statSync(dotGit).isFile()) { // a worktree: "gitdir: <path>"
      const m = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/m);
      if (m) dir = path.resolve(cwd, m[1].trim());
    }
    return fs.statSync(path.join(dir, 'FETCH_HEAD')).mtimeMs;
  } catch { return 0; }
}

// The whole read-only picture of a folder. Never throws: a folder that is not a repo, or no git, comes back as such.
export async function gitInfo(cwd) {
  const at = Date.now();
  if (!cwd) return { at, repo: false, reason: 'no-folder' };
  try { if (!fs.statSync(cwd).isDirectory()) return { at, repo: false, reason: 'missing' }; } catch { return { at, repo: false, reason: 'missing' }; }
  const top = await git(cwd, ['rev-parse', '--show-toplevel']);
  if (top.err === 'ENOENT') return { at, repo: false, reason: 'no-git' };
  if (!top.ok) return { at, repo: false, reason: 'not-repo' };
  const [st, log, heads, remotes] = await Promise.all([
    git(cwd, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=normal']),
    git(cwd, ['log', `-n${MAX_COMMITS}`, `--format=%h${US}%an${US}%at${US}%s${US}%D`]),
    git(cwd, ['for-each-ref', '--sort=-committerdate', `--count=${MAX_BRANCHES}`, `--format=%(refname:short)${US}%(upstream:short)${US}%(upstream:track)${US}%(committerdate:unix)${US}%(subject)${US}%(HEAD)`, 'refs/heads']),
    git(cwd, ['for-each-ref', '--sort=-committerdate', `--count=${MAX_BRANCHES}`, `--format=%(refname:short)${US}%(committerdate:unix)${US}%(symref)`, 'refs/remotes']),
  ]);
  if (!st.ok) return { at, repo: true, root: top.out.trim(), error: st.err || 'git status failed' };
  const { head, files } = parseStatus(st.out);
  const counts = { staged: 0, changed: 0, new: 0, conflict: 0 };
  const rows = files.map((f) => {
    const kind = fileKind(f);
    if (kind === 'new') counts.new++;
    else if (kind === 'conflict') counts.conflict++;
    else { if (f.x !== ' ') counts.staged++; if (f.y !== ' ') counts.changed++; }
    return { path: f.path, from: f.from || '', kind, staged: f.x !== ' ' && f.x !== '?' && f.x !== '!' };
  });
  const commits = log.ok ? log.out.split('\n').filter(Boolean).map((l) => {
    const [hash, author, time, subject, refs] = l.split(US);
    return { hash, author, at: Number(time) * 1000 || 0, subject: subject || '', refs: (refs || '').split(',').map((r) => r.trim()).filter(Boolean) };
  }) : [];
  const branches = heads.ok ? heads.out.split('\n').filter(Boolean).map((l) => {
    const [name, upstream, track, time, subject, mark] = l.split(US);
    const a = (track || '').match(/ahead (\d+)/), b = (track || '').match(/behind (\d+)/);
    return { name, upstream: upstream || '', ahead: a ? Number(a[1]) : 0, behind: b ? Number(b[1]) : 0, gone: /gone/.test(track || ''), at: Number(time) * 1000 || 0, subject: subject || '', current: mark === '*' };
  }) : [];
  const remote = remotes.ok ? remotes.out.split('\n').filter(Boolean).map((l) => {
    const [name, time, symref] = l.split(US);
    return { name, at: Number(time) * 1000 || 0, alias: !!symref };
  }).filter((r) => !r.alias && !/\/HEAD$/.test(r.name)) : [];
  return {
    at, repo: true, root: top.out.trim(), ...head, fetchedAt: fetchedAt(top.out.trim()),
    counts, total: rows.length, files: rows.slice(0, MAX_FILES), commits, branches, remotes: remote,
  };
}

// ---- package.json scripts --------------------------------------------------------------------------------------
export function readScripts(cwd) {
  if (!cwd) return { scripts: [], pkg: false };
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    const s = pkg && typeof pkg.scripts === 'object' && pkg.scripts ? pkg.scripts : {};
    const scripts = Object.entries(s).filter(([k, v]) => SCRIPT_RE.test(k) && typeof v === 'string').map(([name, cmd]) => ({ name, cmd: cmd.slice(0, 300) }));
    return { scripts, pkg: true, name: String(pkg.name || '') };
  } catch (e) {
    return { scripts: [], pkg: false, error: e.code === 'ENOENT' ? '' : 'package.json cannot be read' };
  }
}
// The script Start offers first: dev, then start, then serve, then the first one there is.
export function defaultScript(scripts) {
  for (const n of ['dev', 'start', 'serve']) if (scripts.some((s) => s.name === n)) return n;
  return scripts[0]?.name || '';
}

// ---- output lines ------------------------------------------------------------------------------------------------
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
export const stripAnsi = (s) => String(s).replace(ANSI, '');
// The first local address a dev server prints ("Local: http://localhost:5173/"); 0.0.0.0 and [::] open as localhost.
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?:\/[^\s'"<>)]*)?/i;
export function findUrl(line) {
  const m = String(line).match(URL_RE);
  return m ? m[0].replace(/0\.0\.0\.0|\[::1?\]/, 'localhost').replace(/[.,;]+$/, '') : '';
}

// ---- dev servers ---------------------------------------------------------------------------------------------------
export class DevServers extends EventEmitter {
  constructor() {
    super();
    this.byProject = new Map(); // projectId -> { child, script, cwd, status, startedAt, endedAt, code, url, seq, lines: [{n, t, s}], tail: {out, err} }
  }

  public(projectId) {
    const d = this.byProject.get(projectId);
    if (!d) return null;
    return { projectId, script: d.script, cwd: d.cwd, status: d.status, pid: d.child?.pid || 0, startedAt: d.startedAt, endedAt: d.endedAt, code: d.code, url: d.url, error: d.error || '', seq: d.seq };
  }
  list() {
    const out = {};
    for (const id of this.byProject.keys()) out[id] = this.public(id);
    return out;
  }
  log(projectId, after = 0) {
    const d = this.byProject.get(projectId);
    if (!d) return { seq: 0, lines: [] };
    const from = Number(after) || 0;
    return { seq: d.seq, lines: d.lines.filter((l) => l.n > from) };
  }
  running(projectId) { return this.byProject.get(projectId)?.status === 'running'; }

  start(projectId, cwd, script) {
    if (!cwd) throw new Error('This project has no working folder');
    if (this.running(projectId)) throw new Error('A dev server is already running for this project');
    if (this.byProject.get(projectId)?.child) throw new Error('The last dev server is still stopping; try again in a moment');
    const name = String(script || '');
    const { scripts, pkg } = readScripts(cwd);
    if (!pkg) throw new Error('There is no package.json in the working folder');
    if (!SCRIPT_RE.test(name) || !scripts.some((s) => s.name === name)) throw new Error(`package.json has no script "${name}"`);
    const d = { child: null, script: name, cwd, status: 'running', startedAt: Date.now(), endedAt: 0, code: null, url: '', error: '', seq: 0, lines: [], tail: { out: '', err: '' } };
    this.byProject.set(projectId, d);
    this.push(d, 'sys', `> npm run ${name}  (${cwd})`);
    let child;
    try {
      // npm is npm.cmd on Windows, which runs only through a shell; the script name is checked against package.json and SCRIPT_RE.
      child = spawn(`npm run ${name}`, {
        cwd, shell: true, windowsHide: true, detached: !isWin, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', BROWSER: 'none' },
      });
    } catch (e) {
      d.status = 'failed'; d.error = e.message; d.endedAt = Date.now();
      this.push(d, 'sys', `Could not start: ${e.message}`);
      this.emit('change', this.public(projectId));
      throw new Error(`Could not start npm: ${e.message}`);
    }
    d.child = child;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (s) => this.take(projectId, d, 'out', s));
    child.stderr.on('data', (s) => this.take(projectId, d, 'err', s));
    child.on('error', (e) => { d.error = e.message; this.push(d, 'sys', `Error: ${e.message}`); });
    child.on('close', (code, signal) => {
      for (const k of ['out', 'err']) if (d.tail[k]) { this.line(projectId, d, k, d.tail[k]); d.tail[k] = ''; }
      if (d.status === 'running') d.status = code === 0 ? 'exited' : 'failed';
      d.code = code; d.endedAt = Date.now(); d.child = null;
      this.push(d, 'sys', d.status === 'stopped' ? 'Stopped.' : `Ended${code != null ? ` with code ${code}` : signal ? ` (${signal})` : ''}.`);
      this.emit('change', this.public(projectId));
    });
    this.emit('change', this.public(projectId));
    return this.public(projectId);
  }

  take(projectId, d, k, chunk) {
    const text = d.tail[k] + chunk;
    const parts = text.split('\n');
    d.tail[k] = parts.pop();
    if (d.tail[k].length > LINE_MAX * 4) { parts.push(d.tail[k]); d.tail[k] = ''; }
    for (const p of parts) this.line(projectId, d, k, p);
  }
  line(projectId, d, k, raw) {
    // a progress line rewrites itself with \r: keep what it says last
    const s = stripAnsi(raw).split('\r').filter((x) => x.trim()).pop() || '';
    if (!s.trim()) return;
    this.push(d, k, s);
    if (!d.url) { const u = findUrl(s); if (u) { d.url = u; this.emit('change', this.public(projectId)); } }
  }
  push(d, t, s) {
    d.lines.push({ n: ++d.seq, t, s: s.length > LINE_MAX ? s.slice(0, LINE_MAX) + '…' : s });
    if (d.lines.length > LOG_MAX) d.lines.splice(0, d.lines.length - LOG_MAX);
  }

  // The whole tree by its pid. `sync` for the deck's own exit, where an async kill would not get to run.
  kill(d, { sync = false } = {}) {
    const pid = d.child?.pid;
    if (!pid) return;
    if (isWin) {
      const args = ['/pid', String(pid), '/t', '/f'];
      if (sync) spawnSync('taskkill', args, { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      else spawn('taskkill', args, { stdio: 'ignore', windowsHide: true }).on('error', () => { try { d.child?.kill(); } catch {} });
    } else {
      try { process.kill(-pid, 'SIGTERM'); } catch { try { d.child?.kill('SIGTERM'); } catch {} }
    }
  }
  stop(projectId) {
    const d = this.byProject.get(projectId);
    if (!d || d.status !== 'running') return this.public(projectId);
    d.status = 'stopped';
    this.kill(d);
    this.emit('change', this.public(projectId));
    return this.public(projectId);
  }
  // A stopped or ended server's log and state go; a running one stays.
  clear(projectId) {
    if (this.running(projectId) || this.byProject.get(projectId)?.child) throw new Error('Stop the dev server first');
    this.byProject.delete(projectId);
    this.emit('change', { projectId, status: 'none' });
    return { projectId, status: 'none' };
  }
  stopAll() {
    for (const d of this.byProject.values()) if (d.status === 'running') { d.status = 'stopped'; this.kill(d, { sync: true }); }
  }
}
