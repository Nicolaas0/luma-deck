// ---- transcript: the session read as steps, the way Claude shows its work -----------------------------
const TOOL_VERB = { Read: 'Read', Write: 'Wrote', Edit: 'Edited', MultiEdit: 'Edited', NotebookEdit: 'Edited', Glob: 'Found files', Grep: 'Searched', Bash: 'Ran', PowerShell: 'Ran', WebSearch: 'Searched the web', WebFetch: 'Fetched', Agent: 'Delegated', Task: 'Delegated', TodoWrite: 'Updated the plan', ToolSearch: 'Loaded tools', ExitPlanMode: 'Proposed a plan', mcp__console__wait_for_sessions: 'Waited for sessions', mcp__console__list_sessions: 'Checked sessions' };
const TOOL_ICON = { Read: 'file', Write: 'filepen', Edit: 'filepen', MultiEdit: 'filepen', NotebookEdit: 'filepen', Glob: 'search', Grep: 'search', Bash: 'terminal', PowerShell: 'terminal', WebSearch: 'globe', WebFetch: 'globe', Agent: 'bot', Task: 'bot', ToolSearch: 'wrench', ExitPlanMode: 'clipboard', TodoWrite: 'clipboard', mcp__console__wait_for_sessions: 'clock', mcp__console__list_sessions: 'layers' };
// These console tools are shown through the inbox and spawn entries they produce, so their raw call is hidden.
const TOOL_HIDDEN = new Set(['mcp__console__report_status', 'mcp__console__ask_reviewer', 'mcp__console__submit_for_review', 'mcp__console__spawn_session']);
const PATH_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
// The short word in a step's label column (transcript-steps-2026-12-17, design 5 "Ringkas + shimmer"): one verb, set in
// small caps in the step's kind colour. The full label stays in the row's tooltip.
const TOOL_TAG = { Read: 'Read', Write: 'Wrote', Edit: 'Edited', MultiEdit: 'Edited', NotebookEdit: 'Edited', Glob: 'Found', Grep: 'Searched', Bash: 'Ran', PowerShell: 'Ran', WebSearch: 'Web', WebFetch: 'Fetched', Agent: 'Agent', Task: 'Agent', TodoWrite: 'Plan', ToolSearch: 'Tools', ExitPlanMode: 'Plan', mcp__console__wait_for_sessions: 'Waited', mcp__console__list_sessions: 'Sessions' };

function toolStep(e) {
  const name = e.tool || 'tool';
  let label = TOOL_VERB[name] || name.replace(/^mcp__console__/, '').replace(/^mcp__/, '').replace(/_/g, ' ');
  let target = e.text || '', input = '', mono = true;
  if (PATH_TOOLS.has(name)) { const parts = target.split(/[\\/]/); target = parts.pop(); input = e.text; }
  else if (name === 'Bash' || name === 'PowerShell') {
    const k = target.indexOf(': ');
    if (k > 0 && k < 140) { input = target.slice(k + 2); target = target.slice(0, k); mono = false; } else input = target;
  } else if (name === 'Agent' || name === 'Task' || name === 'WebSearch') mono = false;
  // an MCP server's tool: its name is the step's word, the tool leads the text ("FIGCRAFT  create node · …")
  const m = mcpFor(name);
  if (m) return { icon: 'wrench', logo: m, label: `${m.name} · ${m.tool}`, tag: m.name, lead: m.tool, target, input: input && input !== target ? input : '', mono, tool: name };
  const tag = TOOL_TAG[name];
  return { icon: TOOL_ICON[name] || 'wrench', label, tag: tag || 'Tool', lead: tag && target ? '' : label, target, input: input && input !== target ? input : '', mono, tool: name };
}

// What the deck sent with the brief (design/brief-head-2026-12-18, design 4 "Bekal terbuka"): the status lines a session
// opens with (server/runner.js, server/mods.js) read as rows of a drawer in the brief card, each saying what it is for.
// null = not an opening line; it stays a line of its own. "(moved here)" and a language switched later never match.
function openingRow(text) {
  let m;
  if ((m = /^Project card attached: (.+), (\d+) files?$/.exec(text))) return [{ ic: 'folder', k: 'read', b: `${m[1]} project card`, n: `${m[2]} file${m[2] === '1' ? '' : 's'}`, s: 'project card', why: (nk) => `The project's files ${nk} can open` }];
  if ((m = /^Reply language: (\w+)(, from the session that started it)?$/.exec(text))) return [{ ic: 'languages', k: 'edit', b: `Replies in ${m[1]}`, s: 'reply language', why: () => (m[2] ? 'Taken from the session that started it' : 'Every answer and hand-in comes back in this language') }];
  if ((m = /^Project knowledge attached: (\d+) items?(?: \((.+)\))?$/.exec(text))) return [{ ic: 'book', k: 'sub', b: `${m[2] || 'Project'} knowledge`, n: `${m[1]} item${m[1] === '1' ? '' : 's'}`, s: 'knowledge', why: () => 'Decisions and flow it keeps the work to' }];
  if ((m = /^Mods attached: (.+)$/.exec(text))) {
    const rows = [...m[1].matchAll(/(.+?) \((\d+) items?\)(?:, |$)/g)].map((x) => ({ ic: 'book', k: 'sub', b: `${x[1]} mod`, n: `${x[2]} item${x[2] === '1' ? '' : 's'}`, s: 'mods', why: () => 'Knowledge and skills it keeps the work to' }));
    return rows.length ? rows : null;
  }
  if ((m = /^Mods skipped: (.+)$/.exec(text))) return [{ ic: 'book', k: 'off', b: 'Mods left out', s: '', faint: true, why: () => m[1] }];
  if ((m = /^Handover from (S-\d+): (.+)$/.exec(text))) return [{ ic: 'reply', k: 'run', b: `Handover from ${m[1]}`, s: 'handover', why: () => m[2].charAt(0).toUpperCase() + m[2].slice(1) }];
  return null;
}

// i is the entry's number in the whole session (entries.base: how many older ones the page dropped), so a block keeps its
// key, and an open group stays open, when the oldest entries of a long session fall off.
function buildBlocks(entries) {
  const blocks = [], byUse = {}, base = entries.base || 0;
  let group = null, lastReview = null, lastText = '';
  // the opening status lines, until the first reply or step: they go into the brief's drawer (openingRow)
  let opening = [], briefBlock = null, begun = false;
  const close = () => { group = null; };
  const step = (st) => { begun = true; if (!group) { group = { type: 'steps', title: '', steps: [], i: st.i }; blocks.push(group); } group.steps.push(st); return st; };
  entries.forEach((e, n) => {
    const i = base + n;
    if (e.kind !== 'user' && e.kind !== 'status' && e.kind !== 'system') begun = true;
    switch (e.kind) {
      case 'user': {
        close();
        const brief = !blocks.some((b) => b.type === 'you');
        const b = { type: 'you', e, i, brief };
        if (brief) { briefBlock = b; b.ctx = opening; }
        else begun = true;
        blocks.push(b);
        break;
      }
      case 'text':
        if (e.sub) step({ i, e, icon: 'bot', label: 'Subagent said', tag: 'Subagent', target: norm(e.text).slice(0, 140), detail: e.text, sub: true, mono: false });
        else { close(); blocks.push({ type: 'say', e, i }); lastText = e.text; }
        break;
      case 'status': {
        const rows = begun ? null : openingRow(e.text || '');
        if (rows) { opening.push({ e, i, rows }); break; }
        close(); group = { type: 'steps', title: e.text, steps: [], i }; blocks.push(group);
        break;
      }
      case 'tool': {
        if (TOOL_HIDDEN.has(e.tool)) { byUse[e.toolUseId] = { hidden: true, tool: e.tool }; break; }
        byUse[e.toolUseId] = step({ i, e, sub: e.sub, ...toolStep(e) });
        break;
      }
      case 'tool_result': {
        const st = byUse[e.toolUseId];
        if (st?.hidden) { if (st.tool !== 'mcp__console__report_status' && lastReview && !lastReview.result) lastReview.result = e.text; break; }
        if (st) { st.result = e.text; st.err = !!e.error; st.done = true; st.end = e.t; }
        else step({ i, e, icon: 'reply', label: 'Result', tag: 'Result', target: norm(e.text).slice(0, 120), result: e.text, err: !!e.error, done: true, sub: e.sub });
        break;
      }
      case 'review': {
        const k = (e.text || '').indexOf(': ');
        const head = k > 0 ? e.text.slice(0, k) : e.text, rest = k > 0 ? e.text.slice(k + 2) : '';
        const label = head === 'Permission requested' ? 'Asked permission' : head === 'Asked' ? 'Asked you' : head;
        const tag = head === 'Permission requested' ? 'Approval' : head === 'Asked' ? 'Asked' : 'Review';
        lastReview = step({ i, e, icon: head === 'Permission requested' ? 'lock' : head === 'Asked' ? 'help' : 'clipboard', label, tag, lead: tag === 'Review' ? label : '', target: rest, mono: head === 'Permission requested', reviewId: e.reviewId, done: true });
        break;
      }
      case 'decision':
        if (lastReview && !lastReview.outcome) { lastReview.outcome = e.text; lastReview.end = e.t; }
        else step({ i, e, icon: 'check', label: 'You decided', tag: 'Decided', target: e.text, mono: false, done: true });
        break;
      case 'spawn': {
        // "Spawned Gerry (Implementer) on "Title"" (older logs: "… session "Title" (…)"); the step wears the new nakama's face
        const m = /^Spawned (.+?) (?:session|on) "(.*?)"/.exec(e.text || '');
        const kid = S.sessions.find((x) => x.id === e.childId);
        const face = kid && (whoIcon(kid) || kid.nakamaName) ? avatar(whoName(kid), whoColor(kid), 'sm', whoIcon(kid)) : '';
        step({ i, e, icon: 'branch', face, label: m ? `Started ${m[1]}` : 'Started a session', tag: 'Started', lead: m ? m[1] : '', target: m ? m[2] : e.text, mono: false, childId: e.childId, done: true });
        break;
      }
      case 'subagent': step({ i, e, icon: 'bot', label: 'Subagent', tag: 'Subagent', target: (e.text || '').replace(/^Subagent started: /, ''), mono: false, done: true }); break;
      case 'system': {
        const m = /^Session \S+ on (\S+), (\d+) tools/.exec(e.text || '');
        if (!m) step({ i, e, icon: 'info', label: e.text, tag: 'Note', target: e.text, mono: false, faint: true, done: true }); // the session-start line is noise here
        break;
      }
      case 'result': close(); blocks.push({ type: 'end', e, i, dup: !!lastText && norm(e.text).slice(0, 300) === norm(lastText).slice(0, 300) }); break;
      case 'error': close(); blocks.push({ type: 'error', e, i }); break;
      default: step({ i, e, icon: 'circledot', label: e.kind, tag: e.kind, target: e.text || '', mono: false, done: true });
    }
  });
  // no brief to hold them (a page that starts later, a session still queued): the lines show as they always did
  if (!briefBlock && opening.length) blocks.unshift(...opening.map((o) => ({ type: 'steps', title: o.e.text, steps: [], i: o.i })));
  return blocks;
}

// A closed group still says what happened: "Read 4 files, ran 2 commands".
// The MCP servers a group of steps used, as small overlapping logos on its head.
function groupLogos(steps) {
  const seen = new Map();
  for (const st of steps) if (st.logo && !seen.has(st.logo.name)) seen.set(st.logo.name, st.logo);
  return seen.size ? `<span class="glogos">${[...seen.values()].slice(0, 4).map((m) => mcpLogo(m)).join('')}</span>` : '';
}
function groupSummary(steps) {
  const c = {}, used = new Map();
  for (const st of steps) {
    if (st.logo) { used.set(st.logo.name, (used.get(st.logo.name) || 0) + 1); continue; }
    const k = PATH_TOOLS.has(st.tool) ? (st.tool === 'Read' ? 'read' : 'edit') : st.tool === 'Bash' || st.tool === 'PowerShell' ? 'run' : ['Glob', 'Grep', 'WebSearch'].includes(st.tool) ? 'search' : st.tool === 'WebFetch' ? 'fetch' : 'other';
    c[k] = (c[k] || 0) + 1;
  }
  const n = (k, one, many) => c[k] ? (c[k] === 1 ? one : many.replace('#', c[k])) : '';
  const bits = [n('read', 'read a file', 'read # files'), n('edit', 'edited a file', 'edited # files'), n('run', 'ran a command', 'ran # commands'), n('search', 'searched once', 'searched # times'), n('fetch', 'fetched a page', 'fetched # pages'), ...[...used].map(([nm, k]) => `used ${nm}${k > 1 ? ` ${k} times` : ''}`), n('other', '1 other step', '# other steps')].filter(Boolean);
  const s = bits.join(', ');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

// The transcript is redrawn on every log entry of a working session; md() of the same reply gives the same HTML, so it is kept.
const MD_MEMO = new Map();
function mdMemo(text, cwd) {
  const k = `${cwd}\u0000${text}`;
  let h = MD_MEMO.get(k);
  if (h === undefined) { if (MD_MEMO.size > 3000) MD_MEMO.clear(); h = md(text, cwd); MD_MEMO.set(k, h); }
  return h;
}
// A folded step carries no details: its input, text and result are drawn when it is opened (onLogClick), from here.
const STEP_DET = new Map(); // step key -> { st, cwd }, the open session only
const stepDetHtml = (st, cwd) => `<div class="sdet-in">${st.input ? `<pre class="sin">${esc(st.input)}</pre>` : ''}${st.detail ? `<div class="md sdetail">${mdMemo(st.detail, cwd)}</div>` : ''}${st.result ? `<pre class="sout${st.err ? ' err' : ''}">${esc(st.result)}</pre>` : ''}</div>`;
// Each row: the step's word in its kind's colour (the session map's colours), what it touched, how long it took and what the
// model call that made it cost (entry.c, an estimate; older logs have none). When it ran and its full label are in the tooltip.
function stepNums(st, running) {
  const dur = running || !st.end ? '' : fmtDur(st.end - st.e.t);
  const c = st.e.c >= 0.005 ? '$' + st.e.c.toFixed(2) : '';
  return `<span class="sdur">${dur}</span><span class="scost" ${c ? `title="Estimated from token use: what the model call that made this step cost"` : ''}>${c}</span>`;
}
function stepHtml(st, sid, prevN, runningIdx, cwd) {
  const key = `${sid}:s:${st.i}`, open = S.ui.steps.has(key);
  const has = !!(st.input || st.result || st.detail);
  const state = st.err ? 'err' : st.i === runningIdx ? 'run' : 'ok';
  const oc = st.outcome ? `<span class="oc ${/allow|approv|answer/.test(st.outcome) ? 'ok' : /deni|reject|change/.test(st.outcome) ? 'err' : ''}">${esc(st.outcome.replace('_', ' '))}</span>` : '';
  if (has) STEP_DET.set(key, { st, cwd });
  const wrote = PATH_TOOLS.has(st.tool) && st.tool !== 'Read' && !st.err && st.input && (MD_EXT.test(st.input) || IMG_EXT.test(st.input) || HTML_EXT.test(st.input));
  const link = st.reviewId ? `<a href="#" class="go" data-review="${esc(st.reviewId)}">open</a>` : st.childId ? `<a href="#" class="go" data-goto="${esc(st.childId)}">open</a>` : wrote ? `<a href="${esc(fileUrl(st.input, cwd))}" class="go flink" data-file="${esc(st.input)}" data-cwd="${esc(cwd)}">open</a>` : '';
  const tag = state === 'err' ? 'Failed' : st.tag || st.label;
  // a failed step says why right under it, without opening it
  const why = state === 'err' && st.result ? norm(st.result.replace(/<\/?tool_use_error>/g, '')).slice(0, 220) : '';
  return `<li class="step ${state}${st.sub ? ' sub' : ''}${st.faint ? ' faint' : ''}${open ? ' open' : ''}${st.i >= prevN ? ' fresh' : ''}" data-key="${key}">
    <button class="srow" type="button" title="${esc(`${st.label} · ${fmtTime(st.e.t)}`)}" ${has ? `aria-expanded="${open}"` : 'disabled'}>
      <span class="sk k-${state === 'run' ? 'live' : stepKind(st)}">${esc(tag)}</span>
      <span class="sl">${st.face ? `<span class="sfc">${st.face}</span>` : ''}${st.lead ? `<b>${esc(st.lead)}</b>` : ''}${st.lead && st.target ? '<i class="sep">·</i>' : ''}${st.target ? `<span class="tg${st.mono ? ' m' : ''}" title="${esc(st.input || st.target)}">${esc(st.target)}</span>` : ''}${oc}</span>
      ${stepNums(st, state === 'run')}
      ${has ? ico('chevron') : '<span></span>'}
    </button>${link}
    ${why ? `<div class="serr">${esc(why)}</div>` : ''}
    ${has ? `<div class="sdet">${open ? stepDetHtml(st, cwd) : ''}</div>` : ''}
  </li>`;
}
// The kinds of a group's steps as one small bar, each kind as wide as its share of the steps (design 5's mix bar)
function groupMix(steps) {
  const n = {};
  for (const st of steps) { const k = stepKind(st); n[k] = (n[k] || 0) + 1; }
  const order = ['read', 'edit', 'run', 'sub', 'wait', 'think', 'err'].filter((k) => n[k]);
  return order.length ? `<span class="gmix" aria-hidden="true">${order.map((k) => `<i class="k-${k}" style="flex:${n[k]}"></i>`).join('')}</span>` : '';
}

// ---- files: what the session delivered, gathered once more at the very bottom so nobody scrolls up to find them ----------
// Delivered = handed in (changes + visuals) or linked in a reply. Files only written or edited along the way come second, folded.
// Newest first; files that came after your last message or decision carry "latest" (only when older ones are listed too).
const fxLinkRx = () => /!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)/g;
function replyPaths(text) {
  const t = String(text || ''), out = [];
  for (const m of t.matchAll(/`([^`]+)`/g)) { const c = m[1].trim(); if (PATHISH.test(c.replace(/ /g, '_'))) out.push(c); }
  for (const m of t.replace(/`[^`]*`/g, '').matchAll(fxLinkRx())) {
    const u = (m[1] || m[2] || '').trim();
    if (u && !isWeb(u) && !/^(#|javascript:|data:)/i.test(u)) out.push(localPath(u));
  }
  return out;
}
function fxResolve(p, cwd) {
  let f = decodeURIComponentSafe(String(p).replace(/^file:\/+/i, '')).replace(/\\/g, '/');
  const dir = /\/$/.test(f);
  if (!/^[a-zA-Z]:\//.test(f) && !f.startsWith('/')) f = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '') + '/' + f;
  const parts = [];
  for (const seg of f.split('/')) { if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg); }
  return { full: parts.join('/'), dir };
}
function sessionFiles(s, entries) {
  const files = new Map(), byUse = {};
  const lastYou = entries.reduce((k, e, i) => (e.kind === 'user' || e.kind === 'decision' ? i : k), -1); // your last message or decision
  const add = (p, i, src, action) => {
    p = String(p || '').trim().replace(/\s+\(.*\)$/, '').trim(); // "folder/ (sebelum-*, *.bak)" names the folder
    if (!p || /[*?<>|]/.test(p)) return; // a glob is not a file to open
    const { full, dir } = fxResolve(p, s.cwd), key = full.toLowerCase();
    if (!full) return;
    const f = files.get(key) || { path: p, full, dir, at: -1, src: new Set(), action: '' };
    f.src.add(src);
    if (action) f.action = action;
    if (i >= f.at) { f.at = i; if (src !== 'wrote' || f.src.size === 1) f.path = p; }
    files.set(key, f);
  };
  const review = (id, i) => {
    const r = S.reviews.find((x) => x.id === id && x.type === 'review');
    if (!r) return;
    (r.changes || []).forEach((c) => (c.action === 'deleted' ? files.delete(fxResolve(c.path, s.cwd).full.toLowerCase()) : add(c.path, i, 'handin', c.action)));
    (r.visuals || []).forEach((v) => add(v.path, i, 'handin'));
  };
  entries.forEach((e, i) => {
    if (e.kind === 'text' && !e.sub) replyPaths(e.text).forEach((p) => add(p, i, 'said'));
    else if (e.kind === 'result') replyPaths(e.text).forEach((p) => add(p, i, 'said'));
    else if (e.kind === 'review' && e.reviewId) review(e.reviewId, i);
    else if (e.kind === 'tool' && PATH_TOOLS.has(e.tool) && e.tool !== 'Read') byUse[e.toolUseId] = e;
    else if (e.kind === 'tool_result' && byUse[e.toolUseId] && !e.error) { const t = byUse[e.toolUseId]; add(t.text, i, 'wrote', t.tool === 'Write' ? 'written' : 'edited'); }
  });
  const list = [...files.values()].sort((a, b) => b.at - a.at);
  // "latest" only means something when some files are older than your last message
  const mixed = list.some((f) => f.at > lastYou) && list.some((f) => f.at < lastYou);
  list.forEach((f) => { f.latest = mixed && f.at > lastYou; });
  return { delivered: list.filter((f) => f.src.has('handin') || f.src.has('said')), edited: list.filter((f) => !f.src.has('handin') && !f.src.has('said')) };
}
function filesHtml(s, entries) {
  const { delivered, edited } = sessionFiles(s, entries);
  if (!delivered.length && !edited.length) return '';
  const cwdN = String(s.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const row = (f) => {
    const name = f.full.split('/').pop();
    const isDir = f.dir || !/\.[\w-]{1,8}$/.test(name);
    const rel = cwdN && f.full.toLowerCase().startsWith(cwdN + '/') ? f.full.slice(cwdN.length + 1) : f.full;
    const where = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const tag = f.src.has('handin') ? (f.action && f.action !== 'modified' ? `hand-in · ${f.action}` : 'hand-in') : f.src.has('said') ? 'in a reply' : f.action || 'edited';
    // no file icons (design 2 "Rel"); an image shows a small thumbnail (lazy) that hides itself if it cannot load
    const thumb = !isDir && IMG_EXT.test(name);
    return `<li class="fx-item${f.latest ? ' latest' : ''}"${f.latest ? ' title="Came after your last message"' : ''}>
      <a class="fx-row flink" href="${esc(fileUrl(f.path, s.cwd))}" data-file="${esc(f.path)}" data-cwd="${esc(s.cwd || '')}" title="${esc(f.full)}${isDir ? '' : ` · Shift+click ${AWAY ? 'downloads it' : 'shows it in its folder'}`}">
        ${thumb ? `<span class="fx-ic"><img src="${esc(fileUrl(f.path, s.cwd))}" alt="" loading="lazy" onerror="this.parentNode.classList.add('nothumb')"></span>` : ''}
        <span class="fx-nm"><b>${esc(name)}${isDir ? '/' : ''}</b>${where ? `<span class="fx-dir">${esc(where)}</span>` : ''}</span>
        <span class="fx-tag${f.src.has('handin') ? ' ok' : ''}">${esc(tag)}</span>
      </a>
      <button class="btn icon quiet fx-reveal" type="button" data-reveal="${esc(f.path)}" title="${AWAY ? 'Download' : 'Show in folder'}" aria-label="${AWAY ? `Download ${esc(name)}` : `Show ${esc(name)} in its folder`}">${ico(AWAY ? 'download' : 'folder')}</button>
    </li>`;
  };
  const CAP = 8;
  // design/files-nocard-2026-12-20, design 2 "Rel": no Latest / Earlier labels; the files that came after your last
  // message get a green mark on the rail. The list is already newest first, so nothing is reordered.
  const list = (items, k) => {
    const all = S.ui.full.has(k), shown = all ? items : items.slice(0, CAP);
    return `<ul class="fx-list">${shown.map(row).join('')}</ul>${items.length > CAP ? `<button class="fx-more${all ? ' on' : ''}" type="button" data-full="${k}" aria-expanded="${all}">${all ? 'Show fewer' : `Show all ${items.length}`}${ico('chevron')}</button>` : ''}`;
  };
  const main = delivered.length ? delivered : edited, rest = delivered.length ? edited : [];
  const anyLate = main.some((f) => f.latest) || rest.some((f) => f.latest);
  const key = `${s.id}:fx`, open = S.ui.groups.get(key) === true; // closed until you open it (owner, 13 Dec)
  const restKey = `${s.id}:fx-rest`, restOpen = S.ui.groups.get(restKey) === true;
  return `<section class="fx${open ? ' open' : ''}" data-key="${key}" aria-label="Files from this session">
    <button class="fx-head" type="button" aria-expanded="${open}"><span class="gic">${ico('chevron')}</span><span class="fx-t">Files</span><span class="fx-n">${delivered.length ? `${delivered.length} delivered` : `${edited.length} edited`}${rest.length ? ` · ${rest.length} edited along the way` : ''}</span></button>
    <div class="gbody"><div class="gbody-in">
      <div class="fx-rail">
        ${list(main, `${s.id}:fx-main`)}
        ${rest.length ? `<div class="fx-rest${restOpen ? ' open' : ''}" data-key="${restKey}"><button class="fx-sub" type="button" aria-expanded="${restOpen}"><span class="gic">${ico('chevron')}</span>Edited along the way <span class="fx-n">${rest.length}</span></button><div class="gbody"><div class="gbody-in"><div class="fx-rail">${list(rest, `${s.id}:fx-restall`)}</div></div></div></div>` : ''}
      </div>
      ${anyLate ? '<div class="fx-key"><i></i>green mark = came after your last message</div>' : ''}
    </div></div>
  </section>`;
}

// the line count says something only when the message really is many lines; a long paragraph is one line, so it gets none
const moreLabel = (on, lines) => (on ? `Show less${ico('chevron')}` : `Show all${lines > 8 ? ` · ${lines} lines` : ''}${ico('chevron')}`);
// The live tail (design/live-tail-2026-12-18, design 2 "Label jenis"): the kind's word in its colour, what is happening in
// plain words (session.tool.label from the server, never the raw command), a spinner and the seconds it has run (tickTail).
const TAIL_WORD = { Read: 'Read', Write: 'Write', Edit: 'Edit', MultiEdit: 'Edit', NotebookEdit: 'Edit', Grep: 'Search', Glob: 'Search', Bash: 'Run', PowerShell: 'Run', Agent: 'Team', Task: 'Team', WebSearch: 'Web', WebFetch: 'Web', TodoWrite: 'Plan', ToolSearch: 'Tools', mcp__console__spawn_session: 'Team', mcp__console__wait_for_sessions: 'Team', mcp__console__list_sessions: 'Team', mcp__console__ask_reviewer: 'You', mcp__console__submit_for_review: 'You' };
function tailHtml(s, entries) {
  const tool = s.tool, act = s.activity || '';
  let kind = 'think', word = s.status === 'starting' ? 'Start' : 'Think', label = act || 'Thinking', since = entries[entries.length - 1]?.t || 0;
  if (tool) {
    kind = /ask_reviewer|submit_for_review/.test(tool.name) ? 'wait' : toolKind(tool.name);
    word = TAIL_WORD[tool.name] || mcpFor(tool.name)?.name || 'Tool';
    label = tool.label || act || tool.name; // a server from before tool.label: its activity
    since = tool.t || since;
  } else if (act.startsWith('Subagent: ')) { kind = 'sub'; word = 'Team'; label = act.slice(10); }
  return `<div class="tail live k-${kind}" title="${esc(label)}"><span class="tk">${esc(word)}</span><span class="tt">${esc(label)}</span><span class="tm"><span class="ring"></span><span class="tsec" data-since="${since}"></span></span></div>`;
}
const tailSecs = (since) => { const ms = since ? Date.now() - since : -1; return ms < 0 ? '' : ms < 60e3 ? `${Math.floor(ms / 1000)}s` : fmtDur(ms); };
// The tail's seconds go on by themselves; its HTML stays the same, so patchLog does not redraw it (the spinner keeps turning).
function tickTail() { for (const el of document.querySelectorAll('#log .tail.live .tsec, #ssteps .tsec')) el.textContent = tailSecs(Number(el.dataset.since)); }
setInterval(tickTail, 1000);

// The transcript as parts, one per block plus the tail, the error banner and Files: { k: key, h: HTML } (a group of steps also g).
// renderLog (patchLog) redraws only the parts that changed, so a new step costs one step, not the whole log.
function transcriptParts(s, prevN) {
  const entries = S.logs[s.id] || [];
  const blocks = buildBlocks(entries);
  STEP_DET.clear();
  const known = new Set([...sessionRefs(s.id).map((r) => r.tag).filter(Boolean), ...sessionTags()]);
  const handles = S.projectsOff ? null : projHandles(projOf(s)); // the session's current project: a renamed handle stops being coloured
  const working = ['starting', 'running'].includes(s.status);
  // The step still waiting for its result while the session works shows a spinner.
  let runningIdx = -1;
  const last = blocks[blocks.length - 1];
  if (working && last?.type === 'steps') { const ls = last.steps[last.steps.length - 1]; if (ls && ls.e.kind === 'tool' && !ls.done) runningIdx = ls.i; }
  // Who is talking (design 5): a name line, the aura's face, its name and the time, over the first reply after each of your
  // messages; the replies after it follow without one. UI only, no tokens.
  const spName = whoName(s), spIcon = whoIcon(s), spColor = whoColor(s);
  const chat = isChat(s); // Mode Tanya (ui/js/chat.js): bubbles for you, Luma's face, a live node for the answer being written
  // Luma's face is 24, not 20: the ASCII ball reads better (owner 12-21)
  const face = chat ? `<span class="sface">${lumaFace(24)}</span>` : spIcon || s.nakamaName ? `<span class="sface">${avatar(spName, spColor, 'sm', spIcon)}</span>` : '';
  let named = false;
  const nameHtml = (e) => {
    const fc = chat ? `<span class="sface">${lumaFace(24, '', e.t || 0)}</span>` : face; // each Luma face blinks on its own beat
    const nm = face && spName && !named ? `<div class="sname">${fc}<b>${esc(spName)}</b>${e.t ? `<span class="stime">${HM_FMT.format(new Date(e.t))}</span>` : ''}</div>` : '';
    named = true;
    return nm;
  };
  const said = (b) => b.type === 'say' || (b.type === 'end' && !b.dup && !!b.e.text);
  const sayHtml = (e, fr, bi) => {
    if (!chat) return `<div class="say${fr}">${nameHtml(e)}${mdMemo(e.text, s.cwd)}</div>`;
    const after = blocks.slice(bi + 1), end = after.findIndex((b) => b.type === 'you'); // sources and next steps: ui/js/chat.js
    return `<div class="say${fr}">${nameHtml(e)}${chatSayHtml(s, e, blocks[bi].i, !working && !(end < 0 ? after : after.slice(0, end)).some(said), !working && end < 0 && !after.some(said))}</div>`;
  };
  const cwd = s.cwd || '';
  // the drawer under the brief: one line while shut (owner, 18 Dec), a row per thing sent with it when open. It sits in the
  // brief's closing line (design/brief-head-2026-12-18/nocard, design 4 "Pembatas"); without it a bare line closes the brief.
  const bekalHtml = (ctx) => {
    const rows = (ctx || []).flatMap((o) => o.rows);
    if (!rows.length) return '<span class="yln yend"></span>';
    const key = `${s.id}:bk`, open = S.ui.groups.get(key) === true;
    const nk = spName || 'the aura';
    const sum = [...new Set(rows.map((r) => r.s).filter(Boolean))].join(', ');
    const row = (r) => `<li class="bk-row${r.faint ? ' faint' : ''} k-${r.k}"><span class="bk-ric">${ico(r.ic)}</span><b>${esc(r.b)}${r.n ? ` <span>${esc(r.n)}</span>` : ''}</b><span class="bk-why">${esc(r.why(nk))}</span></li>`;
    return `<div class="bk${open ? ' open' : ''}" data-key="${key}">
      <button class="bk-head" type="button" aria-expanded="${open}"><span class="bk-hic">${ico('package')}</span><span class="bk-t">Sent with this brief</span>${sum ? `<span class="bk-n">${esc(sum)}</span>` : ''}<span class="gic">${ico('chevron')}</span></button><span class="yln"></span>
      <div class="gbody"><div class="gbody-in"><ul class="bk-list">${rows.map(row).join('')}</ul></div></div>
    </div>`;
  };
  // one block's HTML; called in order, since the name over a reply depends on the blocks before it
  function html(b, bi, fr) {
    if (chat) {
      // a chat: no brief card, no "Turn finished" lines; a status line ("Answer stopped") is a small note
      if (b.type === 'you') return chatYouHtml(s, b, known, handles, fr);
      if (b.type === 'end') return `${b.dup || !b.e.text ? '' : sayHtml(b.e, fr, bi)}${b.e.ok === false ? `<div class="turn err${fr}">${ico('alert')}<span>Answer failed</span></div>` : ''}`;
      if (b.type === 'steps' && !b.steps.length) return b.title ? `<div class="cnote${fr}">${esc(b.title === 'Answer stopped' ? 'Stopped' : b.title)}</div>` : '';
      // the reads and searches of a reply (phase 5): one grey line over the answer, Luma's name over it when it comes first
      if (b.type === 'steps') {
        if (!b.steps.some((x) => x.e.kind === 'tool')) return '';
        const sum = chatStepsHtml(s, b, working && bi === blocks.length - 1, fr);
        const nm = nameHtml(b.steps[0].e);
        return nm || sum ? `<div class="say csay${fr}">${nm}${sum}</div>` : '';
      }
    }
    if (b.type === 'you') {
      // design/brief-head-2026-12-18/nocard, design 4 "Pembatas" (owner, 19 Dec): no card, no bubble, no face. A line over each
      // of your messages carries its label and time; the brief also gets a line under it that carries the drawer. The ref
      // thumbnails sit under the text. The clamped text is .ctext, its toggle .more (onLogClick).
      const text = b.e.text || '', lines = text.split('\n').length;
      const key = `${s.id}:f:${b.i}`, full = S.ui.full.has(key);
      const long = b.brief ? text.length > 640 || lines > 8 : text.length > 420 || lines > 7;
      const body = refText(text, known, handles), strip = refStrip(s.id, b.e.refs, s.cwd);
      const more = (cls) => (long ? `<button class="more ${cls}${full ? ' on' : ''}" type="button" data-full="${key}" data-lines="${lines}" aria-expanded="${full}">${moreLabel(full, lines)}</button>` : '');
      const tm = b.e.t ? `<span class="btime">${HM_FMT.format(new Date(b.e.t))}</span>` : '';
      const head = b.brief ? '<span class="ylbl">Brief</span><span class="ymeta">from you</span>' : '<span class="ylbl">You</span>';
      return `<div class="you${b.brief ? ' brief' : ''}${fr}"><section class="ymsg"${b.brief ? ' aria-label="Brief"' : ''}><div class="ylg">${head}<span class="yln"></span>${tm}</div><div class="ybody ctext${long && !full ? ' clamp' : ''}">${body}</div>${more('bmore')}${strip}${b.brief ? bekalHtml(b.ctx) : ''}</section></div>`;
    }
    if (b.type === 'say') return sayHtml(b.e, fr, bi);
    if (b.type === 'error') return `<div class="banner err${fr}">${ico('alert')}<div class="mono">${esc(b.e.text)}</div></div>`;
    if (b.type === 'end') {
      const ok = b.e.ok !== false;
      return `${b.dup ? '' : sayHtml(b.e, fr, bi)}<div class="turn${ok ? '' : ' err'}${fr}">${ico(ok ? 'checkcircle' : 'alert')}<span>${ok ? 'Turn finished' : 'Turn ended'}</span>${b.e.cost != null ? `<span class="num">${money(b.e.cost)}</span>` : ''}<span class="num">${fmtTime(b.e.t)}</span></div>`;
    }
    // a group of steps
    if (!b.steps.length && !b.title) return '';
    const key = `${s.id}:g:${b.i}`;
    const isLive = working && bi === blocks.length - 1;
    const open = S.ui.groups.has(key) ? S.ui.groups.get(key) : isLive;
    const sum = groupSummary(b.steps);
    const errs = b.steps.filter((x) => x.err).length;
    const title = b.title || sum || `${b.steps.length} step${b.steps.length === 1 ? '' : 's'}`;
    // a titled group: the step count first (it never shrinks), then the summary, which is cut first; the tooltip has the whole line
    const count = b.title && b.steps.length ? `${b.steps.length} step${b.steps.length === 1 ? '' : 's'}` : '';
    const gsum = b.title ? sum : '';
    // the group's time span: from its first step to the end of its last; a live one runs to now, rounded up to the minute so its
    // rows are not all redrawn on every new step
    const t0 = b.steps[0]?.e.t || 0, t1 = Math.max(0, ...b.steps.map((x) => x.end || x.e.t));
    const gcost = b.steps.reduce((a, x) => a + (x.e.c || 0), 0);
    // a live group says how long it has been working, rounded down to the minute past one, so its head is not redrawn on every step
    const liveMs = isLive && t0 ? Date.now() - t0 : 0;
    const gdur = !b.steps.length ? '' : isLive ? (liveMs >= 1000 ? fmtDur(liveMs >= 60e3 ? Math.floor(liveMs / 60e3) * 60e3 : liveMs) : '') : t1 - t0 >= 1000 ? fmtDur(t1 - t0) : '';
    const gc = gcost >= 0.005 ? `≈$${gcost.toFixed(2)}` : '';
    const gd = isLive ? `<b>Working</b>${gdur ? ` ${gdur}` : ''}${gc ? ` · ${gc}` : ''}` : [gdur, gc].filter(Boolean).join(' · ');
    const tip = [title, count, gsum, isLive ? `working ${gdur}` : gdur, gc].filter(Boolean).join(' · ');
    // the live group grows by a step at a time: its class, head and steps are kept apart too, so patchLog can redraw just those (g)
    // Head (design 5): the mix of step kinds, the phase title, what it did, how long and what it cost, the chevron at the end.
    const g = {
      cls: `steps${open ? ' open' : ''}${isLive ? ' live' : ''}${errs ? ' has-err' : ''}${b.title ? ' titled' : ''}${fr}`,
      head: `<button class="ghead" type="button" aria-expanded="${open}" title="${esc(tip)}" ${b.steps.length ? '' : 'disabled'}>${groupMix(b.steps)}${groupLogos(b.steps)}<span class="gt">${esc(title)}</span>${gsum ? `<span class="gn">${esc(gsum)}</span>` : ''}${errs ? `<span class="gerr">${errs} failed</span>` : ''}${gd ? `<span class="gd">${gd}</span>` : ''}<span class="gic">${ico('chevron')}</span></button>`,
      items: b.steps.map((st) => ({ k: st.i, h: stepHtml(st, s.id, prevN, runningIdx, cwd) })),
    };
    return { g, h: `<div class="${g.cls}" data-key="${key}">
      ${g.head}
      ${g.items.length ? `<div class="gbody"><div class="gbody-in"><ol class="tl">${g.items.map((x) => x.h).join('')}</ol></div></div>` : ''}
    </div>` };
  }
  const out = blocks.map((b, bi) => {
    // the name shows again after your message, and after a teammate was brought in, so it is clear who speaks next
    if (b.type === 'you' || (b.type === 'steps' && b.steps.some((st) => st.childId))) named = false;
    const r = html(b, bi, b.i >= prevN ? ' fresh' : '');
    return typeof r === 'string' ? { k: `${b.type}:${b.i}`, h: r } : { k: `${b.type}:${b.i}`, ...r };
  });
  // the live tail replaces the old activity card
  const pending = S.reviews.find((r) => r.id === s.pendingReviewId && r.status === 'pending');
  // A step with a spinner already says what is running; the tail speaks between steps, and over a running step whose group
  // you closed (its spinner is out of sight then).
  const lastOpen = last?.type === 'steps' && S.ui.groups.get(`${s.id}:g:${last.i}`) !== false;
  if (chat) {
    // the answer being written, until it lands in the log. With "Baca file" or "Internet" on, a reply can take several rounds
    // (words, a read, more words): the live node stays while Luma works and the last thing since your message is not words
    // already in the log, so it carries the status between rounds and the next round's words.
    const youAt = blocks.map((b) => b.type).lastIndexOf('you');
    const lastB = youAt >= 0 && youAt < blocks.length - 1 ? blocks[blocks.length - 1] : null;
    const answered = !!lastB && (lastB.type === 'say' || (lastB.type === 'end' && !!lastB.e.text));
    if (working && !answered) {
      const name = named ? '' : `<div class="sname">${face}<b>Luma</b></div>`;
      out.push({ k: 'live', h: chatLiveHtml(s, name, blocks[youAt]?.e.t || entries[entries.length - 1]?.t) });
    }
    if (s.error && s.status === 'error') out.push({ k: 'error', h: `<div class="banner err">${ico('alert')}<div class="mono">${esc(s.error)}</div></div>` });
    return out;
  }
  if (working && (runningIdx < 0 || !lastOpen)) out.push({ k: 'tail', h: tailHtml(s, entries) });
  else if (pending) out.push({ k: 'tail', h: `<div class="tail wait">${ico(TYPE_ICON[pending.type] || 'inbox')}<span>Waiting for you: ${esc(pending.title)}</span><a href="#" class="go" data-review="${esc(pending.id)}">Open in inbox</a></div>` });
  if (s.error && s.status === 'error') out.push({ k: 'error', h: `<div class="banner err">${ico('alert')}<div class="mono">${esc(s.error)}</div></div>` });
  out.push({ k: 'files', h: filesHtml(s, entries) });
  out.blocks = blocks; // the sidebar's Steps read them again (ui/js/session-steps.js)
  return out;
}

function renderLog(s) {
  const log = $('#log');
  if (!log) return;
  renderMap(s);
  if (S.loading[s.id]) { log.innerHTML = `<div class="tx">${bkTalk()}</div>`; delete log.dataset.n; log._parts = null; return; }
  const entries = S.logs[s.id] || [];
  if (!entries.length) { log.innerHTML = `<div class="empty">${ico('activity')}<div class="t-title">Nothing yet</div><p>Each step the agent takes, what it says and your messages appear here as they happen.</p></div>`; log.dataset.sid = s.id; log.dataset.n = 0; log._parts = null; return; }
  const sameSession = log.dataset.sid === s.id && log.dataset.n != null;
  const prevN = sameSession ? Number(log.dataset.n) : Infinity;
  const parts = transcriptParts(s, prevN);
  renderSteps(s, parts.blocks);
  // read only when something is redrawn: a session update with no new step costs no layout
  let atBottom, keep, focused;
  const changed = patchLog(log, sameSession ? log._parts : null, parts, () => {
    atBottom = !sameSession || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    keep = log.scrollTop;
    focused = logFocusSel(log); // a redrawn part (Show all N, a live entry) puts focus back on the same control
  });
  log.dataset.sid = s.id; log.dataset.n = (entries.base || 0) + entries.length; // entries up to here are not fresh next time
  if (isChat(s)) paintStream(s.id); // a live node just drawn gets the answer so far, a kept one the session's open tool (ui/js/chat.js)
  if (!changed) return;
  tickTail(); // a tail just drawn gets its seconds now, not on the next tick
  unclampFits(log);
  log.scrollTop = atBottom ? log.scrollHeight : keep;
  if (focused && !log.contains(document.activeElement)) log.querySelector(focused)?.focus({ preventScroll: true });
}
// Draws the parts into #log against the last drawing, by key: a part with the same key and HTML is kept as it is, one whose HTML
// changed is replaced alone (a group of steps only in its class, head and changed steps), old parts whose key is gone are removed
// (the oldest blocks of a long session falling off) and new ones are put in their place. Each part ends with a <!--tx--> mark, so its
// nodes are known without wrapping it (the CSS sees the blocks as before). before() runs just ahead of the first change. Returns
// false when nothing changed.
function patchLog(log, old, parts, before) {
  let tx = log.firstElementChild;
  if (!old || !tx?.classList.contains('tx')) old = null;
  log._parts = parts;
  let changed = false;
  const start = () => { if (!changed) { changed = true; before(); } };
  if (!old) { start(); log.innerHTML = '<div class="tx"></div>'; tx = log.firstElementChild; old = []; }
  // a range from just after the part drawn before parts[i] (or the top) to the end mark of old[j] (collapsed when j is null)
  const from = (i, j) => { const r = document.createRange(); if (i) r.setStartAfter(parts[i - 1].end); else r.setStart(tx, 0); if (j == null) r.collapse(true); else r.setEndAfter(old[j].end); return r; };
  // parts[i] (and the ones after it in list) drawn where the range was; their end marks are picked up from the fragment
  const put = (r, list, i) => {
    const frag = r.createContextualFragment(list.map((p) => `${p.h}<!--tx-->`).join(''));
    for (const n of frag.childNodes) if (n.nodeType === 8 && n.nodeValue === 'tx') parts[i++].end = n;
    r.deleteContents(); r.insertNode(frag);
  };
  const at = new Map(old.map((o, j) => [o.k, j]));
  let o = 0; // the next old part not yet matched
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], j = at.get(p.k);
    if (j == null || j < o) { start(); put(from(i, null), [p], i); continue; } // new: put in before old[o]
    if (j > o) { start(); from(i, j - 1).deleteContents(); } // old[o..j-1] are gone
    o = j + 1;
    const q = old[j];
    if (q.h === p.h) { p.end = q.end; continue; }
    start();
    if (q.g && p.g && patchGroup(q.end.previousElementSibling, q.g, p.g)) { p.end = q.end; continue; }
    put(from(i, j), [p], i);
  }
  if (o < old.length) { start(); const r = from(parts.length, null); r.setEnd(tx, tx.childNodes.length); r.deleteContents(); } // the old tail left over
  return changed;
}
// One group of steps redrawn in place: its class, its head when that changed, and its steps from the first that changed. False when its
// shape is not what was drawn (no steps before, a step list that changed under it), so the caller replaces it whole.
function patchGroup(el, o, p) {
  const ol = el?.querySelector(':scope > .gbody > .gbody-in > ol.tl');
  if (!ol || !p.items.length || ol.children.length !== o.items.length) return false;
  if (o.cls !== p.cls) el.className = p.cls;
  if (o.head !== p.head) el.querySelector(':scope > .ghead').outerHTML = p.head;
  let i = 0;
  for (; i < p.items.length && i < o.items.length && o.items[i].k === p.items[i].k; i++) if (o.items[i].h !== p.items[i].h) ol.children[i].outerHTML = p.items[i].h;
  while (ol.children.length > i) ol.lastElementChild.remove();
  if (i < p.items.length) ol.insertAdjacentHTML('beforeend', p.items.slice(i).map((x) => x.h).join(''));
  return true;
}
// A message clamped by its length that fits anyway (a 430-character paragraph is five lines) loses the clamp and its button.
// Only measured when the log is on screen: a hidden log measures 0 and keeps the clamp. A message measured once is not measured
// again while it stays drawn (data-fit), so a redraw of the newest part does not lay out every older one.
function unclampFits(root) {
  root.querySelectorAll('.you .ctext.clamp:not([data-fit])').forEach((t) => {
    if (!t.clientHeight) return;
    t.dataset.fit = '';
    if (t.scrollHeight > t.clientHeight + 1) return;
    t.classList.remove('clamp');
    t.closest('.you').querySelector('.more')?.remove();
  });
}
// The focused control in the log as a selector that finds the same control in the new HTML (null when there is none)
function logFocusSel(log) {
  const a = document.activeElement;
  if (!a || a === log || !log.contains(a)) return null;
  const q = (v) => CSS.escape(String(v));
  if (a.dataset.full) return `[data-full="${q(a.dataset.full)}"]`;
  if (a.dataset.reveal) return `.fx-reveal[data-reveal="${q(a.dataset.reveal)}"]`;
  if (a.matches('.fx-row') && a.dataset.file) return `.fx-row[data-file="${q(a.dataset.file)}"]`;
  const box = a.parentElement;
  if (box?.dataset.key && a.classList[0]) return `[data-key="${q(box.dataset.key)}"] > .${q(a.classList[0])}`; // a group, step or Files head
  return null;
}
let logFrame = 0;
function scheduleLog() {
  if (logFrame) return;
  logFrame = requestAnimationFrame(() => { logFrame = 0; const s = S.sessions.find((x) => x.id === S.sel.session); if (s) renderLog(s); });
}
// One delegated handler: fold groups and steps in place so the slide plays, open links.
function onLogClick(ev) {
  const t = ev.target;
  const a = t.closest('a[data-review], a[data-goto]');
  if (a) { ev.preventDefault(); if (a.dataset.review) { S.sel.review = a.dataset.review; showView('inbox'); } else selectSession(a.dataset.goto); return; }
  // the Files section at the bottom
  const rv = t.closest('.fx-reveal');
  if (rv) { const s = S.sessions.find((x) => x.id === S.sel.session); openOnComputer(rv.dataset.reveal, s?.cwd || '', true); return; }
  const nb = t.closest('.nxb');
  if (nb) { chatSayNext(nb); return; } // Luma's next step: sent as your message
  const fm = t.closest('.fx-more, .src-more');
  if (fm) { const k = fm.dataset.full; if (S.ui.full.has(k)) S.ui.full.delete(k); else S.ui.full.add(k); scheduleLog(); return; }
  const fh = t.closest('.fx-head, .fx-sub, .bk-head, .csum'); // .csum: a chat reply's steps (ui/js/chat.js chatStepsHtml)
  if (fh) { const g = fh.parentElement, open = !g.classList.contains('open'); S.ui.groups.set(g.dataset.key, open); g.classList.toggle('open', open); fh.setAttribute('aria-expanded', String(open)); return; }
  const more = t.closest('.more');
  if (more) {
    const k = more.dataset.full, on = !S.ui.full.has(k);
    if (on) S.ui.full.add(k); else S.ui.full.delete(k);
    more.parentElement.querySelector('.ctext')?.classList.toggle('clamp', !on); // the brief card's body or the bubble's text
    more.classList.toggle('on', on); more.setAttribute('aria-expanded', String(on)); more.innerHTML = moreLabel(on, Number(more.dataset.lines) || 0);
    return;
  }
  const gh = t.closest('.ghead');
  if (gh) { const g = gh.parentElement, open = !g.classList.contains('open'); S.ui.groups.set(g.dataset.key, open); g.classList.toggle('open', open); gh.setAttribute('aria-expanded', String(open)); return; }
  const sr = t.closest('.srow');
  if (sr && !sr.disabled) {
    const li = sr.parentElement, open = !li.classList.contains('open'), det = li.querySelector(':scope > .sdet'), d = STEP_DET.get(li.dataset.key);
    if (open && det && !det.firstElementChild && d) det.innerHTML = stepDetHtml(d.st, d.cwd); // drawn on first open, then the slide plays
    if (open) S.ui.steps.add(li.dataset.key); else S.ui.steps.delete(li.dataset.key);
    li.classList.toggle('open', open); sr.setAttribute('aria-expanded', String(open));
  }
}

