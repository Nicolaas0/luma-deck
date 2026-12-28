// ---- first-run setup, step 4: the project folder, the team, and the finish (the shell is ui/js/onboarding.js) --------
// The presets and their prices are the server's (S.meta). The cost is the one Teams and the home show (costShape and
// costText in ui/js/teams.js), over the seats finish would save: the share of the same seats all on Fable.
const OB_SETUP_TEAM = 'tm-setup'; // server/classes.js SETUP_TEAM_ID
const OB_TEAM_WORDS = {
  full: { claude: 'For the hardest work. Fable leads, Opus does the rest.', gemini: 'For the hardest work. Every seat on the strongest model.', quota: 'Most' },
  balanced: { claude: 'For everyday work. Opus leads, Sonnet builds and checks.', gemini: 'For everyday work. The strongest leads, the middle works.', quota: 'More' },
  low: { claude: 'For longer runs. Opus leads, Sonnet builds, Haiku reads and checks.', gemini: 'For longer runs. The strongest leads, the light one reads and checks.', quota: 'Less' },
  shoestring: { claude: 'For small jobs. Sonnet leads, Haiku does the rest.', gemini: 'For small jobs. The middle leads, the light one does the rest.', quota: 'Least' },
};

const obQuota = () => !obClaudeOn() && obGeminiOn();

// Who would sit in the team, the lead first: as server/classes.js planPreset picks them.
function obLineup() {
  const starters = S.nakama.filter((n) => n.starter), crew = starters.length ? starters : S.nakama;
  const usual = crew.find((n) => n.id === 'nk-orchestrator') || crew.find((n) => n.classId === 'orchestrator') || crew[0];
  const old = OB.d.rerun && S.teams.find((t) => t.id === OB_SETUP_TEAM);
  const kept = old ? teamSeats(old) : [];
  const members = kept.length ? kept.map(({ n }) => n) : crew;
  const lead = kept.find((x) => x.lead)?.n || (members.includes(usual) ? usual : members[0]); // a kept team's lead may be gone
  return members.map((n) => ({ n, lead: n === lead })).sort((a, b) => b.lead - a.lead);
}
// The team finish would save from a preset, as far as its cost goes.
function obTeamOf(preset) {
  const seats = obLineup();
  return {
    leadId: seats.find((x) => x.lead)?.n.id,
    seats: seats.map(({ n, lead }) => ({ nakamaId: n.id, model: { ...(lead ? preset.lead : preset.member), ...((!lead && preset.byClass?.[n.classId]) || {}) }.model })),
  };
}
// What the live deck shows of this step: a picked folder and team, or on a re-run the ones that stay.
function obProjectFilled(d) {
  const preset = S.meta.presets?.find((p) => p.id === d.preset);
  const cwd = d.cwd ? (OB.w.gone ? '' : d.cwd) : d.rerun ? S.settings?.defaultCwd || '' : '';
  const faces = (seats) => `<span class="line">${seats.map(({ n }) => `<span>${avatar(n.name, n.color, 'sm', n.icon)}</span>`).join('')}</span>`;
  let team = null;
  if (preset) {
    team = { name: preset.name, html: `${faces(obLineup())}<span class="nm">${esc(preset.name)}</span><span>${esc(obQuota() ? 'Antigravity quota' : costText(obTeamOf(preset)))}</span>` };
  } else if (d.rerun) {
    const now = S.teams.find((t) => t.id === S.settings?.lastTeamId);
    if (now) team = { name: now.name, html: `${faces(teamSeats(now))}<span class="nm">${esc(now.name)}</span>` };
  }
  return { folder: cwd ? cwdLabel(cwd) : '', team };
}

async function obPickFolder() {
  const w = OB.w, d = OB.d;
  if (w.picking || w.saving) return;
  Object.assign(w, { picking: true, folderError: '', saveError: '' });
  obUpdate();
  try {
    const start = d.cwd && !w.gone ? d.cwd : '';
    const { path } = await pickFolder({ title: 'Project folder', ok: 'Use this folder', ...(start && { start }) });
    if (path && obAlive(w)) { d.cwd = path; w.gone = false; obSave(); }
  } catch (e) { w.folderError = obError(e); }
  w.picking = false;
  if (!obAlive(w)) return;
  obUpdate();
  if (obStep().id !== 'project') return;
  $('#ob-pick')?.focus({ preventScroll: true });
  obFolderCheck();
}
async function obFolderCheck() {
  const w = OB.w, cwd = OB.d.cwd;
  if (!cwd) return;
  try {
    const { kinds } = await api('POST', '/api/path-info', { targets: [cwd] });
    if (!obAlive(w) || OB.d.cwd !== cwd) return;
    w.gone = kinds[0] !== 'folder';
    setupProviders();
  } catch {} // finish checks the folder again
}
function obEnterProject() {
  OB.w.saveError = '';
  obEnterClaude();
  if (!S.gemini?.checked) obGeminiPost('check');
  obFolderCheck();
}

async function obFinish() {
  const w = OB.w, d = OB.d;
  if (w.saving) return;
  // a field that is left out stays as it is; on a re-run only what was picked again is sent
  const look = { name: d.name.trim(), logo: d.logo, accent: d.accent ?? null };
  const body = Object.fromEntries(Object.entries(look).filter(([k, v]) => !d.rerun || !d.was || v !== d.was[k]));
  if (d.cwd) body.cwd = d.cwd;
  if (d.preset) body.preset = d.preset;
  Object.assign(w, { saving: true, saveError: '' });
  obUpdate();
  try {
    const out = await api('POST', '/api/onboarding/finish', body);
    if (!obAlive(w)) return;
    Object.assign(S, out);
    if (d.rerun && !Object.keys(body).length) return setupSavedAgain(body); // nothing was picked again: nothing to celebrate
    return obFinale(() => { if (!obAlive(w)) return; if (d.rerun) setupSavedAgain(body); else setupFinished({ here: true }); });
  } catch (e) { w.saveError = obError(e); }
  w.saving = false;
  if (!obAlive(w)) return;
  await obFolderCheck();
  if (obAlive(w)) obUpdate();
}

function obProject(d) {
  const w = OB.w, presets = S.meta.presets || [];
  const provider = obClaudeOn() || obGeminiOn();
  // not "blocked" before both have answered
  const looking = !provider && !w.saving && ((!S.claude?.checked || S.claude.checking) && !w.claudeError || !S.gemini?.checked && !w.geminiError);
  const blocked = !provider && !looking && !w.saving;
  const gone = !!d.cwd && w.gone;
  const cwd = d.cwd || (d.rerun ? S.settings?.defaultCwd : '');
  const quota = obQuota(), oneModel = quota && S.gemini.models.length === 1;

  const pick = w.picking ? obPill('wait', 'Windows picker open')
    : w.saving ? ''
      : `${d.rerun && d.cwd ? '<button type="button" class="btn quiet sm" id="ob-folder-keep">Keep current folder</button>' : ''}<button type="button" class="btn sm" id="ob-pick">${cwd ? 'Change…' : 'Choose folder…'}</button>`;
  const where = cwd ? `<small class="ob-path">${esc(cwd).replace(/([\\/])/g, '$1<wbr>')}</small>` : '<small>No folder yet. Sessions read and change files in the folder you pick.</small>';

  const picked = d.preset || (d.rerun ? 'keep' : '');
  const radio = (id, first, html, cls = '') => `<button type="button" class="tp-card ob-team${cls}" id="ob-team-${esc(id)}" data-team="${esc(id)}" role="radio" aria-checked="${picked === id}" tabindex="${picked === id || (!picked && first) ? 0 : -1}">${html}</button>`;
  const cards = presets.map((p, i) => {
    const words = OB_TEAM_WORDS[p.id], cost = quota ? 0 : costShape(obTeamOf(p)).index;
    const note = oneModel ? `Every seat on ${geminiLabel(S.gemini.models[0].id)}.` : words?.[quota ? 'gemini' : 'claude'] || p.note;
    const side = quota ? (oneModel ? '' : `<span class="ob-cost"><span class="n">${words?.quota || ''}<span class="sr"> quota</span></span></span>`)
      : `<span class="ob-cost"><span class="ob-meter" aria-hidden="true"><i style="width:${Math.min(100, cost)}%"></i></span><span class="n">${cost}%<span class="sr"> of all-Fable</span></span></span>`;
    return radio(p.id, i === 0, `<span><b>${esc(p.name)}</b><small>${esc(note)}</small></span>${side}`);
  }).join('');
  const keep = d.rerun ? radio('keep', false, '<span><b>Keep the current setup</b><small>Your teams and crew stay as they are.</small></span>', ' keep') : '';

  const blockedText = blocked ? 'No provider is connected. Go back and connect Claude or Antigravity.' : '';
  const goneText = gone ? 'This folder was not found. It may have moved, or its drive is not connected.' : '';
  const saveText = !blocked && !gone && w.saveError ? w.saveError : '';
  const body = `${obNote(blockedText)}
    <div class="set-row"><div class="sr-l"><b>Project folder</b>${where}</div>${pick ? `<span class="sr-r">${pick}</span>` : ''}</div>
    ${obNote(goneText)}${obNote(w.folderError)}
    <div class="set-row stack">
      <div class="ob-th"><b id="ob-team-label">Team</b><small>${quota ? 'Uses your Google account’s quota' : 'Cost compared with all seats on Fable'}</small></div>
      <div class="ob-teams" role="radiogroup" aria-labelledby="ob-team-label"${w.saving ? ' aria-disabled="true"' : ''}>${keep}${cards}</div>
      ${d.rerun ? '<p class="set-note ob-more">Picking a team again changes the setup team and the starter crew’s models. Your other teams stay.</p>' : ''}
      ${quota ? '<p class="set-note ob-more">On Antigravity only, helper agents (subagents) and written session titles are off.</p>' : ''}
    </div>
    ${obNote(saveText)}`;

  const missing = d.rerun ? '' : !d.cwd && !d.preset ? 'Pick a folder and one team.' : !d.cwd ? 'Pick a project folder.' : !d.preset ? 'Pick one team.' : '';
  const why = w.saving ? 'Saving your choices.' : looking ? 'Checking Claude and Antigravity.' : blocked ? 'One provider must be connected.'
    : w.picking ? (S.meta.folderDialog === false ? 'Type the folder in the window.' : 'Choose in the Windows window.') : gone ? 'Choose a folder that exists.' : missing;
  const title = w.saving ? 'Saving your choices' : looking ? 'Checking Claude and Antigravity' : blocked ? 'Connect a provider first'
    : w.picking ? (S.meta.folderDialog === false ? 'Type the folder' : 'Choose the folder in Windows') : gone ? 'The folder was not found' : saveText ? 'Setup was not saved'
      : d.rerun ? (d.cwd || d.preset ? 'Ready to save your changes' : 'Your folder and team stay')
        : !d.cwd && !d.preset ? 'Pick a folder and a team' : !d.cwd ? 'Pick a project folder' : !d.preset ? 'Pick a team' : 'Ready to open Luma';
  const lead = blocked ? 'Luma needs Claude or Antigravity to run sessions.'
    : saveText ? 'Nothing you picked was lost.'
    : d.rerun ? 'Keep the current setup, or pick again.' : 'Your first session starts with these. Both can change later.';
  return {
    title, lead, body,
    error: blockedText || goneText || w.folderError || saveText,
    act: { go: w.saving ? 'Opening…' : saveText ? 'Try again' : 'Open Luma', off: !!why, why, hold: w.saving, run: obFinish },
  };
}
function obWireProject(body) {
  const pick = $('#ob-pick', body), keep = $('#ob-folder-keep', body);
  if (pick) pick.onclick = obPickFolder;
  if (keep) {
    keep.onclick = () => {
      delete OB.d.cwd;
      Object.assign(OB.w, { gone: false, folderError: '', saveError: '' });
      obSave(); obUpdate();
      $('#ob-pick')?.focus();
    };
  }
  const cards = $$('.ob-team', body);
  const choose = (card) => {
    if (OB.w.saving) return;
    const id = card.dataset.team;
    card.focus({ preventScroll: true }); // the redraw gives the focus back by id
    if (id === 'keep') delete OB.d.preset; else OB.d.preset = id;
    OB.w.saveError = '';
    obSave(); obUpdate();
    $(`#ob-team-${id}`)?.scrollIntoView({ block: 'nearest' });
  };
  cards.forEach((card, i) => {
    card.onclick = () => choose(card);
    card.onkeydown = (ev) => {
      const n = cards.length;
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      choose(cards[(to + n) % n]);
    };
  });
}
