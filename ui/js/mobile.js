// ---- Luma on a phone (style.css section 34) ----------------------------------------------------------------------------
// Under 760 px there is room for one thing at a time. The views sit as tabs at the bottom, the rest of them behind More. The
// session list is a drawer over the page; the inbox, the teams and the projects show their list or the opened item, never
// both. A wider window has none of this: every function here does nothing there.
const PHONE = matchMedia('(max-width: 759px), (max-width: 900px) and (max-height: 500px)'); // the same words as section 34
const onPhone = () => PHONE.matches;
const MB_MORE = ['teams', 'machine', 'browser', 'server', 'settings']; // the views without a tab of their own
const MB = { drawer: false, depth: 0, skip: 0, key: '', y: {} };

// What is open over the view's list, if anything
const mbItem = () => ({ sessions: S.sel.session, inbox: S.sel.review, teams: S.sel.team, projects: S.projectsOff ? null : S.sel.project })[S.view] || null;

// Called by syncHash (nav.js), so after every change of view or of what is open: the classes the CSS reads, the page's scroll
// and the phone's own Back, which closes the drawer, then the item, before it leaves Luma.
function mbSync() {
  const on = onPhone(), item = on && mbItem(), root = document.documentElement;
  if (!on) MB.drawer = false;
  root.classList.toggle('mb-item', !!item); root.classList.toggle('mb-drawer', MB.drawer);
  $('#view-sessions > .col.list').inert = on && !MB.drawer;
  $('#mb-more').classList.toggle('active', MB_MORE.includes(S.view));
  if (!on) return;
  const key = `${S.view}/${item || ''}`;
  if (key !== MB.key) { MB.key = key; scrollTo(0, item ? 0 : MB.y[key] || 0); } // a list comes back where you left it
  const want = (item ? 1 : 0) + (MB.drawer ? 1 : 0);
  if (want > MB.depth) history.scrollRestoration = 'manual'; // the places above are ours to keep
  if (want > MB.depth) while (MB.depth < want) { history.pushState(null, '', location.href); MB.depth++; }
  else if (want < MB.depth) { const n = MB.depth - want; MB.depth = want; MB.skip++; history.go(-n); }
}
addEventListener('scroll', () => { if (onPhone() && MB.key.endsWith('/')) MB.y[MB.key] = scrollY; }, { passive: true });
addEventListener('popstate', () => {
  if (MB.skip) { MB.skip--; syncHash(); return; } // our own step back: only the address is behind
  if (!onPhone()) return;
  MB.depth = Math.max(0, MB.depth - 1);
  if (MB.drawer) mbDrawer(false); else if (mbItem()) mbBack(); else syncHash();
});

function mbDrawer(open) {
  if (MB.drawer === open) return;
  MB.drawer = open; mbSync();
  const list = $('#view-sessions > .col.list');
  if (open) { list.tabIndex = -1; list.focus({ preventScroll: true }); } else $$('[data-mb="drawer"]').find((b) => b.offsetWidth)?.focus({ preventScroll: true });
}
// From an opened item to its list; from a session to the home.
async function mbBack() {
  const v = S.view;
  if (v === 'projects') { await pjOpenGallery(); return mbSync(); }
  if (v === 'teams') { if (await leaveEditor('team')) { S.teamDirty = false; S.sel.team = null; renderTeams(); } return mbSync(); }
  if (v === 'inbox') { S.sel.review = null; renderReviewList(); renderReviewDetail(); }
  if (v === 'sessions') { S.sel.session = null; renderSessions(); }
}

// ---- the sheet: a dialog from the bottom. rows: { icon, label, sub, on, tone, run } or null for a line; facts: [name, value]
function mbSheet(title, rows, facts = []) {
  const d = document.createElement('dialog');
  d.className = 'mb-sheet'; d.setAttribute('aria-label', title);
  d.innerHTML = `<h2>${esc(title)}</h2>${facts.length ? `<dl>${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
    <div class="mb-rows">${rows.map((r, i) => (r ? `<button type="button" data-i="${i}" class="${r.tone || ''}"${r.on ? ' aria-current="page"' : ''}>${ico(r.icon)}<span>${esc(r.label)}</span>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</button>` : '<hr>')).join('')}</div>`;
  const close = (then) => { if (d.classList.contains('out')) return; d.classList.add('out'); setTimeout(() => { d.close(); d.remove(); then?.(); }, reduced() ? 0 : 150); };
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  d.addEventListener('close', () => d.remove()); // the phone's Back may close it without asking
  d.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) close(rows[b.dataset.i].run); else if (e.target === d) close(); };
  document.body.appendChild(d); d.showModal();
}
// The views without a tab, then what the footer holds on a wider window
function mbMore() {
  const text = (el) => el.innerText.replace(/\s+/g, ' ').trim();
  const dark = currentTheme() === 'dark', use = $$('#tb-usage .tb-ug').map((b) => b.getAttribute('aria-label').match(/^(.+?) used: ([^ ]+%)/)).filter(Boolean).map((m) => `${m[1]} ${m[2]}`).join(', ');
  const foot = (id, icon) => { const b = $(id); return b.hidden ? [] : [{ icon, label: b.getAttribute('aria-label') || b.textContent.trim(), run: () => b.click() }]; };
  mbSheet('More', [
    ...$$('.navbtn').filter((b) => !b.hidden && MB_MORE.includes(b.dataset.view)).map((b) => ({ icon: b.dataset.icon, label: text($('.l', b)) || $('.l', b).textContent, sub: $('.nb-tip .c', b).textContent, on: b.dataset.view === S.view, run: () => b.click() })),
    ...(syCan() ? [{ icon: 'sync', label: 'Sync all', sub: syBusy() ? 'Syncing' : '', run: () => syncOpen() }] : []),
    null,
    ...foot('#tb-update', 'download'), ...foot('#tb-share', 'link'),
    ...(use ? [{ icon: 'gauge', label: 'Plan usage', sub: use, run: openHome }] : []),
    { icon: dark ? 'sun' : 'moon', label: dark ? 'Light theme' : 'Dark theme', run: () => $('#btn-theme').click() },
  ]);
}
// What the head of a session holds on a wider window
function mbSession() {
  const s = S.sessions.find((x) => x.id === S.sel.session), head = $('#sd-head'); if (!s || !head) return;
  const model = s.modelResolved || s.model, chat = isChat(s), live = LIVE.includes(s.status), p = S.projectsOff ? null : projOf(s);
  const press = (sel, icon, label, tone) => ($(sel, head) ? [{ icon, label, tone, run: () => $(sel)?.click() }] : []);
  mbSheet(s.title, [
    ...$$('.sd-crumb .sd-lk', head).map((a) => ({ icon: a.dataset.team ? 'flag' : 'branch', label: a.title.split(/[:.]/)[0], run: () => (a.dataset.team ? (S.sel.team = a.dataset.team, showView('teams')) : selectSession(a.dataset.goto)) })),
    ...(p ? [{ icon: 'briefcase', label: 'Open the project', run: async () => { if (await leaveEditor(editorKind(S.view))) { S.sel.project = p.id; S.sel.pnode = 'root'; showView('projects'); } } }] : []),
    ...(live && !chat ? [...press('#btn-interrupt', 'pause', 'Interrupt'), ...press('#btn-stop', 'stop', 'Stop')] : []),
    ...press('#btn-delete', 'trash', 'Delete session', 'err'),
  ], [
    ['Status', STATUS_LABEL[s.status] || s.status], ...(s.code ? [['Code', `S-${s.code}`]] : []), ...(p ? [['Project', p.name]] : []),
    ['Runs on', [chat ? 'Luma' : whoName(s), modelName(model) || model].filter(Boolean).join(', ')],
    ...(s.provider === 'gemini' ? [] : [['Spent', spent(s)]]), ...(s.tokens > 0 ? [['Tokens', fmtTok(s.tokens, false)]] : []), ...(s.steps ? [['Steps', `${s.steps}${isLong(s) ? ', a long session' : ''}`]] : []),
  ]);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-mb]'); if (!b) return;
  const k = b.dataset.mb;
  if (k === 'drawer') mbDrawer(!MB.drawer);
  if (k === 'back') mbBack();
  if (k === 'more') mbMore();
  if (k === 'session') mbSession();
  if (k === 'tools') b.setAttribute('aria-expanded', String(b.closest('form').classList.toggle('mb-on'))); // what else a message box can do
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && MB.drawer && !picker.el) { e.preventDefault(); mbDrawer(false); } });
// A swipe to the left puts the drawer away
{
  const list = $('#view-sessions > .col.list'); let at = null;
  list.addEventListener('touchstart', (e) => { at = MB.drawer && e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
  list.addEventListener('touchend', (e) => { if (!at) return; const t = e.changedTouches[0]; if (at[0] - t.clientX > 60 && Math.abs(at[1] - t.clientY) < 40) mbDrawer(false); at = null; }, { passive: true });
}
// The keyboard is up: the tabs give their room to what is typed. Android makes the page shorter (index.html, viewport), an
// iPhone only what is seen of it, so the height comes from there.
{
  const vv = window.visualViewport, root = document.documentElement; let tall = 0, wide = 0;
  const fit = () => {
    if (!onPhone()) { root.classList.remove('mb-kb'); root.style.removeProperty('--mb-h'); return; }
    if (vv.scale > 1.01) return; // zoomed in, not a keyboard
    if (innerWidth !== wide) { wide = innerWidth; tall = 0; } // turned
    tall = Math.max(tall, vv.height);
    const up = vv.height < tall - 140 && !!document.activeElement?.matches('input, textarea, [contenteditable]');
    root.classList.toggle('mb-kb', up);
    if (up) root.style.setProperty('--mb-h', `${Math.round(vv.height)}px`); else root.style.removeProperty('--mb-h');
  };
  if (vv) { fit(); vv.addEventListener('resize', fit); } // the height without a keyboard first
}
PHONE.addEventListener('change', () => { // turned, or a window made narrow
  if (!S.booted || setupShowing()) return;
  const k = editorKind(S.view);
  if (k && S[k + 'Dirty']) mbSync(); else showView(S.view); // drawing an editor again would drop what is not saved
});
