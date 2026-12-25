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

async function obClaudeCheck(at = claudeInSetup()) {
  const { w, alive, redraw } = at;
  if (w.claudeBusy) return;
  Object.assign(w, { claudeBusy: 'check', claudeError: '', keyError: '' });
  redraw();
  try { S.claude = await api('POST', '/api/claude/check'); } catch (e) { w.claudeError = obError(e); }
  w.claudeBusy = '';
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
  if (!w.claudeError && (!c.checked || c.checking || w.claudeBusy === 'check')) {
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
    : failed ? 'Claude could not be checked' : 'Claude is not connected';
  const small = failed ? 'No answer from this computer.' : error ? 'No working connection on this computer.' : 'None found. If you use Claude Code, sign in there, then check again.';
  const pill = error ? ['err', 'Failed'] : ['off', 'Not connected'];
  // in setup, when Try again is the primary, the row only says what happened
  const right = !settings && error && !typed ? { pill } : { buttons: check() };
  const name = !error || failed ? 'Claude Code login' : settings ? 'Claude is not connected' : 'Claude';
  return {
    title, lead, error: w.keyError || error, pill,
    body: row(name, small, right) + savedKey + obNote(error) + keyField(false),
    act: typed ? { ...gemini, go: 'Connect Claude', run: () => obClaudeConnect() }
      : error ? { ...gemini, go: 'Try again', run: () => obClaudeCheck() }
        : { ...gemini, go: 'Connect Claude', off: true, why: 'Paste a key or use Antigravity. One must be connected.' },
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
}
function obEnterClaude() {
  if (!S.claude?.checked || S.claude.checking) obClaudeCheck(); // the answer may have come before this page was listening
}

// ---- Settings > Claude
function claudeSectionNow() {
  const v = claudeView(claudeInSettings().w, { settings: true });
  return {
    said: [v.title, v.error].filter(Boolean).join('. '),
    html: `<div class="dh"><span>${providerMark('claude')}Claude</span><span class="dh-r">${obPill(...v.pill)}</span></div>
      <p class="set-note">Run sessions on Claude with the Claude Code login on this computer, or with an API key.</p>
      ${v.body}`,
  };
}
function claudeSection() {
  return `<section class="set-sec set-claude" id="set-claude"><div class="cl-in">${claudeSectionNow().html}</div><p class="sr cl-say" role="status"></p></section>`;
}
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
  box._html = now.html; box._said = now.said;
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

  if (waiting) {
    return {
      title: 'Waiting for Google', lead,
      body: cli('wait', 'Connecting') + geminiAccountRow({ ...g, connecting: true }),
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
    const [tone, label] = g.installed ? ['err', 'Too old'] : geminiState(g);
    return {
      title: g.installed ? 'Antigravity CLI is too old' : 'Antigravity CLI is not installed', lead: `Antigravity needs it. ${lead}`, error,
      body: cli(tone, label) + (g.connected ? geminiAccountRow(g) : '') + obNote(error),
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
  const [tone, label] = geminiState(g);
  return {
    title: error ? 'Antigravity did not connect' : need ? 'Connect Antigravity to continue' : 'Antigravity is optional',
    lead,
    error,
    body: cli(tone, label, '<button type="button" class="btn sm" id="gm-check">Check again</button>')
      + geminiRiskBox() + `<p class="set-note ob-more">${esc(GEMINI_SIGN_IN)}</p>` + obNote(error),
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
}
function obEnterGemini() {
  if (!S.gemini?.checked) obGeminiPost('check');
  obEnterClaude(); // whether this step may be skipped hangs on it
}
