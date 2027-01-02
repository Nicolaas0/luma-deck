// ---- boot ------------------------------------------------------------------------------------------------------
$$('[data-icon]').forEach((b) => b.insertAdjacentHTML('afterbegin', ico(b.dataset.icon)));
async function navGo(b) {
  const v = b.dataset.view, k = editorKind(S.view);
  if (onPhone() && v === S.view && mbItem()) return mbBack(); // the tab you are on: out of the item, back to its list (ui/js/mobile.js)
  if (v === 'projects' && S.view === 'projects') { pjOpenGallery(); return; } // Projects again: back to the list (ui/projects.js)
  if (v === S.view && k && S[k + 'Dirty']) return; // re-opening the same view would drop the edits
  if (v !== S.view && !(await leaveEditor(k))) return;
  if (onPhone() && v === 'inbox') S.sel.review = null; // the tab opens the list
  showView(v);
}
$$('.navbtn').forEach((b) => b.onclick = () => { if (b.dataset.view !== 'server' || !svMenu(b)) navGo(b); }); // Server holds a menu (ui/js/server.js)
$('#btn-new-session').onclick = async () => { if (await leaveEditor(editorKind(S.view))) newSession(); };
$('#btn-new-team').onclick = async () => { if (S.sel.team === 'new' || !(await leaveEditor('team'))) return; S.teamDirty = false; S.sel.team = 'new'; renderTeams(); };
$('#btn-new-crew').onclick = async () => { if (!(await leaveEditor('crew'))) return; S.crewDirty = false; S.newClassId = null; S.crewDraft = null; S.sel.crew = 'new'; renderCrew(); };
$$('#crew-tab button').forEach((b) => b.onclick = async () => { if (S.crewTab === b.dataset.t) return; if (!(await leaveEditor('crew'))) return; S.crewDirty = false; S.crewDraft = null; S.crewRow = ''; S.sel.crew = null; setCrewTab(b.dataset.t); renderCrew(); });
$$('[data-ico]').forEach((s) => { s.outerHTML = ico(s.dataset.ico); });
$('#mx-q').oninput = (ev) => { MX.q = ev.target.value; renderExternal(); };
$$('#mx-filter button').forEach((b) => b.onclick = () => { MX.filter = b.dataset.f; $$('#mx-filter button').forEach((x) => x.classList.toggle('on', x === b)); segThumb($('#mx-filter')); renderExternal(); });
$('#btn-theme').onclick = (ev) => setTheme(currentTheme() === 'dark' ? 'light' : 'dark', ev);
addEventListener('resize', () => { segThumb($('#crew-tab')); });
// Escape on the home only closes its menus (the roster menu, @, /); there is no form to leave.
// The views are icons in the top bar: the name shows as a tooltip (with its Alt+number shortcut) and is the button's label.
$$('.navbtn').forEach((n) => {
  const l = $('.l', n).textContent;
  $('svg', n).insertAdjacentHTML('afterend', ico(n.dataset.icon + '-on'));
  n.insertAdjacentHTML('beforeend', `<span class="nb-tip" aria-hidden="true"><span>${l}</span><span class="c"></span><kbd>Alt+${n.dataset.key}</kbd></span>`);
  n.setAttribute('aria-label', l);
});
new ResizeObserver(navMark).observe($('.tb-nav')); // the font has loaded, or setup is over and the nav shows
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || setupShowing()) return; // the views are off during setup
  const b = $(`.navbtn[data-key="${e.key}"]`);
  if (b) { e.preventDefault(); navGo(b); }
});
// Arrow keys on a focused parent row open and close its sub-sessions, as in a tree view.
$('#session-list').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const b = e.target.closest('.node')?.parentElement;
  if (!b?.classList.contains('branch')) return;
  e.preventDefault(); toggleBranch(b.dataset.branch, e.key === 'ArrowRight');
});
renderThemeBtn();

