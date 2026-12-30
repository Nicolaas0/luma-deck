// ---- nav ---------------------------------------------------------------------------------
function syncHash() {
  if (!S.booted) return;
  const sel = S.view === 'sessions' ? S.sel.session : S.view === 'inbox' ? S.sel.review : S.view === 'crew' ? S.sel.crew : S.view === 'teams' ? S.sel.team : S.view === 'projects' ? S.sel.project : S.view === 'settings' ? setPane() : null;
  let h = '#' + S.view + (sel ? '/' + encodeURIComponent(sel) : '');
  if (S.view === 'projects' && sel && sel !== 'new') h += projNodeHash(S.sel.pnode); // #projects/<id>/<node> (ui/projects.js)
  mbSync(); // a phone shows the list or the item (ui/js/mobile.js)
  if (location.hash !== h) history.replaceState(null, '', h);
  paintFooter(); // another project may be open now
}
// the tile under the open view, --l to --r of the nav (.tb-mk in style.css). The first time it is put in place, after that it slides
function navMark() {
  const b = $('.navbtn.active'), mk = $('.tb-mk');
  if (!b?.offsetWidth) return; // hidden during setup
  mk.style.setProperty('--l', b.offsetLeft + 'px'); mk.style.setProperty('--r', b.offsetLeft + b.offsetWidth + 'px');
  if (!mk.classList.contains('go')) requestAnimationFrame(() => mk.classList.add('go'));
}
// The view opens to its name and the one before it closes: the buttons between them glide to their new place.
function navTo(v) {
  const all = $$('.navbtn'), slide = S.booted && !reduced() && $('.navbtn.active')?.dataset.view !== v, was = slide ? all.map((b) => b.offsetLeft) : [];
  all.forEach((b) => {
    const on = b.dataset.view === v;
    b.classList.toggle('active', on); $('.l', b).classList.toggle('in', on && slide);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (slide) all.forEach((b, i) => { const dx = was[i] - b.offsetLeft; if (dx) b.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.16, 1, .3, 1)' }); });
  navMark();
}
function showView(v) {
  S.view = v;
  navTo(v);
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-' + v));
  if (v === 'sessions') renderSessions();
  if (v === 'inbox') { renderReviewList(); renderReviewDetail(); }
  if (v === 'crew') { setCrewTab(S.crewTab); renderCrew(); }
  if (v === 'teams') renderTeams();
  if (v === 'projects') renderProjects();
  if (v === 'machine') { renderExternal(); segThumb($('#mx-filter')); }
  if (v === 'settings') renderSettings();
  if (v === 'browser') renderBrowser(); else lbWatch(); // its pictures stop when it is left
  if (v === 'server') renderServer(); else svWatch(); // its numbers and terminal output too
  syncHash();
  renderUsagePill();
  if (v === 'sessions') renderOfficeDock();
}
// A view's news: a dot on its icon, the number in its tooltip and its label (what: what the number counts)
function setBadge(id, n, what) {
  const el = $(id); const text = n ? String(n) : '';
  if (el.textContent !== text) {
    el.textContent = text;
    const b = el.closest('.navbtn'), say = n ? `${n} ${what}` : '';
    $('.nb-tip .c', b).textContent = say; b.setAttribute('aria-label', $('.l', b).textContent + (say && ', ' + say));
    if (n && S.badges[id] !== undefined && !reduced()) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
  }
  S.badges[id] = n;
}
function renderBadges() {
  setBadge('#badge-sessions', S.sessions.filter((s) => s.status === 'starting' || s.status === 'running').length, 'working'); // what waits for you is the inbox's dot
  setBadge('#badge-inbox', pendingReviews().length, 'waiting for you');
  setBadge('#badge-teams', new Set(S.sessions.filter((s) => s.runId && LIVE.includes(s.status)).map((s) => s.runId)).size, 'running');
  setBadge('#badge-machine', S.external.filter((e) => e.active && !e.managedId).length, 'working');
  const n = pendingReviews().length;
  document.title = (n ? `(${n}) ` : '') + 'Luma';
  paintRunning();
}
function segThumb(seg) {
  if (!seg) return;
  const on = $('button.on', seg), thumb = $('.thumb', seg);
  if (!on || !thumb) return;
  thumb.style.width = on.offsetWidth + 'px';
  thumb.style.transform = `translateX(${on.offsetLeft}px)`;
}

