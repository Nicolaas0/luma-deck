// Luma as a desktop window: Electron run straight from this folder (no installer, no build).
// It starts the deck server if it is not running yet, shows the UI in a frameless window whose top
// bar the page draws itself (VS Code style, Windows keeps only minimise / maximise / close), and
// sits in the tray when the window is closed so running sessions carry on.
// The Luma on the owner's server is a second window of the same app, one shown at a time: see "two places" below.
//   npm run app                         open (what the Start menu / desktop shortcut runs)
//   electron . --install-shortcuts      make the Start menu and desktop shortcuts (npm run shortcut)
//   electron . --remove-shortcuts       delete them
const { app, BrowserWindow, Tray, Menu, shell, ipcMain, screen, dialog, Notification } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { FarWatch } = require('./far.cjs');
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
let tray = null, server = null, quitting = false, ready = false;
const wins = { laptop: null, server: null }; // one window per place; front() is the one that shows
let place = 'laptop';
const front = () => { const w = wins[place]; return w && !w.isDestroyed() ? w : null; };
const placeOf = (sender) => Object.keys(wins).find((k) => wins[k] && !wins[k].isDestroyed() && wins[k].webContents === sender) || '';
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
  const win = front(); if (!win) return;
  const s = { ...readState(), bounds: win.getNormalBounds(), maximized: win.isMaximized(), place };
  try { fs.writeFileSync(STATE, JSON.stringify(s, null, 2)); } catch {}
}
function onScreen(b) {
  return b && screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 8 && b.y < w.y + w.height - 80);
}

// where: 'laptop' (the server this app starts) or 'server' (the Luma on the owner's server, over Tailscale)
function createWindow(where) {
  const st = readState();
  // First run: 1440 × 900, or maximised on a screen too small for that (a 1366 × 768 laptop).
  if (!onScreen(st.bounds)) {
    const wa = screen.getPrimaryDisplay().workArea;
    if (wa.width < 1500 || wa.height < 940) st.maximized = true;
  }
  const b = onScreen(st.bounds) ? st.bounds : { width: 1440, height: 900 };
  const win = wins[where] = new BrowserWindow({
    ...b, minWidth: 760, minHeight: 520, show: false, title: 'Luma', icon: ICON,
    backgroundColor: barFor(st.theme, st.barColor, st.barSymbol).color,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...barFor(st.theme, st.barColor, st.barSymbol), height: BAR_H },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, additionalArguments: [`--luma-place=${where}`, `--luma-look=${encodeURIComponent(JSON.stringify(st.look || {}))}`] },
  });
  setAppDetails(win);
  // Shown on first paint; the fallbacks cover a page that never reports ready (seen on Windows).
  let shown = false; win.once('show', () => { shown = true; }); // once: closed to the tray right after it opened, it stays there
  const reveal = () => { if (!shown && win === front() && !win.isVisible() && !quitting) { if (st.maximized) win.maximize(); else win.show(); win.focus(); log('window shown'); } };
  win.once('ready-to-show', () => { log('ready-to-show'); reveal(); });
  win.webContents.once('did-finish-load', () => { log('did-finish-load'); setTimeout(reveal, 300); });
  win.webContents.on('did-fail-load', (e, code, desc, url, main) => { log(`did-fail-load ${code} ${desc} ${url}`); if (where === 'server' && main && code !== -3) offline('silent'); }); // -3: another load took over
  win.webContents.on('render-process-gone', (e, d) => log(`renderer gone: ${d.reason}`));
  setTimeout(reveal, 5000);
  if (where === 'server') {
    win.webContents.on('did-navigate', (e, url, code) => { if (code >= 400) offline(code === 403 ? 'refused' : 'stopped'); else if (url.startsWith('https:')) away = ''; });
    win.on('hide', () => releaseLater()); win.on('show', () => clearTimeout(release));
    // the bar with the switch at once, and Luma over it when it comes
    win.webContents.once('did-finish-load', () => openServer());
    win.loadFile(path.join(__dirname, 'offline.html'), offlineQuery('opening')).catch(() => {});
  } else win.loadURL(URL);

  // Deck pages stay in the app (a file opened "in a new tab" gets its own plain window); the web goes to the browser.
  const ours = (u) => (where === 'server' ? u.startsWith(`${serverUrl}/`) : u.startsWith(URL) || u.startsWith(`http://127.0.0.1:${PORT}/`));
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
  return win;
}
// Pinning the running window to the taskbar relaunches the app, not bare Electron, with the current logo.
function setAppDetails(win) {
  win.setAppDetails({ appId: AUMID, appIconPath: ICON, appIconIndex: 0, relaunchCommand: `"${process.execPath}" "${ROOT}"`, relaunchDisplayName: 'Luma' });
}
function showWindow() {
  const win = front(); if (!win) return createWindow(place);
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

// ---- two places --------------------------------------------------------------------------------
// The Luma on this computer and the one on the owner's server are two servers with their own sessions and inbox. Each has its own
// window here, at the same spot. The server's page is loaded only while it is looked at: a minute after it is hidden it goes, with its
// memory, and comes back where it was. far.cjs listens meanwhile, for the dot on the switch and the notifications. The switch itself is
// drawn by preload.cjs, not by the page: it is there whatever version the server runs, and when the server does not answer. The address
// is found by the Server page (server/server-watch.js) and kept in window.json.
const SERVER_URL = /^https:\/\/[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63}){1,4}\.ts\.net(:\d{1,5})?$/; // Tailscale names only
const RELEASE_MS = Number(process.env.LUMA_RELEASE_MS) || 60000;
let serverUrl = SERVER_URL.test(readState().serverUrl) ? readState().serverUrl : '';
let away = '', release = null, farAt = ''; // away: why the server's window shows offline.html, '' when it does not. farAt: where its page was
let waitingHere = 0;
const shownNews = new Set(); // Electron drops the click of a notification nobody holds on to
const farLoaded = () => !!wins.server && !wins.server.isDestroyed();
const far = new FarWatch({
  change: () => { tellPlaces(); if (!far.away && away && farLoaded()) openServer(); }, // it answers again: the page instead of offline.html
  // the page notifies by itself while it is loaded
  news: ({ title, body, id }) => {
    if (farLoaded() && !away) return;
    const n = new Notification({ title, body, icon: ICON });
    shownNews.add(n); n.on('close', () => shownNews.delete(n));
    n.on('click', () => { shownNews.delete(n); if (id) farAt = `${serverUrl}/#inbox/${encodeURIComponent(id)}`; goTo('server'); });
    n.show();
  },
});

function tellPlaces() {
  for (const k of Object.keys(wins)) if (wins[k] && !wins[k].isDestroyed()) wins[k].webContents.send('luma:places', { place: k, server: !!serverUrl, waiting: { laptop: waitingHere, server: far.waiting }, away: far.away });
}
function openServer() { if (farLoaded()) wins.server.loadURL(farAt.startsWith(`${serverUrl}/`) ? farAt : `${serverUrl}/`).catch(() => {}); } // a failure arrives as did-fail-load
function offlineQuery(why) { const { look = {}, theme } = readState(); return { query: { why, palette: look.palette || '', theme: look.theme || theme || 'light' } }; }
function offline(why) {
  if (quitting || !farLoaded()) return;
  away = why;
  wins.server.loadFile(path.join(__dirname, 'offline.html'), offlineQuery(why)).catch(() => {});
  far.connect().then((ok) => { if (ok) setTimeout(() => { if (away) openServer(); }, 3000); }); // it tries again until it answers; change() above then opens the page
}
// Not while something typed there would be lost: then it looks again a minute later.
const TYPED = `!!(document.querySelector('#ns-task')?.value.trim() || document.querySelector('#home')?._ns?.tray.items.length || [...document.querySelectorAll('#session-detail textarea')].some((x) => x.value.trim())
  || document.querySelector('dialog[open]') || (typeof S === 'object' && (S.crewDirty || S.teamDirty || S.projectDirty)))`;
function releaseLater() { clearTimeout(release); if (!quitting) release = setTimeout(releaseServer, RELEASE_MS); }
async function releaseServer() {
  const w = wins.server; if (!farLoaded() || w.isVisible()) return;
  const typed = !away && await Promise.race([w.webContents.executeJavaScript(TYPED), new Promise((r) => setTimeout(r, 3000, true))]).catch(() => false);
  if (w.isDestroyed() || w.isVisible() || quitting) return;
  if (typed) return releaseLater();
  if (!away) farAt = w.webContents.getURL();
  w.destroy(); wins.server = null; log('server page released');
}
function goTo(where) {
  if (!(where in wins) || (where === 'server' && !serverUrl)) return;
  const from = front();
  if (where === place && from) return showWindow();
  place = where;
  const to = front() || createWindow(where);
  if (from) {
    const b = from.getNormalBounds();
    if (to.isMaximized() && !from.isMaximized()) to.unmaximize();
    to.setBounds(b); if (JSON.stringify(to.getNormalBounds()) !== JSON.stringify(b)) to.setBounds(b); // twice: a move to a screen with another scale changes the size
    if (from.isMaximized()) to.maximize();
  }
  showWindow();
  if (from) from.hide();
  saveState();
}
function setServer(url) {
  if (url === serverUrl || (url && !SERVER_URL.test(url))) return;
  serverUrl = url; away = ''; farAt = '';
  try { fs.writeFileSync(STATE, JSON.stringify({ ...readState(), serverUrl }, null, 2)); } catch {}
  if (!url) { goTo('laptop'); if (farLoaded()) wins.server.destroy(); wins.server = null; } else openServer();
  far.watch(url);
  tellPlaces();
}
ipcMain.on('luma:places', (ev) => { if (placeOf(ev.sender)) tellPlaces(); });
ipcMain.on('luma:go', (ev, where, session) => { if (!placeOf(ev.sender)) return; if (where === 'server' && session) openSession(String(session)); goTo(String(where)); });
// One session of the server, from the list on the laptop. A page that is there already opens it itself, so nothing typed in it is lost.
function openSession(id) {
  if (!serverUrl || !/^[\w-]{1,64}$/.test(id)) return;
  farAt = `${serverUrl}/#sessions/${id}`;
  if (!farLoaded() || away) return; // the page opens at farAt when it comes
  wins.server.webContents.executeJavaScript(`typeof selectSession === 'function' && typeof S === 'object' && !!S.booted && (selectSession('${id}'), true)`).catch(() => false).then((done) => { if (!done && farLoaded() && !away) openServer(); });
}
ipcMain.on('luma:server', (ev, url) => { if (placeOf(ev.sender) === 'laptop') setServer(String(url)); });
ipcMain.on('luma:waiting', (ev, n) => { if (placeOf(ev.sender) === 'laptop') { waitingHere = Math.max(0, Math.floor(Number(n)) || 0); tellPlaces(); } });
ipcMain.handle('luma:retry', (ev) => (placeOf(ev.sender) === 'server' ? far.connect().then((ok) => { if (ok && away) openServer(); return ok; }) : false));
// How the laptop's Luma looks, so the server's starts out the same (preload.cjs).
ipcMain.on('luma:look', (ev, look) => {
  if (placeOf(ev.sender) !== 'laptop') return;
  const word = (v) => (/^[a-z-]{1,40}$/.test(v) ? v : '');
  try { fs.writeFileSync(STATE, JSON.stringify({ ...readState(), look: { palette: word(look?.palette), theme: word(look?.theme) } }, null, 2)); } catch {}
});

// The page reports its theme so the window buttons match the bar.
ipcMain.on('luma:theme', (ev, theme, color, symbolColor) => {
  const t = theme === 'dark' ? 'dark' : 'light';
  const bar = barFor(t, color, symbolColor);
  const k = placeOf(ev.sender); if (!k) return;
  wins[k].setTitleBarOverlay({ ...bar, height: BAR_H }); wins[k].setBackgroundColor(bar.color);
  if (k !== 'laptop') return;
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
  for (const w of Object.values(wins)) if (w && !w.isDestroyed()) setAppDetails(w);
  if (tray) tray.setImage(ICON);
  syncShortcuts();
}
// The page sends the logo after load and after every change in Settings.
ipcMain.on('luma:logo', (ev, id) => {
  if (placeOf(ev.sender) !== 'laptop' || !LOGOS.includes(id)) return;
  applyLogo(id);
});

// ---- tray and quit -----------------------------------------------------------------------------
async function quit() {
  const n = server ? await runningSessions() : 0;
  if (n) {
    const { response } = await dialog.showMessageBox(front()?.isVisible() ? front() : null, {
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
ipcMain.on('luma:show', (ev) => { const k = placeOf(ev.sender); if (k) goTo(k); }); // a clicked notification: to the place it came from
ipcMain.on('luma:restart-app', (ev) => { if (placeOf(ev.sender) === 'laptop') restartApp(); });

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
  if (serverUrl && readState().place === 'server') place = 'server';
  createWindow('laptop');
  if (place === 'server') createWindow('server');
  if (serverUrl) far.watch(serverUrl);
  ready = true;
});
app.on('window-all-closed', () => {}); // stay in the tray
