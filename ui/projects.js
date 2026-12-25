/* Projects (design/projects-2026-11-20/spec.md section 6, v2 in design/projects-2026-11-20/v2/spec.md sections 2 to 4; revamp in
   plans/projects-revamp.md): the Projects view, a Galeri of every project at #projects and, inside one, a rail of project
   logos, a hero, a row of tabs (Overview, Sessions, Files, Plans, Dev, Map, Knowledge, Settings) and the tab's pane; the logo tile every place shows a project with, and the small helpers
   the home composer, the Sessions list and the @ menu share. A project is a name, a colour, a logo, a working folder, one
   paragraph about it and its important files in one level of folders; every top-level session belongs to one
   (server/projects.js). Loaded before the ui/js/ files; it uses their helpers (S, PREF, $, $$, esc, ico, api, toast, busy,
   upsert, modal, ago, initials, ...) only when called, refs.js for the tray and the tags, explorer.js for the file marks,
   the ⋯ menu and the Explorer panel. */

// ---- helpers ----------------------------------------------------------------------------------------------------
const projById = (id) => (id && (S.projects || []).find((p) => p.id === id)) || null;
const projOf = (s) => projById(s?.projectId);
// A folder compared as the server does (server/projects.js projectForFolder): trailing separators trimmed, one kind of
// slash, case folded on Windows paths.
const projDir = (p) => { const t = String(p || '').replace(/[\\/]+$/, ''); return /^[a-zA-Z]:|\\/.test(t) ? t.replace(/\//g, '\\').toLowerCase() : t; };
const projInside = (child, parent) => child === parent || child.startsWith(parent + '\\') || child.startsWith(parent + '/');
// The project whose folder is `cwd` or holds it; the longest folder wins. Projects with no folder never match.
function projectForFolder(cwd) {
  if (!cwd) return null;
  const c = projDir(cwd);
  let best = null, len = -1;
  for (const p of S.projects || []) {
    if (!p.cwd) continue;
    const pc = projDir(p.cwd);
    if (projInside(c, pc) && pc.length > len) { best = p; len = pc.length; }
  }
  return best;
}

// ---- the logo tile (v2 spec 2.5): the project's logo on a plate, or its auto mark (below); initials as last resort -------------------------
// One URL for every kind (/project-logo/<id>?v=<at>, spec 2.3); `at` moves with each change, so the cache never shows an old one.
const projLogoUrl = (p) => { const l = p?.logo; return l && l.kind && l.kind !== 'none' && p.id ? `/project-logo/${encodeURIComponent(p.id)}?v=${encodeURIComponent(l.at || 0)}` : ''; };
// The crest letters (initials); a one-word name gives its first two letters ("Shop" → SH), as spec 2.2 and the mock show.
function projIni(name) {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return w.length === 1 ? w[0].slice(0, 2).toUpperCase() : initials(name).slice(0, 2);
}
const PLOGO_SIZES = [16, 20, 24, 40, 60, 72];
const projIniAt = (ini, size) => String(ini || '?').slice(0, size <= 20 ? 1 : 2);
const PJ_BROKEN = new Set(); // logo URLs that failed: drawn as the auto mark straight away from then on
const PJ_INK = new Map();    // logo URL -> 'dark' | 'light' | '' once measured, a Promise while measuring
// [Q2] A transparent logo whose ink would vanish on the plate gets the other tone (CSS .ink-dark / .ink-light). Measured
// once per URL on a 24 px canvas (same origin, so readable): at least 15 % transparent, then the mean luminance of the rest.
function projLogoInk(url) {
  if (PJ_INK.has(url)) return PJ_INK.get(url);
  const job = new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      let ink = '';
      try {
        const cv = document.createElement('canvas'); cv.width = 24; cv.height = 24;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(im, 0, 0, 24, 24);
        const d = cx.getImageData(0, 0, 24, 24).data;
        let clear = 0, n = 0, lum = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) { clear++; continue; }
          n++; lum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        }
        if (n && clear / 576 >= 0.15) { const m = lum / n; ink = m < 0.3 ? 'dark' : m > 0.75 ? 'light' : ''; }
      } catch {}
      resolve(ink);
    };
    im.onerror = () => resolve('');
    im.src = url;
  }).then((ink) => {
    PJ_INK.set(url, ink);
    if (ink) document.querySelectorAll(`.plogo[data-u="${CSS.escape(url)}"]`).forEach((t) => t.classList.add('ink-' + ink));
    return ink;
  });
  PJ_INK.set(url, job);
  return job;
}
// ---- the auto mark (design/project-mark-2026-12-23; before it "Blok", four cropped blocks): a project with no logo gets one whole
// shape in the middle of its tile, drawn from its name and colour, so the same project always looks the same, at every size.
// Nothing touches the tile's edge: at 16 px in the session list a cropped shape read as a broken picture.
function pjHash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function pjRng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function pjHsl(hex) {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l * 100];
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, (l > .5 ? d / (2 - mx - mn) : d / (mx + mn)) * 100, l * 100];
}
const PJ_MARKS = new Map(); // `${seed}|${color}` -> svg
function projMarkSvg(seed, color) {
  const key = `${seed}|${color}`;
  if (PJ_MARKS.has(key)) return PJ_MARKS.get(key);
  const r = pjRng(pjHash(seed)), [h, s0] = pjHsl(color), S0 = Math.min(55, Math.max(s0, 22)), dir = r() < .5 ? -1 : 1;
  const c = (hh, ss, ll) => `hsl(${Math.round(((hh % 360) + 360) % 360)},${Math.round(Math.min(100, ss))}%,${ll}%)`;
  // saturation held to 22-55 %, so a loud project colour still gives calm, related tones
  const dark = c(h, S0 * .7, 13), mid = c(h, S0, 40), soft = c(h, S0 * .8 + 6, 70), kin = c(h + 34 * dir, S0 + 6, 60), pale = c(h, S0 * .5 + 8, 88);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const [bg, a, b] = pick([[dark, soft, kin], [dark, kin, pale], [mid, pale, soft], [mid, pale, dark]]); // the ground, the shape's two tones
  const dot = (x, y, f) => `<circle cx="${x}" cy="${y}" r="16" fill="${f}"/>`;
  const shape = pick([
    `<circle cx="50" cy="50" r="33" fill="${a}"/><path d="M50 50V17A33 33 0 0 1 83 50ZM50 50V83A33 33 0 0 1 17 50Z" fill="${b}"/>`, // a disc in quarters
    `<path d="M50 14L86 50H14Z" fill="${a}"/><path d="M50 86L86 50H14Z" fill="${b}"/>`, // a diamond in halves
    `${dot(33, 33, a)}${dot(67, 33, b)}${dot(67, 67, a)}${dot(33, 67, b)}`, // four dots
    `<path d="M17 50A33 33 0 0 1 83 50H65A15 15 0 0 0 35 50Z" fill="${a}"/><path d="M17 50A33 33 0 0 0 83 50H65A15 15 0 0 1 35 50Z" fill="${b}"/>`, // a ring in halves
    `<path d="M18 82A64 64 0 0 1 82 18Z" fill="${a}"/><path d="M18 82A64 64 0 0 0 82 18Z" fill="${b}"/>`, // a leaf
  ]);
  const out = `<svg viewBox="0 0 100 100"><rect width="100" height="100" fill="${bg}"/>${shape}</svg>`;
  PJ_MARKS.set(key, out);
  return out;
}
// The mark needs a hex colour to make its tones; '' is the default --st-draft. Anything else (a var()) keeps the initials.
const pjMarkColor = (color) => (!color ? '#3e4a50' : /^#[0-9a-f]{6}$/i.test(color) ? color : '');
const pjFallback = (seed, ini, color, s) => {
  const mc = seed ? pjMarkColor(color) : '';
  return mc ? { cls: 'mark', html: projMarkSvg(seed, mc) } : { cls: 'ini', html: `<b>${esc(projIniAt(ini, s))}</b>` };
};
// { logo: url, ini, color, seed } -> the tile. Also used for <option data-logo data-ini data-dot data-seed> (pickerRow,
// ui/js/picker.js). seed (the project name) draws the auto mark; without it the tile shows the initials.
function projLogoFrom({ logo = '', ini = '?', color = '', seed = '' } = {}, size = 20) {
  const s = PLOGO_SIZES.includes(size) ? size : 20;
  const pc = color ? ` style="--pc:${esc(color)}"` : '';
  const sd = seed ? ` data-seed="${esc(seed)}"` : '';
  if (logo && !PJ_BROKEN.has(logo)) {
    let ink = PJ_INK.get(logo);
    if (ink === undefined) { projLogoInk(logo); ink = ''; }
    const cls = typeof ink === 'string' && ink ? ` ink-${ink}` : '';
    return `<span class="plogo s${s}${cls}"${pc} data-ini="${esc(ini)}"${sd} data-u="${esc(logo)}" aria-hidden="true"><img src="${esc(logo)}" alt="" draggable="false"></span>`;
  }
  const f = pjFallback(seed, ini, color, s);
  return `<span class="plogo s${s} ${f.cls}"${pc} data-ini="${esc(ini)}"${sd} aria-hidden="true">${f.html}</span>`;
}
const projLogo = (p, size = 20) => projLogoFrom({ logo: projLogoUrl(p), ini: projIni(p?.name), color: p?.color || '', seed: String(p?.name || '').trim() }, size);
function projLogoEl(p, size = 20) { const t = document.createElement('template'); t.innerHTML = projLogo(p, size); return t.content.firstElementChild; }
// Every select that lists projects writes the same option attributes (pickerRow draws the tile from them).
const projOptAttrs = (p) => { const u = projLogoUrl(p); return ` data-dot="${esc(p.color || '')}" data-ini="${esc(projIni(p.name))}" data-seed="${esc(String(p.name || '').trim())}"${u ? ` data-logo="${esc(u)}"` : ''}`; };
// A logo that fails to load (moved in the repo, an old server): the tile keeps its colour and shows the auto mark.
function swapToFallback(t) {
  if (!t || t.classList.contains('ini') || t.classList.contains('mark')) return;
  if (t.dataset.u) PJ_BROKEN.add(t.dataset.u);
  const s = Number((/\bs(\d+)\b/.exec(t.className) || [])[1]) || 20;
  const f = pjFallback(t.dataset.seed || '', t.dataset.ini, t.style.getPropertyValue('--pc').trim(), s);
  t.classList.remove('ink-dark', 'ink-light'); t.classList.add(f.cls);
  t.innerHTML = f.html;
}
document.addEventListener('error', (e) => { const i = e.target; if (i?.tagName === 'IMG' && i.parentElement?.classList.contains('plogo')) swapToFallback(i.parentElement); }, true);

const projFiles = (p) => p?.files || [];
const projFileCount = (p) => { const n = projFiles(p).length; return `${n} file${n === 1 ? '' : 's'}`; };
const pjCount = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const projSessions = (n) => `${n} session${n === 1 ? '' : 's'}`;
// Per project: top-level sessions (the rows the Sessions list shows), how many work now, the last activity.
function projStatsAll() {
  const out = new Map((S.projects || []).map((p) => [p.id, { roots: 0, all: 0, live: 0, last: 0 }]));
  const ids = new Set(S.sessions.map((s) => s.id));
  for (const s of S.sessions) {
    const st = out.get(s.projectId); if (!st) continue;
    st.all++;
    if (!(s.parentId && ids.has(s.parentId))) st.roots++;
    if (STATUS_TONE[s.status] === 'live') st.live++;
    st.last = Math.max(st.last, Number(s.updatedAt || s.createdAt) || 0);
  }
  return out;
}
const projStats = (p, all = projStatsAll()) => all.get(p?.id) || { roots: 0, all: 0, live: 0, last: 0 };
// Most recently active first; projects without sessions by when they were made.
function projSorted(all = projStatsAll()) {
  return [...(S.projects || [])].sort((a, b) => projStats(b, all).last - projStats(a, all).last || (b.createdAt || 0) - (a.createdAt || 0));
}
const projActivity = (st) => (st.roots ? `${projSessions(st.roots)}, last active ${ago(st.last)}` : 'No sessions yet');
// The handles of a project for the text box and the transcript: handle -> 'proj'.
const projHandles = (p) => new Map(projFiles(p).filter((f) => f.handle).map((f) => [f.handle, 'proj']));
// The mark in front of a file: the Explorer's type mark for a path, the folder icon, the image mark, the kind's icon.
function pfMark(f) {
  if (f.kind === 'path') return xpFileMark(f.name || refPathLabel(f.target));
  if (f.kind === 'folder') return `<span class="xp-fi d">${ico('mfolder')}</span>`;
  if (f.kind === 'image') return `<span class="xp-ft k-img">${ico('image')}</span>`;
  return `<span class="xp-fi k-${f.kind === 'link' ? 'link' : f.kind === 'note' ? 'note' : 'file'}">${ico(f.kind === 'link' ? 'link' : f.kind === 'note' ? 'note' : 'file')}</span>`;
}
// For the @ menu: the project's files, in the owner's order, under their own header.
const projectFileOptions = (p) => (p ? projFiles(p).filter((f) => f.handle).map((f) => ({ tag: f.handle, kind: 'proj', label: f.slot || f.handle, mark: pfMark(f), group: `Project files · ${p.name}` })) : []);
// Where a file is, short: relative to the project folder when inside it (folders end in /), "saved in Luma" for
// saved kinds, the host for a link.
function pfWhere(p, f) {
  if (f.kind === 'path' || f.kind === 'folder') {
    const t = String(f.target || '').replace(/[\\/]+$/, '');
    if (p?.cwd) {
      const a = projDir(t), b = projDir(p.cwd);
      if (a === b) return f.kind === 'folder' ? './' : t;
      if (projInside(a, b)) { const rel = t.slice(b.length + 1).replace(/\\/g, '/'); return f.kind === 'folder' ? rel + '/' : rel; }
    }
    return t;
  }
  if (f.kind === 'link') { try { return new URL(f.url).host.replace(/^www\./, ''); } catch { return f.url || 'link'; } }
  if (f.kind === 'note') return `saved in Luma · note${f.bytes ? `, ${refBytes(f.bytes)}` : ''}`;
  return `saved in Luma · ${f.name || f.kind}`;
}
const pfFull = (f) => (f.kind === 'path' || f.kind === 'folder' ? f.target : f.kind === 'link' ? f.url : f.path) || '';
const pfUrl = (p, f) => (f.kind === 'link' ? f.url : f.file ? `/project-files/${encodeURIComponent(p.id)}/${encodeURIComponent(f.file)}` : '');
const pjDay = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
// "6 files in 3 folders" (folders only when there are some)
const pjFilesSummary = (p) => { const n = projFiles(p).length, d = (p?.folders || []).length; return n || d ? `${pjCount(n, 'file')}${d ? ` in ${pjCount(d, 'folder')}` : ''}` : 'No files yet'; };
// innerHTML only when it changed (an SSE tick repaints often; the logo images and a hover stay put)
const pjSet = (el, html) => { if (el && el._h !== html) { el.innerHTML = html; el._h = html; } };
const pjInFolder = (p, folder) => projFiles(p).filter((f) => (f.folder || '') === folder);
// A server from before Projects answers every project route with 404 "not found".
const PROJ_OLD = 'Restart Luma once to use Projects';
async function projApi(method, url, body) {
  try { return await api(method, url, body); } catch (e) { throw e.message === 'not found' ? new Error(PROJ_OLD) : e; }
}
// The list arrived (SSE `projects`, or a reply to an edit made here): repaint whatever shows projects. A folder that is open
// and was renamed elsewhere follows the reply (same place in the list, a new name), else the pane goes to Files.
function projectsArrived(list) {
  if (list) {
    const node = S.sel.pnode || '';
    if (node.startsWith('folder:')) {
      const was = projById(S.sel.project)?.folders || [], now = list.find((p) => p.id === S.sel.project)?.folders || [];
      const name = node.slice(7);
      if (!now.includes(name)) {
        const i = was.indexOf(name);
        S.sel.pnode = i >= 0 && now.length === was.length && now[i] && !was.includes(now[i]) ? 'folder:' + now[i] : 'files';
      }
    }
    S.projects = list;
  }
  S.projectsOff = false;
  if (S.view === 'projects') renderProjects(S.projectDirty);
  $('#home')?._ns?.sync();
  paintSessionProject();
  if (S.view === 'sessions') sessionsSoon();
}
const projPut = (out) => { const { found, moved, ...p } = out; upsert(S.projects, p); projectsArrived(); };

// ---- the Projects view: the Galeri, or one project as rail + hero + tabs + pane (plans/projects-revamp.md) ------------------
const PROJ_OFF = { t: 'Restart Luma once to turn on Projects', p: 'The server running now is from before Projects. Quit from the tray icon and open Luma again.' };
// The node under the tabs: 'root' (Overview) | 'sessions' | 'files' | 'folder:<name>' | 'plans' | 'dev' | 'map' | 'knowledge' |
// 'about' (the Settings tab). Hash: #projects/<id>/<tab>; Settings writes /settings, the old /about still opens it.
function pjNodeOk(p, node) {
  const n = String(node || 'root');
  if (n.startsWith('folder:')) return (p?.folders || []).includes(n.slice(7)) ? n : 'files';
  return ['root', 'files', 'sessions', 'plans', 'dev', 'map', 'knowledge', 'about'].includes(n) ? n : 'root';
}
const projNodeHash = (node) => (!node || node === 'root' ? '' : node.startsWith('folder:') ? '/files/' + encodeURIComponent(node.slice(7)) : node === 'about' ? '/settings' : '/' + node);
function projNodeFromHash(rest) {
  const [a, ...b] = String(rest || '').split('/');
  if (a === 'files') { try { return b.length && b[0] ? 'folder:' + decodeURIComponent(b.join('/')) : 'files'; } catch { return 'files'; } }
  if (a === 'settings' || a === 'about') return 'about';
  return ['sessions', 'plans', 'dev', 'map', 'knowledge'].includes(a) ? a : 'root';
}
// Select a tab (the tabs, the rail, the Overview links): Settings with edits asks first. focus: 'tab' | 'rail' puts the
// keyboard on the selected tab or rail logo after the repaint.
async function pjSelect(pid, node = 'root', { focus = '' } = {}) {
  if (node === 'gallery') return pjOpenGallery();
  if (pid === S.sel.project && node === (S.sel.pnode || 'root')) { pjFocusTop(focus); return; }
  if (!(await leaveEditor('project'))) return;
  S.projectDirty = false;
  S.sel.project = pid; S.sel.pnode = node;
  renderProjects();
  pjFocusTop(focus);
}
function pjFocusTop(where) {
  if (where === 'tab') $('#project-top .pj-tab[aria-selected="true"]')?.focus();
  else if (where === 'rail') { const r = $('#project-rail .pjr-it[aria-current="page"]'); if (r) { pjRailFocus = r.dataset.k; $$('#project-rail [data-k]').forEach((x) => { x.tabIndex = x === r ? 0 : -1; }); r.focus(); } }
}
function pjNewProject() {
  if (S.sel.project === 'new') return;
  leaveEditor('project').then((go) => { if (!go) return; S.projectDirty = false; S.sel.project = 'new'; S.sel.pnode = 'about'; renderProjects(); $('#pj-name')?.focus(); });
}
let pjWired = false;
function pjWire() {
  if (pjWired) return; pjWired = true;
  // one lime bar at a time: rail and tabs ("tree") or the pane, whichever has the keyboard, shows its selection with the bar
  const v = $('#view-projects');
  v.addEventListener('focusin', (e) => { v.dataset.focus = e.target.closest('.pj-rail, .pj-top') ? 'tree' : 'pane'; });
  wireRail($('#project-rail'));
  wireTop($('#project-top'));
  // the tree, its open nodes and its fold (Ctrl+B) are gone with phase 2: the rail is 68 px, nothing to fold
  if ('pjFolded' in PREF || 'projOpen' in PREF) { delete PREF.pjFolded; delete PREF.projOpen; savePref(); }
}
function renderProjects(listOnly) {
  // no project picked (#projects), or one that is gone: the Galeri
  if (!S.projectsOff && S.sel.project !== 'new' && !projById(S.sel.project)) { S.sel.project = null; S.sel.pnode = 'root'; }
  if (S.sel.project === 'new') S.sel.pnode = 'about'; // a new project shows only Settings until it is created
  pjWire();
  const gal = !S.projectsOff && !S.sel.project;
  $('#view-projects').classList.toggle('pj-gal', gal);
  $('#project-gallery').hidden = !gal;
  if (gal) { projectGallery(); if (S.view === 'projects') syncHash(); return; }
  const sp = projById(S.sel.project);
  if (sp) S.sel.pnode = pjNodeOk(sp, S.sel.pnode); // the tabs and the pane agree on a folder that is gone
  projectTree();
  projectPane(listOnly);
}

// ---- the Galeri: every project as a card, the entry of the view (plans/projects-revamp.md phase 1, design/projects-revamp-
// 2026-12-21/galeri-a.png, background "a Polos": neutral surfaces, the project's colour only in its logo and its bars) ----------
// #projects with no id. A card: logo, name, folder, status, sessions started over 14 days, four module numbers (files, map
// pages, plans, spent; a dash when there are none), the last session with its aura. Map and Plans are read per project in
// the background: the cards show at once and those two numbers follow. Sort is kept per browser (PREF.pjSort).
const PJG_SORTS = [['recent', 'Recent'], ['az', 'A–Z'], ['spend', 'Spend']];
const PJG_PLANS = new Map();       // pid -> 'reading' | 'done': the plans read asked for from here
let pjgQ = '';                     // the search, this page only
let pjgFocus = '';                 // pid of the card with tabindex 0
const pjGalleryOn = () => S.view === 'projects' && !S.projectsOff && !S.sel.project;
const pjMoney = (n) => (n >= 10 ? '$' + Math.round(n).toLocaleString('en-US') : money(n));
// C:\Users\me\code\x -> ~/code/x, as the mock writes a folder
const pjPath = (cwd) => String(cwd || '').replace(/[\\/]+$/, '').replace(/^[a-zA-Z]:[\\/]Users[\\/][^\\/]+/i, '~').replace(/\\/g, '/');
async function pjOpenGallery() {
  if (S.view === 'projects' && !S.sel.project) return;
  if (!(await leaveEditor('project'))) return;
  if (S.sel.project && S.sel.project !== 'new') pjgFocus = S.sel.project; // back on the card it came from
  S.projectDirty = false; EDITING.project = null;
  S.sel.project = null; S.sel.pnode = 'root';
  if (S.view !== 'projects') { showView('projects'); return; }
  renderProjects();
  $('#project-gallery .pjg-card[tabindex="0"]')?.focus();
}
// One pass over the sessions: per project its top-level sessions, how many work now, spent (sub-sessions included), last activity.
function pjgData() {
  const ids = new Set(S.sessions.map((s) => s.id));
  const out = new Map((S.projects || []).map((p) => [p.id, { roots: [], live: 0, spent: 0, last: 0 }]));
  for (const s of S.sessions) {
    const d = out.get(s.projectId); if (!d) continue;
    if (!(s.parentId && ids.has(s.parentId))) d.roots.push(s);
    if (STATUS_TONE[s.status] === 'live') d.live++;
    d.spent += pjSpent(s);
    d.last = Math.max(d.last, pjdLast(s));
  }
  for (const d of out.values()) d.recent = d.roots.reduce((a, s) => (!a || pjdLast(s) > pjdLast(a) ? s : a), null);
  return out;
}
// The two numbers read from the server: the pages of the newest map, the plans in the folder. undefined while reading.
function pjgMapPages(pid) {
  const l = SM_LIST[pid];
  if (!l) { smListFetch(pid); return undefined; } // ui/js/sitemap.js repaints through projectTree() when it is back
  return l.maps.find((x) => !x.error)?.pages || 0;
}
function pjgPlans(pid) {
  const list = plansCached('project', pid);
  if (!list) {
    // a project with no folder (or an old server) answers nothing: a dash once the read is back (the Galeri's card, the Plans tab)
    if (!PJG_PLANS.has(pid)) { PJG_PLANS.set(pid, 'reading'); plansLoad('project', pid).then(() => { PJG_PLANS.set(pid, 'done'); if (S.view === 'projects') projectTree(); }); }
    return PJG_PLANS.get(pid) === 'done' ? 0 : undefined;
  }
  const ok = list.filter((x) => !x.error);
  return { n: ok.length, open: ok.filter((x) => x.status !== 'done' && x.phases?.length).length };
}
function pjgSpark(p, days) {
  const max = Math.max(3, ...days.map((x) => x.n)), total = days.reduce((a, x) => a + x.n, 0);
  const label = `Sessions started per day, ${pjDay(days[0].t)} to today: ${days.map((x) => x.n).join(', ')}`;
  return `<div class="pjg-sp" role="img" aria-label="${esc(label)}" title="${esc(`${total} started in 14 days`)}">${days.map((x, i) => `<i${i === days.length - 1 ? ' class="t"' : ''}${x.n ? ` style="--h:${Math.max(8, Math.round((x.n / max) * 100))}%"` : ''}></i>`).join('')}</div>`;
}
function pjgCard(p, d, focus) {
  const files = projFiles(p).length, pages = pjgMapPages(p.id), pl = pjgPlans(p.id);
  const badge = d.live
    ? `<span class="pjg-badge live"><span class="dot"></span>${d.live} working</span>`
    : `<span class="pjg-badge"><span class="dot"></span>${d.last ? `Idle · ${esc(ago(d.last).replace(/ ago$/, ''))}` : 'No sessions yet'}</span>`;
  // value, label, icon, title; 0 or nothing yet shows a dash, a number still being read shows a quiet dash
  const mod = (v, label, icon, title = '') => { const wait = v === undefined, none = !wait && !v; return `<div class="${wait ? 'wait' : none ? 'no' : ''}"${title ? ` title="${esc(title)}"` : ''}><b>${wait || none ? '–' : esc(String(v))}</b><span>${ico(icon)}${label}</span></div>`; };
  const plansN = pl === undefined ? undefined : typeof pl === 'number' ? pl : pl.n;
  const s = d.recent;
  const last = s
    ? `${avatar(whoName(s) || '?', whoColor(s), 'sm', whoIcon(s))}<span class="t" title="${esc(s.title || 'Untitled')}">${esc(s.title || 'Untitled')}</span><span class="w">${esc(ago(pjdLast(s) || Date.now()))}</span>`
    : '<span class="t none">No sessions yet</span>';
  const said = [p.name, d.live ? `${d.live} working` : d.last ? `idle, last active ${ago(d.last)}` : 'no sessions yet', projSessions(d.roots.length)].join(', ');
  return `<div class="pjg-card${d.live ? ' live' : ''}" role="listitem" tabindex="${focus ? 0 : -1}" data-pid="${esc(p.id)}" style="--pc:${esc(p.color || 'var(--text-off)')}" aria-label="${esc(said)}" title="Open ${esc(p.name)}">
    <div class="pjg-top">${badge}<div class="pjg-id">${projLogo(p, 60)}<div class="pjg-nm"><b>${esc(p.name)}</b><span${p.cwd ? ` title="${esc(p.cwd)}"` : ''}>${p.cwd ? esc(pjPath(p.cwd)) : 'No working folder'}</span></div></div></div>
    <div class="pjg-body">
      <div class="pjg-sprow">${pjgSpark(p, pjdDays(d.roots))}<div class="pjg-tot"><b>${d.roots.length}</b><span>session${d.roots.length === 1 ? '' : 's'}</span></div></div>
      <div class="pjg-mods">${mod(files, 'files', 'file')}${mod(pages, 'pages', 'map', pages ? 'Pages in the newest map' : '')}${mod(plansN, plansN === 1 ? 'plan' : 'plans', 'listcheck', pl && pl.n ? `${pl.open} not finished` : '')}${mod(d.spent > 0 ? pjMoney(d.spent) : 0, 'spent', 'coin', d.spent > 0 ? `${money(d.spent)} spent, sub-sessions included` : '')}</div>
      <div class="pjg-last">${last}</div>
    </div>
  </div>`;
}
function projectGallery() {
  const box = $('#project-gallery'); if (!box) return;
  if (!box._wired) pjgWire(box);
  const data = pjgData(), all = S.projects || [];
  // the head's sentence
  const liveIn = all.filter((p) => data.get(p.id).live), liveN = liveIn.reduce((a, p) => a + data.get(p.id).live, 0);
  const spent = [...data.values()].reduce((a, d) => a + d.spent, 0);
  pjSet($('.pjg-sum', box), [
    `<span>${pjCount(all.length, 'project')}</span>`,
    liveN ? `<span class="on"><span class="dot"></span>${projSessions(liveN)} working in ${liveIn.length === 1 ? esc(liveIn[0].name) : pjCount(liveIn.length, 'project')}</span>` : '<span>Nothing running</span>',
    spent > 0 ? `<span>${pjMoney(spent)} spent in all</span>` : '',
  ].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>'));
  // the cards: filtered, sorted
  const sort = PJG_SORTS.some(([k]) => k === PREF.pjSort) ? PREF.pjSort : 'recent';
  $$('.pjg-sort button', box).forEach((b) => { b.classList.toggle('on', b.dataset.s === sort); b.setAttribute('aria-pressed', String(b.dataset.s === sort)); });
  segThumb($('.pjg-sort', box));
  const q = pjgQ.trim().toLowerCase();
  let list = all.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.cwd || '').toLowerCase().includes(q));
  list = sort === 'az' ? list.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
    : sort === 'spend' ? list.sort((a, b) => data.get(b.id).spent - data.get(a.id).spent || a.name.localeCompare(b.name))
    : list.sort((a, b) => data.get(b.id).last - data.get(a.id).last || (b.createdAt || 0) - (a.createdAt || 0));
  if (!list.some((p) => p.id === pjgFocus)) pjgFocus = list[0]?.id || '';
  const grid = $('.pjg-grid', box);
  const html = !all.length
    ? `<div class="empty pjg-empty">${ico('briefcase')}<div class="t-title">No projects yet</div><p>A project is a name, a working folder and the files every session in it should know.</p><button class="btn sm" type="button" data-new-project>${ico('plus')}New project</button></div>`
    : !list.length ? `<div class="empty pjg-empty">${ico('search')}<div class="t-title">No project matches “${esc(pjgQ.trim())}”</div></div>`
    : list.map((p) => pjgCard(p, data.get(p.id), p.id === pjgFocus)).join('');
  if (grid._h === html) return;
  const had = grid.contains(document.activeElement) ? document.activeElement.closest('.pjg-card')?.dataset.pid : null;
  grid.innerHTML = html; grid._h = html;
  if (had) $(`.pjg-card[data-pid="${CSS.escape(had)}"]`, grid)?.focus();
}
function pjgWire(box) {
  box._wired = true;
  box.innerHTML = `<div class="pjg-in">
    <div class="pjg-head">
      <div class="pjg-ht"><h1>Projects</h1><p class="pjg-sum"></p></div>
      <label class="mx-search pjg-q">${ico('search')}<input type="search" placeholder="Find a project" aria-label="Find a project by name or folder" autocomplete="off" spellcheck="false"></label>
      <div class="seg pjg-sort" role="group" aria-label="Sort projects"><span class="thumb"></span>${PJG_SORTS.map(([k, l]) => `<button type="button" data-s="${k}">${l}</button>`).join('')}</div>
      <button class="btn primary" type="button" data-new-project>${ico('plus')}New project</button>
    </div>
    <div class="pjg-grid" role="list" aria-label="Projects"></div>
  </div>`;
  const q = $('.pjg-q input', box), grid = $('.pjg-grid', box);
  q.value = pjgQ;
  q.addEventListener('input', () => { pjgQ = q.value; projectGallery(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = pjgQ = ''; projectGallery(); }
    else if (e.key === 'ArrowDown' || e.key === 'Enter') { const c = $('.pjg-card[tabindex="0"]', grid); if (c) { e.preventDefault(); c.focus(); } }
  });
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-new-project]')) { pjNewProject(); return; }
    const b = e.target.closest('.pjg-sort button');
    if (b) { if (b.dataset.s === 'recent') delete PREF.pjSort; else PREF.pjSort = b.dataset.s; savePref(); projectGallery(); return; }
    const c = e.target.closest('.pjg-card'); if (c) pjSelect(c.dataset.pid, 'root');
  });
  // the arrows move by card: ← → one, ↑ ↓ one row (as many cards as the grid has columns), Home End; Enter or Space opens
  grid.addEventListener('keydown', (e) => {
    const c = e.target.closest?.('.pjg-card'); if (!c || e.target !== c) return;
    const cs = $$('.pjg-card', grid), i = cs.indexOf(c), k = e.key;
    if (k === 'Enter' || k === ' ') { e.preventDefault(); pjSelect(c.dataset.pid, 'root', { focus: 'tab' }); return; }
    const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length);
    const to = k === 'ArrowRight' ? i + 1 : k === 'ArrowLeft' ? i - 1 : k === 'ArrowDown' ? i + cols : k === 'ArrowUp' ? i - cols : k === 'Home' ? 0 : k === 'End' ? cs.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    const t = cs[to]; if (!t || t === c) return; // the edge: stays put
    cs.forEach((x) => { x.tabIndex = x === t ? 0 : -1; });
    pjgFocus = t.dataset.pid; t.focus(); t.scrollIntoView({ block: 'nearest' });
  });
  grid.addEventListener('focusin', (e) => { const c = e.target.closest?.('.pjg-card'); if (c) pjgFocus = c.dataset.pid; });
}

// ---- inside a project: the rail (left), the hero and the tabs (top) (plans/projects-revamp.md phase 2, design/projects-
// revamp-2026-12-21/bento-a.png "a Polos": nothing coloured behind the hero, the project's colour only in its logo) -----------
// Rail: All projects (back to the Galeri), every project's logo in the server's order (a rail that stays put, not sorted by
// activity) with a blue dot while a session works in it and a bar left of the open one, then + New project. ↑ ↓ Home End move,
// Enter opens. Hero: the 72 px logo, the name, About on two lines at most, chips (folder, git branch, knowledge mod, lead),
// ⋯ and Start a session. Tabs: Overview to Settings, a tablist; ← → Home End move, Enter or Space opens (manual activation:
// a pane like the Map is heavy to build on every arrow). projectTree() keeps its name: plans.js, sitemap.js and dev.js call
// it when a count arrives.
const PJ_TABS = [['root', 'Overview'], ['sessions', 'Sessions'], ['files', 'Files'], ['plans', 'Plans'], ['dev', 'Dev'], ['map', 'Map'], ['knowledge', 'Knowledge'], ['about', 'Settings']];
const pjTabOf = (node) => (String(node || 'root').startsWith('folder:') ? 'files' : String(node || 'root'));
let pjRailFocus = '';   // data-k of the rail button with tabindex 0
let pjTabFocus = '';    // the tab with tabindex 0: the open one, or where the arrows went
function projectTree() {
  if (pjGalleryOn()) { projectGallery(); return; }
  pjRail(); pjTop();
  $('#project-detail')?._pj?.countsArrived?.(); // the Overview's Map, Plan and Dev tiles
}
// innerHTML only when the html changed; the [data-k] button that had the keyboard gets it back.
function pjPaintKeep(box, html) {
  if (!box || box._h === html) return;
  const k = box.contains(document.activeElement) ? document.activeElement.closest('[data-k]')?.dataset.k : null;
  box.innerHTML = html; box._h = html;
  if (k) $(`[data-k="${CSS.escape(k)}"]`, box)?.focus();
}
function pjRail() {
  const rail = $('#project-rail'); if (!rail) return;
  if (S.projectsOff) { pjPaintKeep(rail, ''); return; }
  pjIcons();
  const all = projStatsAll(), cur = S.sel.project, list = S.projects || [];
  const keys = ['all', ...list.map((p) => p.id), 'add'];
  if (!keys.includes(pjRailFocus) || !rail.contains(document.activeElement)) pjRailFocus = cur === 'new' ? 'add' : keys.includes(cur) ? cur : 'all';
  const ti = (k) => (k === pjRailFocus ? 0 : -1);
  const it = (p) => {
    const live = projStats(p, all).live, on = p.id === cur, said = `${p.name}${live ? `, ${projSessions(live)} working` : ''}`;
    return `<button type="button" class="pjr-it${on ? ' on' : ''}" data-k="${esc(p.id)}" tabindex="${ti(p.id)}" title="${esc(said)}" aria-label="${esc(said)}"${on ? ' aria-current="page"' : ''}>${projLogo(p, 40)}${live ? '<span class="pjr-dot" aria-hidden="true"></span>' : ''}</button>`;
  };
  pjPaintKeep(rail, `<button type="button" class="pjr-home" data-k="all" tabindex="${ti('all')}" title="All projects" aria-label="All projects">${ico('layoutgrid')}</button>
    <span class="pjr-sep" aria-hidden="true"></span>
    <div class="pjr-list">${list.map(it).join('')}</div>
    <span class="pjr-sep" aria-hidden="true"></span>
    <button type="button" class="pjr-add${cur === 'new' ? ' on' : ''}" data-k="add" tabindex="${ti('add')}" title="New project" aria-label="New project"${cur === 'new' ? ' aria-current="page"' : ''}>${ico('plus')}</button>`);
}
function wireRail(rail) {
  rail.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    const k = b.dataset.k; pjRailFocus = k;
    if (k === 'all') { pjOpenGallery(); return; }
    if (k === 'add') { pjNewProject(); return; }
    // another project opens on the same tab (from a folder: its Files); from a new project: Overview
    pjSelect(k, S.sel.project === 'new' ? 'root' : pjTabOf(S.sel.pnode), { focus: 'rail' });
  });
  rail.addEventListener('keydown', (e) => {
    const b = e.target.closest?.('[data-k]'); if (!b) return;
    const bs = $$('[data-k]', rail), i = bs.indexOf(b), k = e.key;
    const to = k === 'ArrowDown' ? bs[i + 1] : k === 'ArrowUp' ? bs[i - 1] : k === 'Home' ? bs[0] : k === 'End' ? bs[bs.length - 1] : null;
    if (!to) return;
    e.preventDefault();
    pjRailFocus = to.dataset.k; bs.forEach((x) => { x.tabIndex = x === to ? 0 : -1; }); to.focus(); to.scrollIntoView({ block: 'nearest' });
  });
}
// The aura with the most top-level sessions here ("Lead" on the hero); none while nobody has worked in it.
function pjLead(p) {
  const n = new Map();
  for (const s of S.sessions) {
    if (s.projectId !== p.id || s.parentId || !whoName(s)) continue;
    const x = n.get(whoName(s)) || { s, n: 0 }; x.n++; n.set(whoName(s), x);
  }
  let best = null;
  for (const x of n.values()) if (!best || x.n > best.n) best = x;
  return best;
}
const pjBase = (cwd) => String(cwd || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd;
function pjHeroHtml(p) {
  if (!p) return `<span class="pjh-logo">${projLogoFrom({ ini: 'NP', color: 'var(--text-off)' }, 72)}</span><div class="pjh-b"><h1 class="pjh-n">New project</h1><p class="pjh-ab none">A name and a working folder first; Create makes it.</p></div>`;
  const about = String(p.about || '').trim(), chips = [];
  const chip = (k, mark, text, title, tail = '') => `<button type="button" class="pjh-chip" data-k="${k}" title="${esc(title)}">${mark}<span class="t">${text}</span>${tail}</button>`;
  chips.push(p.cwd ? chip('go-folder', ico('folder'), esc(pjBase(p.cwd)), `${p.cwd} · open it in Explorer`) : chip('go-about', ico('folder'), 'No working folder', 'Pick one in Settings'));
  const g = p.cwd ? devGit(p) : null, on = devOn(p.id); // ui/js/dev.js
  if (g?.repo && !g.error) chips.push(chip('go-dev', ico('branch'), `<span class="mono">${esc(g.detached ? 'detached' : g.branch)}</span>${g.total ? `<span class="m">${g.total} changed</span>` : ''}`, `Git, read only${on ? '; the dev server runs' : ''} · open Dev`, on ? '<span class="dv-on" aria-hidden="true"></span>' : ''));
  const mods = (S.mods || []).filter((m) => m.projectId === p.id);
  if (mods.length) chips.push(chip('go-knowledge', ico('book'), `Knowledge mod: ${esc(mods[0].name)}${mods.length > 1 ? `<span class="m">+${mods.length - 1}</span>` : ''}`, `Mods tied to ${p.name}: ${mods.map((m) => m.name).join(', ')}`));
  const lead = pjLead(p);
  if (lead) chips.push(chip('go-sessions', avatar(whoName(lead.s), whoColor(lead.s), 'sm', whoIcon(lead.s)), `Lead: ${esc(whoName(lead.s))}`, `Most sessions in ${p.name}: ${lead.n} · open Sessions`));
  return `<span class="pjh-logo">${projLogo(p, 72)}</span>
    <div class="pjh-b"><h1 class="pjh-n" title="${esc(about || p.name)}">${esc(p.name)}</h1>
      ${about ? `<p class="pjh-ab" title="${esc(about)}">${esc(about)}</p>` : '<p class="pjh-ab none">No About yet. <button type="button" class="pjh-lk" data-k="go-about">Write one in Settings</button></p>'}
      <div class="pjh-chips">${chips.join('')}</div></div>
    <div class="pjh-act"><button class="btn icon" type="button" data-k="menu" title="More" aria-label="More for ${esc(p.name)}" aria-haspopup="menu">${ico('dots')}</button><button class="btn primary" type="button" data-k="start">${ico('play')}Start a session</button></div>`;
}
// The hero shrinks to one line on every tab but Overview (the Map, Files and the rest need the height), and on Overview too
// in a short window (a small laptop), so the pane keeps most of the screen.
const PJ_SHORT = matchMedia('(max-height: 820px)');
PJ_SHORT.addEventListener('change', () => { if (!pjGalleryOn()) pjTop(); });
function pjTop() {
  const top = $('#project-top'); if (!top) return;
  const p = projById(S.sel.project), isNew = S.sel.project === 'new', panel = $('#project-detail');
  if (S.projectsOff || (!p && !isNew)) { top.hidden = true; panel?.removeAttribute('role'); return; }
  top.hidden = false;
  if (!top._built) { top.innerHTML = '<div class="pjh"></div><div class="pj-tabs" role="tablist"></div>'; top._built = true; }
  pjPaintKeep($('.pjh', top), pjHeroHtml(p));
  const tabs = $('.pj-tabs', top), sel = pjTabOf(S.sel.pnode);
  top.classList.toggle('slim', !!p && (sel !== 'root' || PJ_SHORT.matches)); // the hero as one line: CSS 29c "slim"
  tabs.hidden = !p;
  if (!p) { pjPaintKeep(tabs, ''); panel?.removeAttribute('role'); return; }
  if (!tabs.contains(document.activeElement) || !PJ_TABS.some(([k]) => k === pjTabFocus)) pjTabFocus = sel;
  const pl = pjgPlans(p.id), pages = pjgMapPages(p.id), md = pjMods(p), mods = md.mine.length + md.all.length;
  const cnt = { sessions: projStats(p).roots, files: projFiles(p).length, plans: pl && typeof pl === 'object' ? pl.n : pl, map: pages, knowledge: mods };
  const title = { plans: pl && typeof pl === 'object' && pl.n ? `${pjCount(pl.n, 'plan')}, ${pl.open} not finished` : '', map: pages ? 'Pages in the newest map' : '' };
  tabs.setAttribute('aria-label', p.name);
  pjPaintKeep(tabs, PJ_TABS.map(([k, label]) => {
    const c = cnt[k], dev = k === 'dev' && devOn(p.id);
    return `<button type="button" role="tab" class="pj-tab" id="pj-tab-${k}" data-k="${k}" aria-selected="${k === sel}" aria-controls="project-detail" tabindex="${k === pjTabFocus ? 0 : -1}"${title[k] ? ` title="${esc(title[k])}"` : ''}>${label}${c ? `<em>${esc(String(c))}</em>` : ''}${dev ? '<span class="dv-on" title="Dev server running"></span>' : ''}</button>`;
  }).join(''));
  if (panel) { panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', `pj-tab-${sel}`); }
}
function wireTop(top) {
  top.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    const p = projById(S.sel.project), k = b.dataset.k; if (!p) return;
    if (b.classList.contains('pj-tab')) { pjTabFocus = k; pjSelect(p.id, k, { focus: 'tab' }); return; }
    if (k === 'start') startFromEditor('project', () => newSession({ projectId: p.id }));
    else if (k === 'menu') pjHeroMenu(p, b);
    else if (k === 'go-folder') xpOpen(p.cwd);
    else if (k.startsWith('go-')) pjSelect(p.id, k.slice(3));
  });
  top.addEventListener('keydown', (e) => {
    const t = e.target.closest?.('.pj-tab'); if (!t) return;
    const ts = $$('.pj-tab', top), i = ts.indexOf(t), k = e.key;
    const to = k === 'ArrowRight' ? ts[(i + 1) % ts.length] : k === 'ArrowLeft' ? ts[(i - 1 + ts.length) % ts.length] : k === 'Home' ? ts[0] : k === 'End' ? ts[ts.length - 1] : null;
    if (!to) return;
    e.preventDefault();
    pjTabFocus = to.dataset.k; ts.forEach((x) => { x.tabIndex = x === to ? 0 : -1; }); to.focus();
  });
}
// The hero's ⋯: the folder (open, VS Code, copy), Settings, Delete.
function pjHeroMenu(p, btn) {
  const r = btn.getBoundingClientRect();
  ctxMenu(r.right - 230, r.bottom + 4, [
    ...(p.cwd ? [{ icon: 'folderopen', label: 'Open the folder', run: () => xpOpen(p.cwd) }, { icon: 'code', label: 'Open in VS Code', run: () => xpOpenCode(p.cwd) }, { icon: 'clipboard', label: 'Copy the folder path', run: () => xpCopy(p.cwd) }, '-'] : []),
    { icon: 'sliders', label: 'Settings', run: () => pjSelect(p.id, 'about') },
    { icon: 'trash', label: S.projects.length <= 1 ? 'Delete project (keep at least one)' : 'Delete project…', disabled: S.projects.length <= 1, run: () => deleteProject(projById(p.id) || p) },
  ], btn);
}

// ---- folder and move actions of the Files tab (server: v2 spec 5.3) -----------------------------------------
let PJ_DRAG = null; // { pid, tag } a file row, or { pid, folder } a folder row, while it is dragged
const pjFolderUrl = (pid, name) => `/api/projects/${encodeURIComponent(pid)}/folders${name != null ? '/' + encodeURIComponent(name) : ''}`;
async function pjRenameFolder(pid, from, to) {
  try {
    const out = await projApi('PUT', pjFolderUrl(pid, from), { name: to });
    const now = (out.folders || []).find((x) => x.toLowerCase() === to.toLowerCase()) || to;
    if (S.sel.project === pid && S.sel.pnode === 'folder:' + from) S.sel.pnode = 'folder:' + now;
    projPut(out);
    return true;
  } catch (e) { return e; }
}
async function pjNewFolder(pid) {
  const had = new Set(projById(pid)?.folders || []);
  try {
    const out = await projApi('POST', pjFolderUrl(pid));
    projPut(out);
    return (out.folders || []).find((n) => !had.has(n)) || null;
  } catch (e) { toast(e.message, true); return null; }
}
// A folder with files asks first (plain tone: nothing is lost, its files move to Files); an empty one goes at once.
async function pjDeleteFolder(pid, name) {
  const p = projById(pid); if (!p) return;
  const n = pjInFolder(p, name).length;
  if (n) {
    const a = await modal({ title: `Delete the folder ${name}?`, body: esc(`Its ${pjCount(n, 'file')} move to Files.`), icon: 'folder', tone: 'plain', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Delete folder', kind: 'primary', focus: true }] });
    if (a !== 'ok') return;
  }
  try {
    const out = await projApi('DELETE', pjFolderUrl(pid, name));
    if (S.sel.project === pid && S.sel.pnode === 'folder:' + name) S.sel.pnode = 'files';
    projPut(out);
    toast(n ? `${name} deleted; ${pjCount(n, 'file')} moved to Files` : `${name} deleted`);
  } catch (e) { toast(e.message, true); }
}
// Into `folder` ('' = Files): before `before` (a file of that group) or at its end. The folder it is in already: no request.
async function pjMoveFile(pid, tag, folder, before = null) {
  const f = projFiles(projById(pid)).find((x) => x.tag === tag); if (!f) return false;
  if ((f.folder || '') === folder && !before) return false;
  try {
    projPut(await projApi('PUT', `/api/projects/${encodeURIComponent(pid)}/files/${encodeURIComponent(tag)}`, { folder, ...(before ? { before } : {}) }));
    if ((f.folder || '') !== folder) toast(`Moved ${f.slot} to ${folder || 'Files'}`);
    return true;
  } catch (e) { toast(e.message, true); return false; }
}

// ---- the pane (right): one head for every node, then the node's own body ------------------------------------------------------
function projectPane() {
  const el = $('#project-detail');
  if (S.view === 'projects') syncHash();
  if (S.projectsOff) {
    el.dataset.key = ''; el._pj = null;
    el.innerHTML = `<div class="detail-fill"><div class="empty">${ico('briefcase')}<div class="t-title">${PROJ_OFF.t}</div><p>${PROJ_OFF.p}</p></div></div>`;
    return;
  }
  const saved = projById(S.sel.project);
  if (!saved && S.sel.project !== 'new') {
    el.dataset.key = ''; el._pj = null; S.projectDirty = false; EDITING.project = null;
    el.innerHTML = `<div class="detail-fill"><div class="empty">${ico('briefcase')}<div class="t-title">Pick a project, or make one</div><p>A project gives every session its folder and its important files, each with a handle you can write in a brief.</p></div></div>`;
    return;
  }
  const node = saved ? pjNodeOk(saved, S.sel.pnode) : 'about';
  if (S.sel.pnode !== node) { S.sel.pnode = node; if (S.view === 'projects') syncHash(); }
  const key = `${S.sel.project}/${node}`;
  // the same node: refresh in place, so a rename, a handle edit, a typed note or About's edits stay as they are
  if (el._pj && el.dataset.key === key && el._pj.keep()) { el._pj.refresh(); return; }
  if (node !== 'about') { S.projectDirty = false; EDITING.project = null; }
  el.dataset.key = key;
  el._pj = node === 'root' ? rootPane(el, saved) : node === 'sessions' ? sessionsPane(el, saved) : node === 'plans' ? plansPane(el, saved) : node === 'dev' ? devPane(el, saved) : node === 'map' ? mapPane(el, saved) : node === 'knowledge' ? knowledgePane(el, saved) : node === 'about' ? aboutPane(el, saved) : filesPane(el, saved, node === 'files' ? '' : node.slice(7));
}
// Inside a folder, the folders the tree used to list: "Files › Proto · Notes · Specs". Each opens its folder and takes a
// dragged file (Files: back to the top level); the open one is marked.
function pjCrumbs(node) {
  const folders = projById(S.sel.project)?.folders || [];
  const b = (n, k) => `<button type="button" class="xp-c${k === node ? ' on' : ''}" data-node="${esc(k)}"${k === node ? ' aria-current="page"' : ''} title="${k === 'files' ? 'All files; drop a file here to take it out of its folder' : `Open ${esc(n)}; drop a file here to move it in`}">${esc(n)}</button>`;
  return `${b('Files', 'files')}<span class="xp-cs" aria-hidden="true">${ico('chevron')}</span>${folders.map((n) => b(n, 'folder:' + n)).join('')}`;
}
// The pane's own line under the tabs: what it holds and its actions. The hero above has the logo, the name and Start, so
// no second head. `tile` and `name` stay in the signature for the callers in ui/js/ (dev.js, plans.js, sitemap.js).
const pjHeadHtml = (tile, name, node, sub, actions = '') => `<div class="pj-head pj-bar">
    ${String(node).startsWith('folder:') ? `<nav class="pj-crumbs" aria-label="Folders">${pjCrumbs(node)}</nav>` : ''}<div class="pj-sub">${sub}</div>
    ${actions}
  </div>`;
// What every pane wires the same way: the folder crumbs, and each of them as a drop target for a dragged file.
function pjWirePane(root, p) {
  root.addEventListener('click', (e) => {
    const c = e.target.closest('.pj-crumbs .xp-c'); if (c) pjSelect(p.id, c.dataset.node);
  });
  const crumb = (e) => {
    const c = e.target.closest?.('.pj-crumbs .xp-c[data-node]'), n = c?.dataset.node || '';
    return c && PJ_DRAG?.tag && PJ_DRAG.pid === p.id && (n === 'files' || n.startsWith('folder:')) && !c.classList.contains('on') ? c : null;
  };
  root.addEventListener('dragover', (e) => { const c = crumb(e); $$('.pj-crumbs .xp-c.drop', root).forEach((x) => x !== c && x.classList.remove('drop')); if (!c) return; e.preventDefault(); c.classList.add('drop'); });
  root.addEventListener('drop', (e) => { const c = crumb(e); if (!c) return; e.preventDefault(); e.stopPropagation(); c.classList.remove('drop'); const d = PJ_DRAG, n = c.dataset.node; PJ_DRAG = null; pjMoveFile(p.id, d.tag, n === 'files' ? '' : n.slice(7)); });
}
// Knowledge: the mods that reach this project's sessions, in two groups: tied to this project, and for every project.
// Mods have no page of their own (ui/mods.js: they live in an aura's editor in Crew), so a row opens Crew on the aura that
// carries the mod, with the mod's editor open; a mod on no aura yet opens Crew.
const pjMods = (p) => ({ mine: (S.mods || []).filter((m) => m.projectId === p.id), all: (S.mods || []).filter((m) => !m.projectId) });
function pjModHome(m) {
  const on = [], off = [];
  for (const n of S.nakama) { const s = (n.mods || []).find((x) => x.modId === m.id); if (s) (s.on ? on : off).push(n); }
  return { on, off, aura: on[0] || off[0] || null };
}
async function pjOpenMod(modId) {
  const m = modId && modById(modId), a = m && pjModHome(m).aura;
  if (a && S.sel.crew !== a.id) { if (!(await leaveEditor('crew'))) return; S.crewDirty = false; } // an aura left half edited in Crew asks first
  if (a) { MOD_OPEN = { nakamaId: a.id, modId }; S.sel.crew = a.id; S.crewRow = 'mods'; }
  S.crewTab = 'nakama';
  showView('crew');
}
function knowledgePane(el, p) {
  el.innerHTML = `<div class="pj-in" data-pane="knowledge"><div class="pj-hwrap"></div><div class="pj-kn"></div></div>`;
  const root = $('.pj-in', el), body = $('.pj-kn', root);
  const row = (m) => {
    const h = pjModHome(m), n = m.items?.length || 0;
    const who = h.on.length ? `On ${h.on.map((x) => x.name).join(', ')}` : h.off.length ? `Off on ${h.off.map((x) => x.name).join(', ')}` : 'Not on an aura yet';
    const go = h.aura ? `Open ${m.name} on ${h.aura.name} in Crew` : `Install ${m.name} on an aura in Crew`;
    return `<li><button type="button" class="pj-knr${h.on.length ? '' : ' off'}" data-mod="${esc(m.id)}" title="${esc(go)}">
      <i class="md-dot" style="--av:${esc(m.color || 'var(--text-4)')}" aria-hidden="true"></i>
      <span class="pj-knn"><b>${esc(m.name)}</b>${m.about ? `<small>${esc(m.about)}</small>` : ''}</span>
      <span class="pj-knw">${esc(who)}</span><span class="pj-kni">${n ? pjCount(n, 'item') : 'Empty'}</span>${ico('chevron')}</button></li>`;
  };
  const group = (title, list, none) => `<section class="pj-kng"><h3>${title}<em>${list.length || ''}</em></h3>${list.length ? `<ul class="pj-knl">${list.map(row).join('')}</ul>` : `<p class="pj-kn0">${none}</p>`}</section>`;
  const paint = () => {
    const pj = projById(p.id) || p, { mine, all } = pjMods(pj), riding = [...mine, ...all].filter((m) => pjModHome(m).on.length).length;
    const act = `<div class="btnrow head-act"><button class="btn" type="button" data-crew title="Mods live in each aura's editor in Crew">${ico('book')}Mods in Crew</button></div>`;
    pjSet($('.pj-hwrap', root), pjHeadHtml('', pj.name, 'knowledge', mine.length + all.length ? `${riding} of ${pjCount(mine.length + all.length, 'mod')} ride along in ${esc(pj.name)}'s sessions` : 'Mods ride along in this project\'s sessions', act));
    pjSet(body, mine.length + all.length
      ? group(`Tied to ${esc(pj.name)}`, mine, `None yet. In a mod's editor, set "Rides along in" to ${esc(pj.name)}.`) + group('For every project', all, 'None. A mod set to "All projects" shows here.')
      : `<div class="empty pj-empty">${ico('book')}<div class="t-title">No mods for ${esc(pj.name)} yet</div><p>A mod is a pack of knowledge installed on an aura in Crew. Tie one to this project, or to all projects, and it rides along in this project's sessions.</p></div>`);
  };
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-crew]')) { pjOpenMod(null); return; }
    const r = e.target.closest('.pj-knr[data-mod]'); if (r) pjOpenMod(r.dataset.mod);
  });
  paint();
  pjWirePane(root, p);
  return { keep: () => true, refresh: paint };
}
// Rows a pane moves through with ↑ ↓ Home End (roving tabindex), Enter opens.
function pjRoving(list, sel, open) {
  const rows = () => $$(sel, list);
  const focus = (r) => { if (!r) return; rows().forEach((x) => { x.tabIndex = x === r ? 0 : -1; x.classList.toggle('sel', x === r && x.classList.contains('pj-orow')); }); r.focus(); r.scrollIntoView({ block: 'nearest' }); };
  list.addEventListener('keydown', (e) => {
    const r = e.target.closest?.(sel); if (!r || e.target !== r) return;
    const rs = rows(), i = rs.indexOf(r);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); focus(rs[i + (e.key === 'ArrowDown' ? 1 : -1)]); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); focus(e.key === 'Home' ? rs[0] : rs[rs.length - 1]); }
    else if (e.key === 'Enter') { e.preventDefault(); open(r); }
  });
  return focus;
}

// ---- the Overview's helpers: the numbers, the sentence, the sparkline, the file cards (design/project-dashboard-2026-11-20,
// direction B, kept inside the tiles of phase 3). Every number is one the page already has.
const PJD_DAY = 864e5;
const PJD_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>'; // Lucide arrow-right, as the mock
const pjdMore = (go, text) => `<a href="#" class="db-more" data-go="${go}">${esc(text)}${PJD_ARROW}</a>`;
const pjdLast = (s) => Number(s.updatedAt || s.createdAt) || 0;
const pjSpent = (s) => (s.cost || 0) + (s.liveCost || 0);
// Sessions started per day over the last 14 days (today last), counted from `roots` (top-level sessions).
function pjdDays(roots) {
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(day0); d.setDate(d.getDate() - 13 + i); return { t: d.getTime(), n: 0 }; });
  for (const s of roots) {
    const t = Number(s.createdAt) || 0; if (t < days[0].t) continue;
    let i = 13; while (i > 0 && t < days[i].t) i--;
    days[i].n++;
  }
  return days;
}
// The numbers, counted from S: sessions (sub-sessions included) for working / waiting / spent; top-level ones for the
// sparkline and the list, as the Sessions node counts them.
function pjDashData(p) {
  const ids = new Set(S.sessions.map((s) => s.id));
  const mine = S.sessions.filter((s) => s.projectId === p.id), mineIds = new Set(mine.map((s) => s.id));
  const roots = mine.filter((s) => !(s.parentId && ids.has(s.parentId)));
  const week = Date.now() - 7 * PJD_DAY, cost = pjSpent;
  const days = pjdDays(roots);
  return {
    roots,
    working: mine.filter((s) => STATUS_TONE[s.status] === 'live').length,
    waiting: mine.filter((s) => STATUS_TONE[s.status] === 'wait').length,
    approved: S.reviews.filter((r) => r.type === 'review' && r.status === 'resolved' && r.outcome?.decision === 'approved' && (r.resolvedAt || 0) >= week && mineIds.has(r.sessionId)).length,
    spent: mine.reduce((a, s) => a + cost(s), 0),
    spentWeek: mine.filter((s) => (Number(s.createdAt) || 0) >= week).reduce((a, s) => a + cost(s), 0),
    days,
    recent: [...roots].sort((a, b) => pjdLast(b) - pjdLast(a)).slice(0, 4),
  };
}
// "2 sessions working, 1 waiting for you"; the waiting part opens the Review inbox on this project's first waiting hand-in
// (the inbox has no project filter). No "0 …" phrase.
function pjdSentence(d) {
  const wait = (txt) => `<a href="#" data-go="inbox" title="Open the first one in the review inbox">${txt}</a>`;
  if (d.working && d.waiting) return `${projSessions(d.working)} working, ${wait(`${d.waiting} waiting for you`)}`;
  if (d.working) return `${projSessions(d.working)} working`;
  if (d.waiting) return wait(`${projSessions(d.waiting)} waiting for you`);
  return 'Nothing running right now';
}
// The 14-day sparkline (dataviz: one series, no legend, the head names it; bars with a 3 px round top on a hairline base;
// today in --live, the past in a lighter step of it). Each day has a hit area for the hover tip; the chart takes the keyboard
// (Tab, then ← → Home End) and shows the same tip, read out by a live line.
function pjdSpark(days) {
  const w = 280, h = 52, bw = 13, gap = (w - days.length * bw) / (days.length - 1), max = Math.max(3, ...days.map((x) => x.n));
  const bar = (x, hgt, r = 3) => { const k = Math.min(r, hgt, bw / 2), top = h - hgt; return `M${x},${h}V${top + k}Q${x},${top} ${x + k},${top}H${x + bw - k}Q${x + bw},${top} ${x + bw},${top + k}V${h}Z`; };
  let s = `<line class="spk-0" x1="0" x2="${w}" y1="${h}" y2="${h}"/>`;
  days.forEach((d, i) => { const x = i * (bw + gap); if (d.n) s += `<path class="${i === days.length - 1 ? 'spk-t' : 'spk-p'}" d="${bar(x, Math.max(2, (d.n / max) * (h - 2)))}"/>`; });
  days.forEach((d, i) => { s += `<rect class="spk-hit" data-i="${i}" x="${Math.max(0, i * (bw + gap) - gap / 2)}" y="0" width="${bw + gap}" height="${h}"/>`; });
  const total = days.reduce((a, d) => a + d.n, 0), today = days[days.length - 1].n;
  const label = `Sessions started per day, ${pjDay(days[0].t)} to today: ${days.map((d) => d.n).join(', ')}`;
  return `<div class="spk-h"><span>Sessions started, 14 days</span><b>${total}</b></div>
    <div class="spk-c" tabindex="0" role="group" data-spk="c" aria-label="Sessions started per day. Left and right arrows go through the days"><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}">${s}</svg><div class="ch-tip" hidden></div><span class="sr" aria-live="polite"></span></div>
    <div class="spk-x"><span>${esc(pjDay(days[0].t))}</span><span>Today, ${today}</span></div>`;
}
// A file card's preview: an image (saved in Luma, or a picture in the repo), a note's first lines, a link's host, else
// the type mark at a large size. The mark sits under an image, so a picture that fails to load leaves the mark.
const PJD_NOTE = new Map(); // note URL -> its text once read ('' while reading)
function pjdPreview(p, f, gone, onNote) {
  const miss = gone ? '<span class="pill err dbc-miss">Not found</span>' : '';
  const img = f.kind === 'image' && f.file ? pfUrl(p, f) : f.kind === 'path' && IMG_EXT.test(f.target || '') && !gone ? fileUrl(f.target) : '';
  if (img) return `<div class="dbc-pv">${pfMark(f)}<img src="${esc(img)}" alt="" loading="lazy" draggable="false">${miss}</div>`;
  if (f.kind === 'note') {
    const url = pfUrl(p, f);
    if (url && !PJD_NOTE.has(url)) { PJD_NOTE.set(url, ''); fetch(url).then((r) => (r.ok ? r.text() : '')).then((t) => { PJD_NOTE.set(url, t.trim().slice(0, 400)); onNote(); }).catch(() => {}); }
    const text = PJD_NOTE.get(url) || f.line || '';
    return `<div class="dbc-pv note"><p>${esc(text)}</p></div>`;
  }
  if (f.kind === 'link') return `<div class="dbc-pv">${pfMark(f)}<span class="host">${esc(pfWhere(p, f))}</span></div>`;
  return `<div class="dbc-pv">${pfMark(f)}${miss}</div>`;
}
// A file in Files, selected there (the Files pane selects a [data-tag] element on click).
async function pjShowFile(pid, tag) {
  const f = projFiles(projById(pid)).find((x) => x.tag === tag); if (!f) return;
  await pjSelect(pid, f.folder ? 'folder:' + f.folder : 'files');
  const r = $(`#project-detail [data-tag="${CSS.escape(tag)}"]`);
  if (r) { r.click(); r.scrollIntoView({ block: 'nearest' }); }
}
// Open, as a double-click in Files does: an image, a .md or an .html in the deck's own viewers, any other path in its app, a
// folder in Windows Explorer, a saved file or a link in a tab.
function pjOpenFile(p, f) {
  if (f.kind === 'path' && (IMG_EXT.test(f.target || '') || MD_EXT.test(f.target || '') || HTML_EXT.test(f.target || ''))) return openFile(f.target, '');
  if (f.kind === 'file' && f.path && HTML_EXT.test(f.path)) return openFile(f.path, ''); // a page saved with the project
  // A saved image, note or file: openFile tells the type from the name it is given, so pass one with the file's own ending.
  for (const re of [IMG_EXT, MD_EXT]) if (f.kind !== 'link' && f.file && re.test(f.file)) return openFile(re.test(f.name || '') ? f.name : f.file, '', false, pfUrl(p, f));
  if (f.kind === 'path' || f.kind === 'folder') return xpOpen(f.target);
  const url = pfUrl(p, f); if (url) window.open(url, '_blank', 'noopener');
}
// ---- Overview: a board of tiles (plans/projects-revamp.md phase 3, design/projects-revamp-2026-12-21/bento-a.png "a Polos") ---
// Right now with the 14-day sparkline, Crew here, a mini Map, Pick up where you left off, the Plan ring, Recently added, Dev,
// Spent per model. Every tile has its own empty state; a tile's title opens its tab (Crew and Spent have none). 3 columns,
// then 2, then 1 on a narrow pane (CSS 29d). Numbers come from S; Map, Plans and Dev are read in the background (smNewest,
// pjgPlans, devInfo) and the board paints again through projectTree() when one is back.
const PJ_TILES = [
  ['now', 'Right now', 'activity', 'sessions'], ['crew', 'Crew here', 'users', ''], ['map', 'Map', 'map', 'map'],
  ['pick', 'Pick up where you left off', 'clock', 'sessions'], ['plan', 'Plan', 'listcheck', 'plans'],
  ['files', 'Recently added', 'file', 'files'], ['dev', 'Dev', 'terminal', 'dev'], ['spent', 'Spent', 'coin', ''],
];
// Model families in a fixed categorical slot each (dataviz: colour follows the entity, never its rank); anything else is Other.
const PJ_FAMS = ['Opus', 'Sonnet', 'Fable', 'Haiku', 'Gemini'];
function pjFamily(s) {
  const m = String(s.modelResolved || s.model || '');
  if (s.provider === 'gemini' || /gemini/i.test(m)) return 'Gemini';
  const x = /^claude-([a-z]+)/i.exec(m), f = x ? x[1][0].toUpperCase() + x[1].slice(1).toLowerCase() : '';
  return PJ_FAMS.includes(f) ? f : 'Other';
}
// Every aura that worked here (sub-sessions included), most sessions first; `live` while one of theirs works.
function pjCrew(p) {
  const n = new Map();
  for (const s of S.sessions) {
    if (s.projectId !== p.id || !whoName(s)) continue;
    const x = n.get(whoName(s)) || { s, n: 0, live: false }; x.n++; if (STATUS_TONE[s.status] === 'live') x.live = true; n.set(whoName(s), x);
  }
  return [...n.values()].sort((a, b) => b.n - a.n || whoName(a.s).localeCompare(whoName(b.s)));
}
// The mini map: up to 7 pages from the way in, breadth first along page-to-page links (menu links left out: they tie
// everything to everything), two per row; the links between the shown pages as lines behind them.
const PJ_MINI_ROW = 64, PJ_MINI_BOX = 34;
function pjMiniMap(m) {
  const real = m.pages.filter((x) => x.kind !== 'missing'), byId = new Map(real.map((x) => [x.id, x]));
  const links = m.links.filter((l) => l.kind !== 'menu' && byId.has(l.from) && byId.has(l.to) && l.from !== l.to);
  const out = new Map(); for (const l of links) { if (!out.has(l.from)) out.set(l.from, []); out.get(l.from).push(l.to); }
  const pick = [], seen = new Set(), queue = real.filter((x) => x.entry).map((x) => x.id);
  if (!queue.length && real[0]) queue.push(real[0].id);
  while (pick.length < 7 && queue.length) { const id = queue.shift(); if (seen.has(id)) continue; seen.add(id); pick.push(id); queue.push(...(out.get(id) || [])); }
  for (const x of real) { if (pick.length >= 7) break; if (!seen.has(x.id)) { seen.add(x.id); pick.push(x.id); } }
  const at = new Map(pick.map((id, i) => { const row = Math.floor(i / 2), alone = i === pick.length - 1 && i % 2 === 0; return [id, { x: alone ? 50 : i % 2 ? 73 : 27, y: row * PJ_MINI_ROW }]; }));
  const h = Math.ceil(pick.length / 2) * PJ_MINI_ROW - (PJ_MINI_ROW - PJ_MINI_BOX - 18), drawn = new Set();
  let lines = '';
  for (const l of links) {
    const a = at.get(l.from), b = at.get(l.to), k = [l.from, l.to].sort().join('>'); if (!a || !b || drawn.has(k)) continue;
    drawn.add(k); lines += `<line x1="${a.x}" y1="${a.y + PJ_MINI_BOX / 2}" x2="${b.x}" y2="${b.y + PJ_MINI_BOX / 2}" vector-effect="non-scaling-stroke"/>`;
  }
  const nodes = pick.map((id) => { const pg = byId.get(id), q = at.get(id); return `<span class="bt-mp" style="left:${q.x}%;top:${q.y}px" title="${esc(`${pg.title}${pg.route ? ` · ${pg.route}` : ''}`)}"><span class="bx">${smIco(smKind(pg)[1])}</span><span class="nm">${esc(pg.title)}</span></span>`; }).join('');
  return { html: `<svg class="bt-ml" viewBox="0 0 100 ${h}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${nodes}`, h, pages: real.length, links: links.length };
}
// A tile's quiet empty state: what is missing, one line why, and where to fix it.
const pjEmpty = (t, p, go = '', label = '') => `<div class="bt-e"><b>${t}</b>${p ? `<p>${p}</p>` : ''}${go ? `<a href="#" class="db-more" data-go="${go}">${esc(label)}${PJD_ARROW}</a>` : ''}</div>`;

function rootPane(el, p) {
  el.innerHTML = `<div class="pj-in" data-pane="root"><div class="pj-hwrap"></div><div class="db bd">${PJ_TILES.map(([k]) => `<section class="bt bt-${k}" aria-labelledby="bt-${k}-h"></section>`).join('')}</div></div>`;
  const root = $('.pj-in', el), body = $('.bd', root);
  const me = () => projById(p.id) || p;
  let missing = new Set(), missKey = '', days = [];
  // innerHTML of one tile only when it changed; the row, card or button that had the keyboard gets it back (`keys`: the
  // attributes that name it, comma-separated)
  const put = (part, html, keys) => {
    const box = $(part, body); if (!box || box._h === html) return;
    const a = document.activeElement, key = box.contains(a) ? keys.split(',').find((k) => a.closest(`[${k}]`)) : null, keep = key && a.closest(`[${key}]`).getAttribute(key);
    box.innerHTML = html; box._h = html;
    if (key) { const r = $(`[${key}="${CSS.escape(keep)}"]`, box); if (r) { $$(`[${key}]`, box).forEach((x) => { if (x.hasAttribute('tabindex')) x.tabIndex = x === r ? 0 : -1; }); r.focus(); } }
  };
  // the tile's head: its title (a link to its tab when it has one), then its "All …" link
  const tile = (k, more, inner, key = 'data-go') => {
    const [, label, icon, go] = PJ_TILES.find((t) => t[0] === k);
    const t = go ? `<a href="#" class="bt-tl" data-go="${go}" title="Open ${esc(PJ_TABS.find(([x]) => x === go)?.[1] || label)}">${ico(icon)}<span>${label}</span></a>` : `${ico(icon)}<span>${label}</span>`;
    put(`.bt-${k}`, `<div class="bt-h"><h3 class="bt-t" id="bt-${k}-h">${t}</h3>${more || ''}</div><div class="bt-b">${inner}</div>`, key);
  };
  const paint = () => {
    if (!root.isConnected) return;
    const pj = me(), d = pjDashData(pj), files = projFiles(pj), fresh = !d.roots.length;
    const mine = S.sessions.filter((s) => s.projectId === pj.id);
    // Right now: the answer, approved this week and the last session, a file not found; the sparkline beside it
    const gone = files.filter((f) => missing.has(f.tag));
    const miss = gone.length ? `<p class="ov-n">${ico('alert')}<span>${esc(gone[0].slot)}${gone.length > 1 ? ` and ${pjCount(gone.length - 1, 'more file')} are missing from their places` : ' is missing from its place'} · <a href="#" data-show="${esc(gone[0].tag)}">Show it</a></span></p>` : '';
    const live = mine.find((s) => STATUS_TONE[s.status] === 'live' && !s.parentId) || mine.find((s) => STATUS_TONE[s.status] === 'live'), last = d.recent[0];
    const appr = `<b>${d.approved}</b> hand-in${d.approved === 1 ? '' : 's'} approved this week`;
    const lastLine = last ? `Last: ${esc(whoName(last) || 'No aura')}${last.code ? ` in <b>S-${last.code}</b>` : ''}, ${esc(ago(pjdLast(last) || Date.now()))}` : '';
    const act = fresh ? `<button class="btn sm" type="button" data-start>${ico('play')}Start a session</button>`
      : `<button class="btn sm" type="button" data-open="${esc((live || last).id)}">${ico('play')}${live ? 'Open' : 'Pick up'}${(live || last).code ? ` S-${(live || last).code}` : ''}</button>`;
    days = d.days;
    tile('now', '', `<div class="bt-nw${fresh ? ' one' : ''}"><div class="bt-ans">
        <h2 class="ov-a">${fresh ? 'Nothing has run here yet' : pjdSentence(d)}</h2>
        <p class="ov-s">${fresh ? 'Start a session and this board shows who works on what, what waits for you and what it costs.' : `${appr}<br>${lastLine}`}</p>${miss}
        <div class="bt-act">${act}</div></div>
        ${fresh ? '' : `<div class="spk">${pjdSpark(d.days)}</div>`}</div>`, 'data-show,data-open,data-start,data-spk,data-go');
    // Crew here
    const crew = pjCrew(pj);
    tile('crew', crew.length > 4 ? `<span class="bt-m">+${crew.length - 4} more</span>` : '', crew.length
      ? `<ul class="bt-cw">${crew.slice(0, 4).map((x) => `<li title="${esc(`${whoName(x.s)}: ${projSessions(x.n)} here${x.live ? ', working now' : ''}`)}"><span class="fc">${avatar(whoName(x.s), whoColor(x.s), 'lg', whoIcon(x.s))}${x.live ? '<i class="lv" aria-hidden="true"></i>' : ''}</span><b>${esc(whoName(x.s))}</b><span>${x.n}</span></li>`).join('')}</ul>`
      : pjEmpty('No aura has worked here yet', 'Whoever runs a session in this project shows up here, with how many sessions.'));
    // Map
    const m = smNewest(pj.id);
    if (m === undefined) tile('map', '', '<p class="bt-wait">Reading the map…</p>');
    else if (!m) tile('map', '', pjEmpty('No map yet', 'A map shows every page of the website, its forms and where its buttons go.', 'map', 'Open Map'));
    else {
      const mm = pjMiniMap(m);
      tile('map', pjdMore('map', 'Open'), `${mm.pages ? `<button type="button" class="bt-mm" data-go="map" style="height:${mm.h}px" aria-label="Open the map of ${esc(m.site)}: ${pjCount(mm.pages, 'page')}">${mm.html}</button>` : pjEmpty('The map has no pages', '')}
        <div class="bt-f"><span>${pjCount(mm.pages, 'page')} · ${pjCount(mm.links, 'link')}</span><span>${m.sample ? 'hand-made sample' : `scanned ${esc(pjDay(m.scannedAt))}`}</span></div>`);
    }
    // Pick up where you left off
    tile('pick', fresh ? '' : pjdMore('sessions', `All ${d.roots.length}`), fresh
      ? pjEmpty('No sessions yet', 'Start one with Start a session above; the last three show here.')
      : `<div class="db-sl" role="grid" aria-label="Recent sessions">${d.recent.slice(0, 3).map((s, i) => `<div class="db-srow" role="row" tabindex="${i ? -1 : 0}" data-id="${esc(s.id)}" title="Open in Sessions">
          <span role="gridcell">${avatar(whoName(s) || '?', whoColor(s), 'sm', whoIcon(s))}</span>
          <span class="db-st" role="gridcell"><span class="t" title="${esc(s.title || 'Untitled')}">${esc(s.title || 'Untitled')}</span><span class="w">${esc(whoName(s) || 'No aura')}${s.code ? ` · <span class="mono">S-${s.code}</span>` : ''}</span></span>
          <span role="gridcell">${statusPill(s.status)}</span><span class="ago" role="gridcell">${esc(ago(pjdLast(s) || Date.now()).replace(/ ago$/, ''))}</span></div>`).join('')}</div>`, 'data-id,data-go');
    // Plan: the newest plan that is not finished (else the newest), as a ring of its phases
    const pl = pj.cwd ? pjgPlans(pj.id) : 0, plans = (plansCached('project', pj.id) || []).filter((x) => !x.error && x.phases?.length);
    if (!pj.cwd) tile('plan', '', pjEmpty('No working folder', 'Plans are files in the folder\'s plans/; pick a folder in Settings.', 'about', 'Open Settings'));
    else if (pl === undefined) tile('plan', '', '<p class="bt-wait">Reading plans…</p>');
    else if (!plans.length) tile('plan', '', pjEmpty('No plan yet', 'Big work gets one: plans/&lt;topic&gt;.md, one phase per session.', 'plans', 'Open Plans'));
    else {
      const plan = plans.find((x) => x.status !== 'done') || plans[0], n = plan.phases.length, pd = plan.phases.filter((x) => x.status === 'done').length;
      const ph = plan.current >= 0 ? plan.phases[plan.current] : null, run = ph && phaseRunner(plan, ph), left = plan.total - plan.done;
      tile('plan', pjdMore('plans', plans.length > 1 ? `All ${plans.length}` : 'Open'), `<div class="bt-pl">${planRing(pd, n, 92, { act: plan.status !== 'done', run: false, label: `<b>${pd}/${n}</b><small>phases</small>` })}
        <div class="bt-plt"><b title="${esc(plan.title)}">${esc(plan.title)}</b>
        <p>${ph ? `Phase ${ph.n} · ${esc(ph.name)} ${run ? `runs in S-${run.code}` : 'next'}.` : 'Every phase is done.'}${plan.total ? ` ${left ? `${left} of ${pjCount(plan.total, 'item')} left.` : `All ${pjCount(plan.total, 'item')} done.`}` : ''}</p></div></div>`);
    }
    // Recently added
    const recent = [...files].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 4);
    tile('files', recent.length ? pjdMore('files', `All ${files.length}${(pj.folders || []).length ? ` in ${pjCount(pj.folders.length, 'folder')}` : ''}`) : '', recent.length
      ? `<div class="dbc-g" role="list" aria-label="Recently added files">${recent.map((f, i) => { const g = missing.has(f.tag); return `<div class="dbc${g ? ' gone' : ''}" role="listitem" tabindex="${i ? -1 : 0}" data-tag="${esc(f.tag)}" title="${esc(g ? `${pfFull(f)} was not found` : f.slot)} · click to show it in Files, double-click to open">
        ${pjdPreview(pj, f, g, paint)}
        <div class="dbc-b"><div class="dbc-t"><span class="dbc-mk">${pfMark(f)}</span><span class="dbc-n">${esc(f.slot)}</span></div></div></div>`; }).join('')}</div>`
      : pjEmpty('No files yet', 'Paste a path, attach a file or tag one; each gets a handle you can write in a brief.', 'files', 'Open Files'), 'data-tag,data-go');
    // Dev: the branch, what changed, the last commit, the dev server's script
    if (!pj.cwd) tile('dev', '', pjEmpty('No working folder', 'Pick one in Settings to see its git and run its dev server.', 'about', 'Open Settings'));
    else {
      const info = devInfo(pj), g = info?.git;
      if (!info) tile('dev', '', devHeadBusy.has(pj.id) || !DEV_HEAD[pj.id] ? '<p class="bt-wait">Reading git…</p>' : pjEmpty('Could not read git', 'The Dev tab tries again.', 'dev', 'Open Dev'));
      else {
        const gl = !g?.repo ? `<p class="bt-dn">${{ 'no-git': 'Git is not installed here.', missing: 'The working folder is not there any more.', 'not-repo': 'Not a git repository.' }[g?.reason] || 'No git here.'}</p>`
          : g.error ? `<p class="bt-dn">${ico('alert')} git status failed</p>`
          : `<div class="bt-br">${ico('branch')}<b class="mono">${esc(g.detached ? 'detached HEAD' : g.branch)}</b><span class="bt-ch${g.total ? '' : ' ok'}">${g.total ? `${g.total} changed` : 'clean'}</span></div>
            ${g.commits?.[0] ? `<p class="bt-cm" title="${esc(`${g.commits[0].hash} · ${g.commits[0].author}`)}">“${esc(g.commits[0].subject)}” · ${esc(ago(g.commits[0].at))}</p>` : '<p class="bt-dn">No commits yet.</p>'}`;
        const sv = S.dev?.[pj.id] || info.server || null, on = sv?.status === 'running', script = on ? sv.script : info.defaultScript;
        const run = info.pkg && info.scripts?.length && script
          ? `<div class="bt-run${on ? ' on' : ''}"><span class="dt" aria-hidden="true"></span><span class="mono">npm run ${esc(script)}</span>${on && sv.url ? `<a href="${esc(sv.url)}" target="_blank" rel="noopener">${esc(sv.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : ''}
              <button class="btn icon sm" type="button" data-dev="srv" data-on="${on}" title="${on ? 'Stop the dev server' : `Start npm run ${esc(script)}`}" aria-label="${on ? 'Stop the dev server' : `Start npm run ${esc(script)}`}">${ico(on ? 'stop' : 'play')}</button></div>`
          : `<p class="bt-dn">${info.pkg ? 'package.json has no scripts to run.' : 'No package.json, so no dev server here.'}</p>`;
        tile('dev', '', `${gl}${run}`, 'data-dev,data-go');
      }
    }
    // Spent per model (sub-sessions included): the total, this week, a stacked bar with a legend
    const by = new Map(); for (const s of mine) { const c = pjSpent(s); if (c > 0) by.set(pjFamily(s), (by.get(pjFamily(s)) || 0) + c); }
    const fams = [...by].sort((a, b) => b[1] - a[1]), pct = (v) => { const x = (v / d.spent) * 100; return x < 1 ? '<1%' : `${Math.round(x)}%`; };
    const slot = (f) => (PJ_FAMS.indexOf(f) + 1) || 0;
    tile('spent', '', d.spent > 0
      ? `<div class="bt-sum"><b>${pjMoney(d.spent)}</b><span>${d.spentWeek > 0 ? `${money(d.spentWeek)} on sessions started this week` : 'nothing on sessions started this week'}</span></div>
        <div class="bt-bar" role="img" aria-label="${esc(`Spent per model: ${fams.map(([f, v]) => `${f} ${money(v)}`).join(', ')}`)}">${fams.map(([f, v]) => `<i class="s${slot(f)}" style="flex-grow:${v.toFixed(4)}" title="${esc(`${f}: ${money(v)} (${pct(v).replace('<', 'under ')})`)}"></i>`).join('')}</div>
        <div class="bt-lg">${fams.slice(0, 4).map(([f, v]) => `<span><i class="s${slot(f)}" aria-hidden="true"></i>${f} <b>${pct(v)}</b></span>`).join('')}${fams.length > 4 ? `<span>+${fams.length - 4} more</span>` : ''}</div>`
      : pjEmpty('Nothing spent yet', 'What the sessions here cost shows per model, sub-sessions included.'));
    const key = files.filter((f) => (f.kind === 'path' || f.kind === 'folder') && f.target).map((f) => f.tag + '=' + f.target).join('|');
    if (key !== missKey) { missKey = key; checkMissing(); }
  };
  // Paths and folders that are not there (the Files pane's check): when the pane opens, when they change, on window focus.
  async function checkMissing() {
    const list = projFiles(me()).filter((f) => (f.kind === 'path' || f.kind === 'folder') && f.target), out = new Set();
    for (let i = 0; i < list.length; i += 20) {
      const part = list.slice(i, i + 20);
      try { const r = await api('POST', '/api/path-info', { targets: part.map((f) => f.target) }); (r.kinds || []).forEach((k, j) => { if (k === 'missing') out.add(part[j].tag); }); } catch { return; }
    }
    if ([...out].join() === [...missing].join()) return;
    missing = out; if (el._pj === api_) paint();
  }
  pjWirePane(root, p);
  const go = (to) => {
    if (to === 'inbox') {
      // the inbox has no project filter: open it on this project's first waiting hand-in (sub-sessions included)
      const mine = new Set(S.sessions.filter((s) => s.projectId === p.id).map((s) => s.id));
      const r = pendingReviews().find((x) => mine.has(x.sessionId));
      if (r) { openReview(r.id); return; }
      S.inboxFilter = 'pending'; S.sel.review = null; $$('#inbox-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === 'pending')); showView('inbox'); return; }
    pjSelect(p.id, to);
  };
  // the dev server from the Dev tile: the same routes as the Dev tab (ui/js/dev.js)
  const dev = async (b) => {
    const pj = me(), info = devInfo(pj), on = b.dataset.on === 'true';
    busy(b, true);
    try { devArrived(await projApi('POST', devUrl(pj.id, on ? '/stop' : '/start'), on ? undefined : { script: info?.defaultScript })); }
    catch (e) { toast(e.message, true); busy(b, false); }
  };
  let clickT = null; // a card's click waits for a possible double-click (open) before it goes to Files
  body.addEventListener('click', (e) => {
    const a = e.target.closest('[data-go]'); if (a) { e.preventDefault(); go(a.dataset.go); return; }
    const sh = e.target.closest('[data-show]'); if (sh) { e.preventDefault(); pjShowFile(p.id, sh.dataset.show); return; }
    if (e.target.closest('[data-start]')) { startFromEditor('project', () => newSession({ projectId: p.id })); return; }
    const o = e.target.closest('[data-open]'); if (o) { pjOpenSession(o.dataset.open); return; }
    const dv = e.target.closest('[data-dev]'); if (dv) { dev(dv); return; }
    const r = e.target.closest('.db-srow'); if (r) { pjOpenSession(r.dataset.id); return; }
    const c = e.target.closest('.dbc');
    if (c) { clearTimeout(clickT); if (e.detail > 1) return; c.focus(); clickT = setTimeout(() => pjShowFile(p.id, c.dataset.tag), 300); } // 300 = waits out a double-click, short enough to feel like a click
  });
  body.addEventListener('dblclick', (e) => {
    const c = e.target.closest('.dbc'); if (!c) return;
    clearTimeout(clickT);
    const f = projFiles(me()).find((x) => x.tag === c.dataset.tag); if (f) pjOpenFile(me(), f);
  });
  body.addEventListener('keydown', (e) => {
    const c = e.target.closest?.('.dbc'); if (!c || e.target !== c) return;
    const cs = $$('.dbc', body), i = cs.indexOf(c), k = e.key;
    const to = k === 'ArrowRight' || k === 'ArrowDown' ? cs[i + 1] : k === 'ArrowLeft' || k === 'ArrowUp' ? cs[i - 1] : k === 'Home' ? cs[0] : k === 'End' ? cs[cs.length - 1] : null;
    if (to) { e.preventDefault(); cs.forEach((x) => { x.tabIndex = x === to ? 0 : -1; }); to.focus(); return; }
    if (k === 'Enter') { e.preventDefault(); pjShowFile(p.id, c.dataset.tag); }
  });
  pjRoving(body, '.db-srow', (r) => pjOpenSession(r.dataset.id));
  // the sparkline's tip: the day and its count, on hover or on the day the keyboard is on (spkI)
  let spkI = -1;
  const tipAt = (i) => {
    const tip = $('.spk .ch-tip', body), d = days[i], h = $(`.spk-hit[data-i="${i}"]`, body); if (!tip) return '';
    if (!d || !h) { tip.hidden = true; return ''; }
    const svg = h.ownerSVGElement, box = svg.getBoundingClientRect(), r = h.getBoundingClientRect();
    tip.innerHTML = `<b>${i === days.length - 1 ? 'Today' : esc(pjDay(d.t))}</b> · ${projSessions(d.n)} started`;
    tip.hidden = false;
    const half = tip.offsetWidth / 2; // kept inside the chart's width, so the last days' tip does not run off the pane
    tip.style.left = `${Math.min(Math.max(r.left - box.left + r.width / 2, half), box.width - half)}px`;
    return tip.textContent;
  };
  const spkKey = (i) => {
    spkI = Math.max(0, Math.min(days.length - 1, i));
    $$('.spk-hit', body).forEach((x) => x.classList.toggle('on', Number(x.dataset.i) === spkI));
    const said = tipAt(spkI), live = $('.spk-c .sr', body); if (live) live.textContent = said;
  };
  body.addEventListener('pointerover', (e) => {
    const h = e.target.closest?.('.spk-hit'), tip = $('.spk .ch-tip', body); if (!tip) return;
    if (!h) { tip.hidden = true; return; }
    tipAt(Number(h.dataset.i));
  });
  body.addEventListener('pointerleave', () => { const tip = $('.spk .ch-tip', body); if (tip && !body.querySelector('.spk-c:focus')) tip.hidden = true; });
  body.addEventListener('focusin', (e) => { if (e.target.matches?.('.spk-c')) spkKey(spkI < 0 ? days.length - 1 : spkI); });
  body.addEventListener('focusout', (e) => {
    if (!e.target.matches?.('.spk-c')) return;
    const tip = $('.spk .ch-tip', body); if (tip) tip.hidden = true;
    $$('.spk-hit.on', body).forEach((x) => x.classList.remove('on'));
  });
  body.addEventListener('keydown', (e) => {
    if (!e.target.matches?.('.spk-c')) return;
    const k = e.key, n = days.length;
    const to = k === 'ArrowLeft' || k === 'ArrowDown' ? spkI - 1 : k === 'ArrowRight' || k === 'ArrowUp' ? spkI + 1 : k === 'Home' ? 0 : k === 'End' ? n - 1 : null;
    if (to == null) return;
    e.preventDefault(); spkKey(to);
  });
  // a preview image that does not load: the type mark under it shows
  body.addEventListener('error', (e) => { const i = e.target; if (i?.tagName === 'IMG' && i.closest('.dbc-pv')) i.remove(); }, true);
  // countsArrived: projectTree() calls it when a map, a plans read or a git read is back
  const api_ = { keep: () => true, refresh: paint, countsArrived: paint, checkMissing };
  paint();
  return api_;
}

// The Sessions node: compact rows of the project's top-level sessions, newest first; a click opens one in Sessions. No actions.
function pjOpenSession(id) {
  const s = S.sessions.find((x) => x.id === id); if (!s) return;
  if (S.sessionProject !== 'all' && S.sessionProject !== s.projectId) { S.sessionProject = PREF.sessionProject = 'all'; savePref(); }
  selectSession(id);
}
function sessionsPane(el, p) {
  el.innerHTML = `<div class="pj-in" data-pane="sessions"><div class="pj-hwrap"></div><div class="pj-list" role="grid" aria-label="Sessions of ${esc(p.name)}"></div></div>`;
  const root = $('.pj-in', el), list = $('.pj-list', root);
  let lastHtml = '';
  const paint = () => {
    const me = projById(p.id) || p, st = projStats(me);
    pjSet($('.pj-hwrap', root), pjHeadHtml(projLogo(me, 40), me.name, 'sessions', st.roots ? `${esc(projActivity(st))} · sub-sessions are counted on their row` : 'No sessions yet'));
    const { roots, kids } = sessionTree();
    const mine = roots.filter((s) => s.projectId === me.id).sort((a, b) => (Number(b.updatedAt || b.createdAt) || 0) - (Number(a.updatedAt || a.createdAt) || 0));
    const html = mine.length
      ? `<div class="pj-cols s" role="row"><span role="columnheader">Code</span><span role="columnheader">Title</span><span role="columnheader">Status</span><span class="c-a" role="columnheader">Last active</span></div>`
        + mine.slice(0, 50).map((s, i) => { const k = descendants(s.id, kids).length; return `<div class="pj-srow" role="row" tabindex="${i ? -1 : 0}" data-id="${esc(s.id)}" title="Open in Sessions"><span class="scode-t">${s.code ? `S-${s.code}` : ''}</span><span class="pj-st">${esc(s.title || 'Untitled')}${k ? `<span class="pj-kids">+${k}</span>` : ''}</span><span>${statusPill(s.status)}</span><span class="ago">${esc(ago(Number(s.updatedAt || s.createdAt) || Date.now()))}</span></div>`; }).join('')
        + `<div class="pj-more-link"><a href="#" data-all>Open all ${mine.length} in Sessions</a></div>`
      : `<div class="empty pj-empty">${ico('clock')}<div class="t-title">No sessions in ${esc(me.name)} yet</div><p>Start one with Start a session above, or on the home with this project picked.</p></div>`;
    if (html === lastHtml) return;
    const a = document.activeElement, keep = list.contains(a) ? a.closest('.pj-srow')?.dataset.id : null;
    list.innerHTML = html; lastHtml = html;
    if (keep) { const r = $(`.pj-srow[data-id="${CSS.escape(keep)}"]`, list); if (r) { $$('.pj-srow', list).forEach((x) => { x.tabIndex = x === r ? 0 : -1; }); r.focus(); } }
  };
  paint();
  pjWirePane(root, p);
  pjRoving(list, '.pj-srow', (r) => pjOpenSession(r.dataset.id));
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-all]')) { e.preventDefault(); S.sessionProject = PREF.sessionProject = p.id; savePref(); S.sel.session = null; showView('sessions'); return; }
    const r = e.target.closest('.pj-srow'); if (r) pjOpenSession(r.dataset.id);
  });
  return { keep: () => true, refresh: paint };
}

// About: the only boxed form (v1's editor): the working copy, Save, Delete, and the logo field that saves at once.
// The working folder select of the form: the project's folder, recent ones, "No working folder", Browse…
const pjCwdOptions = (cur) => cwdOptions(cur).replace(`<option value="${BROWSE}"`, `<option value="" data-sub="Sessions start in the folder picked on the home"${cur ? '' : ' selected'}>No working folder</option><option value="${BROWSE}"`);
const PJ_LOGO_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon';
const PJ_LOGO_MAX = 512 * 1024;
// An image for the logo: SVG as it is (512 KB at most), any raster drawn at most 256 px on its longest edge and sent as PNG.
async function prepLogo(file) {
  const type = String(file?.type || '').toLowerCase(), name = String(file?.name || '');
  if (type === 'image/svg+xml' || (!type && /\.svg$/i.test(name))) {
    if (file.size > PJ_LOGO_MAX) throw new Error('The logo is over 512 KB');
    const text = await readFileAs(file, 'text');
    return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text)));
  }
  if (!/^image\/(png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon)$/.test(type) && !/\.(png|jpe?g|webp|gif|ico)$/i.test(name)) throw new Error('Use a PNG, JPEG, WebP, GIF or SVG image');
  const im = await loadImage(await readFileAs(file, 'dataURL'));
  const w = im.naturalWidth || 256, h = im.naturalHeight || 256, scale = Math.min(1, 256 / Math.max(w, h));
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * scale)); cv.height = Math.max(1, Math.round(h * scale));
  const cx = cv.getContext('2d'); cx.imageSmoothingQuality = 'high'; cx.drawImage(im, 0, 0, cv.width, cv.height);
  const out = cv.toDataURL('image/png');
  if (dataBytes(out) > PJ_LOGO_MAX) throw new Error('The logo is over 512 KB');
  return out;
}
function pjLogoHelp(p) {
  if (!p) return 'Saving looks for a logo in the working folder';
  const l = p.logo || {}, where = p.cwd ? esc(cwdLabel(p.cwd)) : '';
  if (l.kind === 'auto') return `Found <span class="mono">${esc(l.source || '')}</span> in ${where} · drop or paste an image on the tile`;
  if (l.kind === 'upload') return 'Your image, 256 px · drop or paste another on the tile';
  if (l.source === 'owner') return 'Auto mark from the name and colour · drop or paste an image on the tile';
  return where ? `No logo found in ${where}; the auto mark is used` : 'No working folder to look in; the auto mark is used';
}
function aboutPane(el, saved) {
  const colors = S.meta.colors || ['#24476b'];
  const used = new Set(S.projects.map((x) => x.color));
  // A working copy: Save sends it. A new project starts with no working folder, so it never takes over another one's.
  const p = saved ? { name: saved.name, color: saved.color, cwd: saved.cwd || '', about: saved.about || '' } : { name: '', color: colors.find((c) => !used.has(c)) || colors[0], cwd: '', about: '' };
  const formKey = (s) => (s ? JSON.stringify([s.id, s.name, s.color, s.cwd, s.about]) : 'new');
  const key0 = formKey(saved);
  S.projectDirty = false; EDITING.project = null; // a fresh render shows what is saved
  const live = () => (saved ? projById(saved.id) || saved : null);
  const tileOf = (size) => (saved ? projLogo({ ...live(), name: p.name || saved.name, color: p.color }, size) : projLogoFrom({ ini: projIni(p.name || 'New project'), color: p.color, seed: p.name.trim() || 'New project' }, size));
  const name = saved ? saved.name : 'New project';
  el.innerHTML = `
    <form class="pj-in" id="pj" data-kind="project" data-pane="about">
      <div class="pj-hwrap">${pjHeadHtml(tileOf(40), name, 'about', saved ? `Created ${esc(pjDay(saved.createdAt))} · name, about and folder go into every session's Project card` : 'Not created yet · saving looks for a logo in the working folder',
        headActions({ del: saved && { id: 'pj-delete', title: 'Delete project' }, saveId: 'pj-save', isNew: !saved, noun: 'project' }))}</div>
      <div class="pj-about"><div class="form"><div class="box">
        <label id="pj-logo-l">Logo <span class="hint-in">shows instead of the colour dot everywhere</span></label>
        <div class="pj-logo-field" id="pj-logo" role="group" aria-labelledby="pj-logo-l">
          <span class="pj-ltile" id="pj-ltile" tabindex="0" title="${saved ? 'Drop or paste an image here' : 'The auto mark until a logo is found or given'}">${tileOf(60)}</span>
          <div class="lf-b">
            <div class="btnrow pj-lchoice" role="group" aria-label="Logo">
              <button class="btn sm" type="button" id="pj-lup"${saved ? '' : ' disabled'}>${ico('image')}Upload…</button>
              <button class="btn sm" type="button" id="pj-lfind"${saved ? '' : ' disabled'}>${ico('search')}Find in folder</button>
              <button class="btn sm" type="button" id="pj-lini"${saved ? '' : ' disabled'}>Auto</button>
            </div>
            <p class="help" id="pj-lhelp">${pjLogoHelp(saved)}</p>
          </div>
          <input type="file" id="pj-lfile" accept="${PJ_LOGO_ACCEPT}" hidden>
        </div>
        <div class="grid2">
          <div><label for="pj-name">Name</label><input type="text" id="pj-name" value="${esc(p.name)}" maxlength="40" required placeholder="e.g. Luma"></div>
          <div><label id="pj-color-l">Colour <span class="hint-in">for the auto mark</span></label><div class="swatches" role="radiogroup" aria-labelledby="pj-color-l">${colors.map((c) => `<button type="button" class="sw" role="radio" aria-checked="${c === p.color}" aria-label="${c}" data-c="${c}" style="--av:${c}"></button>`).join('')}</div></div>
        </div>
        <label for="pj-about">About <span class="hint-in">goes into every session's Project card</span></label>
        <textarea id="pj-about" class="pj-about-ta" rows="3" maxlength="600" placeholder="One paragraph: what the project is, in your words.">${esc(p.about)}</textarea>
        <label for="pj-cwd">Working folder <span class="hint-in">new sessions in this project start here; a change looks for the logo again</span></label>
        <span class="cwd-pick" title="Working folder">${ico('folder')}<select id="pj-cwd" aria-label="Working folder" data-minw="460">${pjCwdOptions(p.cwd)}</select></span>
      </div></div></div>
    </form>`;

  const form = $('#pj', el), cwdSel = $('#pj-cwd', el);
  fitSelect(cwdSel); cwdSel.title = p.cwd || 'No working folder';
  const dirty = () => setDirty('project');
  const tiles = () => pjSet($('#pj-ltile', el), tileOf(60));
  const paintLogo = () => {
    tiles();
    const s = live(), kind = s?.logo?.kind || 'none';
    [['pj-lup', 'upload'], ['pj-lfind', 'auto'], ['pj-lini', 'none']].forEach(([id, k]) => $('#' + id, el).setAttribute('aria-pressed', String(!!s && kind === k)));
    $('#pj-lhelp', el).innerHTML = pjLogoHelp(s);
    const del = $('#pj-delete', el);
    if (del) { const last = S.projects.length <= 1; del.disabled = last; del.title = last ? 'Keep at least one project' : 'Delete project'; del.setAttribute('aria-label', del.title); }
  };
  paintLogo();
  form.addEventListener('input', (ev) => {
    if (ev.target.closest('#pj-logo')) return; // the logo saves at once, outside the form
    dirty();
    if (ev.target.id === 'pj-name') { p.name = ev.target.value; tiles(); }
    if (ev.target.id === 'pj-about') p.about = ev.target.value;
  });
  cwdSel.addEventListener('change', async () => {
    let next = cwdSel.value;
    if (next === BROWSE) {
      cwdSel.value = p.cwd;
      const box = cwdSel.parentElement; cwdSel.disabled = true; box.classList.add('busy');
      try { next = (await api('POST', '/api/pick-folder', { start: p.cwd || S.settings.defaultCwd || '', title: 'Working folder of the project' })).path || null; } catch (e) { toast(e.message, true); next = null; }
      cwdSel.disabled = false; box.classList.remove('busy'); cwdSel.focus();
      if (!next) { fitSelect(cwdSel); cwdSel.title = p.cwd || 'No working folder'; return; }
    }
    p.cwd = next; // only the form: the folder the home starts in is not changed here
    cwdSel.innerHTML = pjCwdOptions(p.cwd); cwdSel.value = p.cwd;
    fitSelect(cwdSel); cwdSel.title = p.cwd || 'No working folder';
    dirty();
  });
  form.addEventListener('click', (ev) => {
    const c = ev.target.closest('.pj-crumbs .xp-c'); if (c && (saved || c.dataset.node === 'gallery')) { pjSelect(saved?.id, c.dataset.node); return; }
    const b = ev.target.closest('.sw'); if (!b) return;
    p.color = b.dataset.c; $$('.sw', el).forEach((x) => x.setAttribute('aria-checked', String(x === b))); tiles(); dirty();
  });
  // the logo: saved at once (spec 2.4)
  const logoCall = async (btn, method, url, body, said) => {
    busy(btn, true);
    try { const out = await projApi(method, url, body); projPut(out); toast(typeof said === 'function' ? said(out) : said); }
    catch (e) { toast(e.message, true); }
    busy(btn, false);
  };
  const logoUrl = saved ? `/api/projects/${encodeURIComponent(saved.id)}/logo` : '';
  const upload = async (file) => {
    if (!saved || !file) return;
    let data; try { data = await prepLogo(file); } catch (e) { toast(e.message, true); return; }
    await logoCall($('#pj-lup', el), 'POST', logoUrl, { data }, 'Logo saved');
  };
  if (saved) {
    $('#pj-lup', el).onclick = () => $('#pj-lfile', el).click();
    $('#pj-lfile', el).onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(f); };
    $('#pj-lfind', el).onclick = (e) => logoCall(e.currentTarget, 'POST', logoUrl + '/find', null, (out) => (out.found ? `Found ${out.logo?.source || 'a logo'}` : `No logo in ${out.cwd ? cwdLabel(out.cwd) : 'the working folder'}; the auto mark is used`));
    $('#pj-lini', el).onclick = (e) => logoCall(e.currentTarget, 'DELETE', logoUrl, null, 'Auto mark saved');
    const tile = $('#pj-ltile', el), field = $('#pj-logo', el);
    const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    tile.addEventListener('dragover', (e) => { if (!has(e)) return; e.preventDefault(); e.stopPropagation(); tile.classList.add('drop'); });
    tile.addEventListener('dragleave', () => tile.classList.remove('drop'));
    tile.addEventListener('drop', (e) => { if (!has(e)) return; e.preventDefault(); e.stopPropagation(); tile.classList.remove('drop'); upload(e.dataTransfer.files[0]); });
    field.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => /^image\//.test(x.type)); if (!f) return; e.preventDefault(); upload(f); });
    tile.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#pj-lfile', el).click(); } });
  }
  const save = async () => {
    if (!form.reportValidity()) return false;
    const body = { name: $('#pj-name', el).value, color: p.color, cwd: p.cwd || '', about: $('#pj-about', el).value };
    busy($('#pj-save', el), true);
    try {
      const out = saved ? await projApi('PUT', `/api/projects/${saved.id}`, body) : await projApi('POST', '/api/projects', body);
      S.projectDirty = false; S.sel.project = out.id;
      if (!saved) S.sel.pnode = 'root';
      upsert(S.projects, out); renderProjects(); toast(`${out.name} saved`);
      $('#home')?._ns?.sync(); paintSessionProject();
      return true;
    } catch (e) { toast(e.message, true); busy($('#pj-save', el), false); syncSaveBtn('project'); return false; }
  };
  form.onsubmit = (ev) => { ev.preventDefault(); save(); };
  EDITING.project = { noun: 'project', name: saved ? saved.name : '', save };
  syncSaveBtn('project');
  const del = $('#pj-delete', el);
  if (del) del.onclick = () => deleteProject(live());
  // the same project: keep the form while it has edits or while its saved fields did not change; the logo repaints itself
  return { keep: () => S.projectDirty || formKey(live()) === key0, refresh: paintLogo };
}
// Delete: its sessions move to the project picked in the confirm (every session belongs to one).
async function deleteProject(saved) {
  const all = projStatsAll();
  const others = projSorted(all).filter((x) => x.id !== saved.id);
  if (!others.length) return;
  const n = projStats(saved, all).all;
  let moveTo = others[0].id;
  const opts = others.map((x) => `<option value="${esc(x.id)}"${projOptAttrs(x)} data-meta="${projStats(x, all).roots}">${esc(x.name)}</option>`).join('');
  const body = `${n ? `Its ${projSessions(n)} move to <span class="cwd-pick pj-move-to">${projLogo(others[0], 16)}<select id="pj-move-to" aria-label="Move its sessions to" data-minw="220">${opts}</select></span>. ` : ''}Its saved images and notes are removed; files in the repo are not touched.`;
  const asked = modal({ title: `Delete the project ${saved.name}?`, body, icon: 'trash', tone: 'danger', actions: [{ id: 'cancel', label: 'Cancel', focus: true }, { id: 'ok', label: 'Delete project', kind: 'destroy', icon: 'trash' }] });
  // the modal is in the page now: follow its select
  const sel = $('#pj-move-to');
  if (sel) { fitSelect(sel); sel.title = others[0].name; sel.onchange = () => { moveTo = sel.value; const p = projById(moveTo); if (p) sel.previousElementSibling.replaceWith(projLogoEl(p, 16)); fitSelect(sel); sel.title = p?.name || ''; }; }
  if ((await asked) !== 'ok') return;
  try {
    const out = await projApi('DELETE', `/api/projects/${saved.id}${n ? `?moveTo=${encodeURIComponent(moveTo)}` : ''}`);
    S.projects = S.projects.filter((x) => x.id !== saved.id);
    S.projectDirty = false; S.sel.project = null; S.sel.pnode = 'root';
    if (S.sessionProject === saved.id) { S.sessionProject = PREF.sessionProject = 'all'; savePref(); }
    projectsArrived();
    toast(out.moved ? `${saved.name} deleted; ${projSessions(out.moved)} moved to ${projById(moveTo)?.name || 'the other project'}` : `${saved.name} deleted`);
  } catch (e) { toast(e.message, true); }
}

// ---- Files and a folder: Drive style (direction B, design/project-dashboard-2026-11-20/directions.md), saved at once --------
// Grid (the default): at Files the folder tiles, then a card per file; the Details panel on the right shows the selected
// card, or the folder itself when nothing is selected. List: the v2 Explorer rows, unchanged. The switch and the panel are
// remembered per browser (PREF.pjFilesView, PREF.pjDetails). Click selects, double-click / Enter opens, F2 renames, Delete
// removes, the arrows move by card (↑ ↓ in the list), Alt+← / Alt+→ (Alt+↑ / ↓ kept) move in the group, Esc clears, ⋯ or
// right-click for the menu (Move to <folder>). A card dragged between cards reorders (a 2 px upright line shows where; a
// horizontal one between rows in the list), onto a folder tile or row, a folder node, the Files node or the Files crumb
// moves it; a tile dragged onto a tile reorders the folders. The handle pill turns into an input on the card and in the
// panel; a refusal keeps it open with the server's message under it. Under a 760 px pane the panel is a drawer over the
// grid: a click on a card opens it, Esc or × closes it.
// Icons only this pane draws (Lucide), added to the app's set on first use (this file loads before ui/js/core.js defines ICONS).
const PJ_ICONS = {
  layoutgrid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  panelright: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
  chevdown: '<path d="m6 9 6 6 6-6"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
};
const pjIcons = () => { for (const k in PJ_ICONS) if (!ICONS[k]) ICONS[k] = PJ_ICONS[k]; };
// A preview that did not load (a moved repo image, a folder the server does not serve): the mark under it shows instead.
const PJ_PV_BROKEN = new Set();
document.addEventListener('error', (e) => { const i = e.target; if (i?.tagName !== 'IMG' || !i.hasAttribute('data-pv')) return; PJ_PV_BROKEN.add(i.getAttribute('src')); i.parentElement?.classList.add('pv-broken'); i.remove(); }, true);
// The preview of a file: a saved image (/project-files/…) or an image in the repo (/api/file?path=), a note's first line, a
// link's host under its mark, else the v2 type mark at a large size. A file not found says so on it. Nothing from the web.
function pjPreview(p, f, cls, gone) {
  const miss = gone ? '<span class="pill err pjd-miss">Not found</span>' : '';
  const src = gone ? '' : f.kind === 'image' ? pfUrl(p, f) : f.kind === 'path' && IMG_EXT.test(f.target || '') ? fileUrl(f.target) : '';
  const inner = f.kind === 'link' ? `${pfMark(f)}<span class="host">${esc(pfWhere(p, f))}</span>` : pfMark(f);
  if (src && !PJ_PV_BROKEN.has(src)) return `<div class="${cls}${/\.svg$/i.test(f.target || f.name || '') ? ' fit' : ''}"><span class="pv-mk">${inner}</span><img src="${esc(src)}" alt="" draggable="false" loading="lazy" data-pv></div>`;
  if (f.kind === 'note') return `<div class="${cls} note"><p>${esc(f.name || f.slot)}</p>${miss}</div>`;
  return `<div class="${cls}">${inner}${miss}</div>`;
}
const pjDate = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
let pjFilesRO = null; // watches the open Files pane's width (panel or drawer)
const pjOrd = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function filesPane(el, saved, folder) {
  pjIcons();
  const id = saved.id, inFolder = folder !== '';
  const me = () => projById(id);
  const fileOf = (tag) => projFiles(me()).find((f) => f.tag === tag);
  const fileUrlOf = (tag) => `/api/projects/${encodeURIComponent(id)}/files/${encodeURIComponent(tag)}`;
  const node = inFolder ? 'folder:' + folder : 'files';
  const vbtn = (v, icon, label) => `<button type="button" data-v="${v}" title="${label}" aria-label="${label}">${ico(icon)}</button>`;
  el.innerHTML = `<div class="pj-in" data-pane="files">
      <div class="pj-hwrap"></div>
      <div class="pj-tools"><button class="btn sm" type="button" id="pj-new" aria-haspopup="menu" aria-expanded="false" title="New folder, attach, tag or paste">${ico('plus')}<span class="l">New</span><span class="pjd-chev">${ico('chevdown')}</span></button><button type="button" id="pj-folder" class="vh" tabindex="-1" aria-hidden="true">Tag files or folders (Ctrl+Shift+E)</button><span class="pjd-gap"></span><button class="btn icon quiet sm pjd-dt" type="button" id="pj-details" aria-label="Details" aria-controls="pj-dp">${ico('panelright')}</button><div class="pjd-vt" role="group" aria-label="View">${vbtn('grid', 'layoutgrid', 'Grid')}${vbtn('list', 'list', 'List')}</div></div>
      <div class="pjd-wrap"><div class="pj-list" id="pj-flist" role="grid" aria-label="${inFolder ? `Files in ${esc(folder)}` : 'Files'}" tabindex="-1"></div><aside class="pjd-dp" id="pj-dp" aria-label="Details"></aside></div>
      <div id="pj-tray" class="pj-tray"></div>
      <div class="pj-foot"><textarea id="pj-ta" class="pj-ta" rows="1" placeholder="Paste a path, a folder, a screenshot, a link or a note${inFolder ? `: it lands in ${esc(folder)}` : ''}" aria-label="Add files${inFolder ? ` to ${esc(folder)}` : ''}"></textarea><span class="xp-help" title="Enter adds a typed note; paths, links and images are added as you paste them">Saved at once</span></div>
    </div>`;
  const root = $('.pj-in', el), list = $('#pj-flist', el), dp = $('#pj-dp', el);
  const ITEM = '.pj-row[data-k], .pjd-tile, .pjd-card';
  let grid = PREF.pjFilesView !== 'list';
  let drawer = false;       // under a 760 px pane: the panel slid over the grid
  let editing = null;       // { tag, value, err, where: 'item' | 'panel' }: the handle being changed
  let renaming = null;      // { k: 'f:<tag>' | 'd:<name>', value, err, where }: a name being changed in place
  let missing = new Set();  // tags of paths and folders that are not there
  let sel = null;           // the selected item: 'f:<tag>' | 'd:<name>'
  let drawing = false, lastHtml = '', lastPanel = '', dragFrom = null;
  const busyTags = new Set();
  const narrow = () => root.clientWidth > 0 && root.clientWidth <= 760; // the container query's max-width (.pj-pane, ui/style.css)

  const head = () => {
    const p = me(), files = pjInFolder(p, folder);
    const sub = inFolder
      ? `${files.length ? pjCount(files.length, 'file') : 'Empty'} · drag a file onto another folder above to move it`
      : `${esc(pjFilesSummary(p))} · every session in ${esc(p.name)} gets this list; ${projFiles(p).some((f) => f.handle) ? `type <span class="rtag k-proj">@${esc(projFiles(p).find((f) => f.handle).handle)}</span> to hand one over` : 'each file gets a handle to write in a brief'}`;
    pjSet($('.pj-hwrap', root), pjHeadHtml('', p.name, node, sub));
  };
  // the view switch, the panel toggle, the drawer: the panel shows in the grid only; wide by PREF, narrow while opened
  function layout() {
    const shown = grid && (narrow() ? drawer : PREF.pjDetails !== false);
    root.dataset.view = grid ? 'grid' : 'list';
    dp.classList.toggle('open', shown);
    dp.classList.toggle('drawer', narrow());
    const t = $('#pj-details', root);
    t.setAttribute('aria-pressed', String(shown)); t.disabled = !grid;
    t.title = grid ? (shown ? 'Hide details' : 'Show details') : 'Details show in the grid view';
    $$('.pjd-vt button', root).forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.v === 'grid') === grid)));
  }
  const err = (e) => (e ? `<p class="pf-err" role="alert">${esc(e)}</p>` : '');
  const rnInput = (k, label) => `<input type="text" class="pj-rn" value="${esc(renaming.value)}" maxlength="${k[0] === 'd' ? 30 : 40}" aria-label="${esc(label)}"${renaming.err ? ' aria-invalid="true"' : ''} spellcheck="false" autocomplete="off">`;
  const rnHere = (k, where = 'item') => renaming && renaming.k === k && (renaming.where || 'item') === where;
  const nameCell = (k, text, label) => (rnHere(k)
    ? `<span class="pj-n" role="gridcell">${rnInput(k, label)}</span>`
    : `<span class="pj-n" role="gridcell" title="${esc(text)}">${esc(text)}</span>`);
  // the ⋯ button sits in its own cell (a row of the grid holds cells only)
  const moreBtn = (label) => `<button type="button" class="xp-more" tabindex="-1" aria-label="More for ${esc(label)}" aria-haspopup="menu">${ico('dots')}</button>`;
  const moreCell = (label) => `<span class="pj-mo" role="gridcell">${moreBtn(label)}</span>`;
  const edHere = (tag, where = 'item') => (editing && editing.tag === tag && (editing.where || 'item') === where ? editing : null);
  // `card`: the pill on a grid card is no Tab stop of its own (the card is, by the grid's roving focus); the mouse still
  // edits it there, the keyboard in the panel
  const handleHtml = (f, where = 'item', card = false) => {
    const ed = edHere(f.tag, where);
    return ed
      ? `<span class="pf-hedit${ed.err ? ' err' : ''}">@<input type="text" class="pf-hin" value="${esc(ed.value)}" aria-label="Handle of ${esc(f.slot)}"${ed.err ? ' aria-invalid="true"' : ''} maxlength="21" spellcheck="false" autocomplete="off"></span>`
      : `<button type="button" class="rtag k-proj pf-handle"${card ? ' tabindex="-1"' : ''} title="@${esc(f.handle)} · click to change it" aria-label="Handle @${esc(f.handle)}. Change it">@${esc(f.handle)}</button>`;
  };
  // ---- list view: the v2 rows ----
  function folderHtml(p, n) {
    const k = 'd:' + n, c = pjInFolder(p, n).length;
    return `<div class="pj-row dir${sel === k ? ' sel' : ''}" role="row" tabindex="-1" data-k="${esc(k)}" data-folder="${esc(n)}" aria-label="Folder ${esc(n)}, ${pjCount(c, 'file')}">
      <span class="pj-mk" role="gridcell"><span class="xp-fi d">${ico('mfolder')}</span></span>${nameCell(k, n, `Name of the folder ${n}`)}<span class="pj-h" role="gridcell"></span>
      <span class="pj-l2"><span class="pj-where" role="gridcell">${c ? pjCount(c, 'file') : 'Empty'}</span><span class="pj-nt" role="gridcell"></span></span><span class="pj-added" role="gridcell"></span>
      ${moreCell(n)}
      ${rnHere(k) ? err(renaming.err) : ''}
    </div>`;
  }
  function rowHtml(p, f) {
    const k = 'f:' + f.tag, gone = missing.has(f.tag), full = pfFull(f), ed = edHere(f.tag);
    return `<div class="pj-row${gone ? ' gone' : ''}${sel === k ? ' sel' : ''}" role="row" tabindex="-1" data-k="${esc(k)}" data-tag="${esc(f.tag)}"${refFsAttrs(f)}${gone ? ` title="${esc(full)} was not found. It stays listed and the card says so."` : ''}>
      <span class="pj-mk" role="gridcell">${pfMark(f)}</span>${nameCell(k, f.slot, `Name of ${f.slot}`)}<span class="pj-h" role="gridcell">${handleHtml(f)}</span>
      <span class="pj-l2"><span class="pj-where" role="gridcell" title="${esc(full)}"><span class="p">${esc(pfWhere(p, f))}</span>${gone ? '<span class="pf-miss">Not found</span>' : ''}</span><span class="pj-nt" role="gridcell"><input type="text" class="pf-line" value="${esc(f.line || '')}" maxlength="120" placeholder="Add a note" aria-label="Note on ${esc(f.slot)}" autocomplete="off"></span></span>
      <span class="pj-added" role="gridcell">${esc(pjDay(f.addedAt))}</span>
      ${moreCell(f.slot)}
      ${ed?.err ? err(ed.err) : rnHere(k) ? err(renaming.err) : ''}
    </div>`;
  }
  // ---- grid view: folder tiles and file cards ----
  function tileHtml(p, n) {
    const k = 'd:' + n, c = pjInFolder(p, n).length;
    return `<div class="pjd-tile${sel === k ? ' sel' : ''}" role="row" tabindex="-1" data-k="${esc(k)}" data-folder="${esc(n)}" aria-label="Folder ${esc(n)}, ${c ? pjCount(c, 'file') : 'empty'}" title="Double-click to open · drop a file here to move it">
      <span class="xp-fi d">${ico('mfolder')}</span>${rnHere(k) ? `<span class="n">${rnInput(k, `Name of the folder ${n}`)}</span>` : `<span class="n">${esc(n)}</span>`}<span class="m">${c || 'Empty'}</span>${moreBtn(n)}
      ${rnHere(k) ? err(renaming.err) : ''}
    </div>`;
  }
  function cardHtml(p, f) {
    const k = 'f:' + f.tag, gone = missing.has(f.tag), ed = edHere(f.tag);
    const tip = gone ? `${pfFull(f)} was not found. It stays listed and the card says so.` : f.slot;
    return `<div class="pjd-card${gone ? ' gone' : ''}${sel === k ? ' sel' : ''}" role="row" tabindex="-1" data-k="${esc(k)}" data-tag="${esc(f.tag)}"${refFsAttrs(f)} aria-label="${esc(f.slot)}${f.handle ? `, @${esc(f.handle)}` : ''}${gone ? ', not found' : ''}" aria-keyshortcuts="Shift+F10 ContextMenu" aria-description="Enter opens it, F2 renames it, Shift+F10 or the Menu key opens More" title="${esc(tip)}">
      ${pjPreview(p, f, 'pjd-pv', gone)}
      <div class="pjd-b"><div class="pjd-t"><span class="pjd-mk">${pfMark(f)}</span>${rnHere(k) ? `<span class="pjd-n">${rnInput(k, `Name of ${f.slot}`)}</span>` : `<span class="pjd-n">${esc(f.slot)}</span>`}${moreBtn(f.slot)}</div>
      <div class="pjd-h">${handleHtml(f, 'item', true)}<span class="ad">${esc(pjDay(f.addedAt))}</span></div>
      ${ed?.err ? err(ed.err) : rnHere(k) ? err(renaming.err) : ''}</div>
    </div>`;
  }
  const keysOf = (p) => [...(inFolder ? [] : (p.folders || []).map((n) => 'd:' + n)), ...pjInFolder(p, folder).map((f) => 'f:' + f.tag)];
  const emptyHtml = () => (inFolder
    ? `<div class="empty pj-empty">${ico('folder')}<div class="t-title">${esc(folder)} is empty</div><p>Drag files here, paste a path below or pick them with Tag files. They land in ${esc(folder)}.</p><button class="btn sm quiet" type="button" data-tag-files>${ico('folder')}Tag files or folders</button></div>`
    : `<div class="empty pj-empty">${ico('folder')}<div class="t-title">No files yet</div><p>Paste a path below, attach a file or pick one with Tag files. Make folders to group them.</p></div>`);
  // Redraw only when something changed; the focused field (and what was typed in it) comes back.
  function draw(flash = []) {
    const p = me(); if (!p) return;
    const files = pjInFolder(p, folder), folders = inFolder ? [] : p.folders || [];
    const keys = keysOf(p);
    if (sel && !keys.includes(sel)) sel = null;
    const focusK = sel || keys[0];
    let html;
    if (!files.length && !folders.length) html = emptyHtml();
    else if (grid) {
      html = (folders.length ? `<div class="pjd-l" id="pjd-lf">Folders</div><div class="pjd-tiles" role="rowgroup" aria-labelledby="pjd-lf">${folders.map((n) => tileHtml(p, n)).join('')}</div>` : '')
        + (files.length ? `${folders.length ? '<div class="pjd-l" id="pjd-lc">Files</div>' : ''}<div class="pjd-grid" role="rowgroup"${folders.length ? ' aria-labelledby="pjd-lc"' : ''}>${files.map((f) => cardHtml(p, f)).join('')}</div>` : '');
    } else {
      const cols = `<div class="pj-cols" role="row"><span role="columnheader" aria-label="Kind"></span><span role="columnheader">Name</span><span role="columnheader">Handle</span><span class="c-w" role="columnheader">Where</span><span class="c-nt" role="columnheader">Note</span><span class="c-a" role="columnheader">Added</span><span role="columnheader" aria-label="Actions"></span></div>`;
      html = cols + folders.map((n) => folderHtml(p, n)).join('') + files.map((f) => rowHtml(p, f)).join('');
    }
    if (html !== lastHtml || flash.length) {
      const a = document.activeElement, row = a && list.contains(a) ? a.closest(ITEM) : null;
      const cls = row && (a === row ? 'row' : ['pf-line', 'pf-hin', 'pf-handle', 'pj-rn', 'xp-more'].find((c) => a.classList.contains(c)));
      const keep = cls ? { k: row.dataset.k, cls, value: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
      drawing = true; list.innerHTML = html; lastHtml = html; drawing = false;
      const fr = focusK && rowByK(focusK); if (fr) fr.tabIndex = 0;
      if (keep) {
        const r = rowByK(keep.k);
        let t = !r ? null : keep.cls === 'row' ? r : r.querySelector('.' + keep.cls);
        if (r && !t && keep.cls === 'pf-hin') t = r.querySelector('.pf-handle');
        if (r && !t && keep.cls === 'pf-handle') t = r.querySelector('.pf-hin');
        if (r && !t) t = r;
        if (t) {
          if (keep.value !== undefined && 'value' in t && (keep.cls === 'pf-line' || keep.cls === 'pj-rn')) t.value = keep.value;
          t.focus();
          if (keep.s != null && t.setSelectionRange) { try { t.setSelectionRange(keep.s, keep.e); } catch {} }
        }
      }
      if (flash.length) {
        const rows = flash.map((tag) => list.querySelector(`[data-tag="${CSS.escape(tag)}"]`)).filter(Boolean);
        rows.forEach((r) => r.classList.add('new'));
        if (rows[0]) { setSel(rows[0].dataset.k, false); rows[0].scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); }
      }
    }
    drawPanel();
  }
  const rowByK = (k) => list.querySelector(`:is(${ITEM})[data-k="${CSS.escape(k)}"]`);
  function setSel(k, focus = true) {
    sel = k;
    $$(ITEM, list).forEach((r) => { const on = r.dataset.k === k; r.classList.toggle('sel', on); r.tabIndex = on ? 0 : -1; });
    const r = k && rowByK(k); if (r && focus) { r.focus(); r.scrollIntoView({ block: 'nearest' }); }
    drawPanel();
  }
  // Esc / a click on the empty grid: nothing selected (the panel shows the folder); the keyboard stays where it was
  function clearSel() {
    if (!sel) return;
    const r = rowByK(sel); sel = null;
    $$(ITEM, list).forEach((x) => x.classList.remove('sel'));
    if (r) r.tabIndex = 0;
    drawPanel();
  }

  // ---- the Details panel: the selected file, or the folder (a selected tile, the open folder, Files) ----
  function subject() {
    const p = me();
    if (sel?.startsWith('f:')) { const f = fileOf(sel.slice(2)); if (f) return { f }; }
    if (sel?.startsWith('d:')) return { d: sel.slice(2), tile: true };
    return inFolder ? { d: folder } : { root: true };
  }
  function panelFile(p, f) {
    const k = 'f:' + f.tag, gone = missing.has(f.tag), full = pfFull(f), url = pfUrl(p, f), ed = edHere(f.tag, 'panel');
    const isPath = f.kind === 'path' || f.kind === 'folder';
    const opts = [['', 'Files'], ...(p.folders || []).map((n) => [n, n])].map(([v, l]) => `<option value="${esc(v)}"${(f.folder || '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
    const open = isPath || url ? `<button class="btn sm" type="button" data-act="open" data-f="open" title="${isPath ? 'Open, as a double-click does; Open in VS Code and the rest are under ⋯' : ''}">${ico('external')}${f.kind === 'link' ? 'Open the link' : 'Open'}</button>` : '';
    return `<div class="pjd-top"><span class="t">Details</span><button class="btn icon quiet sm" type="button" data-act="close" data-f="close" aria-label="Close details" title="Close details">${ico('x')}</button></div>
      ${pjPreview(p, f, 'pjd-dpv', gone)}
      <div class="pjd-dn">${rnHere(k, 'panel') ? rnInput(k, `Name of ${f.slot}`) : `<span>${esc(f.slot)}</span>`}<button class="btn icon quiet sm" type="button" data-act="rename" data-f="rename" title="Rename (F2)" aria-label="Rename">${ico('filepen')}</button></div>
      ${rnHere(k, 'panel') ? err(renaming.err) : ''}
      <div class="pjd-kv">
        <span class="l">Handle</span><span class="v">${handleHtml(f, 'panel')}${ed?.err ? err(ed.err) : ''}</span>
        <span class="l">Note</span><span class="v"><textarea id="pj-dp-note" class="pf-line pjd-note" data-f="note" rows="1" aria-label="Note on ${esc(f.slot)}" maxlength="120" placeholder="Add a note" autocomplete="off">${esc(f.line || '')}</textarea></span>
        <span class="l">Where</span><span class="v mono pjd-where" title="${esc(full)}"><span><span class="p">${esc(pfWhere(p, f))}</span>${gone ? ' <span class="bad">Not found</span>' : ''}</span>${full ? `<button class="btn icon quiet sm" type="button" data-act="copy" data-f="copy" title="Copy ${f.kind === 'link' ? 'link' : 'path'}" aria-label="Copy ${f.kind === 'link' ? 'link' : 'path'}">${ico('copy')}</button>` : ''}</span>
        <span class="l">Folder</span><span class="v"><select id="pj-dp-folder" data-f="folder" aria-label="Folder of ${esc(f.slot)}: pick one to move it there" title="Pick a folder to move the file there">${opts}</select></span>
        <span class="l">Added</span><span class="v">${esc(pjDate(f.addedAt))}</span>
      </div>
      <div class="pjd-act">${open}${isPath ? `<button class="btn icon quiet sm" type="button" data-act="reveal" data-f="reveal" title="Show in Explorer" aria-label="Show in Explorer">${ico('foldersearch')}</button>` : ''}<button class="btn icon quiet sm" type="button" data-act="more" data-f="more" title="More: the ⋯ menu of the card" aria-label="More" aria-haspopup="menu">${ico('dots')}</button><button class="btn icon sm danger pjd-rm" type="button" data-act="remove" data-f="remove" title="Remove (Delete)" aria-label="Remove">${ico('trash')}</button></div>`;
  }
  function panelFolder(p, s) {
    const all = p.folders || [];
    const name = s.root ? 'Files' : s.d, k = 'd:' + name, n = s.root ? projFiles(p).length : pjInFolder(p, name).length, i = all.indexOf(name);
    const holds = s.root ? pjFilesSummary(p) : n ? pjCount(n, 'file') : 'Nothing yet';
    const act = [s.tile && `<button class="btn sm" type="button" data-act="openfolder" data-f="openfolder">${ico('folderopen')}Open</button>`, !s.root && `<button class="btn sm danger" type="button" data-act="delfolder" data-f="delfolder">${ico('trash')}Delete folder</button>`].filter(Boolean).join('');
    return `<div class="pjd-top"><span class="t">Details</span><button class="btn icon quiet sm" type="button" data-act="close" data-f="close" aria-label="Close details" title="Close details">${ico('x')}</button></div>
      <div class="pjd-dpv"><span class="xp-fi d">${ico('mfolder')}</span></div>
      <div class="pjd-dn">${rnHere(k, 'panel') ? rnInput(k, `Name of the folder ${name}`) : `<span>${esc(name)}</span>`}${s.root ? '' : `<button class="btn icon quiet sm" type="button" data-act="rename" data-f="rename" title="Rename (F2)" aria-label="Rename">${ico('filepen')}</button>`}</div>
      ${rnHere(k, 'panel') ? err(renaming.err) : ''}
      <div class="pjd-kv"><span class="l">Holds</span><span class="v">${esc(holds)}</span>${s.root && !n && !all.length ? '' : `<span class="l">In</span><span class="v">${s.root ? esc(p.name) : `Files of ${esc(p.name)}`}</span>`}${s.root ? '' : `<span class="l">Order</span><span class="v">${pjOrd(i + 1)} of ${pjCount(all.length, 'folder')} · drag its tile to move it</span>`}</div>
      ${act ? `<div class="pjd-act">${act}</div>` : ''}`;
  }
  function drawPanel() {
    layout();
    if (!grid) return;
    const p = me(); if (!p) return;
    const s = subject();
    const html = s.f ? panelFile(p, s.f) : panelFolder(p, s);
    dp.setAttribute('aria-label', s.f ? `Details of ${s.f.slot}` : `Details of the folder ${s.root ? 'Files' : s.d}`);
    if (html === lastPanel) return;
    const a = document.activeElement, keep = a && dp.contains(a) ? { f: a.dataset.f || [...a.classList].find((c) => ['pf-hin', 'pf-handle', 'pj-rn'].includes(c)), value: a.value, s: a.selectionStart, e: a.selectionEnd, typed: a.classList.contains('pf-line') || a.classList.contains('pj-rn') } : null;
    drawing = true; dp.innerHTML = html; lastPanel = html; drawing = false;
    if (keep?.f) {
      let t = dp.querySelector(`[data-f="${keep.f}"]`) || dp.querySelector('.' + keep.f);
      if (!t && keep.f === 'pf-hin') t = dp.querySelector('.pf-handle');
      if (!t && keep.f === 'pf-handle') t = dp.querySelector('.pf-hin');
      if (t) {
        if (keep.typed && 'value' in t) t.value = keep.value;
        t.focus();
        if (keep.s != null && t.setSelectionRange) { try { t.setSelectionRange(keep.s, keep.e); } catch {} }
      }
    }
  }
  const showPanel = (on) => { if (narrow()) drawer = on; else { PREF.pjDetails = on; savePref(); } layout(); };
  // The drawer opens for the selected card; the grid narrows beside it when the pane has room (ui/style.css), and the
  // card is scrolled into view there.
  let drawerT = null;
  function openDrawer(k) {
    if (!root.isConnected || sel !== k || !narrow()) return;
    drawer = true; layout();
    requestAnimationFrame(() => rowByK(k)?.scrollIntoView({ block: 'nearest' })); // at once: the grid has just reflowed under it
  }

  // Paths and folders that are not there: asked when the pane opens and again when the window gets focus.
  async function checkMissing() {
    const files = projFiles(me()).filter((f) => (f.kind === 'path' || f.kind === 'folder') && f.target);
    const out = new Set();
    for (let i = 0; i < files.length; i += 20) {
      const part = files.slice(i, i + 20);
      try { const r = await api('POST', '/api/path-info', { targets: part.map((f) => f.target) }); (r.kinds || []).forEach((k, j) => { if (k === 'missing') out.add(part[j].tag); }); } catch { return; }
    }
    if ([...out].join() === [...missing].join()) return;
    missing = out; draw();
  }
  async function edit(tag, body) {
    busyTags.add(tag);
    try { projPut(await projApi('PUT', fileUrlOf(tag), body)); return true; } catch (e) { return e; } finally { busyTags.delete(tag); }
  }
  async function commitLine(input, tag) {
    const f = tag && fileOf(tag);
    if (!f || busyTags.has(tag)) return;
    const v = input.value.replace(/\s+/g, ' ').trim();
    if (v === (f.line || '')) { if (input.value !== v) input.value = v; return; }
    const r = await edit(tag, { line: v });
    if (r !== true) { toast(r.message, true); const g = fileOf(tag); if (g && input.isConnected) input.value = g.line || ''; }
  }
  const lineTag = (input) => (dp.contains(input) ? (sel?.startsWith('f:') ? sel.slice(2) : null) : input.closest(ITEM)?.dataset.tag);
  // Rename in place (F2, double-click on a file's name, ⋯ Rename, the panel's pencil): Enter or leaving saves, Esc cancels;
  // a refusal stays open. `where`: on the item, or in the panel (its pencil; the open folder has no item).
  function renameStart(k, where = 'item') {
    const p = me(), name = k[0] === 'd' ? k.slice(2) : fileOf(k.slice(2))?.slot;
    if (name == null || !p) return;
    if (where === 'item' && !rowByK(k)) where = 'panel';
    if (where === 'panel' && grid && !dp.classList.contains('open')) showPanel(true);
    renaming = { k, value: name, err: '', where }; if (rowByK(k)) sel = k;
    lastHtml = ''; lastPanel = ''; draw();
    const i = root.querySelector('.pj-rn'); i?.focus(); i?.select();
  }
  async function renameCommit(input, { cancel = false, refocus = false } = {}) {
    if (!renaming || renaming.busy) return;
    const k = renaming.k, isDir = k[0] === 'd', was = isDir ? k.slice(2) : fileOf(k.slice(2))?.slot, where = renaming.where;
    const v = input.value.replace(/\s+/g, ' ').trim();
    const back = (key) => {
      renaming = null; lastHtml = ''; lastPanel = ''; draw();
      if (!(refocus || cancel)) return;
      if (where === 'panel') dp.querySelector('[data-act="rename"]')?.focus(); else if (rowByK(key)) setSel(key);
    };
    if (cancel || was == null || !v || v === was) { if (!cancel && !v) toast(isDir ? 'A folder needs a name' : 'A file needs a name', true); back(k); return; }
    if (!refocus && renaming.err && input.value === renaming.value) return;
    renaming.busy = true;
    const r = isDir ? await pjRenameFolder(id, was, v) : await edit(k.slice(2), { slot: v });
    if (r === true) {
      if (!root.isConnected) return; // the open folder was renamed: the pane was drawn again for its new name
      const nk = isDir ? 'd:' + ((me()?.folders || []).find((x) => x.toLowerCase() === v.toLowerCase()) || v) : k;
      renaming = null; if (rowByK(k) || sel === k) sel = nk; lastHtml = ''; lastPanel = ''; draw();
      if (refocus) { if (where === 'panel') dp.querySelector('[data-act="rename"]')?.focus(); else setSel(nk); }
      return;
    }
    renaming = { k, value: input.value, err: r.message, where };
    lastHtml = ''; lastPanel = ''; draw();
    const inp = root.querySelector('.pj-rn'); if (inp && refocus) { inp.focus(); inp.select(); }
  }
  function handleStart(tag, where) {
    sel = 'f:' + tag; editing = { tag, value: fileOf(tag)?.handle || '', err: '', where };
    draw();
    const i = root.querySelector('.pf-hin'); i?.focus(); i?.select();
  }
  // Enter or leaving the input saves it, Esc cancels. A refusal keeps the input open with the server's message; leaving it
  // again unchanged does not ask the server twice, and focus is only taken back when Enter was pressed.
  async function commitHandle(input, { cancel = false, refocus = false } = {}) {
    if (!editing || busyTags.has(editing.tag)) return;
    const { tag, where } = editing, f = fileOf(tag);
    const v = input.value.trim().replace(/^@/, '').toLowerCase();
    // where the keyboard goes back to: the panel's pill, a list row's pill, or the card itself (its pill is no Tab stop)
    const pill = () => { const r = list.querySelector(`[data-tag="${CSS.escape(tag)}"]`); return where === 'panel' ? dp.querySelector('.pf-handle') : r?.classList.contains('pjd-card') ? r : r?.querySelector('.pf-handle'); };
    if (cancel || !f || !v || v === f.handle) { editing = null; draw(); if (refocus || cancel) pill()?.focus(); return; }
    if (!refocus && editing.err && input.value === editing.value) return;
    const r = await edit(tag, { handle: v });
    if (r === true) { editing = null; draw(); if (refocus) pill()?.focus(); return; }
    editing = { tag, value: input.value, err: r.message, where };
    draw();
    const inp = root.querySelector('.pf-hin');
    if (inp && refocus) { inp.focus(); inp.select(); }
  }
  // The full order with this group's files in a new order (project.files stays one array, grouped; spec 4.2).
  const withGroup = (full, g) => { const set = new Set(g); let i = 0; return full.map((t) => (set.has(t) ? g[i++] : t)); };
  const groupOf = (full) => full.filter((t) => (fileOf(t)?.folder || '') === folder);
  async function reorder(order, focusK) {
    const p = me(); if (!p || order.join() === projFiles(p).map((f) => f.tag).join()) return;
    try { projPut(await projApi('PUT', `/api/projects/${encodeURIComponent(id)}/files`, { order })); } catch (e) { toast(e.message, true); lastHtml = ''; draw(); }
    if (focusK) setSel(focusK);
  }
  async function orderFolders(order, focusK) {
    const p = me(); if (!p || order.join() === (p.folders || []).join()) return;
    try { projPut(await projApi('PUT', pjFolderUrl(id), { order })); } catch (e) { toast(e.message, true); lastHtml = ''; draw(); }
    if (focusK) setSel(focusK);
  }
  // Moves are sent one after another, each built from the order the last one asked for, so two fast Alt+↓ go two steps.
  let moveQ = Promise.resolve(), wanted = null, queued = 0;
  const move = (tag, dir) => {
    const full = (wanted || projFiles(me()).map((f) => f.tag)).slice(), g = groupOf(full), i = g.indexOf(tag), j = i + dir;
    if (i < 0 || j < 0 || j >= g.length) return;
    [g[i], g[j]] = [g[j], g[i]];
    const order = withGroup(full, g);
    wanted = order; queued++;
    return moveQ = moveQ.then(() => reorder(order, 'f:' + tag)).finally(() => { if (!--queued) wanted = null; });
  };
  const moveFolder = (name, dir) => {
    const order = (me()?.folders || []).slice(), i = order.indexOf(name), j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    return orderFolders(order, 'd:' + name);
  };
  async function remove(tag) {
    const f = fileOf(tag); if (!f) return;
    if (f.path && f.file && !(await confirmDelete(`Remove ${f.slot}?`, 'Its copy saved in Luma is deleted. Sessions that already have it keep their card.', 'Remove'))) return;
    try { projPut(await projApi('DELETE', fileUrlOf(tag))); toast(`${f.slot} removed`); } catch (e) { toast(e.message, true); }
  }
  function openFile(f, row) {
    if (f.kind === 'folder') return openExplorer({ start: f.target, tray, back: row, browse: true });
    pjOpenFile(me(), f);
  }
  const openRow = (row) => {
    if (row.dataset.folder != null) { pjSelect(id, 'folder:' + row.dataset.folder); return; }
    const f = fileOf(row.dataset.tag); if (f) openFile(f, row);
  };
  // "Move to <folder>": 4 shown, then "Move to…" with all of them
  function moveItems(f, back) {
    const p = me(), targets = [...(inFolder ? [['', 'Files']] : []), ...(p.folders || []).filter((n) => n !== folder).map((n) => [n, n])];
    const item = ([to, label]) => ({ icon: 'folder', label: `Move to ${label}`, run: () => pjMoveFile(id, f.tag, to) });
    if (targets.length <= 4) return targets.map(item);
    return [...targets.slice(0, 3).map(item), { icon: 'folder', label: 'Move to…', run: () => { const r = back?.getBoundingClientRect(); ctxMenu(r ? r.right - 220 : 200, r ? r.bottom : 200, targets.map(item), back); } }];
  }
  // The ⋯ menu of a row, a tile or a card (`row`); in the grid "Move up / down" read "Move earlier / later", with the keys.
  function menuFor(row, x, y, back) {
    setSel(row.dataset.k, false);
    const tidy = (a) => a.filter(Boolean).filter((it, i, all) => it !== '-' || (i > 0 && i < all.length - 1 && all[i - 1] !== '-'));
    const hint = (h) => (grid ? h : undefined);
    if (row.dataset.folder != null) {
      const n = row.dataset.folder;
      ctxMenu(x, y, tidy([{ icon: 'folderopen', label: 'Open', run: () => pjSelect(id, 'folder:' + n) }, { icon: 'filepen', label: 'Rename', hint: hint('F2'), run: () => renameStart('d:' + n) }, '-', { icon: 'trash', label: 'Delete folder', hint: hint('Delete'), run: () => pjDeleteFolder(id, n) }]), back);
      return;
    }
    const tag = row.dataset.tag, p = me(), f = fileOf(tag); if (!f) return;
    const g = pjInFolder(p, folder), i = g.indexOf(f), url = pfUrl(p, f);
    const head = f.kind === 'path' || f.kind === 'folder'
      ? xpItems({ p: f.target, dir: f.kind === 'folder' })
      : [url && { icon: 'external', label: f.kind === 'link' ? 'Open the link' : 'Open', run: () => pjOpenFile(p, f) }];
    ctxMenu(x, y, tidy([...head, '-',
      { icon: 'filepen', label: 'Rename', hint: hint('F2'), run: () => renameStart('f:' + tag) },
      { icon: 'up', label: grid ? 'Move earlier' : 'Move up', hint: hint('Alt+←'), disabled: i <= 0, run: () => move(tag, -1) },
      { icon: 'down', label: grid ? 'Move later' : 'Move down', hint: hint('Alt+→'), disabled: i >= g.length - 1, run: () => move(tag, 1) },
      '-', ...moveItems(f, back), '-',
      { icon: 'trash', label: 'Remove', hint: hint('Delete'), run: () => remove(tag) },
    ]), back);
  }
  async function newFolder() {
    const n = await pjNewFolder(id); if (!n) return;
    if (S.sel.project === id && S.sel.pnode === 'files') renameStart('d:' + n);
  }
  const tagFiles = () => openExplorer({ start: me()?.cwd || S.settings.defaultCwd || '', tray, back: $('#pj-new', root) });
  // "+ New": New folder (at Files only, as v2), Attach, Tag (Ctrl+Shift+E), Paste
  function newMenu(btn) {
    const r = btn.getBoundingClientRect();
    const m = ctxMenu(r.left, r.bottom + 4, [
      !inFolder && { icon: 'folderplus', label: 'New folder', run: newFolder }, !inFolder && '-',
      { icon: 'paperclip', label: 'Attach files…', run: () => tray.pick() },
      { icon: 'folder', label: 'Tag files or folders', hint: 'Ctrl+Shift+E', run: tagFiles },
      { icon: 'clipboard', label: 'Paste', hint: 'Ctrl+V', run: pasteFromClipboard },
    ].filter(Boolean), btn);
    btn.setAttribute('aria-expanded', 'true');
    const mo = new MutationObserver(() => { if (!m.isConnected) { btn.setAttribute('aria-expanded', 'false'); mo.disconnect(); } });
    mo.observe(m.parentNode, { childList: true });
  }
  // the item a key or a pointer acts on, and the one beside it on screen (the grid: the nearest in the row above / below)
  const items = () => $$(ITEM, list);
  function vertical(row, d) {
    const r = row.getBoundingClientRect(), cx = r.left + r.width / 2;
    const cand = items().map((x) => [x, x.getBoundingClientRect()]).filter(([, b]) => (d > 0 ? b.top >= r.bottom - 1 : b.bottom <= r.top + 1));
    if (!cand.length) return null;
    const top = d > 0 ? Math.min(...cand.map(([, b]) => b.top)) : Math.max(...cand.map(([, b]) => b.top));
    return cand.filter(([, b]) => Math.abs(b.top - top) < 2).sort(([, a], [, b]) => Math.abs(a.left + a.width / 2 - cx) - Math.abs(b.left + b.width / 2 - cx))[0][0];
  }

  list.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-tag-files]')) { tagFiles(); return; }
    const h = ev.target.closest('.pf-handle');
    if (h) { handleStart(h.closest(ITEM).dataset.tag, 'item'); return; }
    const m = ev.target.closest('.xp-more');
    if (m) { const r = m.getBoundingClientRect(); menuFor(m.closest(ITEM), r.right - 8, r.bottom + 4, m.closest(ITEM)); return; }
    const row = ev.target.closest(ITEM);
    if (row && !ev.target.closest('input')) {
      setSel(row.dataset.k);
      // the drawer waits out a double-click, so the second click still lands on the card (and opens the file)
      clearTimeout(drawerT);
      if (grid && narrow() && row.dataset.tag && ev.detail < 2) drawerT = setTimeout(() => openDrawer(row.dataset.k), 300); // 300 = the dashboard card's double-click wait
      return;
    }
    if (!row && grid) clearSel();
  });
  list.addEventListener('dblclick', (ev) => {
    clearTimeout(drawerT);
    const row = ev.target.closest(ITEM); if (!row || ev.target.closest('input, button')) return;
    if (row.dataset.tag && ev.target.closest('.pj-n, .pjd-n')) { renameStart(row.dataset.k); return; }
    openRow(row);
  });
  list.addEventListener('contextmenu', (ev) => {
    if (ev.target.closest('input')) return;
    ev.preventDefault(); ev.stopPropagation(); // not the page-wide @path menu (ui/explorer.js)
    const row = ev.target.closest(ITEM);
    if (row) { menuFor(row, ev.clientX, ev.clientY, row); return; }
    ctxMenu(ev.clientX, ev.clientY, [!inFolder && { icon: 'folderplus', label: 'New folder', run: newFolder }, { icon: 'clipboard', label: 'Paste', run: pasteFromClipboard }].filter(Boolean), list);
  });
  // typing in a handle or a name, on an item or in the panel
  root.addEventListener('input', (ev) => {
    if (ev.target.classList.contains('pf-hin') && editing) editing.value = ev.target.value;
    if (ev.target.classList.contains('pj-rn') && renaming) renaming.value = ev.target.value;
  });
  // the handle and the name inputs, wherever they are: Enter saves, Esc cancels; the note: Enter saves, Esc puts it back
  function fieldKeys(ev) {
    const t = ev.target;
    if (t.classList.contains('pf-hin')) {
      if (ev.key === 'Enter') { ev.preventDefault(); commitHandle(t, { refocus: true }); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); commitHandle(t, { cancel: true }); }
      return true;
    }
    if (t.classList.contains('pj-rn')) {
      if (ev.key === 'Enter') { ev.preventDefault(); renameCommit(t, { refocus: true }); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); renameCommit(t, { cancel: true }); }
      return true;
    }
    if (t.classList.contains('pf-line')) {
      const tag = lineTag(t), f = tag && fileOf(tag);
      if (ev.key === 'Enter') { ev.preventDefault(); commitLine(t, tag); }
      else if (ev.key === 'Escape' && f) { ev.preventDefault(); ev.stopPropagation(); t.value = f.line || ''; const r = rowByK('f:' + tag); if (r) setSel(r.dataset.k); }
      return true;
    }
    return false;
  }
  function fieldBlur(ev) {
    if (drawing) return;
    const t = ev.target;
    if (t.classList.contains('pf-line')) commitLine(t, lineTag(t));
    else if (t.classList.contains('pf-hin') && editing) commitHandle(t);
    else if (t.classList.contains('pj-rn') && renaming) renameCommit(t);
  }
  list.addEventListener('keydown', (ev) => {
    const t = ev.target, row = t.closest?.(ITEM);
    const k = ev.key;
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k) && row && t === row) {
      ev.preventDefault();
      const d = k === 'ArrowUp' || k === 'ArrowLeft' ? -1 : 1;
      if (row.dataset.folder != null) moveFolder(row.dataset.folder, d); else move(row.dataset.tag, d);
      return;
    }
    if (fieldKeys(ev)) return;
    if (!row || t !== row) return;
    const rs = items(), i = rs.indexOf(row);
    const go = (to) => { if (to) setSel(to.dataset.k); };
    if (k === 'ArrowDown' || k === 'ArrowUp') { ev.preventDefault(); go(grid ? vertical(row, k === 'ArrowDown' ? 1 : -1) : rs[i + (k === 'ArrowDown' ? 1 : -1)]); }
    else if (grid && (k === 'ArrowLeft' || k === 'ArrowRight')) { ev.preventDefault(); go(rs[i + (k === 'ArrowRight' ? 1 : -1)]); }
    else if (k === 'Home' || k === 'End') { ev.preventDefault(); go(k === 'Home' ? rs[0] : rs[rs.length - 1]); }
    else if (k === 'Enter') { ev.preventDefault(); openRow(row); }
    else if (k === 'F2') { ev.preventDefault(); renameStart(row.dataset.k); }
    else if (k === 'Delete') { ev.preventDefault(); if (row.dataset.folder != null) pjDeleteFolder(id, row.dataset.folder); else remove(row.dataset.tag); }
    else if (k === 'Escape') { if (grid && narrow() && drawer) { ev.preventDefault(); ev.stopPropagation(); drawer = false; layout(); } else if (sel) { ev.preventDefault(); ev.stopPropagation(); clearSel(); } }
    else if (k === 'ContextMenu' || (k === 'F10' && ev.shiftKey)) { ev.preventDefault(); const b = row.getBoundingClientRect(); menuFor(row, b.left + 40, b.bottom, row); }
  });
  list.addEventListener('focusout', fieldBlur);

  // the panel: its buttons, the handle, the note, the folder select (= move)
  dp.addEventListener('click', (ev) => {
    if (ev.target.closest('.pf-handle')) { const s = subject(); if (s.f) handleStart(s.f.tag, 'panel'); return; }
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const s = subject(), f = s.f, p = me();
    const act = b.dataset.act;
    if (act === 'close') { showPanel(false); const r = sel && rowByK(sel); (r || list).focus(); }
    else if (act === 'rename') renameStart(f ? 'f:' + f.tag : 'd:' + s.d, 'panel');
    else if (act === 'copy' && f) xpCopy(pfFull(f));
    else if (act === 'open' && f) openFile(f, b);
    else if (act === 'reveal' && f) xpReveal(f.target);
    else if (act === 'more' && f) { const r = b.getBoundingClientRect(), row = rowByK('f:' + f.tag); if (row) menuFor(row, r.left, r.bottom + 4, b); }
    else if (act === 'remove' && f) remove(f.tag);
    else if (act === 'openfolder' && s.d) pjSelect(id, 'folder:' + s.d);
    else if (act === 'delfolder' && s.d && p) pjDeleteFolder(id, s.d);
  });
  dp.addEventListener('change', (ev) => {
    if (ev.target.id !== 'pj-dp-folder') return;
    const f = subject().f; if (!f) return;
    const to = ev.target.value;
    pjMoveFile(id, f.tag, to).then((done) => { if (!done && ev.target.isConnected) ev.target.value = fileOf(f.tag)?.folder || ''; });
  });
  dp.addEventListener('keydown', (ev) => {
    if (fieldKeys(ev)) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); const r = sel && rowByK(sel); if (narrow()) { drawer = false; layout(); } (r || list).focus(); }
  });
  dp.addEventListener('focusout', fieldBlur);

  // the toolbar: + New, the hidden Tag button Ctrl+Shift+E clicks (ui/explorer.js), the panel toggle, grid / list
  $('#pj-new', root).onclick = (ev) => newMenu(ev.currentTarget);
  $('#pj-folder', root).onclick = tagFiles;
  $('#pj-details', root).onclick = () => showPanel(!dp.classList.contains('open'));
  $('.pjd-vt', root).addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-v]'); if (!b || (b.dataset.v === 'grid') === grid) return;
    grid = b.dataset.v === 'grid'; PREF.pjFilesView = grid ? 'grid' : 'list'; savePref();
    editing = null; renaming = null; lastHtml = ''; lastPanel = ''; draw();
  });
  // the pane's width decides panel or drawer; a pane that grows past 760 px drops the drawer state
  pjFilesRO?.disconnect(); // one pane at a time: the one before was drawn over
  pjFilesRO = new ResizeObserver(() => { if (!root.isConnected) return; if (!narrow()) drawer = false; layout(); });
  pjFilesRO.observe(root);

  // the whole item is the drag handle, except its inputs and buttons (so text can be selected in them)
  list.addEventListener('pointerdown', (ev) => { const r = ev.target.closest(ITEM); if (r) r.draggable = !ev.target.closest('input, button, .pf-hedit'); });
  const ins = document.createElement('div'); ins.className = 'pj-ins'; ins.setAttribute('aria-hidden', 'true');
  const clearDrop = () => { ins.remove(); $$('.drop, .ins-before, .ins-after', list).forEach((r) => r.classList.remove('drop', 'ins-before', 'ins-after')); };
  // the item after this one of the same kind, past the insert line (it sits between rows while a drag is over the list)
  const nextItem = (row) => { let n = row.nextElementSibling; while (n && !n.matches(ITEM)) n = n.nextElementSibling; return n; };
  // Where a drop over the list lands: { into: folder } (a file over a folder tile or row), or { before: key | null } (a
  // reorder). Cards and tiles split left / right, rows top / bottom.
  function dropAt(ev) {
    const d = PJ_DRAG; if (!d || d.pid !== id) return null;
    const row = ev.target.closest?.(ITEM);
    const r = row?.getBoundingClientRect(), side = row && !row.classList.contains('pj-row');
    const after = row ? (side ? ev.clientX > r.left + r.width / 2 : ev.clientY > r.top + r.height / 2) : false;
    if (d.tag) {
      if (row?.dataset.folder != null) return { row, into: row.dataset.folder };
      if (row?.dataset.tag === d.tag) return { row, self: true };
      if (row?.dataset.tag) return { row, side, after, before: after ? nextItem(row)?.dataset.tag || null : row.dataset.tag };
      if (!row && (fileOf(d.tag)?.folder || '') === folder) return { before: null };
      return null;
    }
    if (d.folder != null && row?.dataset.folder != null && row.dataset.folder !== d.folder) return { row, side, after, beforeFolder: after ? nextItem(row)?.dataset.folder ?? null : row.dataset.folder };
    return null;
  }
  list.addEventListener('dragstart', (ev) => {
    const row = ev.target.closest?.(ITEM); if (!row) return;
    PJ_DRAG = row.dataset.folder != null ? { pid: id, folder: row.dataset.folder } : { pid: id, tag: row.dataset.tag };
    dragFrom = row; row.classList.add('drag');
    try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('application/x-luma-pj', row.dataset.k); ev.dataTransfer.setDragImage(row, 16, 16); } catch {}
  });
  list.addEventListener('dragover', (ev) => {
    const at = dropAt(ev);
    clearDrop();
    if (!at) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
    if (at.into != null) at.row.classList.add('drop');
    else if (at.row && !at.self) { if (at.side) at.row.classList.add(at.after ? 'ins-after' : 'ins-before'); else if (at.after) at.row.after(ins); else at.row.before(ins); }
  });
  list.addEventListener('dragleave', (ev) => { if (!list.contains(ev.relatedTarget)) clearDrop(); });
  list.addEventListener('drop', (ev) => {
    const at = dropAt(ev); clearDrop();
    if (!at) return;
    ev.preventDefault(); ev.stopPropagation();
    const d = PJ_DRAG; PJ_DRAG = null;
    if (at.self) return;
    if (at.into != null) { pjMoveFile(id, d.tag, at.into); return; }
    if (d.tag) {
      const full = projFiles(me()).map((f) => f.tag);
      const from = fileOf(d.tag)?.folder || '';
      if (from !== folder) { pjMoveFile(id, d.tag, folder, at.before); return; } // from another group (not possible from this list, kept safe)
      const g = groupOf(full).filter((t) => t !== d.tag), bi = at.before ? g.indexOf(at.before) : -1;
      g.splice(bi < 0 ? g.length : bi, 0, d.tag);
      reorder(withGroup(full, g), 'f:' + d.tag);
      return;
    }
    const order = (me()?.folders || []).filter((n) => n !== d.folder), bi = at.beforeFolder != null ? order.indexOf(at.beforeFolder) : -1;
    order.splice(bi < 0 ? order.length : bi, 0, d.folder);
    orderFolders(order, 'd:' + d.folder);
  });
  list.addEventListener('dragend', () => { dragFrom?.classList.remove('drag'); dragFrom = null; PJ_DRAG = null; clearDrop(); $$('.xp-c.drop').forEach((x) => x.classList.remove('drop')); });

  // the add bar: the tray saves at once; a typed note on Enter (Shift+Enter for a new line). Lands in the open folder.
  const ta = $('#pj-ta', el);
  let saving = false, again = false, tray = null;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 88) + 'px'; };
  const submit = async () => {
    if (saving) { again = true; return; } // sent when the one in flight is back (a note typed meanwhile is not lost)
    if (!tray || tray.busy) return;
    const refs = tray.payload(), sentItems = [...tray.items];
    const note = ta.value.replace(/(^|[\s([{"'`])@(image|file|link|path|folder|note)-\d{1,3}(?![\w-]|\.\w)/gi, '$1').trim();
    if (note) refs.push({ kind: 'note', name: note.split('\n')[0].slice(0, 60), text: note });
    if (!refs.length) { toast('Paste a path, a folder, a screenshot, a link or a note first.', true); ta.focus(); return; }
    saving = true; ta.classList.add('busy');
    const sent = ta.value;
    const had = new Set(projFiles(me()).map((f) => f.tag));
    try {
      const out = await projApi('POST', `/api/projects/${encodeURIComponent(id)}/files`, { refs, ...(inFolder ? { folder } : {}) });
      ta.value = ta.value.startsWith(sent) ? ta.value.slice(sent.length).trimStart() : ta.value; grow(); // what was typed meanwhile stays
      upsert(S.projects, out);
      tray.clear(sentItems); // only what was sent: an item added while this save was in flight goes next
      const fresh = projFiles(out).filter((f) => !had.has(f.tag)).map((f) => f.tag);
      lastHtml = ''; head(); draw(fresh);
      projectsArrived();
      toast(fresh.length === 1 ? `Added ${projFiles(out).find((f) => f.tag === fresh[0])?.slot || 'the file'}${inFolder ? ` to ${folder}` : ''}` : `Added ${fresh.length} files${inFolder ? ` to ${folder}` : ''}`);
      checkMissing();
    } catch (e) { toast(e.message, true); }
    saving = false; ta.classList.remove('busy');
    if (again) { again = false; if (ta.isConnected && (ta.value.trim() || tray.items.length)) submit(); }
  };
  tray = refTray({ ta, host: $('#pj-tray', el), base: () => me()?.counts || {}, onChange: (n) => { if (n && tray && !tray.busy) submit(); } });
  tray.dropTarget(root);
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
  // Ctrl+V with the keyboard in the list: as if pasted in the add bar
  function pasteInto(dt) {
    ta.focus();
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    if (ta.dispatchEvent(ev)) { const t = dt.getData('text/plain'); if (t) { ta.setRangeText(t, ta.selectionStart, ta.selectionEnd, 'end'); grow(); } }
  }
  list.addEventListener('paste', (ev) => {
    if (ev.target.closest('input')) return;
    ev.preventDefault();
    const dt = new DataTransfer();
    for (const f of ev.clipboardData?.files || []) dt.items.add(f);
    const t = ev.clipboardData?.getData('text/plain'); if (t) dt.setData('text/plain', t);
    pasteInto(dt);
  });
  async function pasteFromClipboard() {
    const dt = new DataTransfer();
    try {
      for (const item of await navigator.clipboard.read()) {
        const img = item.types.find((t) => t.startsWith('image/'));
        if (img) { const b = await item.getType(img); dt.items.add(new File([b], 'image' + (EXT[img] || '.png'), { type: img })); }
        else if (item.types.includes('text/plain')) dt.setData('text/plain', await (await item.getType('text/plain')).text());
      }
    } catch { try { dt.setData('text/plain', await navigator.clipboard.readText()); } catch { toast('Press Ctrl+V to paste here', true); return; } }
    pasteInto(dt);
  }
  pjWirePane(root, saved);

  head();
  draw();
  checkMissing();
  return { keep: () => true, checkMissing, refresh() { head(); draw(); } };
}
// A path may come back (or go) while the window is in the background.
addEventListener('focus', () => { if (S.view === 'projects') $('#project-detail')?._pj?.checkMissing?.(); });

// ---- the Sessions list: the project picker in its head -----------------------------------------------------------
// "All projects" or one project; remembered per browser (PREF.sessionProject). Repainted with the list, never while open.
function paintSessionProject() {
  const sel = $('#session-project'); if (!sel) return;
  const box = sel.closest('.pj-pick');
  box.hidden = !!S.projectsOff || !S.projects.length;
  if (S.sessionProject !== 'all' && !projById(S.sessionProject)) S.sessionProject = 'all';
  if (box.hidden || picker.sel === sel) return;
  const all = projStatsAll(), total = [...all.values()].reduce((a, st) => a + st.roots, 0);
  // the head shows the short "All"; the open list says "All projects" (data-label, ui/js/picker.js)
  const html = `<option value="all" data-label="All projects" data-sub="${projSessions(total)}">All</option><optgroup label="Projects">${projSorted(all).map((p) => `<option value="${esc(p.id)}"${projOptAttrs(p)} data-sub="${esc(p.cwd ? cwdLabel(p.cwd) : 'no folder')}" data-meta="${projStats(p, all).roots}">${esc(p.name)}</option>`).join('')}</optgroup>`;
  if (sel._html !== html) { sel.innerHTML = html; sel._html = html; }
  if (sel.value !== S.sessionProject) sel.value = S.sessionProject;
  const p = projById(S.sessionProject);
  const tile = $('#session-project-logo');
  const want = p ? projLogo(p, 16) : `<span class="plogo s16 all" aria-hidden="true">${ico('briefcase')}</span>`;
  if (tile && tile._html !== want) { const t = document.createElement('template'); t.innerHTML = want; const n = t.content.firstElementChild; n.id = 'session-project-logo'; n._html = want; tile.replaceWith(n); }
  fitSelect(sel); sel.title = p ? `Showing the sessions of ${p.name}` : 'Showing the sessions of every project';
}
// The project mark on a top-level card: only while every project shows and there is more than one.
const projMarkHtml = (s) => {
  if (S.projectsOff || S.sessionProject !== 'all' || (S.projects || []).length < 2) return '';
  const p = projOf(s); if (!p) return '';
  return `<span class="pmk" style="--pc:${esc(p.color)}" title="Project ${esc(p.name)}">${projLogo(p, 16)}${esc(p.name)}</span><span class="sep"></span>`;
};
// The session head: a top-level session's project as a select (picking another moves its tree), a sub-session's as text.
function projHeadHtml(s, parent) {
  const p = projOf(s); if (S.projectsOff || !p) return '';
  if (parent) return `<span class="pmk" style="--pc:${esc(p.color)}" title="Sub-sessions belong to the project of the session that started them">${projLogo(p, 16)}${esc(p.name)}</span>`;
  const opts = projSorted().map((x) => `<option value="${esc(x.id)}"${projOptAttrs(x)} data-sub="${esc(x.cwd ? cwdLabel(x.cwd) : 'no folder')}"${x.id === p.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  return `<span class="cwd-pick pj-move" title="Project. Pick another to move this session and its sub-sessions.">${projLogo(p, 16)}<select id="sd-proj" aria-label="Project">${opts}</select></span>`;
}
function wireProjHead(s, kids) {
  const sel = $('#sd-proj'); if (!sel) return;
  fitSelect(sel); sel.title = projOf(s)?.name || '';
  sel.onchange = async () => {
    const to = projById(sel.value), subs = descendants(s.id, kids).length;
    try {
      await projApi('PUT', `/api/sessions/${encodeURIComponent(s.id)}/project`, { projectId: sel.value });
      toast(`Moved to ${to?.name || 'the project'}${subs ? ` with its ${subs} sub-session${subs === 1 ? '' : 's'}` : ''}`);
    } catch (e) { toast(e.message, true); sel.value = s.projectId; fitSelect(sel); }
  };
}
