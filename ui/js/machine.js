// ---- machine ----------------------------------------------------------------------------------------------------
const MX = { filter: 'all', q: '', open: new Set() };
const ENTRY = { 'claude-vscode': 'VS Code', cli: 'Terminal', 'sdk-ts': 'SDK', 'sdk-py': 'SDK', 'sdk-cli': 'SDK', 'claude-desktop': 'Desktop', 'claude-jetbrains': 'JetBrains' };
const entryName = (e) => ENTRY[e] || (e ? e.replace(/^claude-/, '') : '');
// claude-opus-5-5 → Opus 5.5, claude-sonnet-4-5-20250929 → Sonnet 4.5
const modelName = (m) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(m || '');
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? '.' + x[3] : ''}` : (m || '');
};
// last two folders of a path: C:\Users\me\code\shop-app → code / shop-app
const folderName = (p) => { const parts = String(p || '').split(/[\\/]+/).filter(Boolean); return parts.slice(-2).join(' / ') || String(p || ''); };
// Bash, Bash, Bash, Edit → Bash ×3 › Edit
const toolRun = (tools) => (tools || []).reduce((a, t) => { const l = a[a.length - 1]; if (l && l.t === t) l.n++; else a.push({ t, n: 1 }); return a; }, []).map((x) => `${esc(x.t)}${x.n > 1 ? ` <span>×${x.n}</span>` : ''}`).join('<i>›</i>');
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(s || '');
// reply previews are markdown; show them as plain text
const plain = (s) => String(s || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*|__|^#+\s*|^\s*[-*]\s+/gm, '').replace(/\s+/g, ' ').trim();

function renderExternal() {
  const el = $('#external-list');
  const all = S.external;
  const live = all.filter((e) => e.active);
  const folders = new Set(all.map((e) => e.cwd || e.project)).size;
  $('#mx-sum').innerHTML = all.length
    ? `${live.length ? `<span class="mx-live"><i></i>${live.length} live</span>` : '<span>Nothing running</span>'}<span>${all.length} session${all.length === 1 ? '' : 's'}</span><span>${folders} folder${folders === 1 ? '' : 's'}</span>`
    : '';
  $('.mx-bar').classList.toggle('hidden', !all.length);
  if (!all.length) { el.innerHTML = `<div class="empty">${ico('monitor')}<div class="t-title">No recent sessions on this machine</div><p>Claude Code transcripts from the last 24 hours show here, whichever tool started them.</p></div>`; return; }

  const q = MX.q.trim().toLowerCase();
  const shown = all.filter((e) => (MX.filter !== 'live' || e.active) && (!q || [e.title, e.cwd, e.project, e.lastPrompt, e.lastAssistant, e.id, e.model].some((v) => String(v || '').toLowerCase().includes(q))));
  if (!shown.length) {
    el.innerHTML = `<div class="empty">${ico('search')}<div class="t-title">${q ? 'No session matches' : 'Nothing running right now'}</div><p>${q ? `Nothing in the last 24 hours mentions “${esc(MX.q.trim())}”.` : 'Sessions show as live while their transcript changed in the last two minutes.'}</p></div>`;
    return;
  }

  const row = (e) => {
    const open = MX.open.has(e.id);
    const untitled = !e.title || isUuid(e.title);
    const same = (a, b) => a.replace(/\s+/g, ' ').slice(0, 80) === b.replace(/\s+/g, ' ').slice(0, 80);
    const prompt = e.lastPrompt && !(e.title && same(e.lastPrompt, e.title)) ? e.lastPrompt : '';
    const reply = plain(e.lastAssistant);
    const where = e.cwd || e.project || '';
    const resume = `cd "${where}" && claude --resume ${e.id}`;
    return `
    <div class="mx-row${e.active ? ' live' : ''}${open ? ' open' : ''}">
      <button class="mx-main" type="button" data-id="${esc(e.id)}" aria-expanded="${open}">
        <span class="mx-dot" aria-label="${e.active ? 'Live' : 'Idle'}"></span>
        <span class="mx-body">
          <span class="mx-top">
            <span class="mx-title${untitled ? ' untitled' : ''}">${untitled ? 'Untitled session' : esc(e.title)}</span>
            ${e.managedId ? '<span class="mx-tag">In console</span>' : ''}
            <span class="mx-when" title="${esc(new Date(e.lastAt).toLocaleString())}">${ago(e.lastAt)}</span>
          </span>
          <span class="mx-meta">
            <span title="${esc(where)}">${ico('folder')}${esc(folderName(where))}</span>
            ${e.entrypoint ? `<span>${esc(entryName(e.entrypoint))}</span>` : ''}
            ${e.model ? `<span>${esc(modelName(e.model))}</span>` : ''}
          </span>
          ${prompt ? `<span class="mx-say you"><b>You</b><span>${esc(prompt)}</span></span>` : ''}
          ${reply ? `<span class="mx-say"><b>Claude</b><span>${esc(reply)}</span></span>` : ''}
          ${e.lastTools?.length ? `<span class="mx-tools-run">${ico('wrench')}<span>${toolRun(e.lastTools)}</span></span>` : ''}
        </span>
        <span class="mx-chev">${ico('chevron')}</span>
      </button>
      ${open ? `<div class="mx-more">
        <dl>
          <dt>Folder</dt><dd class="mono">${esc(where)}</dd>
          <dt>Session</dt><dd class="mono">${esc(e.id)}</dd>
          <dt>Started from</dt><dd>${esc(entryName(e.entrypoint) || 'Unknown')}${e.version ? ` <span class="muted">· Claude Code ${esc(e.version)}</span>` : ''}</dd>
          ${e.model ? `<dt>Model</dt><dd class="mono">${esc(e.model)}</dd>` : ''}
          <dt>Last change</dt><dd>${esc(new Date(e.lastAt).toLocaleString())}</dd>
        </dl>
        <div class="btnrow">
          ${e.managedId ? `<button class="btn sm primary" type="button" data-goto="${esc(e.managedId)}">${ico('layers')}Open in console</button>` : ''}
          <button class="btn sm" type="button" data-copy="${esc(resume)}">${ico('terminal')}Copy resume command</button>
          <button class="btn sm quiet" type="button" data-copy="${esc(e.id)}">${ico('clipboard')}Copy ID</button>
        </div>
      </div>` : ''}
    </div>`;
  };
  const shownLive = shown.filter((e) => e.active), shownRest = shown.filter((e) => !e.active);
  const group = (title, list) => list.length ? `<section class="mx-group"><h3>${title}<span>${list.length}</span></h3><div class="mx-list">${list.map(row).join('')}</div></section>` : '';
  el.innerHTML = group('Live now', shownLive) + group(shownLive.length ? 'Earlier' : 'Last 24 hours', shownRest);

  $$('.mx-main', el).forEach((b) => b.onclick = () => { const id = b.dataset.id; MX.open.has(id) ? MX.open.delete(id) : MX.open.add(id); renderExternal(); });
  $$('[data-goto]', el).forEach((a) => a.onclick = (ev) => { ev.preventDefault(); selectSession(a.dataset.goto); });
  $$('[data-copy]', el).forEach((b) => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied'); } catch { toast('Could not copy', true); }
  });
}

