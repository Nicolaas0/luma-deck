// ---- the footer's own items (design/status-bar-2026-12-26, "Gabungan"): what is working now on the left, the uncommitted files
// of the project you are in and this computer's memory on the right. Auto sync is sync-auto.js, usage ui/dash.js, sharing viewer.js, updates update.js.
// An item with nothing to say is hidden, so a quiet Luma keeps a quiet bar.
const FT_RAM_EVERY = 15000, FT_GIT_EVERY = 60000;

// Swap an item's insides only when they changed, and give the keyboard back its place in an open list.
function ftSet(el, html) {
  el.hidden = !html;
  if (el._html === html) return;
  const sid = el.contains(document.activeElement) && document.activeElement.dataset.sid;
  el._html = html; el.innerHTML = html;
  if (sid) ($(`[data-sid="${CSS.escape(sid)}"]`, el) || $('button', el))?.focus();
}
const ftName = (s) => s.title || 'Untitled session';
const ftTime = (s) => ago(bornAt(s) || Date.now()).replace(' ago', ''); // as in the session list

// The one at work the longest stands in the bar, so the name does not jump each time another starts; the rest are in the list.
function paintRunning() {
  const el = $('#sb-run'); if (!el) return;
  const on = S.sessions.filter((s) => s.status === 'starting' || s.status === 'running').sort((a, b) => bornAt(a) - bornAt(b)), s = on[0];
  if (!s) return ftSet(el, '');
  const row = (x) => `<button type="button" class="sb-row" data-sid="${esc(x.id)}"><i class="sb-dot"></i><span class="sb-t">${esc(ftName(x))}</span><span>${whoName(x) ? `${esc(whoName(x))} · ` : ''}${ftTime(x)}</span></button>`;
  ftSet(el, `<button type="button" class="sb-it" data-sid="${esc(s.id)}" aria-label="${esc(`${on.length} working. Open ${ftName(s)}`)}"${on.length > 1 ? '' : ` title="${esc(ftName(s))}"`}><i class="sb-dot"></i><b>${on.length} working</b><span class="sb-t">${esc(ftName(s))}</span><span class="sb-ago">${ftTime(s)}</span></button>
    ${on.length > 1 ? `<div class="sb-pop" role="group" aria-label="Working now"><div class="sb-list">${on.map(row).join('')}</div></div>` : ''}`);
}

// Files not committed yet, of the project you are in (qoCurrent in quickopen.js). The read is the Dev tab's own (devGit in dev.js).
function paintGit() {
  const el = $('#sb-git'); if (!el) return;
  const p = S.projectsOff ? null : qoCurrent(), g = p && devGit(p);
  if (!g?.repo || g.error || !g.total) return ftSet(el, '');
  const branch = g.detached ? 'detached HEAD' : g.branch, say = `${p.name}: ${g.total} file${g.total === 1 ? '' : 's'} not committed on ${branch}`;
  ftSet(el, `<button type="button" class="sb-it" data-pid="${esc(p.id)}" title="${esc(say)}" aria-label="${esc(`${say}. Open Dev`)}">${ico('branch')}<span class="sb-br">${esc(branch)}</span><b>${g.total} changed</b></button>`);
}

function paintRam() {
  const el = $('#sb-ram'), m = S.memory; if (!el) return;
  if (!m?.total) return ftSet(el, '');
  const gb = (n) => (n / 2 ** 30).toFixed(1), pct = Math.round((1 - m.free / m.total) * 100), tone = usedTone(pct);
  const say = `Memory of this computer: ${gb(m.total - m.free)} of ${gb(m.total)} GB in use, ${gb(m.free)} GB free${tone === 'ok' ? '' : '. Each session takes some: close a program before you start another'}`;
  ftSet(el, `<span class="sb-it" title="${esc(say)}" role="img" aria-label="${esc(say)}">${ico('gauge')}<span class="sb-rl">RAM</span><span class="sb-bar"><i class="t-${tone}" style="width:${pct}%"></i></span><span class="tb-ug-n t-${tone}">${pct}%</span></span>`);
}
async function loadRam() {
  if (document.hidden) return;
  try { S.memory = await api('GET', '/api/memory'); } catch { S.memory = null; } // a server from before it, or no answer
  paintRam();
}

function paintFooter() { paintRunning(); paintGit(); saFooter(); }
function initFooter() {
  $('#sb-run').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sid]'); if (!b) return;
    const box = $('#sb-run'); box.classList.add('shut'); b.blur(); // the list goes away until the mouse comes back
    box.addEventListener('pointerleave', () => box.classList.remove('shut'), { once: true });
    if (!box.matches(':hover')) box.classList.remove('shut');
    ftGo(() => selectSession(b.dataset.sid));
  });
  $('#sb-run').addEventListener('keydown', (e) => { if (e.key === 'Escape') document.activeElement.blur(); });
  $('#sb-git').addEventListener('click', (e) => {
    const pid = e.target.closest('[data-pid]')?.dataset.pid; if (!pid) return;
    if (S.view === 'projects') pjSelect(pid, 'dev'); else ftGo(() => { S.sel.project = pid; S.sel.pnode = 'dev'; showView('projects'); });
  });
  $('#sb-sync').addEventListener('click', (e) => { const x = e.target.closest('button') && saNow(); if (x) x.show ? syncOpen(true) : saGo(x.id); }); // ui/js/sync-auto.js
  paintFooter(); loadRam();
  setInterval(loadRam, FT_RAM_EVERY);
  setInterval(() => { if (!document.hidden) paintFooter(); }, FT_GIT_EVERY / 2); // the minutes, and git once its last read is a minute old
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadRam(); paintFooter(); } });
}
// Leaving an editor with unsaved changes asks first, as the views in the top bar do.
async function ftGo(run) { const k = editorKind(S.view); if (await leaveEditor(k)) run(); }
