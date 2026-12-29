/* Luma UI. Plain JS, no build step. */
const S = {
  classes: [], nakama: [], teams: [], projects: [], mods: [], sessions: [], reviews: [], settings: {}, external: [], meta: { models: [], permissionModes: [], efforts: [] },
  logs: {}, loading: {}, view: 'sessions', sel: { session: null, review: null, crew: null, team: null, project: null, pnode: 'root' }, crewTab: 'nakama', crewDirty: false, teamDirty: false, projectDirty: false, projectsOff: false,
  composing: null, keepOpen: null, leaving: new Set(), badges: {}, seen: new Set(),
};
// Per-viewer layout memory: which session branches are open.
const PREF = (() => { try { return JSON.parse(localStorage.getItem('ac-prefs') || '{}'); } catch { return {}; } })();
const savePref = () => { try { localStorage.setItem('ac-prefs', JSON.stringify(PREF)); } catch {} };
S.open = new Set(PREF.open || []);
// The office panel at the top of the Sessions list (shown whenever the Sessions view shows): unfolded or not, and its map's height.
// Folded means put away: the panel is gone and the map button in the list head brings it back.
if (!PREF.officePanel) { PREF.officePanel = { open: false, h: 280 }; savePref(); }
// 16 Dec 2026 (design/chat-list-2026-12-16): the office is put away behind the map button in the list head, and the list turns into the
// one-line chat list. Once per browser; after that the button and the list button decide.
if (!PREF.chatList) { PREF.chatList = 1; PREF.officePanel.open = false; PREF.listDense = true; savePref(); }
const OD_MIN = 180, OD_MAX = 480;
// The map may grow only while the session list under it keeps 200 px: column height minus everything in the
// column that is not the list or the map (head, filter, dock head, grip) minus 200.
const odMax = () => {
  const dock = $('#office-dock'), col = dock?.parentElement, list = $('#session-list');
  if (!dock || !col || !list) return OD_MAX;
  const mapH = parseFloat(getComputedStyle(dock).getPropertyValue('--od-h')) || 0;
  const chrome = col.clientHeight - list.clientHeight - (dock.classList.contains('folded') ? 0 : mapH);
  return Math.max(OD_MIN, Math.min(OD_MAX, col.clientHeight - chrome - 200));
};
PREF.officePanel.h = Math.max(OD_MIN, Math.min(OD_MAX, Math.round(Number(PREF.officePanel.h)) || 280));
// Chat text size (Settings > Look): one zoom on the session log, so the text and everything sized with it (icons, chips,
// code, gaps) grow together. Per browser, like the sound.
const CHAT_SIZES = [0.9, 1, 1.1, 1.25, 1.4];
const chatSize = () => (CHAT_SIZES.includes(PREF.chatSize) ? PREF.chatSize : 1);
const applyChatSize = () => document.documentElement.style.setProperty('--chat-zoom', chatSize());
applyChatSize();
// Transcript fold state, per session: which step groups, steps and long messages are open.
S.ui = { groups: new Map(), steps: new Set(), full: new Set() };
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// one formatter for every time stamp: toLocaleTimeString with options builds a new one per call (slow on a 600-step transcript)
const TIME_FMT = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtTime = (t) => { const d = new Date(t); return isNaN(d) ? 'Invalid Date' : TIME_FMT.format(d); }; // format() throws on an invalid date
const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const money = (n) => '$' + (Number(n) || 0).toFixed(2);
const LIVE = ['starting', 'running', 'waiting_review', 'waiting_answer', 'waiting_permission'];
const SETTLED = ['detached', 'idle', 'done', 'rejected', 'stopped', 'error'];
const STATUS_LABEL = { starting: 'starting', running: 'working', waiting_review: 'needs review', waiting_answer: 'needs answer', waiting_permission: 'needs permission', idle: 'idle', done: 'done', rejected: 'rejected', error: 'error', stopped: 'stopped', detached: 'detached' };
const STATUS_TONE = { starting: 'live', running: 'live', waiting_review: 'wait', waiting_answer: 'wait', waiting_permission: 'wait', done: 'ok', error: 'err', rejected: 'err', idle: 'off', stopped: 'off', detached: 'off' };
const TYPE_LABEL = { review: 'hand-in', question: 'question', permission: 'permission' };
const TYPE_TONE = { review: 'info', question: 'ask', permission: 'wait' };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fresh = (id) => { if (S.seen.has(id)) return ''; S.seen.add(id); return 'fresh'; };

// ---- who: sessions and inbox items are run by an aura of a Class --------------------------------
// Older sessions (before Nakama) only carry roleName.
const whoName = (x) => x?.nakamaName || x?.roleName || '';
const whoClass = (x) => (x?.nakamaName ? x.className || '' : '');
// Rows from before Nakama wear the face of their class's starter nakama (the roles became those starters).
const legacyFace = (x) => { const c = !x?.nakamaId && (x?.classId || x?.roleId); return c ? S.nakama.find((n) => n.id === 'nk-' + c) || S.nakama.find((n) => n.starter && n.classId === c) : null; };
const whoColor = (x) => S.nakama.find((n) => n.id === x?.nakamaId)?.color || x?.nakamaColor || legacyFace(x)?.color || null;
const whoIcon = (x) => S.nakama.find((n) => n.id === x?.nakamaId)?.icon || legacyFace(x)?.icon || '';
// In the session list only an aura's own name is shown, never a class or old role name.
const listName = (x) => x?.nakamaName || '';
const iconUrl = (f) => '/nakama-icons/' + encodeURIComponent(f);
function initials(name) {
  const p = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  if (p.length === 1) return p[0][0].toUpperCase();
  return (p[0][0] + (/^\d+$/.test(p[1]) ? p[1] : p[1][0])).toUpperCase().slice(0, 3);
}
function avatar(name, color, size = '', icon = '') {
  if (icon) return `<span class="av icon ${size}" aria-hidden="true"><img src="${iconUrl(icon)}" alt="" loading="lazy" decoding="async"></span>`;
  return `<span class="av ${size}" style="--av:${esc(color || 'var(--st-draft)')}" aria-hidden="true">${esc(initials(name))}</span>`;
}
// "Zib · Researcher" with a colour mark; plain role name for older rows.
function whoHtml(x, mark = true) {
  const c = whoClass(x);
  const ic = mark && whoIcon(x);
  const dot = ic ? `<img class="nkic" src="${iconUrl(ic)}" alt="">` : mark && x?.nakamaName ? `<i class="nkdot" style="--av:${esc(whoColor(x) || 'var(--st-draft)')}"></i>` : '';
  return `${dot}<b>${esc(whoName(x))}</b>${c ? `<span class="sep"></span><span>${esc(c)}</span>` : ''}`;
}

// ---- class icons: one flat silhouette per class, like a weapon-class mark. Files in ui/class-icons/,
// drawn black and used as a mask so they take the text colour in both themes. Custom classes get the crest.
const CLASS_ICONS = ['orchestrator', 'implementer', 'architect', 'reviewer', 'researcher'];
const classIcon = (c, size = '') => `<span class="cls-ic ${size}" aria-hidden="true"><i style="--ic:url('/class-icons/${CLASS_ICONS.includes(c?.id) ? c.id : 'class'}.svg')"></i></span>`;

// ---- icons: a 16px outline set (Lucide-derived), one stroke, round caps ------------------
const ICONS = {
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  tablet: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M12 18h.01"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  server: '<rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  note: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5Z"/><path d="M15 3v5a1 1 0 0 0 1 1h5"/><path d="M7 13h6"/><path d="M7 17h9"/>',
  send: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  brain: '<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4"/><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5"/><path d="M17.997 5.125a4 4 0 0 1 2.526 5.77"/><path d="M18 18a4 4 0 0 0 2-7.464"/><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517"/><path d="M6 18a4 4 0 0 1-2-7.464"/><path d="M6.003 5.125a4 4 0 0 0-2.526 5.77"/>', // Lucide brain: the composer's reasoning effort
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkcheck: '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  sparkle: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  triangle: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  dashcircle: '<circle cx="12" cy="12" r="9" stroke-dasharray="3.2 3.2"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  reply: '<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', // Lucide undo-2: Request changes (sent back)
  sync: '<path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="m21 8-4-4-4 4"/><path d="M17 4v16"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  // the solid "manila" folder of the Explorers and Files (design/folder-icons-2026-11-25, option B): a back with the tab
  // and a front panel, filled by .xp-fi.d; open = the front tipped forward. Only for .xp-fi.d: elsewhere it has no fill.
  mfolder: '<path class="bk" d="M2.5 6A2.5 2.5 0 0 1 5 3.5h3.7c.62 0 1.2.28 1.6.76L11.6 5.8h7.4A2.5 2.5 0 0 1 21.5 8.3v9.2A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5Z"/><path class="fr" d="M2.5 9.6A1.6 1.6 0 0 1 4.1 8h15.8a1.6 1.6 0 0 1 1.6 1.6v7.9A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5Z"/>',
  mfolderopen: '<path class="bk" d="M2.5 6A2.5 2.5 0 0 1 5 3.5h3.7c.62 0 1.2.28 1.6.76L11.6 5.8h6.4A2.5 2.5 0 0 1 20.5 8.3V10H7.2a2 2 0 0 0-1.9 1.4L2.5 19.4Z"/><path class="fr" d="M5.6 11.6A1.6 1.6 0 0 1 7.1 10.5h14.3c1 0 1.7.95 1.42 1.9l-1.9 6.2A2 2 0 0 1 19 20H3.6c-.7 0-1.2-.7-.98-1.37Z"/>',
  folderplus: '<path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', // Lucide folder-plus (Projects v2, New folder)
  folderopen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  foldersearch: '<path d="M10.7 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v4.1"/><circle cx="17" cy="17" r="3"/><path d="m21 21-1.9-1.9"/>',
  arrowup: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  unfold: '<path d="M12 22v-6"/><path d="M12 8V2"/><path d="M4 12H2"/><path d="M10 12H8"/><path d="M16 12h-2"/><path d="M22 12h-2"/><path d="m15 19-3 3-3-3"/><path d="m15 5-3-3-3 3"/>',
  stop: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  checkcircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  branch: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  chevleft: '<path d="m15 18-6-6 6-6"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  filepen: '<path d="M12.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v9.5"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M13.38 15.62a1 1 0 0 0-3-3L5 18v3h3Z"/>',
  'globe-on': '<circle fill="currentColor" cx="12" cy="12" r="10"/><g stroke="var(--stage)" stroke-width="1.6"><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></g>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  panelclose: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/>',
  panelopen: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>',
  panelright: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  circledot: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  crown: '<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.29l4.27-3.66a.5.5 0 0 1 .81.5l-2.83 10.24a1 1 0 0 1-.96.73H5.81a1 1 0 0 1-.96-.73L2.02 6a.5.5 0 0 1 .81-.5L7.1 9.16a1 1 0 0 0 1.52-.29z"/><path d="M5 21h14"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  restart: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5c0-1 1-1.5 2.5-1.5s2.5.6 2.5 1.7c0 2.6-5 1.3-5 4 0 1.1 1 1.8 2.5 1.8s2.5-.6 2.5-1.5"/>',
  listcheck: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  map: '<path d="M14.1 6.03a2 2 0 0 0 1.79 0l3.66-1.83A1 1 0 0 1 21 5.1v12.28a1 1 0 0 1-.55.9l-4.56 2.28a2 2 0 0 1-1.79 0l-4.21-2.1a2 2 0 0 0-1.79 0l-3.66 1.83A1 1 0 0 1 3 19.38V7.1a1 1 0 0 1 .55-.9l4.56-2.28a2 2 0 0 1 1.79 0z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>',
  // the views in the top bar, filled in: the one you are on (ui/js/controls.js)
  'layers-on': '<path fill="currentColor" d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  'briefcase-on': '<path d="M16 6V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path fill="currentColor" stroke="none" d="M4 5.1h16A2.9 2.9 0 0 1 22.9 8v4.2H1.1V8A2.9 2.9 0 0 1 4 5.1ZM1.1 14h21.8v4a2.9 2.9 0 0 1-2.9 2.9H4A2.9 2.9 0 0 1 1.1 18Z"/>',
  'inbox-on': '<path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><path fill="currentColor" d="M22 12h-6l-2 3h-4l-2-3H2v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2z"/>',
  'flag-on': '<path fill="currentColor" d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  'users-on': '<path fill="currentColor" d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2z"/><circle fill="currentColor" cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  'monitor-on': '<rect fill="currentColor" width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  'server-on': '<rect fill="currentColor" width="20" height="8" x="2" y="2" rx="2"/><rect fill="currentColor" width="20" height="8" x="2" y="14" rx="2"/><g stroke="var(--stage)"><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/></g>',
  'sliders-on': '<path stroke-width="2.6" d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/>',
  // Lucide package, book, languages: the brief's "Sent with this brief" drawer (design/brief-head-2026-12-18)
  package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="M3.29 7 12 12l8.71-5"/><path d="m7.5 4.27 9 5.15"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
  languages: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
};
const ico = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const LOG_ICON = { text: 'message', tool: 'wrench', tool_result: 'reply', user: 'user', system: 'info', result: 'checkcircle', error: 'alert', review: 'clipboard', decision: 'check', status: 'activity', subagent: 'bot', spawn: 'branch' };
const TYPE_ICON = { review: 'clipboard', question: 'help', permission: 'lock' };

