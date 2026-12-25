// ---- nav ---------------------------------------------------------------------------------
function syncHash() {
  if (!S.booted) return;
  const sel = S.view === 'sessions' ? S.sel.session : S.view === 'inbox' ? S.sel.review : S.view === 'crew' ? S.sel.crew : S.view === 'teams' ? S.sel.team : S.view === 'projects' ? S.sel.project : null;
  let h = '#' + S.view + (sel ? '/' + encodeURIComponent(sel) : '');
  if (S.view === 'projects' && sel && sel !== 'new') h += projNodeHash(S.sel.pnode); // #projects/<id>/<node> (ui/projects.js)
  if (location.hash !== h) history.replaceState(null, '', h);
}
function showView(v) {
  S.view = v;
  $$('.navbtn').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-' + v));
  if (v === 'sessions') renderSessions();
  if (v === 'inbox') { renderReviewList(); renderReviewDetail(); segThumb($('#inbox-filter')); }
  if (v === 'crew') { setCrewTab(S.crewTab); renderCrew(); }
  if (v === 'teams') renderTeams();
  if (v === 'projects') renderProjects();
  if (v === 'machine') { renderExternal(); segThumb($('#mx-filter')); }
  if (v === 'settings') renderSettings();
  syncHash();
  renderUsagePill();
  if (v === 'sessions') renderOfficeDock();
}
function setBadge(id, n) {
  const el = $(id); const text = n ? String(n) : '';
  if (el.textContent !== text) {
    el.textContent = text;
    if (n && S.badges[id] !== undefined && !reduced()) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
  }
  S.badges[id] = n;
}
function renderBadges() {
  setBadge('#badge-sessions', S.sessions.filter((s) => LIVE.includes(s.status)).length);
  setBadge('#badge-inbox', pendingReviews().length);
  setBadge('#badge-teams', new Set(S.sessions.filter((s) => s.runId && LIVE.includes(s.status)).map((s) => s.runId)).size);
  setBadge('#badge-machine', S.external.filter((e) => e.active && !e.managedId).length);
  const n = pendingReviews().length;
  document.title = (n ? `(${n}) ` : '') + 'Luma';
}
function segThumb(seg) {
  if (!seg) return;
  const on = $('button.on', seg), thumb = $('.thumb', seg);
  if (!on || !thumb) return;
  thumb.style.width = on.offsetWidth + 'px';
  thumb.style.transform = `translateX(${on.offsetLeft}px)`;
}

