// What the page gets from the desktop app: a flag that it runs in the app window (so it draws its own title bar), a way to tell
// the window its theme (so the window buttons match), the logo picked in Settings (window, tray and shortcut icons follow it), the
// Restart button's app level (relaunch the window after a change in electron/) and the address of the Luma on the owner's server.
// Below that: which of the two Lumas this is, for the server's menu in the page (onPlaces, goPlace; ui/js/server.js) and for a session of the
// server in the list (goSession; ui/js/far-sessions.js), and a Laptop | VPS
// switch in the title bar for where that menu is not: a server with an older version, setup, offline.html.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

const arg = (name) => (process.argv.find((a) => a.startsWith(`--luma-${name}=`)) || '').split('=')[1] || '';
const HERE = arg('place'); // 'laptop' or 'server': which Luma this window shows

let last = null, told = null; // what main said last, and the page's menu that wants to know
contextBridge.exposeInMainWorld('lumaShell', {
  app: true,
  ...(HERE ? { onPlaces: (fn) => { told = fn; if (last) fn(last); }, goPlace: (k) => ipcRenderer.send('luma:go', String(k)), goSession: (id) => ipcRenderer.send('luma:go', 'server', String(id)) } : {}),
  setTheme: (theme, color, symbolColor) => { ipcRenderer.send('luma:theme', theme === 'dark' ? 'dark' : 'light', color, symbolColor); sendLook(); }, // color / symbolColor: the bar and its window-button symbols as #rrggbb
  setLogo: (id) => ipcRenderer.send('luma:logo', String(id)), // a logo id from S.settings.logo; main checks it against its list
  showWindow: () => ipcRenderer.send('luma:show'), // a clicked notification brings the (maybe hidden, maybe minimised) window forward
  // Only for the Luma on this computer: the one on the server restarts its own server, never this app.
  ...(HERE === 'laptop' ? { restartApp: () => ipcRenderer.send('luma:restart-app'), setServer: (url) => ipcRenderer.send('luma:server', String(url)) } : {}),
  ...(HERE === 'server' ? { retry: () => ipcRenderer.invoke('luma:retry') } : {}), // offline.html
});

// ---- the look: the server's Luma starts in the palette of the laptop's, until another one is picked there
function sendLook() {
  if (HERE !== 'laptop') return;
  try { ipcRenderer.send('luma:look', { palette: localStorage.getItem('ac-palette') || '', theme: localStorage.getItem('ac-theme') || '' }); } catch {}
}
if (HERE === 'server' && location.protocol === 'https:') {
  try {
    const look = JSON.parse(decodeURIComponent(arg('look')) || '{}');
    if (look.palette && !localStorage.getItem('ac-palette')) { localStorage.setItem('ac-palette', look.palette); localStorage.setItem('ac-theme', look.theme); }
  } catch {}
}

// ---- the switch
const CSS = `
.lp-switch { display: flex; flex: none; gap: 2px; margin-left: auto; padding: 2px; border-radius: 8px; background: var(--stage-hover); }
.lp-switch button { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--stage-text-3); font-family: inherit; font-size: 12px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: default; transition: background 120ms, color 120ms; }
.lp-switch button:hover { color: var(--stage-text); background: var(--stage-hover); }
.lp-switch button:active { background: var(--stage-soft); }
.lp-switch button[aria-pressed="true"] { background: var(--stage-soft); color: var(--stage-text); }
.lp-switch button:focus-visible { outline: none; box-shadow: inset 0 0 0 1.5px var(--focus); }
.lp-switch i { width: 6px; height: 6px; border-radius: 50%; background: var(--stage-warn); }
.lp-switch i.away { background: transparent; box-shadow: inset 0 0 0 1.5px var(--stage-text-3); }
@media (max-width: 460px) { .lp-switch { display: none; } }`;
const NAMES = { laptop: 'Laptop', server: 'VPS' };
let box = null;
function paint(p) {
  const bar = document.querySelector('.titlebar'); if (!bar) return;
  if (!p.server) { box?.remove(); box = null; return; }
  if (!box) {
    box = document.createElement('div'); box.className = 'lp-switch'; box.dataset.here = HERE; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Which Luma');
    for (const k of Object.keys(NAMES)) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.place = k;
      b.addEventListener('click', () => { if (b.getAttribute('aria-pressed') !== 'true') ipcRenderer.send('luma:go', k); });
      box.append(b);
    }
  }
  if (!box.isConnected) bar.append(box);
  for (const b of box.children) {
    const k = b.dataset.place, on = k === p.place, n = on ? 0 : p.waiting[k], away = k === 'server' && p.away;
    const say = [`${NAMES[k]}: agents work on ${k === 'server' ? 'the server' : 'this computer'}`, away ? 'cannot be reached now' : n ? `${n} waiting for you` : ''].filter(Boolean).join(', ');
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', say); b.title = say;
    b.replaceChildren(NAMES[k]);
    if (away || n) { const i = document.createElement('i'); if (away) i.className = 'away'; b.append(i); }
  }
}
if (HERE) {
  ipcRenderer.on('luma:places', (ev, p) => { last = p; paint(p); told?.(p); });
  addEventListener('DOMContentLoaded', () => {
    if (!document.querySelector('.titlebar')) return; // a file opened in a window of its own
    webFrame.insertCSS(CSS);
    ipcRenderer.send('luma:places'); // answered with the same name; a window that is not one of the two gets nothing
    sendLook();
    // how many wait in the laptop's inbox, for the dot in the other window; what waits on the server main hears from far.cjs
    const badge = document.querySelector('#badge-inbox'); if (!badge || HERE !== 'laptop') return;
    const tell = () => ipcRenderer.send('luma:waiting', Number(badge.textContent) || 0);
    new MutationObserver(tell).observe(badge, { childList: true, characterData: true, subtree: true }); tell();
  });
}
