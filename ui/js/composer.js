// ---- the composer on the home (design/home-2026-11-15) -------------------------------------------------------------------------
// One compact box (design/compact-composer-2026-12-17): the brief (grows with its text) and its refs tray, then one row: the
// nakama chip (opens the roster menu: One nakama | A team at its head, a list grouped by class or tag, a preview), the project
// chip (the folder chip only when there is no project), Claude or Gemini with the model and effort (for this session only; the
// lead's in a team run), then Attach, Folder (tag files), Clear (only with something to clear) and Start. A team picked shows a
// strip over the brief. The picked nakama's face (or the team's lead's) sits at the top right and says its line in a bubble
// (design/nakama-faces-2026-12-16). Built once; paintHome redraws the cards around it, never this.
const PX_CURSOR = '<svg class="cur" viewBox="0 0 3 5" width="6" height="10" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M0 0h1v1h-1zM0 1h2v1h-2zM0 2h3v1h-3zM0 3h2v1h-2zM0 4h1v1h-1z"/></svg>';
function homeComposer(home) {
  const prefill = S.composing || {};
  let mode = prefill.teamId ? 'team' : prefill.nakamaId ? 'nakama' : S.settings.lastRunBy === 'team' && S.teams.length ? 'team' : 'nakama';
  if (mode === 'team' && !S.teams.length) mode = 'nakama';
  let pick = [prefill.nakamaId, S.settings.lastNakamaId].find((id) => id && S.nakama.some((n) => n.id === id)) || nsCrewGroups()[0]?.[0]?.id || null;
  let team = [prefill.teamId, S.settings.lastTeamId].find((id) => id && S.teams.some((t) => t.id === id)) || teamGroups()[0]?.teams[0]?.id || null;
  const cwd = prefill.cwd || S.settings.defaultCwd || '';
  // the project the session will belong to (ui/projects.js): the prefill's, the folder's, the last one started with, the first
  const projFallback = () => [projectForFolder(S.settings.defaultCwd)?.id, S.settings.lastProjectId].find((id) => projById(id)) || S.projects[0]?.id || null;
  let proj = [prefill.projectId, projectForFolder(cwd)?.id, S.settings.lastProjectId].find((id) => projById(id)) || S.projects[0]?.id || null;
  // own / ownEffort: picked here for this session only, '' = the aura's (or lead seat's). wantGemini: Antigravity was clicked before it was connected.
  let own = '', ownEffort = '', wantGemini = false, modelFor = '';
  let menuMode = mode, active = null, crewKey = '', projKey = '';
  // Kerja | Tanya (plans/mode-tanya.md phase 2): Tanya asks Luma in a chat (POST /api/chats); the nakama chip, the model,
  // the folder and the file tagger step aside, the project stays. Remembered per browser; a prefill from Crew or Teams is Kerja.
  let ask = PREF.homeAsk === true && !prefill.nakamaId && !prefill.teamId;
  $('.hm-slot', home).outerHTML = `
    <form class="hm-form" id="ns" aria-label="New session">
      <div class="hm-box" id="ns-box">
        <div class="hm-team" id="hm-team" hidden></div>
        <textarea id="ns-task" aria-label="Task brief"></textarea>
        <div class="refs" id="ns-refs"></div>
        <div class="hm-mnote" id="ns-model-note" hidden></div>
        <div class="hm-anote" id="ns-ask-note" hidden></div>
        <div class="hm-bar">
          <button type="button" class="hm-chip mb-only" id="hm-sum" aria-expanded="false"></button>
          <span class="seg hm-mode" id="hm-mode" role="radiogroup" aria-label="Mode"><span class="thumb"></span><button type="button" role="radio" data-ask="0" aria-label="Kerja" title="Kerja: an aura works on it and hands in through the inbox">${ico('wrench')}</button><button type="button" role="radio" data-ask="1" aria-label="Tanya" title="Tanya: a quick chat with Luma to brainstorm or ask. No inbox">${ico('message')}</button></span>
          <span class="hm-chip luma" id="hm-luma" title="Luma answers: a quick chat, no inbox" hidden><span class="fc">${lumaFace(20)}</span><span class="nm">Luma</span></span>
          <button type="button" class="hm-chip" id="hm-who" aria-haspopup="listbox" aria-expanded="false" aria-controls="hm-menu"></button>
          <button type="button" class="hm-chip pj" id="hm-pj" aria-haspopup="listbox" aria-expanded="false" aria-controls="hm-pmenu"></button>
          <span class="hm-atools" id="hm-atools" hidden>${chatToolsHtml({})}</span>
          <span class="cwd-pick" id="ns-cwd-pick" title="Working folder" hidden>${ico('folder')}<span class="lbl">Works in</span><select id="ns-cwd" aria-label="Working folder" data-minw="460"></select></span>
          <span class="hm-model" id="hm-model" hidden>
            <span class="hm-prov" role="group" aria-label="Runs on">${Object.entries(PROVIDERS).map(([id, name]) => `<button type="button" data-provider="${id}" aria-pressed="false" title="${name}" aria-label="${name}">${providerMark(id)}<span class="pv-n">${name}</span></button>`).join('')}</span>
            <select id="ns-model" aria-label="Model for this session"></select>
            <span class="hm-effort" id="ns-effort-wrap" title="Reasoning effort for this session" hidden>${ico('brain').replace('<svg', '<svg class="eff-ic"')}<select id="ns-effort" aria-label="Effort for this session" data-minw="240"></select></span>
          </span>
          <span class="grow"></span>
          <button class="btn icon quiet" type="button" id="ns-attach" title="Attach images or files" aria-label="Attach images or files">${ico('paperclip')}</button>
          <button class="btn icon quiet" type="button" id="ns-folder" title="Tag files or folders as context (Ctrl+Shift+E)" aria-label="Tag files or folders as context">${ico('foldersearch')}</button>
          <button class="btn quiet sm" type="button" id="ns-clear">Clear</button>
          <button class="btn primary icon" type="submit" id="ns-start" aria-label="Start session" title="Start session (Enter, Shift+Enter for a new line). The session hands in through the inbox.">${ico('send')}</button>
        </div>
        <div class="hm-menu" id="hm-menu" hidden></div>
        <div class="hm-menu pj" id="hm-pmenu" hidden></div>
      </div>
    </form>`;
  const form = $('#ns', home), box = $('#ns-box', home), ta = $('#ns-task', home), chip = $('#hm-who', home);
  const menu = $('#hm-menu', home), strip = $('#hm-team', home), start = $('#ns-start', home), cwdSel = $('#ns-cwd', home);
  const pchip = $('#hm-pj', home), pmenu = $('#hm-pmenu', home);
  const nk = (id) => S.nakama.find((n) => n.id === id), tm = (id) => S.teams.find((t) => t.id === id);
  const face = (n) => avatar(n.name, n.color, 'sm', n.icon);
  const chev = ico('chevron').replace('<svg', '<svg class="chev"');
  const seatsText = (k) => `${k} seat${k === 1 ? '' : 's'}`;
  const budgetText = (t) => (budgetCap(t) ? `budget ${budgetLabel(t)}` : 'no budget');
  // The menus open upward from the composer at the bottom: the list gets the room between the home's top and the box, less the
  // menu head (44), the 6 px gap and a margin (24). 160 to 360.
  // On a narrow window the home does not clip (style.css, .hm-form): there the room runs up to the title bar.
  const menuRoom = () => Math.max(160, Math.min(360, box.getBoundingClientRect().top - (getComputedStyle(home).overflowY === 'visible' ? $('#titlebar').getBoundingClientRect().bottom : home.getBoundingClientRect().top) - 44 - 6 - 24));

  // ---- Claude or Gemini, the model and effort
  const mrow = $('#hm-model', home), msel = $('#ns-model', home), ewrap = $('#ns-effort-wrap', home), esel = $('#ns-effort', home), mnote = $('#ns-model-note', home);
  const EFFORT_LABELS = { '': ['Default', 'uses the model’s own default'], low: ['Low', 'fast, lighter thinking'], medium: ['Medium', 'balanced'], high: ['High', 'deeper thinking'], xhigh: ['XHigh', 'extra deep thinking'], max: ['Max', 'maximum thinking'] };
  function effortOptions(value, base) {
    const list = (S.meta?.efforts?.length ? S.meta.efforts : ['', 'low', 'medium', 'high', 'xhigh', 'max']).filter((e) => e || !base);
    const rows = list.map((e) => {
      const [label, sub] = EFFORT_LABELS[e] || [e, ''];
      return `<option value="${esc(e)}" ${e === value ? 'selected' : ''} data-sub="${esc(sub)}"${e === (base || '') ? ' data-meta="default"' : ''}>${esc(label)}</option>`;
    }).join('');
    return `<optgroup label="Effort" data-note="reasoning depth for this session">${rows}</optgroup>`;
  }
  function modelSubject() {
    const t = mode === 'team' && tm(team);
    const lead = t && teamSeats(t).find((x) => x.lead);
    if (t) return lead ? { key: `t:${t.id}:${lead.n.id}`, name: `lead ${lead.n.name}`, base: seatResolved(lead.seat).model, effort: seatResolved(lead.seat).effort || '' } : null;
    const n = nk(pick);
    return n ? { key: `n:${n.id}`, name: n.name, base: resolved(n).model, effort: resolved(n).effort || '' } : null;
  }
  const sessionModel = () => own || modelSubject()?.base || '';
  const modelReady = () => !wantGemini && (providerOf(sessionModel()) !== 'gemini' || modelKnown(sessionModel()));
  function paintModel() {
    const who = modelSubject();
    mrow.hidden = !who || !S.gemini;
    mnote.hidden = true;
    if (mrow.hidden) return;
    if (who.key !== modelFor) { modelFor = who.key; own = ''; ownEffort = ''; wantGemini = false; }
    if (wantGemini && geminiModels().length) { wantGemini = false; own = providerOf(who.base) === 'gemini' && modelKnown(who.base) ? '' : geminiDefault(); }
    const model = sessionModel(), provider = wantGemini ? 'gemini' : providerOf(model);
    $$('[data-provider]', mrow).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.provider === provider)));
    msel.hidden = provider === 'gemini' && !geminiModels().length;
    if (!msel.hidden && picker.sel !== msel) {
      msel.innerHTML = (provider === 'gemini' ? geminiOptions(model) : claudeOptions(model)) + (modelKnown(model) ? '' : `<option value="${esc(model)}" selected>${esc(model)}</option>`);
    }
    ewrap.hidden = provider !== 'claude';
    if (!ewrap.hidden && picker.sel !== esel) esel.innerHTML = effortOptions(ownEffort || who.effort, who.effort);
    // a problem gets a line over the bar; the normal note ("Default for Gerry", "This session only") is the group's tooltip, and a
    // pick for this session only shows as full-ink text (.own) instead of the muted default
    const mine = !!(own || (provider === 'claude' && ownEffort));
    mrow.classList.toggle('own', mine);
    mrow.title = mine ? 'This session only' : `Default for ${who.name}`;
    if (msel.hidden) mnote.innerHTML = 'Antigravity is not connected on this computer. <button type="button" class="hm-link" id="ns-connect">Connect in Settings</button>';
    else if (!modelKnown(model) && provider === 'gemini') mnote.textContent = 'This account does not offer that model. Pick another.';
    else return;
    mnote.hidden = false;
  }
  mnote.addEventListener('click', (e) => { if (e.target.closest('#ns-connect')) openGeminiSettings(); });
  mrow.addEventListener('click', (e) => {
    const to = e.target.closest('[data-provider]')?.dataset.provider, who = modelSubject();
    if (!to || !who) return;
    if (!wantGemini && providerOf(sessionModel()) === to) return;
    const atHome = providerOf(who.base) === to; // back to the aura's own side: their own model
    wantGemini = to === 'gemini' && !geminiModels().length;
    own = atHome || wantGemini ? '' : to === 'gemini' ? geminiDefault() : 'sonnet';
    paintComposer();
  });
  msel.onchange = () => { own = msel.value === modelSubject()?.base ? '' : msel.value; paintComposer(); };
  esel.onchange = () => { const base = modelSubject()?.effort || ''; ownEffort = esel.value === base ? '' : esel.value; paintComposer(); };

  // Start waits for a brief (and, for work, somebody to run it), as Send does in a session. A start on its way keeps it off.
  function paintStart() {
    if (onPhone()) ta.placeholder = ta.placeholder.replace(/ (Type @|The answer starts).*$/, ''); // one short line
    if (start.classList.contains('busy')) return;
    start.disabled = !ta.value.trim() || (!ask && ((mode === 'team' ? !tm(team) : !nk(pick)) || (!!S.gemini && !modelReady())));
  }
  // the chip, the team strip, the placeholder and Start for what is picked
  function paintComposer() {
    paintModel(); // first: it decides the model the chip shows
    paintMode();
    if (ask) {
      strip.hidden = true; strip.innerHTML = ''; mrow.hidden = true; mnote.hidden = true;
      ta.placeholder = 'Ask Luma, or think out loud. The answer starts in a few seconds. Type @ for a file or image.';
      paintStart();
      start.title = 'Ask Luma (Enter, Shift+Enter for a new line). A quick chat, no inbox.';
      start.setAttribute('aria-label', 'Ask Luma');
      return;
    }
    start.title = 'Start session (Enter, Shift+Enter for a new line). The session hands in through the inbox.';
    start.setAttribute('aria-label', 'Start session');
    const t = mode === 'team' && tm(team);
    if (t) {
      const seats = teamSeats(t), lead = seats.find((x) => x.lead)?.n;
      chip.innerHTML = `<span class="stack">${seats.slice(0, 3).map((x) => `<span>${face(x.n)}</span>`).join('')}</span><span class="nm">${esc(t.name)}</span>${chev}`;
      chip.title = `${t.name} · ${lead ? `lead ${lead.name} · ` : ''}${seatsText(seats.length)}`;
      strip.hidden = false;
      strip.innerHTML = `<span class="line">${seats.map((x) => `<span title="${esc(x.n.name)} · ${esc(priceOf(seatResolved(x.seat).model).label)}${x.lead ? ' · lead' : ''}">${x.lead ? `<span class="ns-crown">${ico('crown')}</span>` : ''}${face(x.n)}</span>`).join('')}</span>
        <span class="nm">${esc(t.name)}</span>${tagChip(t.tag)}<span class="lead">${lead ? `Lead <b>${esc(lead.name)}</b>, ` : ''}${seatsText(seats.length)}</span>
        <span class="cost" title="${esc(teamBudgetText(t))}">${shapeBar(t, 'thin')}${costText(t)} · ${esc(budgetText(t))}</span>`;
      ta.placeholder = `Brief for ${lead ? lead.name + ', the lead,' : 'the lead,'} who hands parts to the others. Type @ for a file, / for a template.`;
    } else {
      strip.hidden = true; strip.innerHTML = '';
      const n = nk(pick), c = n && S.classes.find((x) => x.id === n.classId), m = n && (S.gemini ? (wantGemini ? 'gemini-' : sessionModel()) : resolved(n).model);
      chip.innerHTML = n ? `<span class="fc">${face(n)}</span><span class="nm">${esc(n.name)}</span>${tierDots(m)}${chev}` : `<span class="none"></span><span class="nm">No aura yet</span>${chev}`;
      chip.title = n ? `${n.name} · ${c ? `${c.name} · ` : ''}${priceOf(m).label} · ${n.focus || 'General'}` : 'No aura yet';
      ta.placeholder = n ? `What should ${n.name} work on? Type @ for a file or image, / for a template.` : 'Add an aura in Crew first. Type @ for a file, / for a template.';
    }
    chip.setAttribute('aria-label', `Run by: ${chip.title}`);
    paintStart();
  }

  // ---- Kerja | Tanya: the switch at the head of the bar, and what each mode shows
  const modeSeg = $('#hm-mode', home), luma = $('#hm-luma', home);
  // Baca file, Internet, Chrome (ui/js/chat.js): for the next chat only, back to ASK_DEFAULT once it is sent (Internet on, S-780).
  // The note over the bar speaks only of a switch on beyond the default, so it is not there all the time.
  const atools = $('#hm-atools', home);
  const anote = $('#ns-ask-note', home);
  let askTools = { ...ASK_DEFAULT };
  const paintAskTools = () => { chatToolsSync(atools, askTools); const n = ask ? chatToolsNote(Object.fromEntries(ASK_TOOLS.map(({ k }) => [k, askTools[k] && !ASK_DEFAULT[k]]))) : ''; anote.textContent = n; anote.hidden = !n; };
  atools.addEventListener('click', (e) => { const b = e.target.closest('.atog'); if (!b) return; askTools = chatToolsFlip(askTools, b.dataset.tool); paintAskTools(); });
  function paintMode() {
    $$('button', modeSeg).forEach((b) => { const on = (b.dataset.ask === '1') === ask; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    segThumb(modeSeg);
    luma.hidden = !ask; chip.hidden = ask; atools.hidden = !ask;
    paintAskTools();
    $('#ns-folder', home).hidden = ask; // Tanya: no file tagger (a tagged folder gives a chat nothing); "Baca file" reads the project instead
    box.classList.toggle('ask', ask);
    paintProj();
  }
  // A phone: one chip says who works, where and on what; a tap opens the switches and pickers above the bar (style.css section 34)
  const sum = $('#hm-sum', home);
  function paintSum() {
    const t = mode === 'team' && tm(team), n = t ? teamSeats(t).find((x) => x.lead)?.n : nk(pick), model = !ask && !mrow.hidden && !msel.hidden ? msel.selectedOptions[0]?.textContent.trim() : '';
    const rest = [S.projectsOff ? '' : projById(proj)?.name, model].filter(Boolean).join(', ');
    sum.innerHTML = `<span class="fc">${ask ? lumaFace(20) : n ? face(n) : ''}</span><span class="nm">${esc(ask ? 'Luma' : t?.name || n?.name || 'No aura yet')}</span><small>${esc(rest)}</small>${chev}`;
    sum.setAttribute('aria-label', `Options: ${sum.innerText.trim() || rest}`);
  }
  const openSum = (on) => { box.classList.toggle('mb-opts', on); sum.setAttribute('aria-expanded', String(on)); segThumb(modeSeg); };
  sum.onclick = () => openSum(!box.classList.contains('mb-opts'));
  function setAsk(on, focus = true) {
    if (ask === on) return;
    ask = on; PREF.homeAsk = on; savePref();
    closeMenu(); pCloseMenu(); paintComposer();
    if (focus) ta.focus();
  }
  modeSeg.addEventListener('click', (e) => { const b = e.target.closest('button[data-ask]'); if (b) setAsk(b.dataset.ask === '1'); });
  modeSeg.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); setAsk(!ask, false); $('button.on', modeSeg)?.focus();
  });
  document.fonts?.ready.then(() => segThumb(modeSeg)); // built at boot, maybe before the web font: measure again
  new ResizeObserver(() => segThumb(modeSeg)).observe(modeSeg); // shelved at boot (no width): measure when it shows

  // ---- the roster menu: listbox + preview, roving tabindex; Enter or Space picks, Esc goes back to the chip
  const options = () => $$('[role=option]', menu);
  function previewHtml(id) {
    if (menuMode === 'team') {
      const t = tm(id); if (!t) return '';
      const seats = teamSeats(t), lead = seats.find((x) => x.lead)?.n, px = seats.length > 6 ? 28 : 40;
      return `<div class="hm-stage team">${seats.map((x) => `<span class="ns-seat" title="${esc(x.n.name)} · ${esc(priceOf(seatResolved(x.seat).model).label)}${x.lead ? ' · lead' : ''}">${x.lead ? `<span class="ns-crown">${ico('crown')}</span>` : ''}${nsFace(x.n, px)}</span>`).join('')}</div>
        <div class="hm-pname">${esc(t.name)}</div>
        <div class="hm-pmeta">${tagChip(t.tag)}<span>${lead ? `Lead <b>${esc(lead.name)}</b>, ` : ''}${seatsText(seats.length)}</span></div>
        <div class="hm-pcost" title="${esc(teamBudgetText(t))}">${shapeBar(t, 'thin')}<span>${costText(t)} · ${esc(budgetText(t))}</span></div>`;
    }
    const n = nk(id); if (!n) return '';
    const c = S.classes.find((x) => x.id === n.classId);
    return `<div class="hm-stage">${nsFace(n, 72)}</div>
      <div class="hm-pname">${esc(n.name)}</div>
      <div class="hm-pmeta">${c ? `<span class="cls" title="${esc(c.description || c.name)}">${classIcon(c, 'xs')}${esc(c.name)}</span>` : ''}${tierChip(resolved(n).model)}${(() => { const on = (n.mods || []).filter((s) => s.on).map((s) => modById(s.modId)).filter(Boolean); return on.length ? `<span class="ttag proj" title="Mods on:${esc(on.map((m) => `${m.name} · ${modScope(m)}`).join(', '))}">Mod <b>${esc(on[0].name)}</b>${on.length > 1 ? ` +${on.length - 1}` : ''}</span>` : ''; })()}</div>
      <div class="hm-pfocus">${esc(n.focus || 'General')}</div>`;
  }
  function paintMenu() {
    if (!active || !(menuMode === 'team' ? tm(active) : nk(active))) active = (menuMode === 'team' ? (tm(team) && team) : (nk(pick) && pick)) || null;
    const seg = `<div class="seg" role="radiogroup" aria-label="Run by"><span class="thumb"></span>
      <button type="button" role="radio" data-m="nakama" aria-checked="${menuMode === 'nakama'}" class="${menuMode === 'nakama' ? 'on' : ''}">${ico('user')}One aura</button><button type="button" role="radio" data-m="team" aria-checked="${menuMode === 'team'}" class="${menuMode === 'team' ? 'on' : ''}" ${S.teams.length && S.nakama.length ? '' : `disabled title="${S.nakama.length ? 'Make a team in Teams first' : 'Add an aura in Crew first'}"`}>${ico('users')}A team</button></div>`;
    const opt = (id, label, inner, sel) => `<button type="button" role="option" class="hm-opt${id === active ? ' act' : ''}" id="hm-opt-${esc(id)}" data-id="${esc(id)}" aria-selected="${sel}" tabindex="${id === active ? 0 : -1}" aria-label="${esc(label)}">${PX_CURSOR}${inner}</button>`;
    if (menuMode === 'nakama' && !S.nakama.length) {
      menu.innerHTML = `<div class="hm-mhead">${seg}</div><div class="hm-mbody solo"><div class="hm-mempty"><b>No aura yet</b><p>An aura is a crew member with a class, a model and a focus.</p><button class="btn sm" type="button" id="ns-to-crew">${ico('plus')}Add one in Crew</button></div></div>`;
      $('#ns-to-crew', menu).onclick = () => { closeMenu(); showView('crew'); }; // the brief stays on the home
    } else {
      const list = menuMode === 'nakama'
        ? nsCrewGroups().map((g, gi) => { const c = S.classes.find((x) => x.id === g[0].classId);
          return `<div role="group" aria-labelledby="hm-gh-${gi}"><div class="hm-gh" id="hm-gh-${gi}">${c ? classIcon(c, 'xs') : ''}${esc(c ? c.name : 'Other')}</div>${g.map((n) => opt(n.id, `${n.name}${c ? `, ${c.name}` : ''}, ${priceOf(resolved(n).model).label}`, `<span class="fc">${face(n)}</span><span class="nm">${esc(n.name)}</span>${tierChip(resolved(n).model)}`, n.id === pick)).join('')}</div>`; }).join('')
        : teamGroups().map((g, gi) => `<div role="group" aria-labelledby="hm-gh-${gi}"><div class="hm-gh" id="hm-gh-${gi}">${esc(g.label)}</div>${g.teams.map((t) => { const seats = teamSeats(t);
          return opt(t.id, `${t.name}, ${seatsText(seats.length)}`, `<span class="stack">${seats.slice(0, 3).map((x) => `<span>${face(x.n)}</span>`).join('')}</span><span class="nm">${esc(t.name)}</span><span class="n">${seats.length}</span>`, t.id === team); }).join('')}</div>`).join('');
      menu.innerHTML = `<div class="hm-mhead">${seg}<span class="keys">↑↓ move · Enter pick · Esc close</span></div>
        <div class="hm-mbody"><div class="hm-list" id="hm-list" role="listbox" aria-label="${menuMode === 'team' ? 'Teams' : 'Auras'}"${active ? ` aria-activedescendant="hm-opt-${esc(active)}"` : ''}>${list}</div><div class="hm-prev" aria-live="polite">${previewHtml(active)}</div></div>`;
    }
    segThumb($('.seg', menu));
    const l = $('#hm-list', menu);
    if (l) { l.style.setProperty('--mh', `${menuRoom()}px`); const on = $('[aria-selected="true"]', l); if (on) l.scrollTop = Math.max(0, on.offsetTop - l.clientHeight / 2); }
    $$('.seg button', menu).forEach((b) => b.onclick = () => { if (b.disabled || b.dataset.m === menuMode) return; menuMode = b.dataset.m; active = null; paintMenu(); (options().find((o) => o.tabIndex === 0) || $('.seg button.on', menu))?.focus(); });
  }
  function setActive(id, focus = true) {
    active = id;
    options().forEach((o) => { const on = o.dataset.id === id; o.tabIndex = on ? 0 : -1; o.classList.toggle('act', on); if (on && focus) o.focus(); });
    $('#hm-list', menu)?.setAttribute('aria-activedescendant', `hm-opt-${id}`);
    const p = $('.hm-prev', menu); if (p) p.innerHTML = previewHtml(id);
  }
  function openMenu(focus = true) {
    pCloseMenu(); // one menu at a time
    menu.hidden = false; chip.setAttribute('aria-expanded', 'true'); menuMode = mode; active = null; paintMenu();
    if (focus) (options().find((o) => o.tabIndex === 0) || $('.seg button.on', menu))?.focus();
  }
  function closeMenu(back) { if (menu.hidden) return; menu.hidden = true; chip.setAttribute('aria-expanded', 'false'); if (back) chip.focus(); }
  function choose(id) {
    mode = menuMode; if (mode === 'team') team = id; else pick = id;
    closeMenu(); paintComposer(); ta.focus();
  }
  chip.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu(true)));
  chip.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' && menu.hidden) { e.preventDefault(); openMenu(); } });
  menu.addEventListener('click', (e) => { const o = e.target.closest('[role=option]'); if (o) choose(o.dataset.id); });
  menu.addEventListener('mouseover', (e) => { const o = e.target.closest('[role=option]'); if (o && o.dataset.id !== active) setActive(o.dataset.id, false); });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
    const list = options(), i = list.findIndex((o) => o.dataset.id === active); if (!list.length) return;
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined && e.target.closest('[role=listbox]')) { e.preventDefault(); setActive(list[Math.max(0, Math.min(list.length - 1, to))].dataset.id); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=option]')) { e.preventDefault(); choose(e.target.dataset.id); }
  });
  menu.addEventListener('focusout', (e) => { if (e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== chip) closeMenu(); });
  document.addEventListener('mousedown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !chip.contains(e.target)) closeMenu(); });

  // ---- the project chip and its menu (spec 6.4): the roster menu's list + preview and keys, its own handlers. Picking sets the
  // folder (setFolder), so the default folder moves too; "New project…" opens the Projects view and the brief stays here.
  let pActive = null;
  const pOptions = () => $$('[role=option]', pmenu);
  function paintProj() {
    pchip.hidden = !!S.projectsOff || !S.projects.length;
    $('#ns-cwd-pick', home).hidden = !pchip.hidden || ask; // the project sets the folder; the folder chip shows only when there is no project to pick (never for Tanya)
    const p = projById(proj);
    pchip.innerHTML = p ? `${projLogo(p, 20)}<span class="nm">${esc(p.name)}</span>${chev}` : `<span class="plogo s20 ini" style="--pc:var(--text-off)" aria-hidden="true"></span><span class="nm">No project</span>${chev}`;
    pchip.title = p ? `Project: ${p.name} · ${p.cwd ? cwdLabel(p.cwd) : 'no working folder'} · ${projFileCount(p)}` : 'No project';
    pchip.setAttribute('aria-label', pchip.title);
    paintSum();
  }
  function pPreview(id) {
    if (id === '__new') return `<div class="hm-pname">New project</div><div class="hm-pfocus">A name, a working folder and the files every session in it should know. The brief you are writing stays here.</div>`;
    const p = projById(id); if (!p) return '';
    const hs = projFiles(p).filter((f) => f.handle);
    return `<div class="hm-pname">${projLogo(p, 24)}${esc(p.name)}</div>
      <div class="hm-pmeta"><span class="mono">${esc(p.cwd ? cwdLabel(p.cwd) : 'no working folder')}</span><span>· ${projSessions(projStats(p).roots)}</span></div>
      ${p.about ? `<div class="hm-pfocus hm-pabout">${esc(p.about)}</div>` : ''}
      ${hs.length ? `<div class="hm-phs">${hs.slice(0, 8).map((f) => refTagHtml(f.handle, 'rtag', 'proj')).join('')}${hs.length > 8 ? `<span class="hm-pmore">+${hs.length - 8} more</span>` : ''}</div>` : '<div class="hm-pfocus">No files yet</div>'}`;
  }
  function pPaintMenu() {
    if (!pActive || (pActive !== '__new' && !projById(pActive))) pActive = projById(proj) ? proj : S.projects[0]?.id || '__new';
    const all = projStatsAll();
    const opt = (id, label, inner, sel, cls = '') => `<button type="button" role="option" class="hm-opt${cls}${id === pActive ? ' act' : ''}" id="hm-popt-${esc(id)}" data-id="${esc(id)}" aria-selected="${sel}" tabindex="${id === pActive ? 0 : -1}" aria-label="${esc(label)}">${inner}</button>`;
    const list = projSorted(all).map((p) => { const n = projStats(p, all).roots; return opt(p.id, `${p.name}, ${projSessions(n)}`, `${PX_CURSOR}<span class="fc">${projLogo(p, 20)}</span><span class="nm">${esc(p.name)}</span><span class="n">${n}</span>`, p.id === proj); }).join('')
      + opt('__new', 'New project', `<span class="fc">${ico('plus')}</span><span class="nm">New project…</span>`, false, ' hm-padd');
    pmenu.innerHTML = `<div class="hm-mhead"><span class="hm-mt">Project</span><span class="keys">↑↓ move · Enter pick · Esc close</span></div>
      <div class="hm-mbody"><div class="hm-list" id="hm-plist" role="listbox" aria-label="Projects" aria-activedescendant="hm-popt-${esc(pActive)}">${list}</div><div class="hm-prev" aria-live="polite">${pPreview(pActive)}</div></div>`;
    const l = $('#hm-plist', pmenu);
    l.style.setProperty('--mh', `${menuRoom()}px`);
    const on = $('[aria-selected="true"]', l); if (on) l.scrollTop = Math.max(0, on.offsetTop - l.clientHeight / 2);
  }
  function pSetActive(id, focus = true) {
    pActive = id;
    pOptions().forEach((o) => { const on = o.dataset.id === id; o.tabIndex = on ? 0 : -1; o.classList.toggle('act', on); if (on && focus) o.focus(); });
    $('#hm-plist', pmenu)?.setAttribute('aria-activedescendant', `hm-popt-${id}`);
    const p = $('.hm-prev', pmenu); if (p) p.innerHTML = pPreview(id);
  }
  function pOpenMenu(focus = true) {
    closeMenu(); // one menu at a time
    pmenu.hidden = false; pchip.setAttribute('aria-expanded', 'true'); pActive = null; pPaintMenu();
    if (focus) pOptions().find((o) => o.tabIndex === 0)?.focus();
  }
  function pCloseMenu(back) { if (pmenu.hidden) return; pmenu.hidden = true; pchip.setAttribute('aria-expanded', 'false'); if (back) pchip.focus(); }
  function pickProject(id, focus = true) {
    const p = projById(id); if (!p) return;
    proj = id; paintProj();
    if (p.cwd) setFolder(p.cwd); // a project with no folder leaves the folder alone
    hl.paint();
    if (focus) ta.focus();
  }
  function pChoose(id) {
    pCloseMenu();
    if (id === '__new') { S.projectDirty = false; S.sel.project = 'new'; showView('projects'); return; } // the home is shelved, not rebuilt
    pickProject(id);
  }
  pchip.addEventListener('click', () => (pmenu.hidden ? pOpenMenu() : pCloseMenu(true)));
  pchip.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' && pmenu.hidden) { e.preventDefault(); pOpenMenu(); } });
  pmenu.addEventListener('click', (e) => { const o = e.target.closest('[role=option]'); if (o) pChoose(o.dataset.id); });
  pmenu.addEventListener('mouseover', (e) => { const o = e.target.closest('[role=option]'); if (o && o.dataset.id !== pActive) pSetActive(o.dataset.id, false); });
  pmenu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pCloseMenu(true); return; }
    const list = pOptions(), i = list.findIndex((o) => o.dataset.id === pActive); if (!list.length) return;
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined && e.target.closest('[role=listbox]')) { e.preventDefault(); pSetActive(list[Math.max(0, Math.min(list.length - 1, to))].dataset.id); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=option]')) { e.preventDefault(); pChoose(e.target.dataset.id); }
  });
  pmenu.addEventListener('focusout', (e) => { if (e.relatedTarget && !pmenu.contains(e.relatedTarget) && e.relatedTarget !== pchip) pCloseMenu(); });
  document.addEventListener('mousedown', (e) => { if (!pmenu.hidden && !pmenu.contains(e.target) && !pchip.contains(e.target)) pCloseMenu(); });

  // ---- the brief: refs tray, @ and / menus, Enter starts, the folder, Clear, Start (wired as the New session form was)
  let tray = null;
  const pickedProj = () => (S.projectsOff ? null : projById(proj));
  // the picked project's handles are drawn as ink pills (never refused: tray.check only knows reference tags)
  const hl = refHighlight(ta, () => { const m = tray ? tray.known() : new Map(); for (const [h, k] of projHandles(pickedProj())) m.set(h, k); return m; });
  tray = refTray({ ta, host: $('#ns-refs', home), onChange: () => hl.paint() });
  tray.dropTarget($('#ns-refs', home)); tray.dropTarget(ta);
  $('#ns-attach', home).onclick = () => tray.pick();
  const at = atMenu(ta, () => [...projectFileOptions(pickedProj()), ...tray.options(), ...sessionOptions()]);
  // / opens the templates, Tab jumps between [[slots]]; a typed /name also switches: /gerry an aura, /<team> a team, /<project> a project
  const runBy = (m, id) => { mode = m; if (m === 'team') team = id; else pick = id; setAsk(false, false); closeMenu(); pCloseMenu(); paintComposer(); };
  const cmd = commandBox(ta, () => [
    ...S.nakama.map((n) => { const c = S.classes.find((x) => x.id === n.classId);
      return { group: 'Aura', name: slashSlug(n.name), title: n.name, hint: `Run by ${n.name}${c ? ` · ${c.name}` : ''}`, face: face(n), run: () => runBy('nakama', n.id) }; }),
    ...S.teams.map((t) => ({ group: 'Team', name: slashSlug(t.name), title: t.name, hint: `Run by the team ${t.name} · ${seatsText(teamSeats(t).length)}`, face: face(teamSeats(t).find((x) => x.lead)?.n || teamSeats(t)[0]?.n || { name: t.name }), run: () => runBy('team', t.id) })),
    ...(S.projectsOff ? [] : S.projects).map((p) => ({ group: 'Project', name: slashSlug(p.name), title: p.name, hint: `Project ${p.name}${p.cwd ? ` · ${cwdLabel(p.cwd)}` : ''}`, face: projLogo(p, 20), run: () => { pCloseMenu(); closeMenu(); pickProject(p.id); } })),
  ].filter((x) => x.name));
  enterSends(ta, form);
  ta.addEventListener('input', paintStart);
  $('#ns-folder', home).onclick = (ev) => openExplorer({ start: cwdSel.dataset.cur || cwd, tray, back: ev.currentTarget });
  paintFolderSelect(cwdSel, cwd);
  document.fonts?.ready.then(() => fitSelect(cwdSel)); // the home is built at boot, maybe before the web font: measure again
  cwdSel.onchange = () => chooseFolder(cwdSel);
  // fromChat: the brief was written from a chat (Jadikan tugas, prefill with task); the session started from it names the chat
  let fromChat = null;
  const reset =() => { at.close(); cmd.close(); ta.value = ''; tray.clear(); hl.paint(); paintStart(); fromChat = null; askTools = { ...ASK_DEFAULT }; paintAskTools(); };
  $('#ns-clear', home).onclick = async () => { if (await leaveBrief()) { reset(); ta.focus(); } };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const base = { cwd: cwdSel.dataset.cur || cwd, task: ta.value, refs: tray.payload() };
    if (pickedProj()) base.projectId = proj; // an old server (no projects) gets none and files the session by its folder
    if (ask) return askLuma(base);
    const body = mode === 'team' ? { ...base, teamId: team } : { ...base, nakamaId: pick };
    if (fromChat) body.fromChat = fromChat;
    if (!(body.teamId || body.nakamaId)) { toast(mode === 'team' ? 'Pick a team first.' : 'Add an aura in Crew first.', true); return; }
    if (S.gemini && !modelReady()) { toast('Connect Antigravity in Settings, or pick Claude.', true); return; }
    if (S.gemini && own) body.model = own;
    if (providerOf(sessionModel()) === 'claude' && ownEffort) body.effort = ownEffort;
    if (!body.task.trim()) { toast('Write a task brief first.', true); ta.focus(); return; }
    if (tray.busy) { toast('Still reading the references, one moment.', true); return; }
    const bad = tray.check(body.task);
    if (bad) { toast(bad, true); ta.focus(); return; }
    const open = openSlots(ta);
    if (open) { toast(open, true); return; }
    busy(start, true);
    try {
      const s = await api('POST', '/api/sessions', body);
      const remember = {}; if (mode !== S.settings.lastRunBy) remember.lastRunBy = mode; if (body.cwd && body.cwd !== S.settings.defaultCwd) remember.defaultCwd = body.cwd; if (body.nakamaId && body.nakamaId !== S.settings.lastNakamaId) remember.lastNakamaId = body.nakamaId; if (body.teamId && body.teamId !== S.settings.lastTeamId) remember.lastTeamId = body.teamId;
      if (body.projectId && body.projectId !== S.settings.lastProjectId) remember.lastProjectId = body.projectId;
      if (Object.keys(remember).length) api('PUT', '/api/settings', remember).catch(() => {});
      await openStarted(s, () => { own = ''; ownEffort = ''; reset(); busy(start, false); paintComposer(); }); // the model was picked for that session only
    } catch (e) { toast(e.message, true); busy(start, false); paintComposer(); }
  };
  // Tanya: a chat with Luma (server createChat). It opens at once; the answer streams into it (ui/js/chat.js).
  async function askLuma(body) {
    if (!body.task.trim()) { toast('Write a question first.', true); ta.focus(); return; }
    if (tray.busy) { toast('Still reading the references, one moment.', true); return; }
    const bad = tray.check(body.task);
    if (bad) { toast(bad, true); ta.focus(); return; }
    busy(start, true);
    try {
      const s = await api('POST', '/api/chats', { ...body, ...Object.fromEntries(ASK_TOOLS.filter(({ k }) => askTools[k]).map(({ k }) => [k, true])) });
      if (body.projectId && body.projectId !== S.settings.lastProjectId) api('PUT', '/api/settings', { lastProjectId: body.projectId }).catch(() => {});
      await openStarted(s, () => { reset(); busy(start, false); paintComposer(); });
    } catch (e) {
      toast(/not found/i.test(e.message) ? 'Restart the Luma server once to use Tanya.' : e.message, true);
      busy(start, false); paintComposer();
    }
  }

  home._ns = {
    tray,
    shelve() { at.close(); cmd.close(); openSum(false); },
    // a new prefill from Crew, Teams or Projects: the chip follows, the brief and the refs stay. One with a task (Jadikan tugas
    // from a chat, ui/js/chat.js) replaces the brief, switches to Kerja and keeps the chat for fromChat; the chip stays as picked.
    prefill(p) {
      const pj = p.projectId && projById(p.projectId);
      if (typeof p.task === 'string') {
        reset(); ta.value = p.task; fromChat = p.fromChat || null;
        setAsk(false, false);
        if (p.cwd) paintFolderSelect(cwdSel, p.cwd);
        if (pj) pickProject(pj.id, false);
        closeMenu(); pCloseMenu(); paintComposer();
        ta.dispatchEvent(new Event('input')); // the box grows to the brief, the pills are drawn
        ta.focus(); ta.setSelectionRange(0, 0); ta.scrollTop = 0;
        return;
      }
      if (p.teamId && tm(p.teamId)) { mode = 'team'; team = p.teamId; } else if (p.nakamaId && nk(p.nakamaId)) { mode = 'nakama'; pick = p.nakamaId; } else if (!p.cwd && !pj) return;
      if (p.teamId || p.nakamaId) setAsk(false, false); // Start from Crew or Teams is work
      if (p.cwd) paintFolderSelect(cwdSel, p.cwd);
      if (pj) pickProject(pj.id, false);
      closeMenu(); pCloseMenu(); paintComposer();
    },
    // the folder changed (setFolder): the chip follows a folder that belongs to another project; a folder in no project, or
    // one whose project has the same folder as the picked one, leaves it alone
    folderChanged(next) {
      const p = projectForFolder(next), cur = projById(proj);
      if (!p || p.id === proj || (cur?.cwd && projDir(cur.cwd) === projDir(p.cwd))) return;
      proj = p.id; paintProj(); hl.paint();
      if (!pmenu.hidden) pPaintMenu();
    },
    // the crew, the teams or the projects changed (SSE): repaint the chips and an open menu; a pick that is gone falls back
    sync() {
      const pk = JSON.stringify([S.projectsOff, S.projects.map((p) => [p.id, p.name, p.color, p.cwd, p.logo?.kind, p.logo?.at, (p.files || []).map((f) => f.handle).join()])]);
      if (pk !== projKey) {
        const firstP = !projKey; projKey = pk;
        if (!firstP) { if (!projById(proj)) proj = projFallback(); paintProj(); hl.paint(); if (!pmenu.hidden) { const had = pmenu.contains(document.activeElement); pPaintMenu(); if (had) pOptions().find((o) => o.tabIndex === 0)?.focus(); } } // an open menu keeps the keyboard
      }
      const key = JSON.stringify([S.nakama.map((n) => [n.id, n.name, n.icon, n.color, n.classId, n.model, n.overrides?.effort, n.focus, n.greeting, n.mods]), (S.mods || []).map((m) => [m.id, m.name, m.projectId]), S.teams.map((t) => [t.id, t.name, t.leadId, t.tag, (t.seats || []).map((x) => [x.nakamaId, x.model, x.effort])]), S.classes.map((c) => [c.id, c.name, c.model, c.effort]), S.nakama.map((n) => [resolved(n).model, resolved(n).effort]), S.gemini?.connected, S.gemini?.models]);
      if (key === crewKey) return;
      const first = !crewKey; crewKey = key; if (first) return;
      if (!nk(pick)) pick = nsCrewGroups()[0]?.[0]?.id || null;
      if (!tm(team)) team = teamGroups()[0]?.teams[0]?.id || null;
      if (mode === 'team' && !tm(team)) mode = 'nakama';
      paintComposer();
      if (!menu.hidden) paintMenu();
    },
  };
  home._ns.sync();
  paintComposer(); paintProj();
  if (typeof prefill.task === 'string') home._ns.prefill(prefill); // the home's first build came with a brief (Jadikan tugas)
}

