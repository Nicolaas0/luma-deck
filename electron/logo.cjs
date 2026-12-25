// The desktop side of the logo picked in Settings (S.settings.logo in data/settings.json): which .ico it uses and
// the Luma shortcuts (Start menu, desktop, pinned taskbar) pointed at it. Each logo has its own .ico file
// (launcher/icons/<id>.ico, built by tools/make-icon.cjs; sudut by tools/make-icon-svg.cjs; klasik is the old icon), so a shortcut gets a new icon
// path rather than new pixels behind the same path, which Windows' icon cache would keep showing.
const { app, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOGOS = ['sudut', 'senja', 'laut', 'neon', 'pastel', 'a', 'b', 'c', 'klasik'];
const AUMID = 'LumaDeck.App';
const LEGACY = path.join(ROOT, 'launcher', 'luma.ico'); // the senja icon at its old path

const pick = (id) => (LOGOS.includes(id) ? id : 'sudut'); // missing or unknown = sudut, the Luma logo (ui/settings.js LOGO_DEFAULT)
function savedLogo(dataDir) {
  try { return pick(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).logo); } catch { return 'sudut'; }
}
function iconFor(id) {
  const f = path.join(ROOT, 'launcher', 'icons', `${pick(id)}.ico`);
  return fs.existsSync(f) ? f : LEGACY;
}

function shortcutFiles() {
  const appData = app.getPath('appData');
  return [
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Luma Deck.lnk'),
    path.join(app.getPath('desktop'), 'Luma Deck.lnk'),
    path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar', 'Luma Deck.lnk'),
  ];
}

// Points every existing Luma shortcut at icon. Only a shortcut carrying our AUMID is touched; its target, args,
// cwd, description and AUMID are written back as read. Returns one line per shortcut file for the log.
function updateShortcuts(icon) {
  return shortcutFiles().map((file) => {
    if (!fs.existsSync(file)) return `${file}: none`;
    let lnk;
    try { lnk = shell.readShortcutLink(file); } catch { return `${file}: unreadable, left alone`; }
    if (lnk.appUserModelId !== AUMID) return `${file}: not ours, left alone`;
    if (lnk.icon === icon && lnk.iconIndex === 0) return `${file}: already ${path.basename(icon)}`;
    const keep = Object.fromEntries(['target', 'cwd', 'args', 'description', 'appUserModelId'].filter((k) => lnk[k]).map((k) => [k, lnk[k]]));
    const ok = shell.writeShortcutLink(file, 'update', { ...keep, icon, iconIndex: 0 });
    return `${file}: ${ok ? `icon ${path.basename(icon)}` : 'could not update'}`;
  });
}

module.exports = { LOGOS, AUMID, savedLogo, iconFor, shortcutFiles, updateShortcuts };
