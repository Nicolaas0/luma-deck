/* Dev (reports/fitur-dev-di-projects.md, stages 1 and 2): the Dev tab of a project in Projects.
   The dev server first (Start/Stop one npm script of the working folder, its output, the address it serves on), then git,
   read only: branch and upstream, the changed files, the last commits, the branches. Nothing here writes to the repo.
   Server: server/devtools.js, routes /api/projects/:id/dev*. The `dev` event keeps S.dev (server state per project) fresh;
   the output is asked for while the pane is open and the server runs. Uses ui/projects.js (pjHeadHtml, pjWirePane, projApi)
   and the ui/js/ helpers. */

const DEV_LINES = 500;          // output lines the pane keeps, like the server
const DEV_FILES_SHOWN = 60;     // changed files before "Show all"
const DEV_GIT_EVERY = 20000;    // git is read again this often while the pane is open and visible
const DEV_HEAD_STALE = 60000;   // the hero's git picture is read again after this
const DEV_HEAD = {};            // pid -> { at, git, info } the last read, for the Overview's Branch row
const devUrl = (pid, tail = '') => `/api/projects/${encodeURIComponent(pid)}/dev${tail}`;
const devOn = (pid) => S.dev?.[pid]?.status === 'running';

// The `dev` event: one project's server changed (started, found its address, stopped, ended).
function devArrived(d) {
  if (!d?.projectId) return;
  S.dev ||= {};
  if (d.status === 'none') delete S.dev[d.projectId]; else S.dev[d.projectId] = d;
  if (S.view !== 'projects') return;
  projectTree();
  const el = $('#project-detail');
  if (el?._pj?.devArrived) el._pj.devArrived(d);
  else if (el?._pj && (el.dataset.key || '').startsWith(d.projectId + '/')) el._pj.refresh();
}

// The last git picture of a project (the Overview's Branch row, ui/projects.js rootPane); read again when it is old.
function devGit(p) {
  if (!p?.cwd) return null;
  const h = DEV_HEAD[p.id];
  if (!h || Date.now() - h.at > DEV_HEAD_STALE) devHeadFetch(p.id);
  return h?.git || null;
}
// The whole last read (package.json scripts, the server, git) for the Overview; null until it is back.
const devInfo = (p) => (devGit(p), DEV_HEAD[p?.id]?.info || null);
const devHeadBusy = new Set();
async function devHeadFetch(pid) {
  if (devHeadBusy.has(pid)) return;
  devHeadBusy.add(pid);
  DEV_HEAD[pid] = { at: Date.now(), git: DEV_HEAD[pid]?.git || null, info: DEV_HEAD[pid]?.info || null }; // no second read while this one runs, or after it fails
  try {
    const out = await projApi('GET', devUrl(pid));
    DEV_HEAD[pid] = { at: Date.now(), git: out.git, info: out };
    paintGit(); // the footer
    if (S.view === 'projects') projectTree(); // the Overview's Branch row
  } catch {} finally { devHeadBusy.delete(pid); }
}

const DEV_KIND = { new: 'new', changed: 'changed', added: 'added', deleted: 'deleted', renamed: 'renamed', copied: 'copied', conflict: 'conflict', ignored: 'ignored' };
const DEV_STATUS = { running: ['live', 'Running'], stopped: ['off', 'Stopped'], exited: ['ok', 'Ended'], failed: ['err', 'Failed'] };
const devPill = (d) => { const [c, t] = DEV_STATUS[d?.status] || ['off', 'Not started']; return `<span class="pill ${c}">${c === 'live' ? '<span class="dot"></span>' : ''}${t}</span>`; };

function devPane(el, p) {
  el.innerHTML = `<div class="pj-in" data-pane="dev"><div class="pj-hwrap"></div><div class="dv">
      <section class="dv-sec dv-srv" aria-label="Dev server"></section>
      <section class="dv-sec dv-git" aria-label="Git"></section>
    </div></div>`;
  const root = $('.pj-in', el), srv = $('.dv-srv', root), gitEl = $('.dv-git', root);
  const me = () => projById(p.id) || p;
  let info = null, loading = true, err = '', script = '', seq = 0, logFor = 0, lines = [], polling = false, gitTimer = 0, allFiles = false;

  const head = () => {
    const pj = me(), g = info?.git;
    const sub = !pj.cwd ? 'No working folder; set one in Settings'
      : `<span class="mono">${esc(cwdLabel(pj.cwd))}</span>${g?.repo && !g.error ? ` · ${ico('branch')}<span class="mono">${esc(g.detached ? 'detached HEAD' : g.branch)}</span>` : ''}`;
    const act = pj.cwd && !AWAY ? `<div class="btnrow head-act"><button class="btn" type="button" data-code>${ico('code')}Open in VS Code</button></div>` : '';
    pjSet($('.pj-hwrap', root), pjHeadHtml(projLogo(pj, 40), pj.name, 'dev', sub, act));
  };

  // ---- the dev server ----------------------------------------------------------------------------------------------
  const paintServer = () => {
    const pj = me(), d = S.dev?.[pj.id] || info?.server || null, on = d?.status === 'running';
    let ctl;
    if (!pj.cwd) ctl = `<p class="dv-note">This project has no working folder. Pick one in Settings to run a dev server here.</p>`;
    else if (!info) ctl = `<p class="dv-note">${loading ? 'Reading package.json…' : esc(err)}</p>`;
    else if (!info.pkg) ctl = `<p class="dv-note">No <span class="mono">package.json</span> in <span class="mono">${esc(cwdLabel(pj.cwd))}</span>${info.error ? ` (${esc(info.error)})` : ''}. The dev server runs one of its npm scripts.</p>`;
    else if (!info.scripts.length) ctl = `<p class="dv-note"><span class="mono">package.json</span> has no scripts to run.</p>`;
    else {
      if (!script || !info.scripts.some((s) => s.name === script)) script = d?.script || info.defaultScript;
      const cmd = info.scripts.find((s) => s.name === (on ? d.script : script))?.cmd || '';
      ctl = `<div class="dv-ctl">
          ${on ? `<span class="dv-run mono">npm run ${esc(d.script)}</span>`
            : `<select class="dv-sel" aria-label="Script to run">${info.scripts.map((s) => `<option value="${esc(s.name)}"${s.name === script ? ' selected' : ''}>npm run ${esc(s.name)}</option>`).join('')}</select>`}
          ${on ? `<button class="btn" type="button" data-stop>${ico('stop')}Stop</button>` : `<button class="btn primary" type="button" data-start>${ico('play')}Start</button>`}
          ${on && d.url && AWAY ? `<span class="dv-note">Runs on the server at <span class="mono">${esc(d.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</span>. It does not open from this device.</span>` : ''}
          ${on && d.url && !AWAY ? `<a class="btn" href="${esc(d.url)}" target="_blank" rel="noopener">${ico('external')}Open ${esc(d.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : ''}
          ${!on && d ? `<button class="btn quiet" type="button" data-clear>Clear output</button>` : ''}
        </div>
        ${cmd ? `<p class="dv-cmd mono" title="What this script runs">${esc(cmd)}</p>` : ''}`;
    }
    const when = d ? (d.status === 'running' ? `started ${ago(d.startedAt)}` : d.endedAt ? `${d.status === 'failed' && d.code != null ? `code ${d.code}, ` : ''}${ago(d.endedAt)}` : '') : '';
    const html = `<div class="dv-h"><h3>Dev server</h3>${devPill(d)}${when ? `<span class="dv-meta">${esc(when)}</span>` : ''}</div>${ctl}
      ${d ? `<pre class="dv-log" tabindex="0" role="log" aria-label="Dev server output"></pre>` : ''}`;
    if (srv._h !== html) {
      const a = document.activeElement, keep = srv.contains(a) ? (a.dataset.start != null ? '[data-start]' : a.dataset.stop != null ? '[data-stop]' : a.classList.contains('dv-sel') ? '.dv-sel' : a.classList.contains('dv-log') ? '.dv-log' : null) : null;
      srv.innerHTML = html; srv._h = html;
      if (d) paintLog(true);
      const back = keep && ($(keep, srv) || $('[data-start], [data-stop]', srv));
      if (back) back.focus();
    }
    if (d && (on || d.seq > seq) && !polling) pollLog();
  };
  const paintLog = (all) => {
    const box = $('.dv-log', srv); if (!box) return;
    const stick = all || box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    box.innerHTML = lines.map((l) => `<span class="dv-l ${l.t}">${esc(l.s)}</span>`).join('\n') || '<span class="dv-l sys">No output yet.</span>';
    if (stick) box.scrollTop = box.scrollHeight;
  };
  // The output since `seq`, once a second while the server runs (and once more after it ends, for the last lines).
  const pollLog = async () => {
    polling = true;
    try {
      while (root.isConnected) {
        const d = S.dev?.[p.id] || info?.server;
        if (!d) break;
        if (d.startedAt !== logFor) { logFor = d.startedAt; seq = 0; lines = []; }
        const out = await projApi('GET', devUrl(p.id, `/log?after=${seq}`));
        if (out.lines?.length) {
          if (out.lines[0].n > seq + 1 && seq) lines.push({ t: 'sys', s: '…' });
          lines.push(...out.lines); seq = out.seq;
          if (lines.length > DEV_LINES) lines.splice(0, lines.length - DEV_LINES);
          paintLog(false);
        } else if (out.seq < seq) { seq = 0; lines = []; continue; } // a new run on the server
        if (S.dev?.[p.id]?.status !== 'running' && out.seq <= seq) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
    } catch {} finally { polling = false; }
  };

  // ---- git ------------------------------------------------------------------------------------------------------------
  const kindTag = (k) => `<span class="dv-k k-${esc(k)}">${esc(DEV_KIND[k] || k)}</span>`;
  const refChip = (r) => `<span class="dv-ref${/^HEAD/.test(r) ? ' head' : /^tag:/.test(r) ? ' tag' : ''}">${esc(r.replace(/^HEAD -> /, ''))}</span>`;
  const paintGit = () => {
    const pj = me(), g = info?.git;
    let body;
    if (!pj.cwd) body = `<p class="dv-note">No working folder.</p>`;
    else if (!g) body = `<p class="dv-note">${loading ? 'Reading git…' : esc(err)}</p>`;
    else if (!g.repo) body = `<p class="dv-note">${{ 'no-git': 'Git is not installed on this computer, or not on its PATH.', missing: 'The working folder is not there any more.', 'not-repo': 'The working folder is not a git repository.' }[g.reason] || 'No git here.'}</p>`;
    else if (g.error) body = `<p class="dv-note">${ico('alert')} git status failed: ${esc(g.error)}</p>`;
    else {
      const c = g.counts || {};
      const track = g.unborn ? 'no commits yet'
        : g.detached ? 'detached HEAD'
        : !g.upstream ? 'no upstream branch'
        : g.gone ? `${esc(g.upstream)} is gone on the remote`
        : `${esc(g.upstream)}${g.ahead || g.behind ? ` · ${g.ahead ? `<b>${g.ahead}</b> to push` : ''}${g.ahead && g.behind ? ', ' : ''}${g.behind ? `<b>${g.behind}</b> to pull` : ''}` : ' · up to date'}`;
      const fetched = g.upstream ? ` · last fetch ${g.fetchedAt ? esc(ago(g.fetchedAt)) : 'never'}` : '';
      const nums = [[c.changed, 'changed'], [c.new, 'new'], [c.staged, 'staged'], [c.conflict, 'in conflict']].filter(([n]) => n).map(([n, t]) => `<b>${n}</b> ${t}`).join(' · ') || 'Nothing changed since the last commit';
      const files = allFiles ? g.files : g.files.slice(0, DEV_FILES_SHOWN);
      const more = g.total - files.length;
      body = `<div class="dv-sum">
          <span class="dv-br">${ico('branch')}<span class="mono">${esc(g.detached ? 'detached HEAD' : g.branch)}</span></span>
          <span class="dv-tr">${track}${fetched}</span>
        </div>
        <h4 class="dv-sh">Changes <span>${nums}</span></h4>
        ${g.files.length ? `<div class="dv-list" role="list">${files.map((f) => `<div class="dv-frow" role="listitem" title="${esc(f.from ? `${f.from} → ${f.path}` : f.path)}">${kindTag(f.kind)}<span class="dv-p mono">${f.from ? `${esc(f.from)} → ` : ''}${esc(f.path)}</span>${f.staged ? '<span class="dv-st">staged</span>' : ''}</div>`).join('')}</div>
          ${g.files.length > files.length ? `<button class="btn quiet sm dv-more" type="button" data-all>Show all ${g.files.length}</button>` : ''}
          ${more > 0 && g.total > g.files.length ? `<p class="dv-note">${g.total - g.files.length} more are not listed here; VS Code shows them all.</p>` : ''}` : ''}
        <h4 class="dv-sh">Last commits</h4>
        ${g.commits.length ? `<div class="dv-list" role="list">${g.commits.map((m) => `<div class="dv-crow" role="listitem"><span class="dv-h7 mono">${esc(m.hash)}</span><span class="dv-cs">${esc(m.subject)}${m.refs.map(refChip).join('')}</span><span class="dv-ca">${esc(m.author)}</span><span class="ago">${esc(ago(m.at))}</span></div>`).join('')}</div>` : '<p class="dv-note">No commits yet.</p>'}
        <h4 class="dv-sh">Branches <span>${g.branches.length} local${g.remotes.length ? ` · ${g.remotes.length} on remotes` : ''}</span></h4>
        ${g.branches.length ? `<div class="dv-list" role="list">${g.branches.map((b) => `<div class="dv-brow${b.current ? ' cur' : ''}" role="listitem"><span class="dv-bn mono">${b.current ? '<span class="dv-cur" title="Checked out"></span>' : ''}${esc(b.name)}</span><span class="dv-bt">${b.upstream ? `${esc(b.upstream)}${b.gone ? ' (gone)' : b.ahead || b.behind ? ` ${b.ahead ? `↑${b.ahead}` : ''}${b.behind ? ` ↓${b.behind}` : ''}` : ''}` : 'local only'}</span><span class="dv-cs">${esc(b.subject)}</span><span class="ago">${esc(ago(b.at))}</span></div>`).join('')}</div>` : ''}
        ${g.remotes.length ? `<p class="dv-note dv-rem">On remotes: ${g.remotes.slice(0, 12).map((r) => `<span class="mono">${esc(r.name)}</span>`).join(', ')}${g.remotes.length > 12 ? ` and ${g.remotes.length - 12} more` : ''}</p>` : ''}`;
    }
    const meta = info?.git?.at ? `read ${ago(info.git.at)}` : '';
    pjSet(gitEl, `<div class="dv-h"><h3>Git</h3><span class="dv-meta">${esc(meta)}${meta ? ' · ' : ''}read only</span><button class="btn quiet sm dv-refresh" type="button" data-refresh title="Read git again">${ico('restart')}Refresh</button></div>${body}`);
  };

  const load = async (btn) => {
    if (btn) busy(btn, true);
    try {
      info = await projApi('GET', devUrl(p.id)); err = '';
      DEV_HEAD[p.id] = { at: Date.now(), git: info.git, info };
      S.dev ||= {};
      if (info.server) S.dev[p.id] = info.server; else if (!devOn(p.id)) delete S.dev[p.id];
    } catch (e) { err = e.message; }
    loading = false;
    if (btn) busy(btn, false);
    if (!root.isConnected) return;
    paint();
  };
  const tick = () => {
    clearTimeout(gitTimer);
    gitTimer = setTimeout(() => { if (!root.isConnected) return; if (document.visibilityState === 'visible') load().then(tick); else tick(); }, DEV_GIT_EVERY);
  };
  const paint = () => { head(); paintServer(); paintGit(); };

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.code != null) { const pj = me(); if (pj.cwd) xpOpenCode(pj.cwd); return; }
    if (t.dataset.refresh != null) { await load(t); tick(); return; }
    if (t.dataset.all != null) { allFiles = true; paintGit(); return; }
    if (t.dataset.start != null) {
      busy(t, true);
      try { const d = await projApi('POST', devUrl(p.id, '/start'), { script }); devArrived(d); }
      catch (e2) { toast(e2.message, true); busy(t, false); }
      return;
    }
    if (t.dataset.stop != null) {
      busy(t, true);
      try { devArrived(await projApi('POST', devUrl(p.id, '/stop'))); } catch (e2) { toast(e2.message, true); busy(t, false); }
      return;
    }
    if (t.dataset.clear != null) {
      try { devArrived(await projApi('DELETE', devUrl(p.id))); if (info) info.server = null; lines = []; seq = 0; logFor = 0; paintServer(); } catch (e2) { toast(e2.message, true); }
    }
  });
  root.addEventListener('change', (e) => { if (e.target.classList.contains('dv-sel')) { script = e.target.value; paintServer(); } });
  pjWirePane(root, p);
  paint();
  load().then(tick);
  return {
    keep: () => true,
    refresh: paint,
    devArrived: (d) => { if (d.projectId !== p.id) return; if (info) info.server = d.status === 'none' ? null : d; paintServer(); head(); },
  };
}
