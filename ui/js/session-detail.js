// The long-session card in the head (renderSessionDetail longHtml): which session has it open. Shown and hidden in place, so
// a head refresh (every session event) draws it in the same state.
let longPopFor = null;
function longPopSync() {
  const pop = $('#sd-longpop'), chip = $('#btn-long');
  if (pop) pop.hidden = longPopFor !== S.sel.session;
  if (chip) chip.setAttribute('aria-expanded', String(!!pop && !pop.hidden));
}
document.addEventListener('pointerdown', (ev) => { if (longPopFor && !ev.target.closest?.('.sd-long')) { longPopFor = null; longPopSync(); } });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && longPopFor && $('#sd-longpop') && !$('#sd-longpop').hidden) { longPopFor = null; longPopSync(); $('#btn-long')?.focus(); } });

// Does the text fit on one line of the text box? Yes while the box has no width yet (not shown).
function fitsLine(ta, text) {
  if (!ta?.clientWidth) return true;
  const cs = getComputedStyle(ta), c = (fitsLine.c ||= document.createElement('canvas').getContext('2d'));
  c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return c.measureText(text).width + 2 <= ta.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}

function renderSessionDetail() {
  const el = $('#session-detail');
  if (S.view === 'sessions') syncHash();
  renderUsagePill();
  renderOfficeDock(); // the office lives in the list panel whenever the Sessions view shows
  const s = S.sessions.find((x) => x.id === S.sel.session);
  // Nothing open: the home (ui/dash.js renderHome). The list redraws every 30 s and on every session, review, usage and office event;
  // the home then swaps only its live line and cards, never the composer, so a typed brief, the refs and an open menu stay. A new
  // prefill (S.composing, e.g. Start from Crew or Teams) sets the chip without clearing the brief.
  if (!s) return renderHome(el);
  const pending = S.reviews.find((r) => r.id === s.pendingReviewId && r.status === 'pending');
  const parent = s.parentId && S.sessions.find((p) => p.id === s.parentId);
  const live = LIVE.includes(s.status);
  const same = el.dataset.key === s.id && $('#sd-head', el);
  el.dataset.key = s.id;
  officeToDock(); // the office never sits in this column; harmless
  homeToShelf(); // the home leaves this column whole (brief, refs, menus, folder) before the session is drawn into it
  // The head, one row (owner's pick 2026-12-16, design/session-head-2026-12-16/oneline.html option 2): the crumb (project,
  // code, links to the parent, team and chain), a status dot and the title; then the faces and the model's mark, the money
  // (gold) and tokens (violet) as tinted chips, the team run as a short chip, and small icon buttons. Names, class, model,
  // turns, steps and the start time are tooltips.
  const model = s.modelResolved || s.model;
  const turns = s.turns || 0;
  const settled = SETTLED.includes(s.status);
  // A session that went on in another, or came from one (runner.js continueInNew).
  const nextS = s.continuedIn && S.sessions.find((x) => x.id === s.continuedIn);
  const prevS = s.continuedFrom && S.sessions.find((x) => x.id === s.continuedFrom);
  // Mode Tanya phase 3: a work session made from a chat ("Jadikan tugas") points back at it; the chat points at its tasks.
  const chatS = s.fromChat && S.sessions.find((x) => x.id === s.fromChat);
  const taskS = (s.tasks || []).map((id) => S.sessions.find((x) => x.id === id)).filter(Boolean).slice(-3);
  const codeOf = (x) => (x.code ? `S-${x.code}` : 'session');
  const links = [
    parent ? `<a href="#" class="sd-lk" data-goto="${parent.id}" title="Spawned by ${esc(codeOf(parent))}: ${esc(parent.title)}">${ico('branch')}${codeOf(parent)}</a>` : '',
    s.teamName ? `<a href="#" class="tmk sd-lk" data-team="${esc(s.teamId)}" style="--tm:${esc(s.teamColor || 'var(--st-draft)')}" title="Team ${esc(s.teamName)}. Open the team." aria-label="Team ${esc(s.teamName)}">${ico('flag')}</a>` : '',
    prevS ? `<a href="#" class="sd-lk" data-goto="${prevS.id}" title="Continued from ${esc(codeOf(prevS))}: ${esc(prevS.title)}">${ico('back')}${codeOf(prevS)}</a>` : '',
    nextS ? `<a href="#" class="sd-lk" data-goto="${nextS.id}" title="Continued in ${esc(codeOf(nextS))}: ${esc(nextS.title)}">${codeOf(nextS)}${ico('chevron')}</a>` : '',
    chatS ? `<a href="#" class="sd-lk" data-goto="${chatS.id}" title="Brief written from the chat ${esc(codeOf(chatS))}: ${esc(chatS.title)}">${ico('message')}${codeOf(chatS)}</a>` : '',
    ...taskS.map((x) => `<a href="#" class="sd-lk" data-goto="${x.id}" title="Made into a task: ${esc(codeOf(x))}, ${esc(x.title)}">${ico('wrench')}${codeOf(x)}</a>`),
  ].join('');
  const crumb = [projHeadHtml(s, parent), s.code ? `<button class="scode" type="button" data-copy-code="@s-${s.code}" title="Copy @s-${s.code}. Write it in a brief or a message to point another session at this one.">S-${s.code}</button>` : ''].filter(Boolean);
  const tone = STATUS_TONE[s.status] || 'off', stLabel = STATUS_LABEL[s.status] || s.status;
  // Mode Tanya (ui/js/chat.js): Luma's face, no sidebar, no Interrupt or Stop in the head (Stop sits in the composer while it answers)
  const chat = isChat(s), answering = chat && live;
  const whoTip = chat ? 'Luma · Tanya: a quick chat, no inbox' : `${whoName(s)}${whoClass(s) ? ' · ' + whoClass(s) : ''}`;
  const faces = chat ? `<span class="sd-face" title="${esc(whoTip)}">${lumaFace(22, answering ? 'busy' : '')}</span>` : s.teamName && !parent ? teamFacesHtml(s) : `<span class="sd-face" title="${esc(whoTip)}">${avatar(whoName(s), whoColor(s), 'sm', whoIcon(s))}</span>`;
  const mark = providerMark(s.provider === 'gemini' ? 'gemini' : providerOf(model));
  const gemini = s.provider === 'gemini';
  const numTip = [
    gemini ? 'Antigravity uses the Google account quota: no money is billed' : `${spent(s)} so far`,
    s.tokens > 0 ? `${Math.round(s.tokens).toLocaleString()} tokens read and written, cached reads and subagents included` : '',
    `${turns} ${turns === 1 ? 'turn' : 'turns'}`,
    s.steps ? stepsTitle(s) : '',
    s.createdAt ? `Started ${ago(s.createdAt)} (${new Date(s.createdAt).toLocaleString()})` : '',
  ].filter(Boolean).join('\n');
  // Long session: an amber dot and the count in the head row instead of a banner row of its own (owner's pick 2026-12-20,
  // design/long-session-2026-12-20 design 1). A click opens a small card: why, the numbers, and the way out that fits
  // the state. The card stays open across head refreshes (longPopFor) until a click outside, Escape or the chip again.
  const longIs = isLong(s) && !nextS;
  if (!longIs && longPopFor === s.id) longPopFor = null;
  const longOpen = longIs && longPopFor === s.id;
  const longWay = pending?.type === 'review' ? 'With Request changes, keep Continue in a new session ticked.' : settled ? 'The next follow-up starts a new session with a short handover.' : 'When it hands in, request changes in a new session.';
  const longLabel = (s.steps || 0) >= LONG_STEPS ? `${s.steps} steps` : `${fmtTok(s.ctx, false)} ctx`;
  const longHtml = longIs ? `<span class="sd-long">
          <button type="button" class="sd-chip long" id="btn-long" aria-expanded="${longOpen}" aria-controls="sd-longpop" title="Long session: ${longLabel}">${ico('layers')}<span class="l">${longLabel}</span></button>
          <div class="sd-longpop" id="sd-longpop" role="dialog" aria-label="Long session" ${longOpen ? '' : 'hidden'}>
            <h4>${ico('alert')}Long session</h4>
            <p>Every step reads the whole conversation again, so each step costs more. ${longWay}</p>
            <div class="nums"><span><b>${s.steps || 0}</b> steps</span><span><b>${fmtTok(s.ctx || 0, false)}</b> context</span></div>
            ${settled && pending?.type !== 'review' ? `<button type="button" class="btn sm" id="btn-long-new">${ico('plus')}Follow up in a new session</button>` : ''}
          </div></span>` : '';
  const headHtml = `
      <div id="sd-head" class="${same ? '' : 'enter'}">
        <div class="dhead sd-row">
          <button class="btn icon quiet mb-only" type="button" data-mb="drawer" title="Sessions" aria-label="Sessions">${ico('list')}</button>
          ${crumb.length || links ? `<div class="sd-crumb">${crumb.join('')}${links}</div>` : ''}
          <span class="sd-st ${tone}" role="img" title="${esc(stLabel)}" aria-label="Status: ${esc(stLabel)}"></span>
          <h2 class="t-head sd-title" title="${esc(s.title)}">${esc(s.title)}</h2>
          <span class="mb-sub ${tone}">${esc(chat ? 'Luma' : [stLabel, whoName(s)].filter(Boolean).join(', '))}</span>
          ${pending ? `<button class="btn primary sm" id="btn-open-review" title="Open in inbox">${ico(TYPE_ICON[pending.type])}<span class="l">Open in inbox</span></button>` : ''}
          <span class="sd-who">${faces}${mark ? `<span class="sd-pv" title="${esc(model)}">${mark}</span>` : `<span class="mono sd-model" title="Model">${esc(model)}</span>`}</span>
          <span id="sd-plchip">${planChipHtml(s)}</span>
          <span class="sd-nums" title="${esc(numTip)}">${gemini ? '<span class="sd-chip q">quota</span>' : `<span class="sd-chip m">${spent(s)}</span>`}${s.tokens > 0 ? `<span class="sd-chip t" aria-label="${fmtTok(s.tokens)}">${fmtTok(s.tokens, false)}</span>` : ''}</span>
          ${longHtml}
          ${s.runId ? runChipHtml(s) : ''}
          <span class="sd-btns">${chat ? chatTaskBtnHtml(s, answering) : sideBtnHtml()}${live && !chat ? `<button class="btn icon" id="btn-interrupt" title="Interrupt" aria-label="Interrupt">${ico('pause')}</button><button class="btn icon sd-stop" id="btn-stop" title="Stop" aria-label="Stop">${ico('stop')}</button>` : ''}<button class="btn icon quiet mb-only" type="button" data-mb="session" title="About this session" aria-label="About this session" aria-haspopup="dialog">${ico('dots')}</button><button class="btn icon quiet del" id="btn-delete" title="Delete session" aria-label="Delete session">${ico('trash')}</button></span>
        </div>
      </div>`;
  // Settled: a follow-up resumes this session, or (the switch) goes on in a new one with a short handover.
  // Read the status at call time: the switch's handler outlives this render.
  const placeholderFor = () => {
    const now = S.sessions.find((x) => x.id === s.id);
    // The @ and / hints live here since the key row under the composer went (2026-12-16).
    // One line always: where the hints do not fit (the sidebar open, a narrow window) they go and the first sentence stays;
    // the handover detail is in the New session switch's tooltip.
    const keys = ' @ for a file, / for a template';
    if (chat) return chatPlaceholder(now);
    const text = !now || !SETTLED.includes(now.status) ? 'Message the running session.' : $('#msg-new')?.checked ? 'Follow up in a new session.' : 'Follow up in this session.';
    return fitsLine($('#msg'), text + keys) ? text + keys : text;
  };
  if (same) {
    // Same session: refresh the head only, so the log position and anything typed survive. Not while its project picker is
    // open (the same guard as folderFromServer): the head comes back with the next update.
    if (!(picker.sel && picker.sel.id === 'sd-proj' && picker.sel.isConnected)) $('#sd-head', el).outerHTML = headHtml;
    $('#msg-newwrap', el).hidden = !settled || chat;
    $('#msg', el).placeholder = placeholderFor();
    if (chat) { chatStopSync(el, answering); chatToolsSync($('#composer', el), s.chatTools); }
  } else {
    // Split in two (2026-12-20): the session on the left, the sidebar on the right: the session map (ui/js/session-map.js,
    // moved here from above the log) and, when the session has a plan, the plan (ui/js/plans.js renderPlan).
    el.innerHTML = `
    <div class="sd-split${chat ? ' chat' : ''}" id="sd-split"><div class="sd-main">
    <div class="sd-top">${headHtml}</div>
    <div id="smap-tip" class="smap-tip" hidden></div>
    <div class="log" id="log" aria-live="polite"></div>
    <form class="composer" id="composer">
      <div class="refs compact" id="msg-refs"></div>
      <button class="btn icon quiet mb-only mb-plus" type="button" data-mb="tools" aria-expanded="false" title="Attach and more" aria-label="Attach and more">${ico('plus')}</button>
      <textarea id="msg" rows="1"></textarea>
      <div class="cbtns">
        <label class="ses-new" id="msg-newwrap" ${settled && !chat ? '' : 'hidden'} title="On: the follow-up starts a new session of ${esc(whoName(s))} with a short handover (the brief, the last hand-in, your decision), so it does not read this whole conversation again. Off: it resumes this session."><span class="switch sm"><input type="checkbox" id="msg-new" ${isLong(s) && !chat ? 'checked' : ''}><span></span></span>New session</label>
        ${chat ? chatToolsHtml(s.chatTools, false) : `<button class="btn icon quiet" id="btn-folder" type="button" title="Tag files or folders as context (Ctrl+Shift+E)"aria-label="Tag files or folders as context">${ico('folder')}</button>`}
        <button class="btn icon quiet" id="btn-attach" type="button" title="Attach images or files" aria-label="Attach images or files">${ico('paperclip')}</button>
        <button class="btn icon primary" id="btn-send" type="submit" disabled title="Send" aria-label="Send">${ico('send')}</button>
        ${chat ? `<button class="btn icon c-stop" id="btn-ask-stop" type="button" title="Stop the answer (Esc)" aria-label="Stop the answer" hidden>${ico('stop')}</button>` : ''}
      </div>
    </form></div>
    ${chat ? '' : '<aside class="sd-side" id="sd-side" aria-label="Session sidebar"><div class="side-sec" id="smap" hidden></div><div class="side-sec side-steps" id="ssteps" hidden></div><div class="side-sec side-files" id="sfiles" hidden></div><div class="side-plan" id="splan"></div></aside>'}</div>`;
    const ta = $('#msg'), send = $('#btn-send');
    ta.placeholder = placeholderFor();
    $('#msg-new').onchange = () => { ta.placeholder = placeholderFor(); };
    const sid = s.id;
    // Follow-ups continue the session's numbering, so the brief's @1 is still @1 here.
    let tray = null; // grow() runs while the tray is first drawn, before this is set
    // the session's current project: its handles are drawn as ink pills and listed first in the @ menu
    const sproj = () => (S.projectsOff ? null : projOf(S.sessions.find((x) => x.id === sid)));
    const hl = refHighlight(ta, () => { const m = tray ? tray.known() : new Map(); for (const [h, k] of projHandles(sproj())) m.set(h, k); return m; });
    tray = refTray({ ta, host: $('#msg-refs'), base: () => S.sessions.find((x) => x.id === sid)?.refCounts || {}, onChange: () => { grow(); hl.paint(); } });
    tray.dropTarget($('#composer'));
    $('#btn-attach').onclick = () => tray.pick();
    if ($('#btn-folder')) $('#btn-folder').onclick = (ev) => openExplorer({ start: S.sessions.find((x) => x.id === sid)?.cwd || S.settings.defaultCwd || '', tray, back: ev.currentTarget });
    atMenu(ta, () => [...projectFileOptions(sproj()), ...sessionRefs(sid).filter((r) => r.tag).map((r) => ({ tag: r.tag, kind: r.kind, label: refLabel(r), thumb: r.kind === 'image' && r.file ? refUrl(sid, r.file) : '' })), ...tray.options(), ...sessionOptions(sid)]);
    commandBox(ta); // / opens the templates, Tab jumps between [[slots]]
    function grow() { ta.style.height = 'auto'; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; send.disabled = !ta.value.trim() && !tray?.items.length; }
    ta.oninput = grow;
    // The sidebar, the window or the switch changes the box's width: fit the placeholder and the height to it again. In the next
    // frame, since a height set inside the observer's own callback makes the browser report a loop.
    let wide = 0;
    new ResizeObserver(() => requestAnimationFrame(() => {
      if (!ta.isConnected || ta.offsetWidth === wide) return;
      wide = ta.offsetWidth; ta.placeholder = placeholderFor();
      const off = send.disabled; grow(); send.disabled = off; // a message on its way keeps its button off
    })).observe(ta);
    $('#composer').onsubmit = async (ev) => {
      ev.preventDefault();
      if (tray.busy) { toast('Still reading the attachments, one moment.', true); return; }
      // Attachments alone are fine: the message then just names them.
      const text = ta.value.trim() || tray.options().map((r) => '@' + r.tag).join(' ');
      if (!text) return;
      const bad = tray.check(text);
      if (bad) { toast(bad, true); ta.focus(); return; }
      const open = openSlots(ta);
      if (open) { toast(open, true); return; }
      busy(send, true);
      try {
        const cur = S.sessions.find((x) => x.id === sid);
        if (cur && SETTLED.includes(cur.status) && $('#msg-new')?.checked) {
          const r = await api('POST', `/api/sessions/${sid}/continue`, { text, refs: tray.payload() });
          ta.value = ''; tray.clear();
          toast(`Going on in S-${r.code}`);
          if (r.sessionId) selectSession(r.sessionId);
        } else { await api('POST', `/api/sessions/${sid}/message`, { text, refs: tray.payload() }); ta.value = ''; tray.clear(); }
      } catch (e) { toast(e.message, true); }
      busy(send, false); grow();
    };
    enterSends(ta, $('#composer'));
    if (chat) {
      // Stop cuts the answer (interrupt): the chat waits for your next message, what was written stays (server ChatRunner)
      const cut = () => { const b = $('#btn-ask-stop'); if (!b || b.hidden) return; busy(b, true); api('POST', `/api/sessions/${sid}/interrupt`).catch((e) => toast(e.message, true)).finally(() => busy($('#btn-ask-stop'), false)); };
      $('#btn-ask-stop').onclick = cut;
      $('#composer .atools').onclick = (e) => { const b = e.target.closest('.atog'); if (b) chatToolToggle(sid, b.dataset.tool); }; // Baca file, Internet
      ta.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !$('#btn-ask-stop').hidden) { e.preventDefault(); cut(); } });
      chatStopSync(el, answering);
    }
  }
  if (!same) $('#log').onclick = onLogClick;
  if (!same && !chat) {
    wirePlan($('#splan')); // ui/js/plans.js: the plan card, its folder read again when the session opens
    planOpen(s);
    const map = $('#smap');
    $('#ssteps').onclick = onStepsClick; $('#sfiles').onclick = onStepsClick; // ui/js/session-steps.js
    map.onclick = onMapClick; map.onmousemove = onMapHover; map.onmouseleave = () => { $('#smap-tip').hidden = true; };
  }
  renderLog(s);
  if (same) renderPlan(s);
  $('#btn-plan') && ($('#btn-plan').onclick = planToggle); // ui/js/plans.js: the plan chip and the sidebar button show or hide the sidebar
  $('#btn-side') && ($('#btn-side').onclick = planToggle);
  $('#btn-interrupt') && ($('#btn-interrupt').onclick = (ev) => { busy(ev.currentTarget, true); api('POST', `/api/sessions/${s.id}/interrupt`).catch((e) => toast(e.message, true)).finally(() => busy($('#btn-interrupt'), false)); });
  $('#btn-stop') && ($('#btn-stop').onclick = async () => { if (await confirmDelete('Stop this session?', 'Pending review items are cancelled.', 'Stop session', 'stop')) api('POST', `/api/sessions/${s.id}/stop`).catch((e) => toast(e.message, true)); });
  $('#btn-delete').onclick = async () => { if (await confirmDelete('Delete this session?', 'The session and its log are removed for good.')) api('DELETE', `/api/sessions/${s.id}`).catch((e) => toast(e.message, true)); };
  $('#btn-open-review') && ($('#btn-open-review').onclick = () => { S.sel.review = pending.id; showView('inbox'); });
  $('#btn-to-task') && ($('#btn-to-task').onclick = () => chatToTask(s.id));
  $('#btn-long') && ($('#btn-long').onclick = () => { longPopFor = longPopFor === s.id ? null : s.id; longPopSync(); });
  $('#btn-long-new') && ($('#btn-long-new').onclick = () => { longPopFor = null; longPopSync(); const box = $('#msg-new'); box.checked = true; box.onchange(); $('#msg').focus(); });
  $$('[data-goto]', el).forEach((a) => a.onclick = (ev) => { ev.preventDefault(); selectSession(a.dataset.goto); });
  $$('[data-team]', el).forEach((a) => a.onclick = (ev) => { ev.preventDefault(); S.sel.team = a.dataset.team; showView('teams'); });
  if ($('#sd-proj', el)) wireProjHead(s, sessionTree().kids);
  $$('[data-copy-code]', el).forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copyCode); toast(`${b.dataset.copyCode} copied`); } catch { toast('Could not copy', true); } });
}
