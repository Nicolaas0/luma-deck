// Updating Luma itself from its GitHub releases, for a copy from Git and for one from the zip.
// Everything slow or likely to fail happens beside the running Luma, in <folder>/data/update/next: the new files, their npm
// packages when those changed, and a test start on an empty data folder. Only then is the page's button "Restart to update".
// The swap needs Luma closed (Windows locks the electron.exe that runs), so launcher/apply-update.cjs does it: it puts the
// files in place, opens Luma again, and goes back to the old version when the new one does not answer.
// The user's data/ is never part of it. A working copy (another branch, no `origin`, edited files) is left alone.
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const REPO = 'Nicolaas0/luma-deck';
const API = process.env.LUMA_UPDATE_API || `https://api.github.com/repos/${REPO}`; // the env ones are for tools/update-check.cjs
const ORIGIN = process.env.LUMA_UPDATE_ORIGIN || '';
const EVERY = 6 * 3600e3;
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
export const UPDATE_EXIT = 76; // the desktop app closes itself on this exit code (electron/main.cjs)

export function newer(a, b) {
  const x = a.replace(/^v/, '').split('.').map(Number), y = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
// The lock file also carries Luma's own version, which changes every release: only the packages count.
function packagesOf(dir) {
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  delete lock.version;
  if (lock.packages?.['']) delete lock.packages[''].version;
  return JSON.stringify(lock);
}
const versionOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
const rm = (p) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const freePort = () => new Promise((ok, no) => { const s = net.createServer().on('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

function run(cmd, args, { cwd, timeout = 60000, env, shell } = {}) {
  return new Promise((resolve, reject) => {
    const clean = { ...process.env, ...env };
    for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_ENV', 'INIT_CWD', 'LUMA_CWD', 'LUMA_SUPERVISED', 'LUMA_RESTARTED']) delete clean[k];
    const child = spawn(cmd, args, { cwd, env: clean, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; stopTree(child); }, timeout);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error(`${cmd} is not installed`) : e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(out.trim());
      reject(new Error(late ? `${path.basename(cmd)} took too long` : `${path.basename(cmd)} ${args[0]} failed: ${(err || out).trim().split('\n').slice(-3).join(' ').slice(0, 300)}`));
    });
  });
}
function stopTree(child) {
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill();
}

export class Updater extends EventEmitter {
  constructor(root, { port, log = console.log } = {}) {
    super();
    Object.assign(this, { root, port, log, dir: path.join(root, 'data', 'update') });
    this.next = path.join(this.dir, 'next');
    // phase: idle | download | install | test | ready | restart
    this.state = { version: versionOf(root), latest: '', available: false, phase: 'idle', mode: '', reason: '', error: '', checkedAt: 0, last: null };
    // what the last update came to, for one message on the page
    try { this.state.last = JSON.parse(fs.readFileSync(path.join(this.dir, 'result.json'), 'utf8')); } catch {}
    // one that was made ready before Luma was closed is still good, unless the version here moved on
    try {
      const plan = JSON.parse(fs.readFileSync(path.join(this.dir, 'ready.json'), 'utf8'));
      if (plan.from === this.state.version && newer(plan.to, plan.from) && versionOf(this.next) === plan.to) { this.plan = plan; Object.assign(this.state, { latest: plan.to, available: true, phase: 'ready' }); }
    } catch {}
  }
  public() { return { ...this.state, url: this.state.latest ? `https://github.com/${REPO}/releases/tag/v${this.state.latest}` : '' }; }
  set(patch) { Object.assign(this.state, patch); this.emit('change', this.public()); }
  git(args, opt) { return run('git', args, { cwd: this.root, env: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, ...opt }); }

  start() {
    if (process.env.LUMA_NO_UPDATE) return;
    const look = () => this.check().catch((e) => this.log(`update check: ${e.message}`));
    setTimeout(look, 15000).unref();
    setInterval(look, EVERY).unref();
  }

  // How this copy can be updated: 'git', 'zip', or '' with the reason.
  async kind() {
    if (!fs.existsSync(path.join(this.root, '.git'))) return { mode: 'zip', reason: '' };
    const no = (reason) => ({ mode: '', reason });
    let origin, branch, dirty;
    try { origin = await this.git(['remote', 'get-url', 'origin']); } catch { return no('This is a working copy: it has no Git remote called origin.'); }
    const known = ORIGIN ? origin === ORIGIN : new RegExp(`github\\.com[/:]${REPO}(\\.git)?/?$`, 'i').test(origin);
    if (!known) return no('This copy comes from another repository.');
    branch = await this.git(['branch', '--show-current']);
    if (branch !== 'main') return no(`This copy is on the branch ${branch || '(none)'}, not main.`);
    dirty = await this.git(['status', '--porcelain', '--untracked-files=no']);
    if (dirty) return no('Files of Luma were edited in this copy.');
    return { mode: 'git', reason: '' };
  }

  async release() { // zip: the latest release and its zip
    const r = await fetch(`${API}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'luma-updater' }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) throw new Error('No public release was found.');
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    const { tag_name: tag, assets = [] } = await r.json();
    return { tag, asset: assets.find((a) => a.name === `luma-deck-${String(tag).slice(1)}.zip`) };
  }

  async check() {
    if (this.state.phase !== 'idle') return this.public();
    const { mode, reason } = await this.kind();
    if (!mode) { this.set({ mode, reason, available: false, latest: '', error: '', checkedAt: Date.now() }); return this.public(); }
    let tag = '';
    if (mode === 'zip') tag = (await this.release()).tag;
    else {
      for (const line of (await this.git(['ls-remote', '--tags', '--refs', 'origin', 'v*'], { timeout: 30000 })).split('\n')) {
        const t = line.split('refs/tags/')[1]?.trim();
        if (t && TAG.test(t) && (!tag || newer(t, tag))) tag = t;
      }
    }
    if (this.state.phase !== 'idle') return this.public(); // Update was clicked meanwhile
    const good = TAG.test(tag || '');
    this.set({ mode, reason: '', latest: good ? tag.slice(1) : '', available: good && newer(tag, this.state.version), error: '', checkedAt: Date.now() });
    return this.public();
  }

  // Brings the new version in beside this one. Resolves when it is ready to be swapped in, or with state.error.
  async prepare() {
    if (this.state.phase !== 'idle') return this.public();
    if (!this.state.available) throw new Error('Luma is up to date.');
    this.set({ phase: 'download', error: '' });
    try {
      const { mode, reason } = await this.kind();
      if (!mode) throw new Error(reason);
      const node = await this.node();
      await rm(this.next); await rm(path.join(this.dir, 'ready.json'));
      fs.mkdirSync(this.next, { recursive: true });
      const tag = `v${this.state.latest}`;
      if (mode === 'git') await this.fromGit(tag); else await this.fromZip(tag);
      if (versionOf(this.next) !== this.state.latest) throw new Error(`The files of ${tag} say they are version ${versionOf(this.next)}.`);

      const deps = packagesOf(this.next) !== packagesOf(this.root);
      if (deps) {
        this.set({ phase: 'install' });
        await run('npm.cmd ci --include=dev --no-audit --no-fund', [], { cwd: this.next, shell: true, timeout: 20 * 60e3 });
        await run(node, ['-e', 'require("electron")'], { cwd: this.next, timeout: 10 * 60e3 }); // electron.exe comes on the first use, not with npm ci
      }
      this.set({ phase: 'test' });
      await this.tryOut(node);
      this.plan = { root: this.root, dir: this.dir, mode, tag, deps, node, from: this.state.version, to: this.state.latest };
      fs.writeFileSync(path.join(this.dir, 'ready.json'), JSON.stringify(this.plan));
      this.set({ phase: 'ready' });
    } catch (e) {
      this.log(`update to ${this.state.latest}: ${e.message}`);
      await rm(this.next).catch(() => {});
      this.set({ phase: 'idle', error: String(e.message || e) });
    }
    return this.public();
  }

  // The swap runs while Luma is closed, so it cannot run on the Electron it replaces: it needs the installed Node.
  async node() {
    const file = (await run('where.exe', ['node.exe']).catch(() => '')).split(/\r?\n/)[0];
    if (!file) throw new Error('Node.js was not found. Install it from nodejs.org, then try again.');
    const [major, minor] = (await run(file, ['-p', 'process.versions.node'])).split('.').map(Number);
    if (major < 22 || (major === 22 && minor < 12)) throw new Error(`Node.js ${major}.${minor} is too old. Install 22.12 or newer from nodejs.org.`);
    return file;
  }
  async fromGit(tag) {
    await this.git(['fetch', '--no-tags', 'origin', `+refs/tags/${tag}:refs/tags/${tag}`], { timeout: 5 * 60e3 });
    await this.git(['merge-base', '--is-ancestor', 'HEAD', tag]).catch(() => { throw new Error(`This copy has commits that ${tag} does not have.`); });
    const tar = path.join(this.dir, 'next.tar');
    await this.git(['archive', '--format=tar', '-o', tar, tag]);
    await this.unpack(tar, 0);
  }
  async fromZip(tag) {
    const { tag: now, asset } = await this.release();
    if (now !== tag || !asset) throw new Error(`The release ${tag} has no zip.`);
    const want = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '')?.[1];
    if (!want) throw new Error('GitHub gave no checksum for the zip, so it cannot be checked.');
    const r = await fetch(asset.browser_download_url, { headers: { 'user-agent': 'luma-updater' }, signal: AbortSignal.timeout(10 * 60e3) });
    if (!r.ok) throw new Error(`The download failed (${r.status}).`);
    const bytes = Buffer.from(await r.arrayBuffer());
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== want.toLowerCase()) throw new Error('The download is damaged: its checksum does not match.');
    const zip = path.join(this.dir, 'next.zip');
    fs.writeFileSync(zip, bytes);
    await this.unpack(zip, 1); // the zip holds one folder, luma-deck/
  }
  async unpack(file, strip) { // Windows' own tar reads zip as well; the one of Git Bash, earlier on PATH, does not
    await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', this.next, `--strip-components=${strip}`], { timeout: 120000 });
    await rm(file);
  }

  // Does the new version start at all? On an empty data folder and a free port, so nothing of the user is touched.
  // Without packages of its own it finds ours: next/ sits inside this folder, and Node looks upwards.
  async tryOut(node) {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'luma-update-')), port = await freePort();
    const env = { ...process.env, PORT: String(port), AGENT_CONSOLE_DATA: data, LUMA_NO_UPDATE: '1' };
    for (const k of ['ELECTRON_RUN_AS_NODE', 'INIT_CWD', 'LUMA_CWD', 'LUMA_SUPERVISED', 'LUMA_RESTARTED']) delete env[k];
    let said = '', gone = false;
    const child = spawn(node, [path.join(this.next, 'server', 'index.js')], { cwd: this.next, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const hear = (d) => { said = (said + d).slice(-2000); };
    child.stdout.on('data', hear); child.stderr.on('data', hear);
    const exited = new Promise((r) => { child.on('exit', () => { gone = true; r(); }); child.on('error', () => { gone = true; r(); }); });
    try {
      for (const until = Date.now() + 60000; ;) {
        if (gone) { // the line with the error itself, not the trace under it
          const lines = said.trim().split(/\r?\n/);
          throw new Error(`The new version does not start: ${(lines.find((l) => /^\w*Error\b/.test(l)) || lines.at(-1)).slice(0, 300)}`);
        }
        if (await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) break;
        if (Date.now() > until) throw new Error('The new version did not answer within a minute.');
        await new Promise((r) => setTimeout(r, 300));
      }
      await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: 'POST' }).then((r) => r.text()).catch(() => {});
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    } finally {
      if (!gone) { stopTree(child); await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]); }
      await rm(data).catch(() => {});
    }
  }

  // Starts the swap on its own; the caller then ends this Luma. app: the desktop app started this server.
  // waitPid: the process that has to be gone before the files can move.
  async apply({ app = false, waitPid = 0, dataDir } = {}) {
    if (this.state.phase !== 'ready') throw new Error('There is no update ready.');
    const { mode, reason } = await this.kind(); // files may have been edited since
    if (mode !== this.plan.mode) throw new Error(reason || 'This copy changed since the update was made ready.');
    const script = path.join(this.dir, 'apply-update.cjs'), job = path.join(this.dir, 'job.json');
    fs.copyFileSync(path.join(this.root, 'launcher', 'apply-update.cjs'), script); // the one in launcher/ is replaced while it runs
    fs.writeFileSync(job, JSON.stringify({ ...this.plan, root: this.root, dir: this.dir, app, waitPid, port: this.port, dataDir }));
    const env = { ...process.env };
    for (const k of ['ELECTRON_RUN_AS_NODE', 'INIT_CWD', 'LUMA_CWD', 'LUMA_SUPERVISED', 'LUMA_RESTARTED']) delete env[k];
    const out = fs.openSync(path.join(this.dir, 'update.log'), 'a');
    const child = spawn(this.plan.node, [script, job], { cwd: os.tmpdir(), env, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
    fs.closeSync(out);
    await new Promise((ok, no) => { child.once('spawn', ok); child.once('error', no); });
    child.unref();
    this.set({ phase: 'restart' });
    return this.public();
  }
}
