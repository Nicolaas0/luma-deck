// ---- state updates -----------------------------------------------------------------------
function upsert(list, item) {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = item; else list.unshift(item);
}
function pendingReviews() { return S.reviews.filter((r) => r.status === 'pending'); }

// The connection in the footer: a dot and one word, shown only while it is 'bad' (style.css).
function setConn(state, text) { const c = $('#conn'); c.className = 'conn ' + state; $('.t', c).textContent = text[0].toUpperCase() + text.slice(1); }
// Every session update used to rebuild the whole list (all the history) at once. The data is kept up to
// date at once; the screen is redrawn once per SESSION_PAINT ms however many updates came in.
const SESSION_PAINT = 150;
let sessionsTimer = null;
function sessionsSoon() {
  if (sessionsTimer) return;
  sessionsTimer = setTimeout(() => {
    sessionsTimer = null;
    renderSessions(); renderBadges();
    if (S.view === 'crew') renderCrew(true);
    if (S.view === 'teams') renderTeams(true);
    if (S.view === 'projects') renderProjects(true);
    if (S.view === 'inbox') renderReviewList();
    if (S.view === 'settings') seatsPaint();
  }, SESSION_PAINT);
}
// Review, nakama and tool events change who waits and who works without a session event: repaint the panel head (and feed the
// office) once per burst. officeSoon was called by the event handlers below but never defined.
let officeTimer = null;
function officeSoon() {
  if (officeTimer) return;
  officeTimer = setTimeout(() => {
    officeTimer = null;
    renderOfficeDock();
    if (homeShowing()) paintHome(); // the live line and the Waiting card; never the composer
  }, 60);
}
// Clear on the home: a brief with text or a reference in it is asked about first. The home itself is never left (it is shelved
// while a session is open, see renderSessionDetail), so this is the only place a typed brief can be thrown away.
async function leaveBrief() {
  const brief = $('#ns-task')?.value.trim() || $('#home')?._ns?.tray.items.length;
  if (!brief) return true;
  const a = await modal({ title: 'Clear this brief?', body: 'The brief and its references are not started yet. Clearing them cannot be undone.', icon: 'filepen',
    actions: [{ id: 'discard', label: 'Clear', kind: 'danger', lead: true }, { id: 'cancel', label: 'Keep writing', kind: 'primary', focus: true }] });
  return a === 'discard';
}
// The home: nothing open. A click on the footer's plan usage.
async function openHome() {
  if (!(await leaveEditor(editorKind(S.view)))) return;
  S.sel.session = null; showView('sessions');
}
function connect() {
  const es = new EventSource('/api/events');
  let opened = false;
  es.onopen = () => { setConn('ok', 'connected'); setupConnected(); if (opened) planIndexSoon(); opened = true; }; // back after a gap: plans may have moved on
  es.onerror = () => setConn('bad', 'reconnecting');
  es.addEventListener('session', (e) => { upsert(S.sessions, JSON.parse(e.data)); sessionsSoon(); });
  es.addEventListener('delta', (e) => onDelta(JSON.parse(e.data))); // a chat's answer as it is written (ui/js/chat.js)
  es.addEventListener('usage', (e) => { S.usage = JSON.parse(e.data); paintUsage(); });
  es.addEventListener('gemini', (e) => geminiArrived(JSON.parse(e.data)));
  es.addEventListener('gemini-usage', (e) => { S.agUsage = JSON.parse(e.data); paintUsage(); });
  es.addEventListener('claude', (e) => claudeArrived(JSON.parse(e.data)));
  es.addEventListener('update', (e) => updateArrived(JSON.parse(e.data))); // ui/js/update.js: a newer Luma
  es.addEventListener('browser', (e) => browserArrived(JSON.parse(e.data))); // ui/js/browser.js: the live browser
  es.addEventListener('server', (e) => serverArrived(JSON.parse(e.data))); // ui/js/server.js: the owner's server
  es.addEventListener('sync', (e) => syncArrived(JSON.parse(e.data))); // ui/js/sync.js: projects from the owner's server
  es.addEventListener('auto-sync', (e) => autoSyncArrived(JSON.parse(e.data))); // ui/js/sync-auto.js: the same by itself
  es.addEventListener('far-sessions', (e) => farArrived(JSON.parse(e.data))); // ui/js/far-sessions.js: the sessions on that server
  es.addEventListener('auto-sync-say', (e) => autoSyncSaid(JSON.parse(e.data)));
  es.addEventListener('discord', (e) => { S.discord = JSON.parse(e.data); if (S.view === 'settings') dcPaint(); }); // Settings > Discord
  es.addEventListener('mcp', (e) => { S.mcp = JSON.parse(e.data); if (S.view === 'settings') renderSettings(); if (S.view === 'sessions' && S.sel.session) scheduleLog(); });
  es.addEventListener('session-deleted', (e) => { const { id } = JSON.parse(e.data); S.sessions = S.sessions.filter((s) => s.id !== id); if (S.sel.session === id) S.sel.session = null; renderSessions(); renderBadges(); });
  es.addEventListener('review', (e) => {
    const r = JSON.parse(e.data);
    const wasPending = S.reviews.find((x) => x.id === r.id)?.status === 'pending';
    upsert(S.reviews, r);
    S.leaving.delete(r.id);
    renderBadges(); renderReviewList();
    if (S.sel.review === r.id) renderReviewDetail();
    if (S.sel.session === r.sessionId && S.view === 'sessions') renderSessionDetail();
    if (r.status === 'pending' && !wasPending) notify(`${whoName(r)}: ${r.title}`, r.type, r.id);
    officeSoon(); // the counter: who hands in or asks
  });
  es.addEventListener('classes', (e) => { S.classes = JSON.parse(e.data); if (S.view === 'crew') renderCrew(S.crewDirty); $('#home')?._ns?.sync(); });
  es.addEventListener('nakama', (e) => { S.nakama = JSON.parse(e.data); if (S.view === 'crew') renderCrew(S.crewDirty); if (S.view === 'teams') renderTeams(S.teamDirty); officeSoon(); });
  es.addEventListener('teams', (e) => { S.teams = JSON.parse(e.data); if (S.view === 'teams') renderTeams(S.teamDirty); });
  es.addEventListener('mods', (e) => { S.mods = JSON.parse(e.data); if (S.view === 'projects') renderProjects(S.projectDirty); }); // ui/mods.js repaints its own box after its own saves; Projects shows them on the hero and in Knowledge
  es.addEventListener('projects', (e) => projectsArrived(JSON.parse(e.data))); // ui/projects.js: the view, the home chip, the Sessions picker
  es.addEventListener('plans', (e) => plansArrived(JSON.parse(e.data))); // ui/js/plans.js: a plans/ folder changed
  es.addEventListener('dev', (e) => devArrived(JSON.parse(e.data))); // ui/js/dev.js: a project's dev server started, stopped or ended
  es.addEventListener('settings', (e) => {
    const was = `${S.settings?.logo}|${S.settings?.accent}`;
    S.settings = JSON.parse(e.data); folderFromServer(); applyBrand();
    if (setupShowing() && S.settings.onboarded === true) setupFinished(); // a first run ended, here or in another window
    if (S.view === 'settings' && was !== `${S.settings.logo}|${S.settings.accent}`) renderSettings(); // changed in another window
  });
  es.addEventListener('external', (e) => { S.external = JSON.parse(e.data); renderExternal(); renderBadges(); });
  es.addEventListener('log', (e) => {
    const { sessionId, entry } = JSON.parse(e.data);
    const log = (S.logs[sessionId] ||= []);
    log.push(entry);
    if (entry.kind === 'user' || (entry.kind === 'text' && !entry.sub)) streamEnd(sessionId); // ui/js/chat.js: the answer is in the log now
    // a long session keeps its last 600 entries; base counts the ones dropped, so an entry keeps its number (the transcript's keys)
    if (log.length > 600) { log.shift(); log.base = (log.base || 0) + 1; }
    if (S.sel.session === sessionId && S.view === 'sessions') scheduleLog();
    if (OFFICE_LOG_KINDS.has(entry.kind)) officeSoon(); // a server without session.tool: the office reads the open tool from here
  });
}

// Opens one review in the Review inbox.
function openReview(id) {
  const r = S.reviews.find((x) => x.id === id);
  if (!r) return;
  S.sel.review = id;
  showView('inbox');
}
function notify(text, type, reviewId) {
  playSound(soundChoice()); // our own sound (Settings); the system one is muted below
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const n = new Notification(type === 'review' ? 'Work to review' : type === 'question' ? 'An agent has a question' : type === 'server' ? 'Your server' : type === 'sync' ? 'Auto sync' : 'Permission requested', { body: text, silent: true });
  // Click: bring the window forward (it may be in the tray) and land on that review.
  n.onclick = () => {
    window.lumaShell?.showWindow?.();
    window.focus();
    if (reviewId) openReview(reviewId);
    if (type === 'server') showView('server');
    if (type === 'sync') saGo(saNow()?.id);
    n.close();
  };
}

