// ---- the sessions of the Luma on the owner's server, in the list here (server/far-sessions.js) -------------------------
// To look at only. They are kept apart from S.sessions, so nothing else (the inbox, the badges, the home, the references) takes them for
// sessions of this computer; renderSessions (ui/js/sessions.js) puts them in the list. Their ids get a prefix here, for the same reason.
// A click opens the session where it lives: the VPS window of the desktop app, or its address in a new tab.
const FAR_ID = 'vps:';
S.far = { host: '', up: false, at: 0, list: [] };
function farArrived(f) {
  S.far = { ...f, list: f.list.map((s) => ({ ...s, far: true, id: FAR_ID + s.id, parentId: s.parentId && FAR_ID + s.parentId, ...(f.up ? {} : { status: farLast(s.status) }) })) };
  if (S.booted) sessionsSoon();
}
// Not reached now: what worked or waited then is not known to do so still, so such a row only shows its time.
const farLast = (status) => (LIVE.includes(status) ? 'unknown' : status);
// Adds them to a tree of sessionTree() or planTree().
function withFar({ roots, kids }) {
  if (!S.far.list.length) return { roots, kids };
  const ids = new Set(S.far.list.map((s) => s.id)), all = { roots: [...roots], kids: { ...kids } };
  for (const s of S.far.list) { if (s.parentId && ids.has(s.parentId)) (all.kids[s.parentId] ||= []).push(s); else all.roots.push(s); }
  return all;
}
// The line above the list while the server does not answer; nothing while the app is still connecting.
function farNote() {
  const f = S.far, p = S.server?.phase;
  if (f.up || !f.list.length || !f.at || !p || p === 'connecting') return '';
  return `<p class="hist-none far-note" role="status">${p === 'up' ? 'Luma on the VPS is not running' : p === 'offline' ? 'No internet' : 'The VPS cannot be reached'}. Its sessions are as of ${esc(svAt(f.at))}.</p>`;
}
function farOpen(id) {
  const sid = id.slice(FAR_ID.length), luma = S.server?.about?.luma;
  if (window.lumaShell?.goSession && SV.places?.server) return window.lumaShell.goSession(sid);
  if (luma) return void window.open(`${luma}/#sessions/${encodeURIComponent(sid)}`, '_blank', 'noopener');
  toast(S.far.up ? 'This Luma has no Tailscale address to open' : 'The VPS cannot be reached now', true);
}
