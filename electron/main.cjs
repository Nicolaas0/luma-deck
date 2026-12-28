// Luma as a desktop window: Electron run straight from this folder (no installer, no build).
// It starts the deck server if it is not running yet, shows the UI in a frameless window whose top
// bar the page draws itself (VS Code style, Windows keeps only minimise / maximise / close), and
// sits in the tray when the window is closed so running sessions carry on.
//   npm run app                         open (what the Start menu / desktop shortcut runs)
//   electron . --install-shortcuts      make the Start menu and desktop shortcuts (npm run shortcut)
//   electron . --remove-shortcuts       delete them
const { app, BrowserWindow, Tray, Menu, shell, ipcMain, screen, dialog } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { LOGOS, AUMID, savedLogo, iconFor, updateShortcuts } = require('./logo.cjs'); // AUMID = taskbar identity: pins, grouping and notifications all use it

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 4310;
const URL = `http://localhost:${PORT}/`;
const DATA_DIR = process.env.AGENT_CONSOLE_DATA || path.join(ROOT, 'data');
// The logo picked in Settings, read before the window and tray exist so the first frame already shows it.
let logo = savedLogo(DATA_DIR), ICON = iconFor(logo);
const STATE = path.join(DATA_DIR, 'window.json');
const BAR_H = 36;
// Title bar colours per theme: the rail's stage colour (style.css --stage) and its text. These are the fallbacks;
// the page sends the colours of the palette it shows (ui/js/theme.js THEMES), and the last ones are kept in window.json.
const HEX = /^#[0-9a-fA-F]{6}$/;
const barFor = (theme, color, symbolColor) => {
  const base = BAR[theme === 'dark' ? 'dark' : 'light'];
  return { color: HEX.test(color) ? color : base.color, symbolColor: HEX.test(symbolColor) ? symbolColor : base.symbolColor };
};
const BAR = { light: { color: '#ffffff', symbolColor: '#3f3f46' }, dark: { color: '#09090b', symbolColor: '#d4d4d8' } }; // Luma's bar (ui/js/theme.js)

app.setAppUserModelId(AUMID);
// A short trace of the app's own steps (not the server's) in data/app.log, for when a window does not appear.
function log(msg) { try { fs.appendFileSync(path.join(DATA_DIR, 'app.log'), `${new Date().toISOString()} ${msg}
`); } catch {} }
// The app shows as "Luma" (owner 12-20), but its internal name stays: it names the userData folder (the window's
// localStorage lives there) and the shortcuts below are files called "Luma Deck.lnk" that the pinned taskbar points at.
app.setName('Luma Deck');

// ---- shortcuts --------------------------------------------------------------------------------
function shortcutPaths() {
  return [path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Luma Deck.lnk'), path.join(app.getPath('desktop'), 'Luma Deck.lnk')];
}
if (process.argv.includes('--install-shortcuts') || process.argv.includes('--remove-shortcuts')) {
  const remove = process.argv.includes('--remove-shortcuts');
  for (const lnk of shortcutPaths()) {
    if (remove) { if (fs.existsSync(lnk)) { fs.unlinkSync(lnk); console.log(`removed ${lnk}`); } continue; }
    const ok = shell.writeShortcutLink(lnk, 'create', { target: process.execPath, args: `"${ROOT}"`, cwd: ROOT, icon: ICON, iconIndex: 0, appUserModelId: AUMID, description: 'Luma: run and review Claude agent sessions' });
    console.log(`${ok ? 'made' : 'could not make'} ${lnk}`);
  }
  app.exit(0);
  return; // CommonJS: ends this module here
}

// Electron drops an "Electron.lnk" with our AUMID into the Start menu when a toast shows, and Windows then
// reads the toast header (name, logo) from it. Delete it at start and whenever it comes back.
const MENU = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
function dropStray() { try { const f = path.join(MENU, 'Electron.lnk'); if (shell.readShortcutLink(f).appUserModelId === AUMID) fs.unlinkSync(f); } catch {} }
function watchStray() { dropStray(); try { fs.watch(MENU, (ev, name) => { if (name === 'Electron.lnk') setTimeout(dropStray, 300); }); } catch {} }

// ---- one window, one app ---------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) { app.exit(0); return; } // already open: that one shows its window
let win = null, tray = null, server = null, quitting = false, ready = false;
app.on('second-instance', () => { if (ready) showWindow(); });

// ---- server ------------------------------------------------------------------------------------
async function deckIsUp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/state`, { signal: AbortSignal.timeout(1500) });
    return r.ok && 'settings' in (await r.json());
  } catch { return false; }
}
async function runningSessions() {
  try { return (await (await fetch(`http://127.0.0.1:${PORT}/api/state`)).json()).meta.running.length; } catch { return 0; }
}
// Runs server/index.js on Electron's own Node, so a node install on PATH is not needed. Started from
// the deck folder with no INIT_CWD, the server keeps the last folder used for new sessions.
function startServer(restarted) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const out = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
  fs.writeSync(out, `\n---- ${new Date().toISOString()} started by the Luma app\n`);
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', LUMA_SUPERVISED: '1' }; // supervised: exit code 75 means restart me
  delete env.INIT_CWD; delete env.LUMA_CWD;
  if (restarted) env.LUMA_RESTARTED = '1'; // the server waits for the port instead of giving up
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', out, out] });
  child.on('exit', (code) => {
    if (server === child) server = null;
    if (quitting) return;
    if (code === 75) { server = startServer(true); return; } // Restart button on a hand-in: the page waits for the new one
    if (code === 76) { quitting = true; saveState(); return app.exit(0); } // an update: launcher/apply-update.cjs waits for this window to be gone, then opens the new version
    if (code) dialog.showErrorBox('Luma', `The server stopped (exit code ${code}). Details are in data\\server.log.`);
  });
  return child;
}
async function ensureServer() {
  if (await deckIsUp()) return true; // already running (npm start, the old launcher, a terminal): use it, leave it alone
  server = startServer();
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    if (!server) return false;
    if (await deckIsUp()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// ---- window ------------------------------------------------------------------------------------
function readState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function saveState() {
  if (!win || win.isDestroyed()) return;
  const s = { ...readState(), bounds: win.getNormalBounds(), maximized: win.isMaximized() };
  try { fs.writeFileSync(STATE, JSON.stringify(s, null, 2)); } catch {}
}
function onScreen(b) {
  return b && screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 8 && b.y < w.y + w.height - 80);
}

function createWindow() {
  const st = readState();
  // First run: 1440 × 900, or maximised on a screen too small for that (a 1366 × 768 laptop).
  if (!onScreen(st.bounds)) {
    const wa = screen.getPrimaryDisplay().workArea;
    if (wa.width < 1500 || wa.height < 940) st.maximized = true;
  }
  const b = onScreen(st.bounds) ? st.bounds : { width: 1440, height: 900 };
  win = new BrowserWindow({
    ...b, minWidth: 760, minHeight: 520, show: false, title: 'Luma', icon: ICON,
    backgroundColor: barFor(st.theme, st.barColor, st.barSymbol).color,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...barFor(st.theme, st.barColor, st.barSymbol), height: BAR_H },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  setAppDetails();
  // Shown on first paint; the fallbacks cover a page that never reports ready (seen on Windows).
  const reveal = () => { if (win && !win.isDestroyed() && !win.isVisible() && !quitting) { if (st.maximized) win.maximize(); else win.show(); win.focus(); log('window shown'); } };
  win.once('ready-to-show', () => { log('ready-to-show'); reveal(); });
  win.webContents.once('did-finish-load', () => { log('did-finish-load'); setTimeout(reveal, 300); });
  win.webContents.on('did-fail-load', (e, code, desc, url) => log(`did-fail-load ${code} ${desc} ${url}`));
  win.webContents.on('render-process-gone', (e, d) => log(`renderer gone: ${d.reason}`));
  setTimeout(reveal, 5000);
  win.loadURL(URL);

  // Deck pages stay in the app (a file opened "in a new tab" gets its own plain window); the web goes to the browser.
  const ours = (u) => u.startsWith(URL) || u.startsWith(`http://127.0.0.1:${PORT}/`);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ours(url)) return { action: 'allow', overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, width: 1100, height: 800 } };
    if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (ev, url) => { if (!ours(url)) { ev.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });

  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(saveState, 400); };
  win.on('resize', later); win.on('move', later);
  win.on('close', (ev) => {
    saveState();
    if (quitting) return;
    ev.preventDefault(); win.hide(); // closing keeps the deck in the tray; Quit is in the tray menu
    const s = readState();
    if (!s.trayHinted && tray) {
      tray.displayBalloon({ iconType: 'info', title: 'Luma is still running', content: 'Sessions keep going. Open it again from here, or right-click for Quit.' });
      try { fs.writeFileSync(STATE, JSON.stringify({ ...s, trayHinted: true }, null, 2)); } catch {}
    }
  });
}
// Pinning the running window to the taskbar relaunches the app, not bare Electron, with the current logo.
function setAppDetails() {
  win.setAppDetails({ appId: AUMID, appIconPath: ICON, appIconIndex: 0, relaunchCommand: `"${process.execPath}" "${ROOT}"`, relaunchDisplayName: 'Luma' });
}
function showWindow() {
  if (!win || win.isDestroyed()) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

// The page reports its theme so the window buttons match the bar.
ipcMain.on('luma:theme', (ev, theme, color, symbolColor) => {
  const t = theme === 'dark' ? 'dark' : 'light';
  const bar = barFor(t, color, symbolColor);
  const w = BrowserWindow.fromWebContents(ev.sender);
  if (w && w === win) { win.setTitleBarOverlay({ ...bar, height: BAR_H }); win.setBackgroundColor(bar.color); }
  try { fs.writeFileSync(STATE, JSON.stringify({ ...readState(), theme: t, barColor: bar.color, barSymbol: bar.symbolColor }, null, 2)); } catch {}
});

// ---- logo --------------------------------------------------------------------------------------
// The shortcuts follow the logo too. The id they were last pointed at is kept in window.json, so a page reload
// (which sends the logo again) or a restart with the same logo does not rewrite them.
function syncShortcuts() {
  if (readState().logo === logo) return;
  for (const line of updateShortcuts(ICON)) log(`logo ${logo}: ${line}`);
  try { fs.writeFileSync(STATE, JSON.stringify({ ...readState(), logo }, null, 2)); } catch {}
}
function applyLogo(id) {
  if (id === logo) return;
  logo = id; ICON = iconFor(id);
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.setIcon(ICON);
  if (win && !win.isDestroyed()) setAppDetails();
  if (tray) tray.setImage(ICON);
  syncShortcuts();
}
// The page sends the logo after load and after every change in Settings.
ipcMain.on('luma:logo', (ev, id) => {
  if (BrowserWindow.fromWebContents(ev.sender) !== win || !LOGOS.includes(id)) return;
  applyLogo(id);
});

// ---- tray and quit -----------------------------------------------------------------------------
async function quit() {
  const n = server ? await runningSessions() : 0;
  if (n) {
    const { response } = await dialog.showMessageBox(win && win.isVisible() ? win : null, {
      type: 'question', title: 'Luma', buttons: ['Quit and stop them', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `${n} session${n === 1 ? ' is' : 's are'} still running.`, detail: 'Quitting Luma stops the server, and the sessions with it. They can be resumed later.',
    });
    if (response !== 0) return;
  }
  quitting = true;
  saveState();
  if (server) {
    const s = server;
    await fetch(`http://127.0.0.1:${PORT}/api/shutdown`, { method: 'POST' }).then((r) => r.text()).catch(() => {});
    await new Promise((r) => { const t = setTimeout(() => { try { s.kill(); } catch {} r(); }, 3000); s.once('exit', () => { clearTimeout(t); r(); }); });
  }
  app.exit(0);
}
// The Restart button for changes in electron/ or package.json: restart the server like the "server"
// level does (sessions are not stopped, so a pending hand-in survives), then open the app again.
async function restartApp() {
  quitting = true;
  saveState();
  const s = server;
  await fetch(`http://127.0.0.1:${PORT}/api/restart`, { method: 'POST' }).then((r) => r.text()).catch(() => {});
  await new Promise((r) => {
    if (!s) return setTimeout(r, 900); // a server we did not start restarts itself
    const t = setTimeout(() => { try { s.kill(); } catch {} r(); }, 3000);
    s.once('exit', () => { clearTimeout(t); r(); });
  });
  app.relaunch();
  app.exit(0);
}
ipcMain.on('luma:show', (ev) => { if (BrowserWindow.fromWebContents(ev.sender) === win) showWindow(); });
ipcMain.on('luma:restart-app', (ev) => { if (BrowserWindow.fromWebContents(ev.sender) === win) restartApp(); });

function makeTray() {
  tray = new Tray(ICON);
  tray.setToolTip('Luma');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Luma', click: showWindow },
    { type: 'separator' },
    { label: 'Quit Luma', click: quit },
  ]));
  tray.on('click', showWindow);
}

// No visible menu bar; these keep the usual shortcuts working.
Menu.setApplicationMenu(Menu.buildFromTemplate([
  { label: 'App', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CommandOrControl+=', visible: false }, { role: 'zoomOut' }, { type: 'separator' }, { label: 'Quit', accelerator: 'CommandOrControl+Q', click: quit }] },
  { role: 'editMenu' },
]));

app.whenReady().then(async () => {
  watchStray();
  makeTray();
  syncShortcuts(); // a logo changed while the app was closed, or the first run of this version
  if (!(await ensureServer())) {
    dialog.showErrorBox('Luma', `The server did not start on port ${PORT}. Details are in data\\server.log.`);
    shell.openPath(path.join(DATA_DIR, 'server.log'));
    return app.exit(1);
  }
  createWindow();
  ready = true;
});
app.on('window-all-closed', () => {}); // stay in the tray
