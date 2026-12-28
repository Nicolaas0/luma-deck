// ---- first-run setup: the choices beside a live deck (design/onboarding-2026-11-22/spec.md, direction B) -------------
// One draft and four steps. The shell (act column, step marker, foot, stage) is drawn once; a step fills it.
// Step 1 is here, 2 and 3 are in ui/js/onboarding-providers.js, 4 in ui/js/onboarding-project.js.
// Luma herself, the opening before step 1, the tutorial films and the finale are in ui/js/onboarding-luma.js.
// A step is one entry in OB_STEPS:
//   id, name      the marker's "Step n of 4, <name>"
//   mark         what wears the lime frame on the stage: 'deck' | 'provider' | 'project'
//   view(d)       { title, lead, body, error, act }: pure markup from the draft, OB.w and S. error: announced with the title
//                 act: { go, run, quiet, skip, off, why, hold }: the two buttons at the right of the foot and what they do
//                 (run: the next step when not given). hold: Back and Close wait too.
//   wire(root)    binds that body
//   enter(), leave()  optional: the step came up, or was left
//   repaint()     optional: the look changed under it
// obUpdate() draws the current step again in place, obPaintFoot() only its foot, obPaintStage() only the preview.
const OB_DRAFT = 'ac-setup-draft';
// What a reload brings back, and nothing else: a key is never in this list.
// met: the opening was seen, so a reload does not play it again.
const OB_KEPT = ['rerun', 'step', 'name', 'logo', 'accent', 'from', 'was', 'cwd', 'preset', 'met'];
const OB_NAME_MAX = 40;
const OB_PALETTE_KEYS = ['ac-palette', 'ac-theme', 'ac-last-dark', 'ac-last-light'];
// d: the draft while setup shows. w: what this window waits for and was told, in memory only (the typed key is in it).
// live: the colour picker is being dragged. leaving: saved, and the page is on its way to the home.
const OB = { d: null, w: null, offline: false, live: false, leaving: false };
// how: the way into Claude that is open ('plan' | 'key'). watching: a command was copied, so this window looks by itself for the
// sign-in or the install ('claude' | 'gemini'). quiet: such a look is running and must not redraw the step as "Looking".
// missed: Check again found nothing.
const obFresh = () => ({ how: '', watching: '', watchEnd: 0, quiet: 0, missed: false, key: '', cancelled: false, claudeBusy: '', claudeError: '', keyError: '', geminiBusy: '', geminiError: '', picking: false, gone: false, folderError: '', saving: false, saveError: '' });
const obAlive = (w) => !!OB.d && OB.w === w && !OB.leaving;
const obError = (e) => (e instanceof TypeError ? 'Luma is not answering. Try again.' : e.message);
const obNote = (text, id = '') => (text ? `<p class="set-note err"${id ? ` id="${id}"` : ''}>${ico('alert')}<span>${esc(text)}</span></p>` : '');
const obPill = (tone, text) => `<span class="pill ${tone}">${tone === 'off' ? '' : '<span class="dot"></span>'}${esc(text)}</span>`;

function setupShowing() { return !!OB.d; }
function setupIsRerun() { return !!OB.d?.rerun; }
// the unsaved logo and accent, which the page wears while setup shows (ui/settings.js brandLook)
function setupLook() { return OB.leaving ? null : OB.d; }

// ---- the draft
function obReadDraft() {
  try { const d = JSON.parse(sessionStorage.getItem(OB_DRAFT) || 'null'); return d && typeof d === 'object' ? d : null; } catch { return null; }
}
function obSave() {
  try { sessionStorage.setItem(OB_DRAFT, JSON.stringify(Object.fromEntries(OB_KEPT.map((k) => [k, OB.d[k]])))); } catch {}
}
function obThemeNow() {
  const { palette, theme } = document.documentElement.dataset, keys = {};
  try { for (const k of OB_PALETTE_KEYS) keys[k] = localStorage.getItem(k); } catch {}
  return { palette: palette || '', theme: theme || '', keys };
}
function obThemeBack(from) {
  if (!from) return;
  const root = document.documentElement;
  for (const k of ['palette', 'theme']) { if (from[k]) root.dataset[k] = from[k]; else delete root.dataset[k]; }
  try { for (const [k, v] of Object.entries(from.keys || {})) { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } } catch {}
  renderThemeBtn(); tellShell(currentTheme());
}

// ---- open, resume, close
function openSetup({ rerun }) {
  const kept = obReadDraft(), same = kept && !!kept.rerun === !!rerun;
  const d = same ? kept : { rerun, step: 1, name: S.settings?.userName, logo: logoChoice(), accent: accentChoice(), from: obThemeNow() };
  d.name = String(d.name ?? '').slice(0, OB_NAME_MAX);
  d.step = Math.min(OB_STEPS.length, Math.max(1, Math.trunc(d.step) || 1));
  if (rerun && !same) d.was = { name: d.name.trim(), logo: d.logo, accent: d.accent };
  if (typeof d.cwd !== 'string') delete d.cwd;
  if (typeof d.preset !== 'string') delete d.preset;
  OB.d = d; OB.w = obFresh(); OB.live = false;
  try { if (rerun) localStorage.removeItem('ac-setup'); else localStorage.setItem('ac-setup', '1'); } catch {}
  obSave();

  $('#settings-body').replaceChildren();
  forgetClaudeSettings(); // a key typed there is not carried behind setup
  const root = document.documentElement;
  root.classList.add('ob-on'); root.classList.remove('ob-wait');
  scrollTo(0, 0);
  const host = $('#ob');
  host.hidden = false;
  host.innerHTML = obShellHtml();
  obWireShell(host);
  olOpen(host);
  applyBrand();
  if (d.met || OB.offline) return obRender();
  obUpdate(); // step 1 waits behind the opening
  obIntroOpen(host);
}
function resumeSetup() {
  const d = obReadDraft();
  if (d?.rerun && S.settings?.onboarded === true) openSetup({ rerun: true });
}
// The server says setup is done (or is from before it): a first-run draft left in this window is over.
function setupNotNeeded() {
  document.documentElement.classList.remove('ob-wait');
  try {
    localStorage.removeItem('ac-setup');
    const d = obReadDraft();
    if (d && (!d.rerun || S.settings?.onboarded !== true)) sessionStorage.removeItem(OB_DRAFT);
  } catch {}
}
// The page reloaded while setup was open and the server does not answer. false = setup was not open.
function setupOffline() {
  const d = obReadDraft();
  if (!d) return false;
  OB.offline = true;
  openSetup({ rerun: !!d.rerun });
  return true;
}
// Close, on a re-run only: the look it opened with, and nothing saved.
function closeSetup() {
  if (!setupIsRerun() || OB.w.saving) return;
  obStep().leave?.();
  obThemeBack(OB.d.from);
  try { sessionStorage.removeItem(OB_DRAFT); } catch {}
  if (OB.offline) return location.reload(); // there is no deck behind it to go back to
  obEnd();
  showView(S.view);
  dispatchEvent(new Event('resize')); // the tab thumbs measure again
  $('#set-setup')?.focus();
}
// setup off the page, with nothing of it left in memory
function obEnd() {
  OB.d = null; OB.w = null;
  geminiAccept = false;
  const host = $('#ob');
  olClose();
  host.hidden = true; host.replaceChildren(); host.className = 'ob';
  document.documentElement.classList.remove('ob-on', 'ob-dark');
  applyBrand();
}
// A first run is saved, here or in another window: the real home is built from what the server now holds.
// here: this window saved it and has shown its finale; the server's own event about it comes earlier and waits for that.
function setupFinished({ here = false } = {}) {
  if (!OB.d || OB.d.rerun || OB.leaving || (OB.w.saving && !here)) return;
  OB.leaving = true;
  OB.w.key = '';
  try { sessionStorage.removeItem(OB_DRAFT); localStorage.removeItem('ac-setup'); } catch {}
  applyBrand(); // the saved look is the one that is remembered now
  history.replaceState(null, '', location.pathname);
  location.reload();
}
// A re-run is saved: the deck behind it stays (a typed brief with it) and the composer follows what was picked again.
function setupSavedAgain(sent) {
  try { sessionStorage.removeItem(OB_DRAFT); } catch {}
  obEnd();
  folderFromServer();
  newSession({
    ...(sent.preset && { teamId: S.settings.lastTeamId }),
    ...(sent.cwd && { cwd: S.settings.defaultCwd, projectId: S.settings.lastProjectId }),
  });
  dispatchEvent(new Event('resize'));
}

// ---- what the server says while setup shows
function claudeArrived(c) {
  S.claude = c;
  setupProviders();
  paintClaudeSection();
  if (homeShowing()) paintHome(); // the Plan usage card
}
function setupProviders() {
  if (!OB.d || OB.leaving || $('#ob .ob-finale')) return;
  if (obStep().id === 'welcome') obPaintStage(); else obUpdate(); // step 1 is never redrawn under the typing
}
// the event stream is open: what changed before that
async function setupConnected() {
  if (!setupShowing() || OB.offline) return;
  const w = OB.w;
  try {
    const st = await api('GET', '/api/state');
    if (!obAlive(w)) return;
    S.claude = st.claude || null; S.gemini = st.gemini || null;
    if (!OB.d.rerun && st.settings?.onboarded === true) { S.settings = st.settings; return setupFinished(); }
    setupProviders();
  } catch {} // the next time it opens
}

// ---- the steps
const obStep = () => OB_STEPS[OB.d.step - 1];
function obGo(n) {
  const to = Math.min(OB_STEPS.length, Math.max(1, n));
  if (to !== OB.d.step) obStep().leave?.();
  OB.d.step = to;
  obSave(); obRender();
}
// a new step: from the top, with the focus on its heading
function obRender() {
  obUpdate();
  $('#ob .ob-scroll').scrollTop = 0;
  $('#ob-title').focus({ preventScroll: true });
  if (!OB.offline) obStep().enter?.();
}
function obView() {
  const step = obStep();
  if (OB.offline && step.id !== 'welcome') return { title: 'Luma is not answering', lead: 'Nothing you picked was lost.', body: '', act: { go: 'Try again' } };
  return step.view(OB.d);
}
// The same step again, after a pick or an answer: the focus, the scroll and a half-typed key stay, and what changed is said.
function obUpdate() {
  if (!OB.d || OB.leaving) return;
  const host = $('#ob'), d = OB.d, step = obStep(), v = obView();
  const body = $('.ob-body', host), same = body.dataset.step === step.id;
  const at = same && host.contains(document.activeElement) ? document.activeElement : null;
  $('.ob-prog', host).innerHTML = `<span>Step ${d.step} of ${OB_STEPS.length}, ${esc(step.name)}</span>${OB_STEPS.map((_, i) => `<i class="${i + 1 < d.step ? 'done' : i + 1 === d.step ? 'now' : ''}" aria-hidden="true"></i>`).join('')}`;
  $('#ob-title', host).innerHTML = esc(v.title).replace(/\.(?=\S)/g, '.<wbr>').replace(/@/g, '<wbr>@'); // an email wraps at its dots and its @
  $('.ob-lead', host).textContent = v.lead;
  if (!same || body._html !== v.body) {
    const id = at && body.contains(at) ? at.id : '';
    const caret = id === 'ob-key' ? [at.selectionStart, at.selectionEnd] : null;
    body.dataset.step = step.id;
    body.innerHTML = v.body;
    body._html = v.body;
    if (v.body) step.wire?.(body);
    const again = id && document.getElementById(id);
    if (again) { again.focus({ preventScroll: true }); if (caret) again.setSelectionRange(...caret); }
    if (!same && !reduced()) body.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,0,0,1)' });
  }
  obPaintFoot(v.act);
  obPaintStage();
  if (same) { // what had the focus is gone or cannot be used: the heading has it
    const now = document.activeElement;
    if (!now || now === document.body || (at && (now.disabled || !now.getClientRects().length))) $('#ob-title', host).focus({ preventScroll: true });
  }
  const said = [v.title, v.error].filter(Boolean).join('. '), say = $('.ob-say', host);
  if (!same) say.textContent = '';
  else if (body._said !== said) {
    say.textContent = said;
    if (v.error) $$('.set-note.err', body).pop()?.scrollIntoView({ block: 'nearest' });
  }
  body._said = said;
}
// The same buttons for every step, so focus and the announced reason survive a repaint.
function obPaintFoot(act = obView().act) {
  const host = $('#ob'), d = OB.d;
  const a = OB.offline ? { go: 'Try again', why: 'Luma is not answering. Nothing you picked was lost.' } : act;
  $('.ob-close', host).hidden = !d.rerun;
  $('.ob-back', host).hidden = d.step === 1;
  $('.ob-back', host).disabled = $('.ob-close', host).disabled = !!a.hold;
  const quiet = $('.ob-quiet', host), go = $('.ob-go', host), why = $('.ob-why', host);
  quiet.hidden = !a.quiet; quiet.textContent = a.quiet || '';
  go.disabled = !!a.off; go.textContent = a.go;
  if (why.textContent !== (a.why || '')) why.textContent = a.why || '';
}
function obShellHtml() {
  return `<div class="ob-col">
      <div class="ob-scroll">
        <div class="ob-prog"></div>
        <h1 id="ob-title" tabindex="-1"></h1>
        <p class="ob-lead"></p>
        <div class="ob-body"></div>
      </div>
      <div class="ob-foot"><div class="ob-act">
        <button type="button" class="btn quiet ob-close">Close</button>
        <button type="button" class="btn quiet ob-back">Back</button>
        <span class="ob-why" role="status"></span>
        <button type="button" class="btn quiet ob-quiet"></button>
        <button type="button" class="btn primary ob-go"></button>
      </div></div>
      <p class="sr ob-say" role="status"></p>
    </div>
    <aside class="ob-stage" inert aria-hidden="true"><p class="ob-line"></p><div class="ob-row"></div><div class="ob-show"></div><div class="ob-strip"></div></aside>
    ${obIntroHtml()}`;
}
function obWireShell(host) {
  $('.ob-close', host).onclick = closeSetup;
  $('.ob-back', host).onclick = () => obGo(OB.d.step - 1);
  $('.ob-quiet', host).onclick = () => obView().act.skip?.();
  $('.ob-go', host).onclick = () => {
    if (OB.offline) return location.reload();
    const act = obView().act;
    if (act.off) return;
    if (act.run) act.run(); else obGo(OB.d.step + 1);
  };
  // Luma closes its eyes while the key field has the focus, and says so
  for (const ev of ['focusin', 'focusout']) $('.ob-col', host).addEventListener(ev, (e) => { if (e.target.id === 'ob-key') requestAnimationFrame(obLumaSync); });
}

// ---- the stage: Luma, and under it the live deck (the home's own classes and markup) or the tutorial film, all inert
// What the steps have filled in, as the server has it: a provider only once it says connected. What is empty is dashed.
function obFilled() {
  const providers = [obClaudeOn() && 'claude', obGeminiOn() && 'gemini'].filter(Boolean);
  return { providers, ...obProjectFilled(OB.d) };
}
function obPaintStage() {
  const d = OB.d, step = obStep(), m = markFor(logoChoice()), f = obFilled();
  const on = (k) => (step.mark === k ? ' ob-on-this' : '');
  const chip = (text, none, icon = '', more = '') => `<span class="ob-chip${text ? '' : ' todo'}${more}">${icon ? ico(icon) : ''}${esc(text || none)}</span>`;
  const mark = `<span class="ob-minimark"><span class="${m.cls}">${m.html}</span></span>`;
  const line = f.providers.length && f.folder && f.team ? 'Your crew is ready.' : 'Your crew arrives when setup is done.';
  const runs = f.providers.map((id) => `<span class="ob-chip">${providerMark(id)}${esc(PROVIDERS[id])}</span>`).join('') || chip('', 'No provider yet');
  const names = f.providers.map((id) => PROVIDERS[id]).join(' and ');
  const card = (g, title, zero) => `<div class="hm-card">${cardHead(`ob-card-${g}`, g, title)}<div class="hm-zero"><b>${zero}</b></div></div>`;
  const stage = $('#ob .ob-stage'), put = (sel, html) => { const el = $(sel, stage); if (el._html !== html) { el.innerHTML = html; el._html = html; } return el; };
  // beside a provider step Luma stands between the two providers, each with its line; else it looks over the deck
  const linked = step.mark === 'provider' && !OB.offline;
  const word = { on: 'Connected', wait: 'Looking', err: 'Not yet', off: 'Not connected' };
  const tile = (id, name) => { const st = obProvState(id); return `<span class="ob-tile${step.id === id ? ' now' : ''}" data-state="${st}">${providerMark(id)}<span><b>${name}</b><small>${word[st]}</small></span></span>`; };
  stage.dataset.scene = linked ? 'link' : 'deck';
  put('.ob-row', linked ? `${tile('claude', 'Claude')}<span class="ob-perch" data-perch="full"></span>${tile('gemini', 'Antigravity')}` : '<span class="ob-perch" data-perch="peek"></span>');
  const box = $('.ob-show', stage), film = linked && !(step.id === 'claude' ? obClaudeOn() : obGeminiOn());
  if (film) {
    const agy = S.gemini?.installed && S.gemini.supported;
    if (step.id === 'claude') obFilm(box, obHowKey(OB.w) ? 'key' : 'claude');
    else obFilm(box, 'gemini', { from: agy ? 2 : 1, hold: obGeminiWaiting() ? 3 : 0 });
    box._html = '';
  } else put('.ob-show', `<div class="ob-deck${on('deck')}">
      <div class="ob-bar">${mark}${['layers', 'briefcase', 'inbox', 'flag', 'users'].map(ico).join('')}</div>
      <div class="ob-home">
        ${homeHeadMarkup(d.name, line)}
        <div class="hm-form"><div class="hm-box">
          <div class="hm-team${on('project')}">${f.team ? f.team.html : chip('', 'No team yet')}</div>
          <div class="hm-model${on('provider')}">${runs}</div>
          <div class="ob-ph">What should the crew work on?</div>
          <div class="hm-bar">${chip(f.folder, 'No folder yet', 'folder', on('project'))}<span class="ob-grow"></span><span class="btn sm">${ico('play')}Start session</span></div>
        </div></div>
        <div class="ob-cards">${card('bell', 'Waiting on you', 'Inbox zero')}${card('today', 'Today', 'No sessions yet')}</div>
      </div>
    </div>`);
  const face = linked && obProvState(step.id) === 'wait' || OB.w.saving ? 'think' : '';
  put('.ob-strip', `${lumaFace(36, face)}
      <span class="ob-strip-t"><b class="ob-hello">${helloHtml(d.name)}</b><small>${esc([names || 'No provider yet', f.folder || 'No folder yet', f.team?.name || 'No team yet'].join(' · '))}</small></span>
      ${mark}<i class="ob-strip-accent"></i>`);
  obLumaSync();
}
// applyBrand calls this after a pick, a theme change and when the logo files arrive.
function setupRepaint() {
  const host = $('#ob'), m = markFor(logoChoice());
  for (const el of $$('.ob-minimark > .mark', host)) { el.className = m.cls; el.innerHTML = m.html; }
  if ($('.ob-body', host)?.dataset.step === obStep().id) obStep().repaint?.();
}

// ---- step 1: Welcome and personalise
function obWelcome(d) {
  return {
    title: d.rerun ? 'Set up again' : 'Welcome. Make the deck yours.',
    lead: d.rerun ? 'Nothing changes unless you pick again. Close keeps everything as it is.' : 'It changes as you pick. All of it can change later in Settings.',
    act: { go: 'Continue' },
    body: `<div class="set-row ob-name-row">
        <div class="sr-l"><b id="ob-name-label">Your name</b></div>
        <input type="text" class="ob-name" id="ob-name" value="${esc(d.name)}" maxlength="${OB_NAME_MAX}" placeholder="Optional" aria-labelledby="ob-name-label" dir="auto" autocomplete="off" spellcheck="false">
      </div>
      <div class="set-row stack"><div class="sr-l"><b>Theme</b></div><div class="tp-groups">${themeCards()}</div></div>
      <div class="ob-brand">${brandRows()}</div>`,
  };
}
function obWireWelcome(body) {
  const name = $('#ob-name', body);
  name.oninput = () => {
    OB.d.name = name.value.slice(0, OB_NAME_MAX);
    obSave();
    obPaintStage(); // the greeting and what Luma says; the field itself is never redrawn under the typing
  };
  name.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); $('#ob .ob-go').click(); } };
  wireThemeCards(body, (id, ev) => { if (currentPalette() !== id) setPalette(id, ev); }); // it ends in applyBrand, then obRepaintWelcome
  wireBrandRows($('.ob-brand', body), obPickLook);
}
function obPickLook(patch, { live } = {}) {
  if (!OB.d) return;
  Object.assign(OB.d, patch);
  OB.live = !!live;
  applyBrand();
  OB.live = false;
  obSave();
}
function obRepaintWelcome() {
  for (const b of $$('#ob .tp-card[data-p]')) b.setAttribute('aria-pressed', String(b.dataset.p === currentPalette()));
  if (OB.live) return; // the colour picker hangs on the input in these rows
  const box = $('#ob .ob-brand'), at = box.contains(document.activeElement) ? document.activeElement : null;
  const again = at?.dataset.logo ? `[data-logo="${at.dataset.logo}"]` : at?.dataset.accent !== undefined ? `[data-accent="${at.dataset.accent}"]` : at ? '.ac-sw.custom' : '';
  box.innerHTML = brandRows();
  wireBrandRows(box, obPickLook);
  if (again) $(again, box)?.focus();
  const warn = $('.set-note.warn', box)?.textContent || '', say = $('#ob .ob-say');
  if (say.textContent !== warn) say.textContent = warn;
}

const OB_STEPS = [
  { id: 'welcome', name: 'Welcome', mark: 'deck', view: obWelcome, wire: obWireWelcome, repaint: obRepaintWelcome },
  { id: 'claude', name: 'Claude', mark: 'provider', view: obClaude, wire: obWireClaude, enter: obEnterClaude, leave: obUnwatch },
  { id: 'gemini', name: 'Antigravity', mark: 'provider', view: obGemini, wire: obWireGemini, enter: obEnterGemini, leave: obLeaveGemini },
  { id: 'project', name: 'Project', mark: 'project', view: obProject, wire: obWireProject, enter: obEnterProject },
];
