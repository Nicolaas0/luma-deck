// new session form, inline in the detail column
// The working folder: a <select> (opened by the shared picker) with the folders sessions used, newest
// first, and Browse… which opens the Windows folder dialog through the server. It sets the folder new
// sessions start in (settings.defaultCwd), as Settings > Sessions does.
const BROWSE = '::browse';
const cwdLabel = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
function recentFolders(current) {
  const seen = new Set(), out = [];
  const add = (p) => { const k = (p || '').toLowerCase(); if (p && !seen.has(k)) { seen.add(k); out.push(p); } };
  add(current);
  [...S.sessions].sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))).forEach((s) => add(s.cwd));
  add(S.settings.defaultCwd);
  return out.slice(0, 8);
}
function cwdOptions(current) {
  const rows = recentFolders(current).map((p) => `<option value="${esc(p)}" data-sub="${esc(p)}" ${p === current ? 'selected' : ''}>${esc(cwdLabel(p))}</option>`).join('');
  return `<optgroup label="Recent folders">${rows}</optgroup><option value="${BROWSE}" data-sub="Choose another folder on this computer">Browse…</option>`;
}
// A select is as wide as its longest option; size this one to the folder it shows.
function fitSelect(sel) {
  const m = fitSelect.c || (fitSelect.c = document.createElement('canvas').getContext('2d'));
  const cs = getComputedStyle(sel);
  m.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  sel.style.width = Math.ceil(m.measureText(sel.selectedOptions[0]?.textContent || '').width + pad) + 2 + 'px';
  sel.title = sel.value === BROWSE ? '' : sel.value;
}
function paintFolderSelect(sel, cur) {
  if (!sel) return;
  sel.innerHTML = cwdOptions(cur); sel.dataset.cur = cur;
  fitSelect(sel);
}
async function chooseFolder(sel) {
  let next = sel.value;
  if (next === BROWSE) {
    sel.value = sel.dataset.cur || '';
    const box = sel.parentElement; sel.disabled = true; box.classList.add('busy');
    try { next = (await api('POST', '/api/pick-folder', { start: sel.dataset.cur })).path; } catch (e) { toast(e.message, true); next = null; }
    sel.disabled = false; box.classList.remove('busy'); sel.focus();
    if (!next) return fitSelect(sel);
  }
  setFolder(next);
}
// The folder new sessions start in: the select, the settings, and the home's project chip, which follows a folder that
// belongs to another project (spec Q5).
function setFolder(next) {
  S.settings = { ...S.settings, defaultCwd: next };
  paintFolderSelect($('#ns-cwd'), next);
  api('PUT', '/api/settings', { defaultCwd: next }).catch((e) => toast(e.message, true));
  $('#home')?._ns?.folderChanged(next);
}
// The server says the folder changed (a `luma` typed in another repo, or another window).
function folderFromServer() {
  const cur = S.settings.defaultCwd || '', sel = $('#ns-cwd');
  if (sel && sel.dataset.cur !== cur && picker.sel !== sel && !sel.disabled) paintFolderSelect(sel, cur);
}
// New session = the home's composer. A prefill ({ nakamaId } or { teamId }: Start from Crew or Teams) sets the chip; the brief stays.
function newSession(prefill = {}) {
  S.composing = prefill; S.sel.session = null;
  if (S.view !== 'sessions') showView('sessions'); else renderSessions();
  $('#ns-task')?.focus();
}
// While a session is open the home leaves #session-detail whole: it moves to a hidden shelf (the same move as officeToDock), so the
// brief, the refs tray, an open roster menu and the folder select survive. The @ and / menus float on the body, so they close.
function homeToShelf() {
  const home = $('#session-detail #home'); if (!home) return;
  home._ns?.shelve();
  let shelf = $('#home-shelf');
  if (!shelf) { shelf = document.createElement('div'); shelf.id = 'home-shelf'; shelf.hidden = true; document.body.appendChild(shelf); }
  shelf.appendChild(home);
}
// Start on the home: the page turns into the session instead of cutting to it (style.css section 16b). The box glides into the
// session's message box, the brief lifts out of it to its place at the top of the log, the rest of the home fades and the session
// comes in around them. clear() empties the home's composer; it runs once the old page is captured, so the brief is still there to move.
async function openStarted(s, clear) {
  upsert(S.sessions, s);
  const go = () => { clear(); selectSession(s.id); };
  if (!$('#session-detail #ns-box') || S.view !== 'sessions' || reduced() || !document.startViewTransition) return go();
  // The log first, so the session is drawn whole and not as an outline that is swapped a moment later.
  // Usually the events brought it already; a server busy starting Claude gets a second.
  if (!S.logs[s.id]?.some((e) => e.kind === 'user')) {
    const read = api('GET', `/api/sessions/${s.id}/log`).then((log) => { if (log.length >= (S.logs[s.id]?.length || 0)) S.logs[s.id] = log; }).catch(() => {});
    await Promise.race([read, new Promise((r) => setTimeout(r, 1000))]);
  }
  const root = document.documentElement, from = $('#ns-task').closest('.hl-wrap') || $('#ns-task'), was = briefSpot($('#ns-task'));
  let to = null;
  from.style.viewTransitionName = 'ses-brief'; root.classList.add('ses-enter');
  const vt = document.startViewTransition(() => {
    from.style.viewTransitionName = '';
    go();
    $('#sd-head')?.classList.remove('enter'); // the head comes in with the page, not once more on its own
    const log = $('#log')?.getBoundingClientRect(), el = $('#log .cbub') || $('#log .you .ybody'), at = el?.getBoundingClientRect();
    if (!at || at.top < log.top || at.bottom > log.bottom) return; // a brief taller than the log just fades in with it
    to = el; to.style.viewTransitionName = 'ses-brief';
    // both drawings of the brief keep their first letter on the same spot, at the same size, all the way up
    const now = briefSpot(to), k = was.size / now.size;
    root.style.setProperty('--sb-new', `translate(${was.x - k * now.x}px, ${was.y - k * now.y}px) scale(${k})`);
    root.style.setProperty('--sb-old', `translate(${now.x - was.x / k}px, ${now.y - was.y / k}px) scale(${1 / k})`);
  });
  vt.ready.catch(() => {}); // skipped (the window is hidden, another transition started): the session is simply there
  vt.finished.catch(() => {}).then(() => {
    root.classList.remove('ses-enter'); if (to) to.style.viewTransitionName = '';
    root.style.removeProperty('--sb-new'); root.style.removeProperty('--sb-old');
  });
  await vt.updateCallbackDone;
}
// Where the first line of a box's text sits (its left edge, its middle) and how big the text is, at the Chat text size.
function briefSpot(el) {
  const c = getComputedStyle(el), t = getComputedStyle($('.ybody', el) || el), z = el.currentCSSZoom || 1;
  return { x: z * parseFloat(c.paddingLeft), y: z * (parseFloat(c.paddingTop) + parseFloat(t.lineHeight) / 2), size: z * parseFloat(t.fontSize) };
}
// ---- the office creatures outside the office: the home's peeking crew, the roster preview. No title field on the home: the server
// writes one from the brief (server/title.js).
// The office look of each nakama, the same creature the office draws (Zai gets the pale axolotl, an aura
// without its own creature a spare). Empty when the office art is not loaded.
function nsLooks() {
  if (typeof OFFICE_ART === 'undefined' || typeof officeCreatures !== 'function') return new Map();
  const looks = officeCreatures(S.nakama, OFFICE_ART);
  return new Map(S.nakama.map((n, i) => [n.id, looks[i]]));
}
// One frame of an office sheet, scaled by a whole number with hard pixels. 12-frame sheets have the live set
// (stand 6, walk 7/8, blink 9, wave 11); 6-frame sheets only the desk set, so desk-1 (0) and counter-hand (3).
// crop drops the empty rows above the head (the roster's small sprites). Falls back to the face.
const NS_POSE12 = { stand: 6, walkA: 7, walkB: 8, blink: 9, wave: 11 }, NS_POSE6 = { stand: 0, wave: 3 };
const nsArt = (look) => (typeof OFFICE_ART !== 'undefined' && OFFICE_ART.creatures?.[look]) || null;
const nsFrame = (c, pose) => { const m = c.top.length >= 12 ? NS_POSE12 : NS_POSE6; return m[pose] ?? m.stand; };
function nsSprite(n, look, scale, pose = 'stand', crop = false) {
  const c = nsArt(look);
  if (!c) return { html: `<span class="ns-sprite none" style="height:${(crop ? 24 : 32) * scale}px">${avatar(n.name, n.color, '', n.icon)}</span>`, top: 0 };
  const count = c.top.length, f = nsFrame(c, pose);
  const cut = crop ? Math.max(0, Math.min(c.top[nsFrame(c, 'stand')], c.top[nsFrame(c, 'wave')]) - 1) : 0;
  return { top: ((c.top[f] || 0) - cut) * scale, html: `<span class="ns-sprite${c.rim ? ' rim' : ''}" data-look="${esc(look)}" data-scale="${scale}" style="--s:${scale}px;width:${c.w * scale}px;height:${(c.h - cut) * scale}px;background-image:url('/office-art/${c.file}');background-size:${c.w * count * scale}px ${c.h * scale}px;background-position:-${f * c.w * scale}px -${cut * scale}px"></span>` };
}
// A nakama's face at px (design/nakama-faces-2026-12-16): its face file from ui/nakama-icons/, or its initials on its colour.
function nsFace(n, px) {
  const st = `width:${px}px;height:${px}px;border-radius:${Math.round(px / 4)}px;font-size:${Math.round(px * 0.36)}px`;
  return n.icon
    ? `<span class="av icon ns-face" style="${st}" aria-hidden="true"><img src="${iconUrl(n.icon)}" alt=""></span>`
    : `<span class="av ns-face" style="${st};--av:${esc(n.color || 'var(--st-draft)')}" aria-hidden="true">${esc(initials(n.name || '?'))}</span>`;
}
// Put a drawn sprite in another pose (keeps its crop).
function nsPose(sp, pose) {
  const c = sp && nsArt(sp.dataset.look);
  if (c) sp.style.backgroundPositionX = `-${nsFrame(c, pose) * c.w * Number(sp.dataset.scale)}px`;
}
// One line in each nakama's own voice for the speech bubble; an aura without one speaks its class's line.
const NS_LINES = {
  mochi: 'Lempar tujuannya, aku bagi ke kru.',
  gerry: 'Kasih brief-nya, langsung aku palu.',
  vony: 'Sebelum dibangun, kita timbang dulu.',
  carmen: 'Tunjukkan perubahannya. Aku periksa.',
  noel: 'Ada yang perlu dicari tahu? Aku selami.',
  zai: 'Ceritakan layarnya, aku gambar arahnya.',
  nyx: 'Warna, jarak, huruf. Serahkan padaku.',
};
const NS_CLASS_LINES = {
  orchestrator: 'Beri tujuannya, aku atur krunya.',
  implementer: 'Kasih brief-nya, aku bangun.',
  architect: 'Ceritakan masalahnya, aku timbang caranya.',
  reviewer: 'Tunjukkan hasilnya, aku cek.',
  researcher: 'Tanya saja, aku cari tahu.',
};
const nsLine = (n) => String(n.greeting || '').trim() || NS_LINES[String(n.name || '').trim().toLowerCase()] || NS_CLASS_LINES[n.classId] || 'Siap. Tulis brief-nya di bawah.';
// Crew in class order, then crew order inside a class; nakama of a class that is gone come last.
function nsCrewGroups() {
  const known = new Set(S.classes.map((c) => c.id));
  const groups = S.classes.map((c) => S.nakama.filter((n) => n.classId === c.id));
  groups.push(S.nakama.filter((n) => !known.has(n.classId)));
  return groups.filter((g) => g.length);
}
