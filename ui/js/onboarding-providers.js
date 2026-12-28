// ---- first-run setup, steps 2 and 3: Claude and Gemini (the shell and the shared helpers are ui/js/onboarding.js) ----
// Settings > Claude is here too: it is step 2's renderer and actions, with its own w.
// Every state comes from the server's own answer (GET /api/state, the `claude` and `gemini` events); what is kept here is
// only what this window is waiting for. Nothing here starts a Claude login. The key lives in w, in memory, until saved.

// Connected, as the server says it. While a removed key is being checked its old "connected" is already out of date.
function obClaudeOn() {
  const c = S.claude;
  return !!c?.connected && !(c.checking && c.via === 'key' && !c.hasKey);
}
function obGeminiOn() {
  const g = S.gemini;
  return !!(g?.connected && g.checked && g.installed && g.supported && g.models?.length);
}

// ---- step 2 and Settings > Claude
const CLAUDE_KEYS_URL = 'https://platform.claude.com/settings/keys';
let claudeSetW = null; // what Settings > Claude waits for and was told, the typed key too
function forgetClaudeSettings() { claudeSetW = null; }
// where the rows are drawn. redraw(): they are drawn again in place.
function claudeInSetup() {
  const w = OB.w;
  return { w, alive: () => obAlive(w), redraw: setupProviders };
}
function claudeInSettings() {
  const w = (claudeSetW ||= obFresh());
  return { w, alive: () => claudeSetW === w && !setupShowing(), redraw: () => paintClaudeSection({ acted: true }) };
}

async function obClaudeCheck(at = claudeInSetup(), { asked = true } = {}) { // asked: the user pressed Check again
  const { w, alive, redraw } = at;
  if (w.claudeBusy) return;
  Object.assign(w, { claudeBusy: 'check', claudeError: '', keyError: '', missed: false });
  redraw();
  try { S.claude = await api('POST', '/api/claude/check'); } catch (e) { w.claudeError = obError(e); }
  w.claudeBusy = '';
  w.missed = asked && !w.claudeError && !S.claude.connected && !S.claude.error;
  if (alive()) redraw();
}
async function obClaudeConnect(at = claudeInSetup()) {
  const { w, alive, redraw } = at, key = w.key.trim();
  if (w.claudeBusy || !key) return;
  Object.assign(w, { claudeBusy: 'key', cancelled: false, claudeError: '', keyError: '' });
  redraw();
  try {
    const c = await api('POST', '/api/claude/key', { key });
    S.claude = c;
    // Cancel answers 200 too, with nothing saved: then what was typed stays in the field
    if (c.via === 'key' || (c.hasKey && !w.cancelled)) {
      w.key = '';
      const field = $('#ob-key');
      if (field && alive()) field.value = '';
    }
  } catch (e) {
    if (!w.cancelled) w.keyError = obError(e); // a key that was not accepted is only this 400, never in the state
  }
  w.claudeBusy = '';
  if (alive()) redraw();
}
async function obClaudeCancel(at = claudeInSetup()) {
  const { w, alive, redraw } = at;
  w.cancelled = true;
  // its answer is not kept: the key check's own answer and the event say how it ended
  try { await api('POST', '/api/claude/cancel'); } catch (e) { w.keyError = obError(e); if (alive()) redraw(); }
}
async function obClaudeRemove(at = claudeInSetup()) {
  const { w, alive, redraw } = at;
  const after = S.claude?.login ? 'It is deleted from this computer, and Claude goes back to the Claude Code login.' : 'It is deleted from this computer. To use it again you need to paste it.';
  if (!(await confirmDelete('Remove the API key?', after, 'Remove key')) || !alive()) return;
  Object.assign(w, { claudeBusy: 'remove', claudeError: '', keyError: '' });
  redraw();
  try { S.claude = await api('DELETE', '/api/claude/key'); } catch (e) { w.claudeError = obError(e); }
  w.claudeBusy = '';
  if (alive()) redraw();
}

// ---- the tutorial: numbered steps with a command to copy, and a window that notices by itself when it worked
// Nothing here runs a command or starts a login: the user does, in their own terminal. This window only looks again: when it
// gets the focus back, and every few seconds for ten minutes after a command was copied.
const OB_AGY_INSTALL = 'irm https://antigravity.google/cli/install.ps1 | iex'; // Google's own line, antigravity.google/docs/getting-started (read 25 Dec 2026)
const OB_WATCH_EVERY = 5000, OB_WATCH_FOR = 10 * 60 * 1000;
const obLoginCmd = () => S.meta.claudeLogin || 'claude auth login'; // server/claude.js loginCommand
const obHowKey = (w) => (w.how || (w.key.trim() || S.claude?.hasKey ? 'key' : 'plan')) === 'key';
const obCmd = (text) => `<div class="ob-cmd"><code>${esc(text)}</code><button type="button" class="btn sm" id="ob-copy" data-cmd="${esc(text)}">Copy</button></div>`;
// one step: { title, html, done, later }. The film on the stage plays the scene with the same number.
const obStepList = (items) => `<ol class="ob-steps">${items.map((s, i) => `<li data-scene="${i + 1}"${s.done || s.later ? ` class="${s.done ? 'done' : 'later'}"` : ''}>
      <span class="ob-num" aria-hidden="true">${s.done ? ico('check') : i + 1}</span>
      <div class="ob-st"><b>${s.title}${s.done ? '<span class="sr">, done</span>' : ''}</b>${s.html || ''}</div></li>`).join('')}</ol>`;
const obListening = (what) => (OB.w.watching === what ? `<span class="ob-listen">${obPill('wait', 'Watching for it')}</span>` : '');

function obWireCopy(body, what) {
  const b = $('#ob-copy', body);
  if (!b) return;
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.cmd); } catch { return toast('Could not copy. Select the command and copy it yourself.', true); }
    obWatch(what);
    const now = $('#ob-copy'); // the step was drawn again
    if (!now) return;
    now.textContent = 'Copied';
    setTimeout(() => { if (now.isConnected) now.textContent = 'Copy'; }, 2000);
  };
}
function obWatch(what) {
  const w = OB.w, running = !!w.watching;
  w.watchEnd = Date.now() + OB_WATCH_FOR;
  if (w.watching !== what) { w.watching = what; obUpdate(); }
  if (running) return;
  const turn = async () => {
    if (!obAlive(w) || !w.watching) return;
    if (Date.now() > w.watchEnd) { w.watching = ''; return setupProviders(); }
    await obLook(w);
    if (obAlive(w) && w.watching) setTimeout(turn, OB_WATCH_EVERY);
  };
  setTimeout(turn, OB_WATCH_EVERY);
}
function obUnwatch() { Object.assign(OB.w, { watching: '', missed: false }); }
// Looks again without a word: only an answer that changes something is seen.
const obQuiet = (w) => w.quiet > Date.now();
async function obLook(w = OB.w) {
  const step = OB.offline || $('#ob').classList.contains('intro') ? '' : obStep().id;
  if (w.saving || w.claudeBusy || w.geminiBusy || obQuiet(w)) return;
  if (step === 'claude' ? obClaudeOn() || S.claude?.checking || !S.claude?.checked || S.claude.verifying : step !== 'gemini' || !S.gemini?.checked || (S.gemini.installed && S.gemini.supported)) return;
  w.quiet = Date.now() + 25000; // longer than the server's own time limit for the check
  try { if (step === 'claude') S.claude = await api('POST', '/api/claude/check'); else S.gemini = await api('POST', '/api/gemini/check'); } catch {} // the next look, or Check again, says it
  w.quiet = Date.now() + 1000; // its events may come after the answer
  if (!obAlive(w)) return;
  if ((step === 'claude' && obClaudeOn()) || (step === 'gemini' && S.gemini?.installed && S.gemini.supported)) Object.assign(w, { watching: '', missed: false });
  setupProviders();
}
addEventListener('focus', () => { if (setupShowing() && !OB.leaving) obLook(); });

// Step 2 with nothing connected yet: the two ways in, one at a time.
function claudeHowTo(w, { title, lead, error, typed, before, gemini }) {
  const key = obHowKey(w);
  const tab = (id, text, on) => `<button type="button" role="tab" id="ob-how-${id}" data-how="${id}" aria-selected="${on}" aria-controls="ob-how" tabindex="${on ? 0 : -1}"${on ? ' class="on"' : ''}>${text}</button>`;
  const steps = key ? obStepList([
    { title: 'Open the Claude Console', html: `<small>Sign in there, or make an account. The key page opens in your browser.</small><a class="btn sm" id="ob-key-get" href="${CLAUDE_KEYS_URL}" target="_blank" rel="noopener noreferrer">${ico('external')}Open API keys</a>` },
    { title: 'Create a key and copy it', html: '<small id="ob-key-help">Billed per use to your Anthropic account, not to a Claude plan. Set a spend limit: a session’s commands can read the key.</small>' },
    { title: '<span id="ob-key-label">Paste it here</span>', html: `<input type="password" class="ob-key" id="ob-key" placeholder="Paste your API key" aria-labelledby="ob-key-label" aria-describedby="ob-key-help${w.keyError ? ' ob-key-error' : ''}" autocomplete="off" spellcheck="false">${obNote(w.keyError, 'ob-key-error')}` },
  ]) : obStepList([
    { title: 'Open PowerShell', html: '<small>Press the Windows key, type <b>powershell</b>, press Enter.</small>' },
    { title: 'Paste this and press Enter', html: obCmd(obLoginCmd()) },
    { title: 'Sign in in your browser', html: '<small>It is Claude Code’s own sign-in, from Anthropic. Luma never sees your password.</small>' },
    { title: 'Come back here', html: `<small>${w.missed ? 'Still no login on this computer. Finish the sign-in in the browser, then check again.' : 'Luma looks by itself when you return to this window.'}</small>${obListening('claude')}` },
  ]);
  return {
    title, lead, error: w.keyError || error,
    body: `${before}<div class="ob-how-row"><div class="seg ob-how-tabs" role="tablist" aria-label="How to connect Claude"><span class="thumb"></span>${tab('plan', 'Claude plan', !key)}${tab('key', 'API key', key)}</div>
        <small>${key ? 'Pay per use, no plan needed.' : 'Pro, Max, Ultra, Team or Enterprise. The free plan does not include Claude Code.'}</small></div>
      <div id="ob-how" role="tabpanel" aria-labelledby="ob-how-${key ? 'key' : 'plan'}">${steps}</div>`,
    act: key ? { ...gemini, go: 'Connect Claude', run: () => obClaudeConnect(), ...(!typed && { off: true, why: 'Paste a key first.' }) }
      : { ...gemini, go: error ? 'Try again' : 'Check again', run: () => obClaudeCheck() },
  };
}
function obWireHow(body) {
  const seg = $('.ob-how-tabs', body), w = OB.w;
  if (!seg) return;
  const tabs = $$('button', seg), on = tabs.find((b) => b.classList.contains('on')), was = w.howShown;
  const from = was && was !== on.dataset.how && tabs.find((b) => b.dataset.how === was);
  if (from) { on.classList.remove('on'); from.classList.add('on'); segThumb(seg); seg.offsetWidth; from.classList.remove('on'); on.classList.add('on'); } // drawn new: the thumb starts where it was
  segThumb(seg);
  document.fonts?.ready.then(() => segThumb(seg));
  w.howShown = on.dataset.how;
  const pick = (b) => { if (b.dataset.how === w.howShown) return; w.how = b.dataset.how; b.focus({ preventScroll: true }); obUpdate(); };
  for (const b of tabs) {
    b.onclick = () => pick(b);
    b.onkeydown = (ev) => { if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); pick(tabs.find((x) => x !== b)); } };
  }
}

// Every state of Claude. settings: the section's head has the mark and the pill, the row says what the step's heading
// says, Connect stands beside the field (setup's is in the foot), and a typed key keeps its field whatever arrives.
function claudeView(w, { settings = false } = {}) {
  const c = S.claude || {}, on = obClaudeOn();
  const error = w.claudeError || c.error || '';
  const lead = 'Luma needs Claude or Antigravity to run sessions.';
  const typed = !!w.key.trim();
  const row = (name, small, { pill, buttons = '' } = {}) => {
    const words = `<span class="sr-l"><b>${esc(name)}</b><small>${esc(small)}</small></span>`;
    const right = (pill && !settings ? obPill(...pill) : '') + buttons;
    // the mark only ever stands beside the word Claude
    return `<div class="set-row">
      ${settings ? words : `<span class="ob-prov">${providerMark('claude')}${words}</span>`}
      ${right ? `<span class="sr-r">${right}</span>` : ''}
    </div>`;
  };
  // in Settings it stays while it waits, so it keeps the focus
  const check = (waiting = false) => `<button type="button" class="btn sm" id="ob-check"${waiting ? ' aria-disabled="true"' : ''}>Check again</button>`;
  const remove = '<button type="button" class="btn quiet sm" id="ob-remove">Remove key</button>';
  const savedKey = c.hasKey && c.via !== 'key'
    ? `<div class="set-row"><div class="sr-l"><b>Saved API key</b><small>Not in use.</small></div><span class="sr-r">${remove}</span></div>`
    : '';
  const keyField = (waiting, cancel) => {
    const input = `<input type="password" class="ob-key" id="ob-key" placeholder="Paste your API key" aria-labelledby="ob-key-label" aria-describedby="ob-key-help${w.keyError ? ' ob-key-error' : ''}" autocomplete="off" spellcheck="false" ${waiting ? 'readonly' : ''}>`;
    const stop = `<button type="button" class="btn${settings ? '' : ' sm'}" id="ob-key-cancel">Cancel</button>`;
    const beside = waiting ? (cancel ? stop : '') : `<button type="button" class="btn primary" id="ob-key-connect" ${typed ? '' : 'disabled'}>Connect Claude</button>`;
    return `<div class="set-row stack">
      <div class="sr-l keep">
        <span class="ob-key-head"><b id="ob-key-label">Or use an Anthropic API key</b><a id="ob-key-get" href="${CLAUDE_KEYS_URL}" target="_blank" rel="noopener noreferrer">Get a key</a></span>
        <small id="ob-key-help">Billed per use to your Anthropic account, not to a Claude plan. Set a spend limit: a session’s commands can read the key.</small>
      </div>
      ${settings ? `<div class="cl-key">${input}${beside}</div>` : input}
      ${obNote(w.keyError, 'ob-key-error')}
      ${waiting && !settings ? `<span class="sr-r">${obPill('wait', 'Checking')}${cancel ? stop : ''}</span>` : ''}
    </div>`;
  };
  const gemini = { quiet: 'Use Antigravity instead', skip: () => obGo(3) };
  const wait = ['wait', 'Checking'];

  if (w.claudeBusy === 'key' || c.verifying) {
    const title = 'Checking your key';
    return {
      title, lead, pill: wait,
      body: row(settings ? title : 'Claude', 'Asking Anthropic if the API key works. Nothing is billed.') + keyField(true, c.verifying || !c.checking), // no Cancel once it is saved
      act: { go: 'Connect Claude', off: true, why: 'Waiting for Anthropic.' },
    };
  }
  if (w.claudeBusy === 'remove') {
    const title = 'Removing the key';
    return {
      title, lead, pill: wait,
      body: row(settings ? title : 'Claude', 'Looking for a Claude Code login on this computer.', { pill: wait, buttons: settings ? check(true) : '' }),
      act: { go: 'Checking', off: true, why: 'This takes a few seconds.' },
    };
  }
  if (!w.claudeError && (!c.checked || (c.checking && !obQuiet(w)) || w.claudeBusy === 'check')) {
    return {
      title: 'Looking for Claude', lead: 'Luma uses a Claude Code login that is already on this computer.', pill: wait,
      body: row('Claude Code login', 'Looking on this computer.', { pill: wait, buttons: settings ? check(true) : '' })
        + (settings && (typed || (c.checked && !on)) ? keyField(false) : ''),
      act: { go: 'Checking', off: true, why: 'This takes a few seconds.' },
    };
  }

  if (on) {
    const plan = c.plan ? `${/ plan$/i.test(c.plan) ? c.plan : `${c.plan} plan`}. ` : '';
    const is = {
      key: {
        title: 'Connected with an API key', name: 'Claude API key',
        small: `In use, billed per use to your Anthropic account.${c.login ? ' Remove the key to use the Claude Code login instead.' : ''}`,
      },
      env: {
        title: 'Connected through this computer’s environment', name: 'Claude',
        small: 'In use, through a key or cloud provider already set on this computer.',
      },
    }[c.via] || {
      title: c.email ? `Connected as ${c.email}` : 'Connected with your Claude Code login', name: 'Claude Code login',
      small: `${plan}In use, from Claude Code on this computer.`,
    };
    const pill = ['ok', 'Connected'];
    // a saved key that cannot be read can be pasted again here
    const again = !!savedKey && !!error && c.via !== 'env';
    const field = again || (settings && typed);
    const buttons = (settings ? check() : '') + (c.via === 'key' ? remove : '');
    return {
      title: is.title, lead: 'Sessions can run on Claude. Antigravity is optional, on the next step.', error: (field && w.keyError) || error, pill,
      body: row(settings ? is.title : is.name, is.small, { pill, buttons }) + savedKey + obNote(error) + (field ? keyField(false) : ''),
      act: again && typed ? { go: 'Connect Claude', run: () => obClaudeConnect() } : { go: 'Continue' },
    };
  }

  const failed = !!error && !c.hasKey;
  const title = w.keyError
    ? (/\((401|403)\)/.test(w.keyError) ? 'Claude did not accept that key' : 'The key was not saved')
    : failed ? 'Claude could not be checked' : settings ? 'Claude is not connected' : 'Connect Claude';
  if (!settings) return claudeHowTo(w, { title, lead: 'Two ways in. Pick the one you have, you do this once.', error, typed, before: savedKey + obNote(error), gemini });
  const small = failed ? 'No answer from this computer.' : error ? 'No working connection on this computer.' : 'None found. If you use Claude Code, sign in there, then check again.';
  return {
    title, lead, error: w.keyError || error, pill: error ? ['err', 'Failed'] : ['off', 'Not connected'],
    body: row(!error || failed ? 'Claude Code login' : 'Claude is not connected', small, { buttons: check() }) + savedKey + obNote(error) + keyField(false),
  };
}
const obClaude = () => claudeView(OB.w);

// at: claudeInSetup() or claudeInSettings(). typedNow(had): the field changed; had: it held a key before.
function wireClaudeRows(root, at, { typedNow, enter }) {
  const on = (id, fn) => { const el = $(`#${id}`, root); if (el) el.onclick = fn; };
  on('ob-check', (ev) => { if (ev.currentTarget.getAttribute('aria-disabled') !== 'true') obClaudeCheck(at); });
  on('ob-key-connect', () => obClaudeConnect(at));
  on('ob-key-cancel', () => obClaudeCancel(at));
  on('ob-remove', () => obClaudeRemove(at));
  const field = $('#ob-key', root);
  if (!field) return;
  field.value = at.w.key; // never in the markup
  field.oninput = () => {
    const had = !!at.w.key.trim();
    at.w.key = field.value;
    typedNow(had);
  };
  field.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.isComposing && !field.readOnly) { ev.preventDefault(); enter(); } };
}
function obWireClaude(body) {
  wireClaudeRows(body, claudeInSetup(), {
    typedNow: (had) => { if (had !== !!OB.w.key.trim()) obUpdate(); }, // the primary and the row change with the first character only
    enter: () => $('#ob .ob-go').click(),
  });
  obWireHow(body); obWireCopy(body, 'claude'); obFilmWire(body);
}
function obEnterClaude() {
  if (!S.claude?.checked || S.claude.checking) obClaudeCheck(claudeInSetup(), { asked: false }); // the answer may have come before this page was listening
}

// ---- Settings > Claude
function claudeSectionNow() {
  const v = claudeView(claudeInSettings().w, { settings: true });
  return {
    said: [v.title, v.error].filter(Boolean).join('. '),
    html: `<div class="dh"><span>${providerMark('claude')}Claude</span><span class="dh-r">${obPill(...v.pill)}</span></div>
      ${v.body}`,
  };
}
// what opens under the stage of Settings > Providers for Claude
const claudeSection = () => `<section class="set-sec set-claude" id="set-claude" hidden><div class="cl-in"></div><p class="sr cl-say" role="status"></p></section>`;
function wireClaudeBox(box) {
  const at = claudeInSettings();
  wireClaudeRows(box, at, {
    // the field is never drawn again under the typing: only its button follows
    typedNow: () => { const go = $('#ob-key-connect', box); if (go) go.disabled = !at.w.key.trim(); },
    enter: () => obClaudeConnect(at),
  });
}
function wireClaudeSection() {
  const root = $('#set-claude');
  if (!root) return;
  const box = $('.cl-in', root), at = claudeInSettings(), now = claudeSectionNow();
  box.innerHTML = now.html; box._html = now.html; box._said = now.said;
  wireClaudeBox(box);
  if (!S.claude.checked && !at.w.asked) { at.w.asked = true; obClaudeCheck(at); } // as step 2 does
}
// Only this section is drawn again. acted: something was pressed here, so the focus is not left on the page.
function paintClaudeSection({ acted = false } = {}) {
  if (S.view !== 'settings' || setupShowing()) return;
  const root = $('#set-claude');
  if (!root) return;
  const box = $('.cl-in', root), now = claudeSectionNow();
  const had = box.contains(document.activeElement);
  if (box._html !== now.html) {
    const refocus = keepFocus(box);
    box.innerHTML = now.html; box._html = now.html;
    wireClaudeBox(box);
    refocus();
  }
  if ((had || acted) && (!document.activeElement || document.activeElement === document.body)) {
    ['#ob-key-cancel', '#ob-key', '#ob-check'].map((s) => $(s, box)).find(Boolean)?.focus({ preventScroll: true });
  }
  if (box._said !== now.said) { $('.cl-say', root).textContent = now.said; box._said = now.said; }
  provPaint(); // Claude's place on the stage
}

// ---- step 3: Gemini
async function obGeminiPost(what, body) {
  const w = OB.w;
  // cancel answers before the connection has closed, so its answer is never kept
  const waits = what !== 'cancel';
  if (waits) w.geminiBusy = what;
  w.geminiError = '';
  obUpdate();
  try {
    const g = await api('POST', `/api/gemini/${what}`, body || {});
    if (waits) S.gemini = g;
  } catch (e) { w.geminiError = obError(e); }
  if (waits) w.geminiBusy = '';
  if (obAlive(w)) setupProviders();
}
const obGeminiWaiting = () => !!S.gemini?.connecting || OB.w.geminiBusy === 'connect';
function obLeaveGemini() {
  obUnwatch();
  if (obGeminiWaiting()) api('POST', '/api/gemini/cancel', {}).catch(() => {});
}

function obGemini() {
  const w = OB.w, waiting = obGeminiWaiting();
  const g = { checked: false, installed: false, supported: false, connected: false, models: [], ...S.gemini };
  const claude = obClaudeOn(), need = !claude, ready = g.installed && g.supported;
  const skip = claude ? { quiet: 'Skip for now', skip: () => obGo(4) } : {};
  const check = { go: 'Check again', run: () => obGeminiPost('check') };
  const lead = need ? 'Claude is not connected, so Luma needs Antigravity.' : 'Claude is connected, so you can skip this.';
  const cli = (tone, label, again = '') => geminiCliRow(g, `<span class="sr-r">${obPill(tone, label)}${again}</span>`);
  const error = w.geminiError || g.error || '';
  // the three steps, whatever is done of them
  const version = `<small>Version ${esc(g.version)} is installed.</small>`;
  const steps = (at) => obStepList([
    { title: g.installed && !g.supported ? 'Update the Antigravity CLI' : 'Install the Antigravity CLI', done: at > 1,
      html: at > 1 ? version : `<small>${g.installed ? `Version ${esc(g.version || 'unknown')} is too old, Luma needs 1.5 or newer.` : 'Open PowerShell (Windows key, type <b>powershell</b>, Enter).'} Paste this and press Enter. It is Google’s own ${geminiLink('https://antigravity.google/docs/getting-started/', 'install command')}.</small>${obCmd(OB_AGY_INSTALL)}${obListening('gemini')}` },
    { title: 'Read this and tick the box', done: at > 2, later: at < 2, html: at === 2 ? geminiRiskBox() : at < 2 ? '<small>A short warning about Google’s rules.</small>' : '' },
    { title: 'Sign in with Google', later: at < 2,
      html: at > 2 ? '<small>If a browser window opened, finish signing in there.</small><button type="button" class="btn sm" id="gm-cancel">Cancel</button>'
        : `<small>${at < 2 ? 'Your own Google account, in your browser.' : `Press Connect Antigravity, and your browser opens. ${esc(GEMINI_SIGN_IN)}`}</small>` },
  ]);

  if (waiting) {
    return {
      title: 'Waiting for Google', lead,
      body: steps(3),
      act: { ...skip, go: 'Continue', off: true, why: 'Finish in the browser first.' },
    };
  }
  if (!w.geminiError && (!g.checked || w.geminiBusy === 'check')) {
    return {
      title: 'Looking for Antigravity', lead,
      body: geminiCliRow({ ...g, checked: false }, obPill('off', 'Checking')),
      act: { ...skip, go: 'Checking', off: true, why: need ? 'One provider must be connected.' : '' },
    };
  }
  if (!g.checked) {
    return { title: 'Antigravity could not be checked', lead, error, body: cli('err', 'Failed') + obNote(error), act: { ...skip, ...check } };
  }
  if (need && !S.claude?.checked && !w.claudeError) {
    return { title: 'Looking for Claude', lead: 'Antigravity is optional when Claude is connected.', body: '', act: { go: 'Checking', off: true } };
  }

  if (!ready) {
    return {
      title: g.installed ? 'Antigravity CLI is too old' : need ? 'Connect Antigravity to continue' : 'Antigravity is optional', lead, error,
      body: steps(1) + (g.connected ? geminiAccountRow(g) : '') + obNote(error),
      act: { ...skip, ...check, why: need ? 'Go back to Claude, or fix this. One must be connected.' : '' },
    };
  }
  if (obGeminiOn()) {
    return {
      title: 'Antigravity is connected', lead: need ? 'Your crew will run on Antigravity.' : 'You can run sessions on Claude or Antigravity.', error,
      body: cli('ok', 'Connected') + geminiAccountRow(g) + obNote(error),
      act: { go: 'Continue' },
    };
  }
  return {
    title: error ? 'Antigravity did not connect' : need ? 'Connect Antigravity to continue' : 'Antigravity is optional',
    lead,
    error,
    body: steps(2) + obNote(error),
    act: {
      ...skip,
      go: error ? 'Try again' : 'Connect Antigravity',
      off: !geminiAccept,
      why: geminiAccept ? '' : `Tick the box to connect.${need ? ' Or go back to Claude. One must be connected.' : ''}`,
      run: () => obGeminiPost('connect', { accept: true }),
    },
  };
}
function obWireGemini(body) {
  wireGeminiRows(body, { post: obGeminiPost, accepted: () => obUpdate() });
  obWireCopy(body, 'gemini'); obFilmWire(body);
}
function obEnterGemini() {
  if (!S.gemini?.checked) obGeminiPost('check');
  obEnterClaude(); // whether this step may be skipped hangs on it
}
