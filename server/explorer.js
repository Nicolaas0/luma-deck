// The Explorer panel behind the Folder button (ui/explorer.js): one folder's files and subfolders, and three
// actions on a path from this computer: open it (HTML in Chrome, the rest in its own app), open it in VS Code, or
// show it in Windows Explorer. Nothing here runs a program: types that would run (.exe, .bat, .js…) go to VS Code.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const HIDE = new Set(['.git', 'node_modules']);
const MAX_ENTRIES = 1000;

const cleanPath = (p) => {
  const s = String(p ?? '').trim();
  if (!s || /[\r\n\0]/.test(s) || !path.isAbsolute(s)) return null;
  return path.resolve(s);
};

// { path, parent, entries: [{ name, dir, size, mtime }], more } — folders first, then by name. parent is null at a drive root.
export async function listFolder(raw) {
  const dir = cleanPath(raw);
  if (!dir) throw new Error('Give an absolute folder path');
  let list;
  try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `Not found: ${dir}` : e.code === 'ENOTDIR' ? `Not a folder: ${dir}` : e.code === 'EPERM' || e.code === 'EACCES' ? `No access to ${dir}` : String(e.message || e));
  }
  const shown = list.filter((d) => !HIDE.has(d.name));
  const entries = await Promise.all(shown.slice(0, MAX_ENTRIES).map(async (d) => {
    const full = path.join(dir, d.name);
    let isDir = d.isDirectory(), size = null, mtime = null;
    try { const st = await fs.promises.stat(full); isDir = st.isDirectory(); size = isDir ? null : st.size; mtime = st.mtimeMs; } catch {}
    return { name: d.name, dir: isDir, size, mtime };
  }));
  entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? null : parent, entries, more: Math.max(0, shown.length - MAX_ENTRIES) };
}

// VS Code: Code.exe itself (the same way Explorer's "Open with Code" starts it), found where the installer puts it
// or next to the `code` command on PATH. Elsewhere the `code` command.
let codeExe;
function findCode() {
  if (codeExe !== undefined) return codeExe;
  codeExe = null;
  if (process.platform !== 'win32') return (codeExe = 'code');
  const env = process.env;
  const tries = [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Microsoft VS Code', 'Code.exe'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Microsoft VS Code', 'Code.exe'),
  ].filter(Boolean);
  try {
    const where = execFileSync('where.exe', ['code.cmd'], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).split(/\r?\n/).filter(Boolean);
    for (const w of where) tries.push(path.join(path.dirname(w), '..', 'Code.exe'));
  } catch {}
  codeExe = tries.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
  return codeExe;
}

function exists(p) { try { return fs.statSync(p); } catch { return null; } }

function detach(cmd, args) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // set when the deck runs inside Electron; Code.exe would start as plain Node with it
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, env });
  child.on('error', () => {});
  child.unref();
}

export function openInCode(raw) {
  const p = cleanPath(raw);
  if (!p) throw new Error('Give an absolute path');
  if (!exists(p)) throw new Error(`Not found: ${p}`);
  const exe = findCode();
  if (!exe) throw new Error('VS Code was not found on this computer');
  detach(exe, [p]);
  return { ok: true, path: p };
}

// Google Chrome, for "Open" on an HTML page. Elsewhere than Windows: the app name / command.
let chromeExe;
function findChrome() {
  if (chromeExe !== undefined) return chromeExe;
  chromeExe = null;
  if (process.platform !== 'win32') return chromeExe;
  const env = process.env;
  const tries = [env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)
    .map((b) => path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  chromeExe = tries.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
  return chromeExe;
}

// Types that would run as a program when opened with their default app: "Open" never runs them, it hands them
// to VS Code instead (or shows them in Explorer when VS Code is missing).
const RUNS = /\.(exe|msi|msp|com|scr|pif|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|hta|lnk|url|reg|cpl|msc|jar|inf|scf|application|appref-ms|gadget|sh|py|pyw)$/i;

// "Open": an HTML page in Google Chrome, any other file in the computer's own app for its type. A folder opens in
// Explorer. Returns { via: 'chrome' | 'app' | 'code' | 'explorer' } so the page can say what happened.
export function openPath(raw) {
  const p = cleanPath(raw);
  if (!p) throw new Error('Give an absolute path');
  const st = exists(p);
  if (!st) throw new Error(`Not found: ${p}`);
  const win = process.platform === 'win32', mac = process.platform === 'darwin';
  const sys = (f) => (win ? detach('explorer.exe', [f]) : detach(mac ? 'open' : 'xdg-open', [f]));
  if (st.isDirectory()) { sys(p); return { ok: true, path: p, via: 'explorer' }; }
  if (RUNS.test(p)) {
    if (findCode()) { detach(findCode(), [p]); return { ok: true, path: p, via: 'code' }; }
    revealPath(p); return { ok: true, path: p, via: 'explorer' };
  }
  if (/\.html?$/i.test(p)) {
    const chrome = findChrome();
    if (chrome) { detach(chrome, [p]); return { ok: true, path: p, via: 'chrome' }; }
    if (mac) { detach('open', ['-a', 'Google Chrome', p]); return { ok: true, path: p, via: 'chrome' }; }
  }
  sys(p);
  return { ok: true, path: p, via: 'app' };
}

// A folder opens in Explorer; a file is selected in its folder, never opened.
export function revealPath(raw) {
  const p = cleanPath(raw);
  if (!p) throw new Error('Give an absolute path');
  const st = exists(p);
  if (!st) throw new Error(`Not found: ${p}`);
  const dir = st.isDirectory();
  if (process.platform === 'win32') detach('explorer.exe', dir ? [p] : [`/select,${p}`]);
  else if (process.platform === 'darwin') detach('open', dir ? [p] : ['-R', p]);
  else detach('xdg-open', [dir ? p : path.dirname(p)]);
  return { ok: true, path: p };
}
