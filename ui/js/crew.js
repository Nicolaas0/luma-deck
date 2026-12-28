// ---- crew: nakama and classes ------------------------------------------------------------------------------------
// A Class is a kind of job (how the work is done, default tools and model). A Nakama is a named
// member of one Class with their own focus and prompt. Empty Nakama settings follow the Class.
const OVERRIDABLE = ['model', 'subagentModel', 'deepSubagentModel', 'effort', 'permissionMode', 'maxTurns', 'allowedTools'];
function resolved(n) {
  const c = S.classes.find((x) => x.id === n.classId) || {};
  const o = n.overrides || {};
  const out = {};
  for (const k of OVERRIDABLE) out[k] = o[k] !== undefined && o[k] !== '' ? o[k] : c[k];
  return out;
}
function crewStats(nakamaId) {
  const ss = S.sessions.filter((s) => s.nakamaId === nakamaId);
  const ids = new Set(ss.map((s) => s.id));
  const hand = S.reviews.filter((r) => r.type === 'review' && r.status === 'resolved' && ids.has(r.sessionId));
  const approved = hand.filter((r) => r.outcome?.decision === 'approved').length;
  return { sessions: ss.length, running: ss.filter((s) => LIVE.includes(s.status)).length, cost: ss.reduce((a, s) => a + (s.cost || 0), 0), handins: hand.length, approved };
}
// Faces (ui/nakama-icons/, tools/generate-nakama-icons.cjs): the set is in the file name, aura-*; a dropped-in file is Own.
const FACE_SETS = [{ id: 'aura', label: 'Auras', one: 'Aura' }, { id: 'own', label: 'Own', one: 'Own face' }];
const faceSet = (f) => (/^aura-/.test(f) ? 'aura' : 'own');
const faceName = (f) => { const b = String(f).replace(/\.\w+$/, '').replace(/^aura-/, '').replace(/[-_]+/g, ' '); return b.charAt(0).toUpperCase() + b.slice(1); };
// ---- the Crew page, design "Panggung" (design/aura-revamp-2026-12-22, S-801) ------------------------------------
// A row of faces on top (the dock), the picked aura as a card on the left, its settings as rows on the right. A row opens
// its own editor in place of the rows. A choice (model, effort, face, a mod) saves on the click, with Undo; text has Save.
// Classes use the same stage with their own card, rows and editors (CREW_KIND below). The column of the old list stays in the page, empty: the Explorer
// (ui/explorer.js) docks there when a mod's Tag files or folders opens it.
const crewOrder = () => nsCrewGroups().flat();
function crewList() {
  const dock = $('#crew-dock'), at = dock.scrollLeft;
  const isCls = S.crewTab === 'classes';
  dock.setAttribute('aria-label', isCls ? 'Classes' : 'Auras');
  dock.innerHTML = (isCls ? S.classes : crewOrder()).map((x) => {
    const on = S.sel.crew === x.id, run = isCls ? 0 : crewStats(x.id).running;
    const cls = isCls ? null : S.classes.find((c) => c.id === x.classId);
    const tip = isCls ? x.name : `${x.name} · ${cls?.name || 'No class'}${run ? ` · ${run} working` : ''}`;
    return `<button type="button" class="au-d${on ? ' on' : ''}" data-id="${esc(x.id)}" title="${esc(tip)}"${on ? ' aria-current="true"' : ''}>${isCls ? classIcon(x) : avatar(x.name, x.color, '', x.icon)}${run ? `<i class="au-run" role="img" aria-label="${run} working"></i>` : ''}<span>${esc(x.name)}</span></button>`;
  }).join('');
  dock.scrollLeft = at;
  $$('.au-d', dock).forEach((r) => r.onclick = async () => {
    if (S.sel.crew === r.dataset.id || !(await leaveEditor('crew'))) return;
    S.crewDirty = false; S.crewRow = ''; S.sel.crew = r.dataset.id; renderCrew();
    $(`.au-d[data-id="${CSS.escape(S.sel.crew)}"]`)?.focus({ preventScroll: true });
  });
}
function setCrewTab(tab) {
  S.crewTab = tab;
  $$('#crew-tab button').forEach((x) => x.classList.toggle('on', x.dataset.t === tab));
  segThumb($('#crew-tab'));
  $('#btn-new-crew .l').textContent = $('#btn-new-crew').title = tab === 'classes' ? 'New class' : 'New aura';
}
function renderCrew(listOnly) {
  if (S.crewDraft?.touched && !S.crewDirty) { S.crewDraft = null; S.crewRow = ''; if (S.sel.crew === 'new') S.sel.crew = null; } // a new aura whose changes were discarded on the way out
  // something is always picked: the page has no empty half
  if (S.sel.crew !== 'new') {
    const pool = S.crewTab === 'classes' ? S.classes : crewOrder();
    if (!pool.some((x) => x.id === S.sel.crew)) { S.sel.crew = pool[0]?.id || null; S.crewRow = ''; listOnly = false; }
  }
  crewList();
  if (!listOnly) { crewEditor(); $('#crew-dock .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  else auStats();
}
// claudeOnly: the subagent fields, which only a Claude session has.
function modelSelect(id, value, inherit, { claudeOnly = false } = {}) {
  const known = !value || modelKnown(value);
  const first = inherit !== undefined ? `<option value="" ${!value ? 'selected' : ''} data-sub="Follows the class">${esc(inherit)}</option>` : '';
  return `<select id="${id}">${first}${claudeOptions(value)}${claudeOnly || !S.gemini ? '' : geminiOptions(value)}${known ? '' : `<option value="${esc(value)}" selected>${esc(value)}</option>`}</select>`;
}
// A repaint of the same page (an event, the Gemini status after start) keeps the keyboard focus on the row or choice it was on.
function auHold(el, key) {
  const a = document.activeElement, same = el.contains(a) && el.dataset.key === key && ($('.au-ed', el)?.dataset.row || '') === (S.crewRow || '');
  if (!same) return () => {};
  const k = ['row', 'v', 'i', 'c', 'id'].find((x) => a.dataset[x] !== undefined);
  const sel = a.id ? `#${CSS.escape(a.id)}` : k ? `${a.classList[0] ? `.${a.classList[0]}` : a.localName}[data-${k}="${CSS.escape(a.dataset[k])}"]` : '';
  return () => { if (sel) $(sel, el)?.focus({ preventScroll: true }); };
}
function crewEditor() {
  const el = $('#crew-detail');
  if (S.view === 'crew') syncHash();
  const id = S.sel.crew;
  const n = S.nakama.find((x) => x.id === id);
  const c = S.classes.find((x) => x.id === id);
  if (id !== 'new') S.crewDraft = null;
  // an event repaints the page while a field is in use: the card follows, the field keeps its caret
  const it = n || c;
  const typing = it && el.dataset.key === it.id && $('.au-ed', el)?.dataset.row === S.crewRow && $('.au-ed', el).contains(document.activeElement) && document.activeElement.matches('input, textarea, select');
  if (typing) { $('.au-card', el).outerHTML = crewKind(it.id).card(it); wireCard(el); return; }
  S.crewDirty = !!S.crewDraft?.touched; EDITING.crew = null; // a fresh render shows what is saved
  const hold = auHold(el, it ? it.id : 'new');
  if (it) { crewStage(el, it); hold(); return; }
  if (id === 'new') {
    const colors = S.meta.colors || ['#24476b'];
    if (!S.crewDraft) {
      S.crewDraft = S.crewTab === 'classes' ? { name: '', model: 'sonnet', subagentModel: 'sonnet', deepSubagentModel: 'opus', effort: 'high', permissionMode: 'acceptEdits', maxTurns: 150, allowedTools: '', systemPrompt: '', description: '' }
        : { name: '', classId: S.newClassId || S.classes.find((x) => x.id === 'implementer')?.id || S.classes[0]?.id, focus: '', color: colors[S.nakama.length % colors.length], icon: (S.meta.icons || []).find((f) => !S.nakama.some((x) => x.icon === f)) || '', systemPrompt: '', tone: '', greeting: '', overrides: {} };
      S.crewRow = 'name';
    }
    crewStage(el, S.crewDraft); hold(); return;
  }
  el.dataset.key = '';
  el.innerHTML = S.crewTab === 'classes'
    ? `<div class="detail-fill"><div class="empty">${ico('layers')}<div class="t-title">No class yet</div><p>A class is a kind of job: how the work is done, which tools and model it starts with. Every aura in it starts from these settings.</p></div></div>`
    : `<div class="detail-fill"><div class="empty">${ico('users')}<div class="t-title">No aura yet</div><p>Each aura has a name, a class and a focus. Sessions are run by an aura, and the orchestrator picks them by focus.</p></div></div>`;
}

const auClass = (n) => S.classes.find((c) => c.id === n.classId) || {};
const auOwn = (n, k) => n.overrides?.[k] !== undefined && n.overrides[k] !== '';
const EFFORT_WORD = { xhigh: 'X-high' };
const effortWord = (e) => (e ? EFFORT_WORD[e] || e.charAt(0).toUpperCase() + e.slice(1) : 'Model default');
const modelWord = (id) => (!id ? 'Model default' : providerOf(id) === 'gemini' ? geminiLabel(id) : claudeLabel(S.meta.models.find((m) => m.id === id) || { id, label: '' }));
const auWords = (t) => { const k = String(t || '').trim().split(/\s+/).filter(Boolean).length; return k ? `${k} word${k === 1 ? '' : 's'}` : ''; };
const AU_MORE = [['permissionMode', 'Permission mode'], ['subagentModel', 'Worker subagent'], ['deepSubagentModel', 'Thinker subagent'], ['maxTurns', 'Max turns'], ['allowedTools', 'Pre-approved tools']];

// ---- the card: the aura's face as a picture, who it is, its numbers
function auArt(n) {
  if (!n.icon) return `<span class="au-art ini" style="--av:${esc(n.color || 'var(--st-draft)')}" aria-hidden="true">${esc(initials(n.name || '?'))}</span>`;
  return `<span class="au-art${faceSet(n.icon) === 'aura' ? ' crop' : ''}" aria-hidden="true"><img src="${iconUrl(n.icon)}" alt=""></span>`; // an aura file is a tile with a rim: cropped inside it, it fills any shape
}
const auNew = (t) => `<p class="au-new">${t}</p>`;
const auNumbers = (st) => `<dl class="au-nums"><div><dt>session${st.sessions === 1 ? '' : 's'}</dt><dd>${st.sessions}</dd></div><div title="${st.approved} of ${st.handins} hand-ins approved"><dt>approved</dt><dd>${st.handins ? `${Math.round((st.approved / st.handins) * 100)}%` : '–'}</dd></div><div><dt>spent</dt><dd>${money(st.cost)}</dd></div></dl>`;
const auNow = (st) => (st?.running ? `<i></i>${st.running} working` : '');
function auCard(n) {
  const c = auClass(n), st = n.id ? crewStats(n.id) : null;
  return `<section class="au-card" aria-label="${esc(n.name || 'New aura')}">
    <div class="au-pic">${auArt(n)}<button type="button" class="au-face" data-row="face">${ico('image')}Change face</button></div>
    <div class="au-in">
      <button type="button" class="au-id" data-row="name" title="Edit the name and class"><h2>${esc(n.name || 'New aura')}${ico('filepen')}</h2><span class="au-cls">${classIcon(c, 'xs')}${esc(c.name || 'No class')}<span class="au-now">${auNow(st)}</span></span></button>
      <p class="au-fo">${esc(n.focus || 'General')}</p>
      <div class="au-st">${st ? auNumbers(st) : auNew('Give it a name and a focus, then create it. Everything else follows the class until you change it.')}</div>
    </div></section>`;
}
// A class: the faces of its auras as the picture (a click opens that aura), its sign on top.
const clsMembers = (c) => (c.id ? S.nakama.filter((n) => n.classId === c.id) : []);
function clsStats(c) {
  const out = { sessions: 0, running: 0, cost: 0, handins: 0, approved: 0 };
  for (const n of clsMembers(c)) { const st = crewStats(n.id); for (const k in out) out[k] += st[k]; }
  return out;
}
function clsCard(c) {
  const list = clsMembers(c), shown = list.slice(0, 12), cols = shown.length < 2 ? 1 : shown.length < 7 ? 2 : 3, rows = [];
  for (let end = shown.length; end > 0; end -= cols) rows.unshift(shown.slice(Math.max(0, end - cols), end)); // a short row goes on top
  const st = c.id ? clsStats(c) : null;
  return `<section class="au-card" aria-label="${esc(c.name || 'New class')}">
    <div class="au-pic au-mos">${rows.map((r) => `<div>${r.map((n) => `<button type="button" tabindex="-1" data-id="${esc(n.id)}" aria-label="Open ${esc(n.name)}">${auArt(n)}<span>${esc(n.name)}</span></button>`).join('')}</div>`).join('')}${classIcon(c, 'au-sign')}</div>
    <div class="au-in">
      <button type="button" class="au-id" data-row="name" title="Edit the name"><h2>${esc(c.name || 'New class')}${ico('filepen')}</h2><span class="au-cls">${c.builtin ? 'Built-in class' : 'Your class'}${c.id ? ` · ${list.length} aura${list.length === 1 ? '' : 's'}` : ''}<span class="au-now">${auNow(st)}</span></span></button>
      <p class="au-fo">${esc(c.description || 'A kind of job. Its auras start from these settings.')}</p>
      <div class="au-st">${st ? auNumbers(st) : auNew('Give it a name and a prompt, then create it. The rest starts from the usual settings.')}</div>
    </div></section>`;
}
function auStats() { // sessions move while the page is open: only the numbers follow
  const host = $('#crew-detail .au-st'), id = S.sel.crew, K = crewKind(id), n = K.list().find((x) => x.id === id);
  if (!n || !host) return;
  const st = K.stats(n);
  host.innerHTML = auNumbers(st); $('#crew-detail .au-now').innerHTML = auNow(st);
}
function wireCard(el) {
  $$('.au-card [data-row]', el).forEach((b) => b.onclick = () => auOpen(b.dataset.row));
  $$('.au-mos [data-id]', el).forEach((b) => b.onclick = () => clsOpenAura(b.dataset.id));
}
async function clsOpenAura(id) { if (!(await auLeaveRow())) return; S.crewDirty = false; S.crewDraft = null; S.crewRow = ''; S.sel.crew = id; setCrewTab('nakama'); renderCrew(); }

// ---- the rows
function auRows(n) {
  const r = resolved(n), mods = (n.mods || []).filter((s) => s.on && modById(s.modId)).map((s) => modById(s.modId).name);
  const from = (k) => (auOwn(n, k) ? '' : '<small>from class</small>');
  const own = AU_MORE.filter(([k]) => auOwn(n, k)).map(([, l]) => l);
  const none = (t) => `<em>${esc(t)}</em>`;
  return [
    ['focus', 'filepen', 'Focus', n.focus ? esc(n.focus) : none('General')],
    ['prompt', 'note', 'Prompt', auWords(n.systemPrompt) || none('Only the class prompt')],
    ['mods', 'package', 'Mods', mods.length ? esc(mods.join(', ')) : none('None')],
    ['voice', 'message', 'Voice', n.tone ? esc(n.tone) : none('Not set')],
    ['greeting', 'user', 'Greeting', n.greeting ? esc(n.greeting) : none(nsLine(n))],
    ['model', 'bot', 'Model', esc(modelWord(r.model)) + from('model')],
    ['effort', 'brain', 'Effort', esc(effortWord(r.effort)) + from('effort')],
    ['more', 'sliders', 'More', own.length ? `${esc(own.join(', '))}<small>own setting${own.length === 1 ? '' : 's'}</small>` : 'Permissions, subagents, turns, tools<small>from class</small>'],
  ];
}
function clsRows(c) {
  const none = (t) => `<em>${esc(t)}</em>`, list = clsMembers(c), tools = String(c.allowedTools || '').split(',').filter((t) => t.trim()).length;
  return [
    ['about', 'filepen', 'About', c.description ? esc(c.description) : none('Not set')],
    ['prompt', 'note', 'Prompt', auWords(c.systemPrompt) || none('Not set')],
    c.id && ['auras', 'users', 'Auras', list.length ? esc(list.map((n) => n.name).join(', ')) : none('None yet')],
    ['model', 'bot', 'Model', esc(modelWord(c.model))],
    ['effort', 'brain', 'Effort', esc(effortWord(c.effort))],
    ['permission', 'lock', 'Permission', esc(c.permissionMode)],
    ['agents', 'branch', 'Subagents', esc(`${modelWord(c.subagentModel || 'sonnet')}, ${modelWord(c.deepSubagentModel || 'opus')}`)],
    ['more', 'sliders', 'More', `${esc(c.maxTurns || 150)} turns, ${tools ? `${tools} pre-approved tool${tools === 1 ? '' : 's'}` : 'no pre-approved tools'}`],
  ].filter(Boolean);
}
const CLS_TITLE = { name: 'Name', about: 'About', prompt: 'Class prompt', auras: 'Auras in this class', model: 'Model', effort: 'Effort', permission: 'Permission mode', agents: 'Subagents', more: 'Turns and tools' };
const AU_TITLE = { face: 'Face', name: 'Name and class', focus: 'Focus', prompt: 'Prompt', mods: 'Mods', voice: 'Voice', greeting: 'Greeting', model: 'Model', effort: 'Effort', more: 'More settings' };
async function auOpen(row) {
  if (S.crewRow === row) return;
  if (!(await auLeaveRow())) return;
  S.crewRow = row; crewEditor();
}
// Leaving an open text: a new aura keeps it in the draft, a saved one asks when something changed.
async function auLeaveRow() {
  if (S.crewDraft) { EDITING.crew?.keep?.(); return true; }
  if (!(await leaveEditor('crew'))) return false;
  S.crewDirty = false; return true;
}
async function auBack() {
  const was = S.crewRow;
  if (!(await auLeaveRow())) return;
  auClose(was);
}
function auClose(was) {
  S.crewRow = ''; if (was === 'mods') MOD_OPEN = null;
  crewEditor();
  ($(`#crew-detail .au-row[data-row="${was}"]`) || $(`#crew-detail [data-row="${was}"]`))?.focus({ preventScroll: true });
}
// Every change goes through here. A saved aura is sent whole (the server keeps its mods and MCP list); a new one waits in the draft.
const auBody = (n) => ({ name: n.name, classId: n.classId, focus: n.focus || '', color: n.color, icon: n.icon || '', systemPrompt: n.systemPrompt || '', tone: n.tone || '', greeting: n.greeting || '', overrides: n.overrides || {} });
const clsBody = (c) => ({ name: c.name, description: c.description || '', model: c.model, subagentModel: c.subagentModel || 'sonnet', deepSubagentModel: c.deepSubagentModel || 'opus', effort: c.effort || '', permissionMode: c.permissionMode, maxTurns: c.maxTurns || 150, allowedTools: c.allowedTools || '', systemPrompt: c.systemPrompt || '' });
// Saves go one after the other: a patch given as a function is worked out on the aura as the save before it left it.
let auLast = Promise.resolve();
const auSave = (id, patch, msg, opts) => { const run = () => auPut(id, patch, msg, opts); return (auLast = auLast.then(run, run)); };
async function auPut(id, patch, msg, { undo = true } = {}) {
  if (!id) {
    if (!S.crewDraft) return false;
    if (typeof patch === 'function') patch = patch(S.crewDraft);
    Object.assign(S.crewDraft, patch, { touched: true }); setDirty('crew'); crewList(); return true;
  }
  const K = crewKind(id), n = K.list().find((x) => x.id === id); if (!n) return false;
  if (typeof patch === 'function') patch = patch(n);
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, K.body(n)[k]]));
  const back = (x) => { // Undo puts back only what this save changed, also when more was saved since
    if (!patch.overrides) return before;
    const o = { ...(x.overrides || {}) };
    for (const k of new Set([...Object.keys(before.overrides), ...Object.keys(patch.overrides)])) if (before.overrides[k] !== patch.overrides[k]) { if (before.overrides[k] === undefined) delete o[k]; else o[k] = before.overrides[k]; }
    return { ...before, overrides: o };
  };
  try {
    const saved = await api('PUT', `${K.url}/${id}`, K.body({ ...n, ...patch }));
    upsert(K.list(), saved);
    toast(msg || `${saved.name} saved`, false, undo ? { label: 'Undo', run: async () => { if (await auSave(id, back, 'Change undone', { undo: false }) && S.view === 'crew') renderCrew(S.crewDirty); } } : null);
    return true;
  } catch (e) { toast(e.message, true); return false; }
}
const auOverride = (k, v) => (n) => { const o = { ...(n.overrides || {}) }; if (v === '' || v === undefined) delete o[k]; else o[k] = v; return { overrides: o }; };

// ---- the editors. text: a box with Save; pick: saves on the click
const auText = (id, label, field, hint) => `<label class="au-sr" for="${id}">${esc(label)}</label>${field}${hint ? `<p class="au-hint">${hint}</p>` : ''}`;
const auField = (id, l, field, hint = '') => `<div class="au-f"><label for="${id}">${l}</label>${field}${hint ? `<p class="au-hint">${hint}</p>` : ''}</div>`;
// cur: the picked model or ''; lead: a wide choice above the cards; reset: the word for "none of these" in the list
function auModelBox(id, cur, lead = '', reset = 'Pick one…') {
  const list = S.meta.models.filter((m) => !m.id.startsWith('claude-')), other = cur && !list.some((m) => m.id === cur);
  return `<div class="au-opts" role="radiogroup" aria-label="Model">${lead}${list.map((m) => { const p = priceOf(m.id), on = cur === m.id; return `<button type="button" class="au-opt${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-v="${esc(m.id)}"><b>${esc(claudeLabel(m))}</b><small>$${p.in} in · $${p.out} out</small></button>`; }).join('')}</div>
    <div class="au-f"><label for="${id}">Another model or a fixed version</label>${modelSelect(id, other ? cur : '', other ? reset : 'Pick one…').replace(' data-sub="Follows the class"', '')}</div>`;
}
function auEffortBox(cur, lead) {
  const list = (S.meta.efforts || []).filter(Boolean), at = list.indexOf(cur);
  return `<div class="au-opts">${lead}</div>
    <div class="au-effort" role="radiogroup" aria-label="Effort" style="--n:${list.length}">${list.map((e, i) => `<button type="button" role="radio" aria-checked="${i === at}" class="${i <= at ? 'f' : ''}" data-v="${e}">${esc(effortWord(e))}</button>`).join('')}</div>
    <p class="au-hint">How long it thinks before it acts. Higher is slower and uses more tokens.</p>`;
}
const PERM_SAYS = { acceptEdits: 'Changes files in the work folder without asking. The rest lands in your inbox.', default: 'Asks before file changes and commands that are not pre-approved.', plan: 'Read only.', bypassPermissions: 'Never asks.' };
function clsEditor(c) {
  switch (S.crewRow) {
    case 'name': return `<div class="au-f"><label for="rl-name">Name</label><input type="text" id="rl-name" value="${esc(c.name)}" maxlength="60" required placeholder="e.g. Tester" autocomplete="off"></div>`;
    case 'about': return auText('rl-desc', 'About', `<textarea id="rl-desc" class="grow" placeholder="e.g. Reviews a change for correctness and runs the checks.">${esc(c.description || '')}</textarea>`, 'What this class does, in a line or two. Shown when you pick who runs a session, and to the orchestrator.');
    case 'prompt': return auText('rl-prompt', 'Class prompt', `<textarea id="rl-prompt" class="grow" placeholder="How this kind of work is done.">${esc(c.systemPrompt || '')}</textarea>`, 'How this kind of work is done. Every aura in the class gets it before their own prompt.');
    case 'auras': { const list = clsMembers(c); return list.length ? `<div class="au-mems">${list.map((n) => `<button type="button" class="mem" data-id="${esc(n.id)}">${avatar(n.name, n.color, '', n.icon)}<span class="mn">${esc(n.name)}</span><span class="mf">${esc(n.focus || 'General')}</span>${ico('chevron')}</button>`).join('')}</div>` : '<p class="au-hint top">No aura in this class yet. Go back and pick Add aura.</p>'; }
    case 'model': return auModelBox('rl-model', c.model);
    case 'effort': return auEffortBox(c.effort || '', `<button type="button" class="au-opt wide${c.effort ? '' : ' on'}" aria-pressed="${!c.effort}" data-v=""><b>Model default</b></button>`);
    case 'permission': return `<div class="au-opts one" role="radiogroup" aria-label="Permission mode">${S.meta.permissionModes.map((p) => `<button type="button" class="au-opt${p === c.permissionMode ? ' on' : ''}" role="radio" aria-checked="${p === c.permissionMode}" data-v="${p}"><b>${p}</b><small>${PERM_SAYS[p] || ''}</small></button>`).join('')}</div><p class="au-hint">On Antigravity, plan refuses file changes and shell commands.</p>`;
    case 'agents': return auField('rl-subagentModel', 'Worker, for searching, reading and well described pieces', modelSelect('rl-subagentModel', c.subagentModel || 'sonnet', undefined, { claudeOnly: true })) + auField('rl-deepSubagentModel', 'Thinker, for work that needs much thought', modelSelect('rl-deepSubagentModel', c.deepSubagentModel || 'opus', undefined, { claudeOnly: true }), 'Helpers a session can start on its own. There are none on Antigravity.');
    case 'more': return auField('rl-maxTurns', 'Max turns', `<input type="number" id="rl-maxTurns" min="1" value="${esc(c.maxTurns || 150)}" placeholder="150">`) + auField('rl-allowedTools', 'Pre-approved tools', `<textarea id="rl-allowedTools" rows="4" spellcheck="false" placeholder="Read,Grep,Bash(npm test*)">${esc(c.allowedTools || '')}</textarea>`, 'These run without asking. Put a comma between them. Not used on Antigravity.');
    default: return '';
  }
}
function auEditor(n) {
  const c = auClass(n), who = n.name || 'this aura', r = resolved(n);
  const follow = (k, value) => `<button type="button" class="au-opt wide${auOwn(n, k) ? '' : ' on'}" role="radio" aria-checked="${!auOwn(n, k)}" data-v=""><b>Follow the class</b><small>${esc(value)}</small></button>`;
  switch (S.crewRow) {
    case 'focus': return auText('nk-focus', 'Focus', `<textarea id="nk-focus" class="grow" placeholder="e.g. design: UI, UX, type, colour and design systems">${esc(n.focus || '')}</textarea>`, 'What it is for, in a line or two. The orchestrator reads this to decide who gets a task.');
    case 'prompt': return `<details class="fold inset"><summary>${ico('chevron')}<span>What every ${esc(c.name || 'aura')} gets first</span><span class="hint">class prompt, read only</span></summary><div class="body">${md(c.systemPrompt || '_No class prompt._')}</div></details>${auText('nk-prompt', 'Prompt', `<textarea id="nk-prompt" class="grow" placeholder="Who this aura is and what they pay most attention to. For example: Your field is design. Start from the product's own CSS and components, then bring outside references.">${esc(n.systemPrompt || '')}</textarea>`)}`;
    case 'voice': return auText('nk-tone', 'Voice', `<textarea id="nk-tone" class="grow" maxlength="800" placeholder="e.g. Blunt and fair. Severity first, no cushioning. Status: 'Reading the diff, 6 files.'">${esc(n.tone || '')}</textarea>`, 'Style only, in status lines, chat and hand-ins. Every voice stays short, and bad news comes first.');
    case 'greeting': return auText('nk-greet', 'Greeting', `<input type="text" id="nk-greet" maxlength="80" value="${esc(n.greeting || '')}" placeholder="${esc(nsLine({ ...n, greeting: '' }))}">`, `The line ${esc(who)} says when you pick it for a new session. Left empty, it says the grey line. Not sent to the model.`);
    case 'name': return `<div class="au-f"><label for="nk-name">Name</label><input type="text" id="nk-name" value="${esc(n.name)}" maxlength="40" required placeholder="e.g. Vega" autocomplete="off"></div>
      <div class="au-f"><span class="au-l" id="au-cls-l">Class</span><div class="au-classes" role="radiogroup" aria-labelledby="au-cls-l">${S.classes.map((x) => `<label class="opt au-opt"><input type="radio" name="nk-class" value="${esc(x.id)}" ${x.id === n.classId ? 'checked' : ''}>${classIcon(x)}<span><b>${esc(x.name)}</b><small>${esc(x.description || '')}</small></span></label>`).join('')}</div></div>`;
    case 'face': {
      const faces = S.meta.icons || [];
      const set = (s) => { const list = faces.filter((f) => faceSet(f) === s.id); return list.length ? `${s.id === 'own' ? '<span class="au-l">Own</span>' : ''}<div class="au-faces">${list.map((f) => { const used = S.nakama.find((x) => x.icon === f && x.id !== n.id); return `<button type="button" role="radio" aria-checked="${f === n.icon}" data-i="${esc(f)}" title="${esc(faceName(f))}${used ? ' · worn by ' + esc(used.name) : ''}">${avatar('', '', '', f)}<b>${esc(faceName(f))}</b><small>${used ? esc(used.name) : f === n.icon ? 'Picked' : ''}</small></button>`; }).join('')}${s.id === 'aura' ? `<button type="button" role="radio" aria-checked="${!n.icon}" data-i="" title="Initials on the colour">${avatar(n.name || '?', n.color)}<b>Initials</b><small>${n.icon ? '' : 'Picked'}</small></button>` : ''}</div>` : ''; };
      return `<div role="radiogroup" aria-label="Face">${FACE_SETS.map(set).join('')}</div>
        <div class="au-f"><span class="au-l" id="au-col-l">Colour for the initials and small marks</span><div class="swatches" role="radiogroup" aria-labelledby="au-col-l">${(S.meta.colors || []).map((col) => `<button type="button" class="sw" role="radio" aria-checked="${col === n.color}" aria-label="${col}" data-c="${col}" style="--av:${col}"></button>`).join('')}</div></div>
        <p class="au-hint">Your own picture: drop an SVG or PNG into luma-deck/ui/nakama-icons/ and reload.</p>`;
    }
    case 'model': return auModelBox('nk-model', auOwn(n, 'model') ? r.model : '', follow('model', modelWord(c.model)), 'Follow the class');
    case 'effort': return auEffortBox(r.effort, follow('effort', effortWord(c.effort)).replace('role="radio" aria-checked', 'aria-pressed'));
    case 'more': {
      const inh = (v) => `From class · ${v || 'model default'}`, cur = (k) => (auOwn(n, k) ? n.overrides[k] : '');
      const f = (k, l, field, hint) => auField(`nk-${k}`, l, field, hint);
      return `<p class="au-hint top">Left on "From class", a setting follows the class, also when the class changes later.</p>`
        + f('permissionMode', 'Permission mode', `<select id="nk-permissionMode"><option value="">${esc(inh(c.permissionMode))}</option>${S.meta.permissionModes.map((p) => `<option value="${p}" ${p === cur('permissionMode') ? 'selected' : ''}>${p}</option>`).join('')}</select>`)
        + `<div class="au-two">${f('subagentModel', 'Worker subagent', modelSelect('nk-subagentModel', cur('subagentModel'), inh(c.subagentModel), { claudeOnly: true }))}${f('deepSubagentModel', 'Thinker subagent', modelSelect('nk-deepSubagentModel', cur('deepSubagentModel'), inh(c.deepSubagentModel || 'opus'), { claudeOnly: true }))}</div>`
        + f('maxTurns', 'Max turns', `<input type="number" id="nk-maxTurns" min="1" value="${esc(cur('maxTurns'))}" placeholder="${esc(inh(c.maxTurns || 150))}">`)
        + f('allowedTools', 'Pre-approved tools', `<input type="text" id="nk-allowedTools" value="${esc(cur('allowedTools'))}" placeholder="${esc(inh(c.allowedTools || 'none'))}">`, 'Replaces the class list when filled.');
    }
    case 'mods': return modsBox(n);
    default: return '';
  }
}
const AU_TEXT = { focus: () => ({ focus: $('#nk-focus').value.replace(/\s*\n\s*/g, ' ') }), prompt: () => ({ systemPrompt: $('#nk-prompt').value }), voice: () => ({ tone: $('#nk-tone').value }), greeting: () => ({ greeting: $('#nk-greet').value }), name: () => ({ name: $('#nk-name').value.trim(), classId: $('input[name="nk-class"]:checked')?.value || '' }) };
const AU_SUB = { prompt: (n) => auWords(n.systemPrompt), mods: () => 'Saves as you go', model: () => 'Saves on the click', effort: () => 'Saves on the click', face: () => 'Saves on the click', more: () => 'Saves as you go' };

const CLS_TEXT = { name: () => ({ name: $('#rl-name').value.trim() }), about: () => ({ description: $('#rl-desc').value.replace(/\s*\n\s*/g, ' ') }), prompt: () => ({ systemPrompt: $('#rl-prompt').value }) };
const CLS_SUB = { prompt: (c) => auWords(c.systemPrompt), model: AU_SUB.model, effort: AU_SUB.effort, permission: AU_SUB.model, agents: AU_SUB.more, more: AU_SUB.more };

// What the one stage needs to know about each kind. cur/set: the value of a click-to-save setting and the patch that changes it.
const CREW_KIND = {
  aura: { noun: 'aura', p: 'nk-', url: '/api/nakama', list: () => S.nakama, body: auBody, stats: (n) => crewStats(n.id), card: auCard, rows: auRows, title: AU_TITLE, sub: AU_SUB, text: AU_TEXT, editor: auEditor,
    cur: (n, k) => (auOwn(n, k) ? n.overrides[k] : ''), set: (k, v) => auOverride(k, v), empty: 'follows the class', gone: 'Sessions they ran stay in the list.' },
  class: { noun: 'class', p: 'rl-', url: '/api/classes', list: () => S.classes, body: clsBody, stats: clsStats, card: clsCard, rows: clsRows, title: CLS_TITLE, sub: CLS_SUB, text: CLS_TEXT, editor: clsEditor,
    cur: (c, k) => c[k] || '', set: (k, v) => ({ [k]: k === 'maxTurns' ? v || 150 : v }), empty: 'is the model default', gone: 'This cannot be undone. A class that still has auras in it cannot be deleted.' },
};
const crewKind = (id) => CREW_KIND[S.classes.some((c) => c.id === id) || (id === 'new' && S.crewTab === 'classes') ? 'class' : 'aura'];

function crewStage(el, n) {
  const K = crewKind(n.id || 'new'), p = K.p, isCls = K === CREW_KIND.class;
  if (S.crewRow && !K.title[S.crewRow]) S.crewRow = '';
  const fresh1 = el.dataset.key !== (n.id || 'new'), row = S.crewRow, isText = !!K.text[row], sub = n.id ? K.sub[row]?.(n) : '';
  el.dataset.key = n.id || 'new';
  el.innerHTML = `<div class="au-page"><div class="au-stage${fresh1 ? ' enter' : ''}">${K.card(n)}
    <section class="au-side">${row ? `<form class="au-ed${isText ? ' au-text' : ''}" data-row="${row}" novalidate>
        <header><button type="button" class="btn icon quiet" id="au-back" title="Back (Esc)" aria-label="Back">${ico('back')}</button><h3>${K.title[row]}</h3>${sub ? `<span>${esc(sub)}</span>` : ''}</header>
        <div class="au-body">${K.editor(n)}</div>
        ${isText ? `<footer><span>Ctrl+Enter ${n.id ? 'saves' : 'keeps it'}</span><button type="button" class="btn quiet" id="au-cancel">Cancel</button><button type="submit" class="btn primary" id="au-save"${n.id ? ' disabled' : ''}>${n.id ? 'Save' : 'Done'}</button></footer>` : ''}</form>`
      : `<div class="au-rows">${K.rows(n).map(([k, i, l, v]) => `<button type="button" class="au-row" data-row="${k}">${ico(i)}<b>${l}</b><span class="v">${v}</span>${ico('chevron')}</button>`).join('')}</div>
        <div class="au-cta">${n.id
          ? `${isCls ? `<button type="button" class="btn primary" id="rl-add">${ico('plus')}Add aura</button>` : `<button type="button" class="btn primary" id="nk-start">${ico('play')}Start session</button>`}<button type="button" class="btn icon quiet del" id="${p}delete" title="Delete ${K.noun}" aria-label="Delete ${K.noun}">${ico('trash')}</button>`
          : `<button type="button" class="btn primary" id="${p}create"${n.name ? '' : ' disabled'}>${ico('check')}Create ${K.noun}</button><button type="button" class="btn" id="${p}discard">Discard</button>`}</div>`}</section>
    </div></div>`;
  wireCard(el);
  $$('.au-row', el).forEach((b) => b.onclick = () => auOpen(b.dataset.row));

  // a new one: nothing is on the server until Create
  const needs = `${isCls ? 'A class' : 'An aura'} needs a name.`;
  const keep = () => { if (isText && $('.au-text', el)) { const v = K.text[row](), was = K.body(n); if (Object.keys(v).some((k) => v[k] !== was[k])) Object.assign(n, v, { touched: true }); } };
  const create = async (btn) => {
    keep();
    if (!n.name) { toast(needs, true); S.crewRow = 'name'; crewEditor(); return false; }
    busy(btn, true);
    try {
      const saved = await api('POST', K.url, K.body(n));
      S.crewDraft = null; S.crewDirty = false; S.newClassId = null; S.crewRow = ''; upsert(K.list(), saved); S.sel.crew = saved.id; renderCrew(); toast(`${saved.name} created`);
      return true;
    } catch (e) { toast(e.message, true); busy(btn, false); return false; }
  };
  if (!n.id) {
    EDITING.crew = { noun: K.noun, name: '', save: () => create(null), keep };
    $(`#${p}create`, el) && ($(`#${p}create`, el).onclick = (ev) => create(ev.currentTarget));
    $(`#${p}discard`, el) && ($(`#${p}discard`, el).onclick = () => { S.crewDraft = null; S.crewDirty = false; S.newClassId = null; S.crewRow = ''; S.sel.crew = null; renderCrew(); });
  }
  $(`#${p}delete`, el) && ($(`#${p}delete`, el).onclick = async () => { if (await confirmDelete(isCls ? `Delete the class ${n.name}?` : `Delete ${n.name}?`, K.gone)) api('DELETE', `${K.url}/${n.id}`).then(() => { const list = K.list(), at = list.findIndex((x) => x.id === n.id); if (at >= 0) list.splice(at, 1); S.crewDirty = false; S.sel.crew = null; renderCrew(); }).catch((e) => toast(e.message, true)); });
  $('#nk-start', el) && ($('#nk-start', el).onclick = () => newSession({ nakamaId: n.id }));
  $('#rl-add', el) && ($('#rl-add', el).onclick = () => { S.crewDirty = false; S.crewRow = ''; S.newClassId = n.id; S.crewDraft = null; S.sel.crew = 'new'; setCrewTab('nakama'); renderCrew(); });
  if (!row) return;

  // ---- the open editor
  const form = $('.au-ed', el), btn = $('#au-save', el);
  form.onkeydown = (ev) => {
    if (ev.key === 'Escape' && !ev.defaultPrevented && !(row === 'mods' && ev.target.matches('input, textarea'))) { ev.preventDefault(); auBack(); } // a mod's note is not saved until Add
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && isText) { ev.preventDefault(); form.requestSubmit(); }
  };
  form.onsubmit = (ev) => ev.preventDefault();
  $('#au-back', el).onclick = auBack;
  const pick = async (patch, msg) => { if (await auSave(n.id, patch, msg)) { crewList(); if (S.view !== 'crew' || S.crewRow !== row || (S.sel.crew || '') !== (n.id || 'new')) return; document.activeElement?.blur?.(); crewEditor(); } }; // the editor stays open on the new choice, unless you moved on
  if (isText) {
    const same = () => { const v = K.text[row](), was = K.body(n); return Object.keys(v).every((k) => v[k] === was[k]); };
    const save = async () => {
      const v = K.text[row]();
      if (row === 'name' && !v.name) { $(`#${p}name`).focus(); toast(needs, true); return false; }
      if (same()) { S.crewDirty = !!S.crewDraft?.touched; auClose(row); return true; }
      busy(btn, true);
      if (!(await auSave(n.id, v))) { busy(btn, false); return false; }
      if (n.id) S.crewDirty = false;
      crewList(); auClose(row); return true;
    };
    form.oninput = () => { if (!n.id) { n.touched = true; setDirty('crew'); return; } const s = same(); btn.disabled = s; setDirty('crew', !s); if (row === 'prompt') $('header > span', form).textContent = auWords($(`#${p}prompt`).value); };
    form.onsubmit = (ev) => { ev.preventDefault(); save(); };
    $('#au-cancel', el).onclick = () => { S.crewDirty = !!S.crewDraft?.touched; auClose(row); };
    if (n.id) EDITING.crew = { noun: K.noun, name: n.name, save };
    const first = $('.au-body :is(textarea, input[type="text"])', el); first.focus({ preventScroll: true });
    if (first.tagName === 'TEXTAREA') { first.setSelectionRange(0, 0); first.scrollTop = 0; } else first.select();
    return;
  }
  const again = (sel) => $(sel, $('#crew-detail'))?.focus({ preventScroll: true });
  $$('.mem', form).forEach((b) => b.onclick = () => clsOpenAura(b.dataset.id));
  if (row === 'mods') wireMods(el, n.id);
  if (row === 'face') {
    $$('[data-i]', form).forEach((b) => b.onclick = async () => { if (b.dataset.i === (n.icon || '')) return; await pick({ icon: b.dataset.i }, 'Face changed'); again(`[data-i="${CSS.escape(b.dataset.i)}"]`); });
    $$('[data-c]', form).forEach((b) => b.onclick = async () => { if (b.dataset.c === n.color) return; await pick({ color: b.dataset.c }, 'Colour changed'); again(`[data-c="${CSS.escape(b.dataset.c)}"]`); });
  }
  if (row === 'model' || row === 'effort' || row === 'permission') {
    const word = { model: modelWord, effort: effortWord, permission: (v) => v }[row], key = row === 'permission' ? 'permissionMode' : row;
    const set = async (v) => { if (v === K.cur(n, key) || (isCls && row === 'model' && !v)) return; await pick(K.set(key, v), `${K.title[row]} ${v ? `is now ${word(v)}` : K.empty}`); }; // a class always has a model
    $$('[data-v]', form).forEach((b) => b.onclick = async () => { await set(b.dataset.v); again(`[data-v="${CSS.escape(b.dataset.v)}"]`); });
    if (row === 'model') $(`#${p}model`).onchange = (ev) => set(ev.target.value);
  }
  if (row === 'more' || row === 'agents') $$(`[id^="${p}"]`, form).forEach((f) => f.onchange = async () => {
    const k = f.id.slice(p.length), label = AU_MORE.find(([x]) => x === k)[1];
    if (!f.checkValidity()) { toast('Max turns needs a number above 0.', true); return; }
    const v = f.value.trim().replace(/\s*,?\s*\n\s*/g, ','); // one line on the server, also when it was typed as a list
    if (isCls && k === 'maxTurns' && !v) f.value = 150;
    await auSave(n.id, K.set(k, k === 'maxTurns' && v ? Number(v) : v), v || isCls ? `${label} saved` : `${label} follows the class`);
  });
  if (!el.contains(document.activeElement)) $('#au-back', el).focus({ preventScroll: true });
}
