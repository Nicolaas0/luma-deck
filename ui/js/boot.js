// ---- the window's title bar (electron/ draws no Windows one) ----
function initTitlebar() { tellShell(currentTheme()); }

async function boot() {
  const [, v, id, rest] = location.hash.match(/^#(sessions|inbox|teams|projects|crew|roles|machine|settings)(?:\/([^/]+))?(?:\/(.+))?/) || [];
  const [st] = await Promise.all([api('GET', '/api/state'), planIndexLoad()]); // the plans with it (ui/js/plan-groups.js), so the list does not regroup after it shows
  // projects: a server from before Projects sends none (S.projectsOff: the view says to restart, the chip and pickers hide)
  Object.assign(S, { classes: st.classes, nakama: st.nakama, teams: st.teams || [], projects: st.projects || [], mods: st.mods || [], projectsOff: !Array.isArray(st.projects), sessions: st.sessions, reviews: st.reviews, settings: st.settings, external: st.external, meta: st.meta, mcp: st.mcp || { servers: [] }, gemini: st.gemini || null, claude: st.claude || null, dev: st.dev || {} });
  // false = a first run: setup, and nothing of the deck behind it. true or missing (an older server) = the deck.
  if (S.settings?.onboarded === false) {
    S.booted = true;
    initTitlebar(); openSetup({ rerun: false }); connect();
    return;
  }
  setupNotNeeded();
  renderBadges(); renderSessions(); renderExternal(); initTitlebar(); applyBrand(); // logo + accent from the saved settings (ui/settings.js)
  S.booted = true;
  const want = id && decodeURIComponent(id);
  if (v === 'sessions' && want && S.sessions.find((s) => s.id === want)) selectSession(want);
  else if (v === 'inbox') { if (want && S.reviews.find((r) => r.id === want)) { S.sel.review = want; S.inboxFilter = S.reviews.find((r) => r.id === want).status === 'pending' ? 'pending' : 'resolved'; $$('#inbox-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === S.inboxFilter)); } showView('inbox'); }
  else if (v === 'crew' || v === 'roles') {
    if (want && S.nakama.find((n) => n.id === want)) S.sel.crew = want;
    else if (want && S.classes.find((c) => c.id === want)) { S.sel.crew = want; S.crewTab = 'classes'; }
    showView('crew');
  }
  else if (v === 'teams') { if (want && S.teams.find((t) => t.id === want)) S.sel.team = want; showView('teams'); }
  else if (v === 'projects') { if (want && S.projects.find((p) => p.id === want)) { S.sel.project = want; S.sel.pnode = projNodeFromHash(rest); } showView('projects'); } // an unknown folder falls back to Files (pjNodeOk)
  else if (v === 'machine') showView('machine');
  else if (v === 'settings') showView('settings');
  else if (pendingReviews().length) { S.sel.review = pendingReviews()[0].id; showView('inbox'); }
  connect();
  resumeSetup(); // "Run setup again" was open when the page reloaded
  if (!setupShowing() && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  setInterval(() => { if (S.view === 'sessions') renderSessions(); }, 30000);
  loadUsage(); setInterval(() => loadUsage(), 120000);
  loadAgUsage(); setInterval(() => { if (S.gemini?.connected) loadAgUsage(); }, 120000); // Antigravity's limits: agy -p "/usage", no model turn
  $('#tb-usage').onclick = openHome;
  initOfficeDock();
}
boot().catch((e) => {
  setConn('bad', 'server unreachable');
  if (!S.booted && setupOffline()) return; // setup was open: it comes back from its draft and says so itself
  document.documentElement.classList.remove('ob-wait');
  toast(e.message, true);
});
