// The swap of an update, while Luma is closed. server/updater.js copies this file to data/update/ and starts it there with the
// installed Node; it uses nothing of Luma's own code, because that code is what it replaces.
//   node apply-update.cjs <job.json>
// Order: wait until Luma is gone, move the new files (and packages) in, open Luma, wait until it answers as the new version.
// Anything that fails puts the old files back and opens the old version. What came of it is in result.json, the steps in update.log.
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { root, dir } = job, next = path.join(dir, 'next'), old = path.join(dir, 'old');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`${new Date().toISOString()} ${m}`);
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { log(`left behind: ${p} (${e.code})`); } };

const ask = (p, opt) => fetch(`http://127.0.0.1:${job.port}${p}`, { signal: AbortSignal.timeout(2000), ...opt });
const up = () => ask('/api/state').then((r) => r.ok, () => false);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

async function waitClosed(pid) {
  for (const until = Date.now() + 60000; ; await sleep(300)) {
    if (!(pid && alive(pid)) && !(await up())) return;
    if (Date.now() > until) throw new Error('Luma did not close within a minute.');
  }
}
// Windows lets go of a closed program's files a moment later, and a virus scanner may hold them a little longer.
async function patiently(what, act) {
  for (const until = Date.now() + 40000; ; await sleep(500)) {
    try { return act(); } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code) || Date.now() > until) throw new Error(`${what} could not be replaced (${e.code || e.message}). Close other programs that use the Luma folder.`);
    }
  }
}
function git(...args) {
  const r = spawnSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${String(r.stderr || r.error || '').trim().slice(0, 300)}`);
  return r.stdout.trim();
}
function listFiles(from, rel = '') {
  return fs.readdirSync(path.join(from, rel), { withFileTypes: true }).flatMap((e) => {
    const f = path.join(rel, e.name);
    if (!rel && /^(data|node_modules|\.git)$/i.test(e.name)) return []; // never the user's data
    return e.isDirectory() ? listFiles(from, f) : [f];
  });
}

const undo = []; // steps back, last one first
async function swap() {
  rm(old); fs.mkdirSync(old, { recursive: true });
  if (job.deps) {
    const mods = path.join(root, 'node_modules'), kept = path.join(old, 'node_modules'), fresh = path.join(next, 'node_modules');
    await patiently('node_modules', () => fs.renameSync(mods, kept));
    undo.push(() => patiently('node_modules', () => fs.renameSync(kept, mods)));
    await patiently('node_modules', () => fs.renameSync(fresh, mods));
    undo.push(() => patiently('node_modules', () => fs.renameSync(mods, fresh)));
  }
  if (job.mode === 'git') {
    const was = git('rev-parse', 'HEAD');
    undo.push(() => git('reset', '--keep', was));
    git('merge', '--ff-only', job.tag);
    return;
  }
  // A file the new version no longer has stays; nothing loads it.
  for (const f of listFiles(next)) {
    const to = path.join(root, f), kept = path.join(old, f), had = fs.existsSync(to);
    if (had) { fs.mkdirSync(path.dirname(kept), { recursive: true }); fs.copyFileSync(to, kept); }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    undo.push(() => (had ? patiently(f, () => fs.copyFileSync(kept, to)) : fs.rmSync(to, { force: true })));
    await patiently(f, () => fs.copyFileSync(path.join(next, f), to));
  }
}

function open() {
  const env = { ...process.env };
  let cmd = job.node, args = [path.join(root, 'server', 'index.js')], stdio = 'ignore';
  if (job.app) {
    const dist = path.join(root, 'node_modules', 'electron');
    cmd = path.join(dist, 'dist', fs.readFileSync(path.join(dist, 'path.txt'), 'utf8').trim()); args = [root];
  } else {
    env.LUMA_RESTARTED = '1'; // keep the last folder used
    const out = fs.openSync(path.join(job.dataDir, 'server.log'), 'a');
    stdio = ['ignore', out, out];
  }
  const child = spawn(cmd, args, { cwd: root, env, detached: true, stdio, windowsHide: !job.app });
  child.on('error', (e) => log(`could not open Luma: ${e.message}`));
  child.unref();
  return child;
}
async function answersAs(version, child) {
  for (const until = Date.now() + 60000; Date.now() < until && child.exitCode === null; await sleep(400)) {
    const v = await ask('/api/update').then((r) => r.json(), () => null);
    if (v?.version === version) return true;
  }
  return false;
}
const result = (r) => fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...r, from: job.from, to: job.to, at: Date.now() }));

(async () => {
  log(`${job.from} -> ${job.to} (${job.mode}${job.deps ? ', with packages' : ''})`);
  let child = null;
  try {
    await waitClosed(job.waitPid);
    await swap();
    result({ ok: true }); // before it opens: the new version reads it at start
    child = open();
    if (!(await answersAs(job.to, child))) throw new Error('The new version did not open.');
    log('done');
  } catch (e) {
    log(`FAILED: ${e.message}`);
    try {
      if (child) { // by its own process id, with the server it started
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        await waitClosed(child.pid);
      }
      while (undo.length) await undo.pop()();
      log(`back on ${job.from}`);
      result({ ok: false, error: e.message });
    } catch (e2) { log(`could not go back: ${e2.message}`); result({ ok: false, error: `${e.message} Going back failed too: ${e2.message}` }); }
    if (!(await up())) open();
  }
  for (const f of ['next', 'old', 'ready.json', 'job.json']) rm(path.join(dir, f));
})();
