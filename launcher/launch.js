// Browser fallback for the desktop app (electron/): starts the server hidden in the background if it
// is not running yet, then opens http://localhost:4310 as an Edge app window (else Chrome, else the
// default browser), with the normal Windows title bar.
//   npm run web    start if needed, open the window
//   npm run stop   stop a server running in the background (running sessions are stopped)
// The server keeps running when the window is closed. Server output goes to data/server.log.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 4310;
const URL = `http://localhost:${PORT}/`;
const DATA_DIR = process.env.AGENT_CONSOLE_DATA || path.join(ROOT, 'data');
const LOG = path.join(DATA_DIR, 'server.log');

async function deckIsUp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/state`, { signal: AbortSignal.timeout(1500) });
    return r.ok && 'settings' in (await r.json());
  } catch { return false; }
}

function startServer() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const out = fs.openSync(LOG, 'a');
  fs.writeSync(out, `\n---- ${new Date().toISOString()} started by the launcher\n`);
  const env = { ...process.env };
  delete env.INIT_CWD; delete env.LUMA_CWD; // started from the shortcut: keep the last folder used
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { cwd: ROOT, env, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
  child.unref();
  return child;
}

function browser() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'];
  for (const r of rel) for (const base of pf) { const p = path.join(base, r); if (fs.existsSync(p)) return p; }
  return null;
}

function openWindow() {
  const exe = browser();
  const [cmd, args] = exe ? [exe, [`--app=${URL}`]] : ['cmd.exe', ['/c', 'start', '', URL]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: !exe }).unref();
}

function fail(msg) {
  fs.appendFileSync(LOG, `launcher: ${msg}\n`);
  // No console to print to: show the log so the reason is visible.
  spawn('notepad.exe', [LOG], { detached: true, stdio: 'ignore' }).unref();
  process.exit(1);
}

// No process.exit() after a fetch: on Windows it can trip a libuv assertion while the socket closes.
async function stop() {
  if (!(await deckIsUp())) return console.log('Luma is not running.');
  await fetch(`http://127.0.0.1:${PORT}/api/shutdown`, { method: 'POST' }).then((r) => r.text()).catch(() => {});
  console.log('Luma stopped.');
}

async function open() {
  if (await deckIsUp()) return openWindow();
  const child = startServer();
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  const until = Date.now() + 30000;
  while (!(await deckIsUp())) {
    if (exited !== null) fail(`the server stopped while starting (exit code ${exited}). See the lines above.`);
    if (Date.now() > until) fail(`the server did not answer on port ${PORT} within 30 seconds.`);
    await new Promise((r) => setTimeout(r, 300));
  }
  openWindow();
}

await (process.argv.includes('--stop') ? stop() : open());
