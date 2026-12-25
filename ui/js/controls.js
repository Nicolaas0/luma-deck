// ---- boot ------------------------------------------------------------------------------------------------------
$$('[data-icon]').forEach((b) => b.insertAdjacentHTML('afterbegin', ico(b.dataset.icon)));
$$('.navbtn').forEach((b) => b.onclick = async () => {
  const v = b.dataset.view, k = editorKind(S.view);
  if (v === 'projects' && S.view === 'projects') { pjOpenGallery(); return; } // Projects again: back to the Galeri (ui/projects.js)
  if (v === S.view && k && S[k + 'Dirty']) return; // re-opening the same view would drop the edits
  if (v !== S.view && !(await leaveEditor(k))) return;
  showView(v);
});
$('#btn-new-session').onclick = async () => { if (await leaveEditor(editorKind(S.view))) newSession(); };
$('#btn-new-team').onclick = async () => { if (S.sel.team === 'new' || !(await leaveEditor('team'))) return; S.teamDirty = false; S.sel.team = 'new'; renderTeams(); };
$('#btn-new-crew').onclick = async () => { if (!(await leaveEditor('crew'))) return; S.crewDirty = false; S.newClassId = null; S.crewDraft = null; S.sel.crew = 'new'; renderCrew(); };
$$('#crew-tab button').forEach((b) => b.onclick = async () => { if (S.crewTab === b.dataset.t) return; if (!(await leaveEditor('crew'))) return; S.crewDirty = false; S.crewDraft = null; S.crewRow = ''; S.sel.crew = null; setCrewTab(b.dataset.t); renderCrew(); });
$$('[data-ico]').forEach((s) => { s.outerHTML = ico(s.dataset.ico); });
$('#mx-q').oninput = (ev) => { MX.q = ev.target.value; renderExternal(); };
$$('#mx-filter button').forEach((b) => b.onclick = () => { MX.filter = b.dataset.f; $$('#mx-filter button').forEach((x) => x.classList.toggle('on', x === b)); segThumb($('#mx-filter')); renderExternal(); });
$$('#inbox-filter button').forEach((b) => b.onclick = () => { S.inboxFilter = b.dataset.f; $$('#inbox-filter button').forEach((x) => x.classList.toggle('on', x === b)); segThumb($('#inbox-filter')); renderReviewList(); });
$('#btn-theme').onclick = (ev) => setTheme(currentTheme() === 'dark' ? 'light' : 'dark', ev);
addEventListener('resize', () => { segThumb($('#inbox-filter')); segThumb($('#crew-tab')); segThumb($('#session-filter')); });
// Escape on the home only closes its menus (the roster menu, @, /); there is no form to leave.
// The views are icons in the top bar: the name shows as a tooltip (with its Alt+number shortcut) and is the button's label.
$$('.navbtn').forEach((n) => { const l = $('.l', n).textContent; n.title = `${l}  (Alt+${n.dataset.key})`; n.setAttribute('aria-label', l); });
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || setupShowing()) return; // the views are off during setup
  const b = $(`.navbtn[data-key="${e.key}"]`);
  if (b) { e.preventDefault(); b.click(); }
});
// Arrow keys on a focused parent row open and close its sub-sessions, as in a tree view.
$('#session-list').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const b = e.target.closest('.node')?.parentElement;
  if (!b?.classList.contains('branch')) return;
  e.preventDefault(); toggleBranch(b.dataset.branch, e.key === 'ArrowRight');
});
renderThemeBtn();

