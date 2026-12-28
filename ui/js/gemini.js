// ---- Claude or Antigravity: the model lists, and the Antigravity connection in Settings ----------------------------
// The provider runs Google's Gemini models through the Antigravity CLI (agy). Its id stays 'gemini' in data and code;
// people see "Antigravity". Which models there are comes from the account connected on this computer (server/gemini.js);
// they show only while it is connected.
const PROVIDERS = { claude: 'Claude', gemini: 'Antigravity' };
const providerOf = (m) => (/^gemini-/.test(String(m || '')) ? 'gemini' : 'claude');
// The one renderer of a provider's mark, always beside its name.
const PROVIDER_MARKS = {
  claude: 'claude.svg',
  gemini: 'gemini.svg',
};
const providerMark = (id) => (PROVIDER_MARKS[id] ? `<img class="pv-mark" src="/logos/providers/${PROVIDER_MARKS[id]}" alt="" width="20" height="20">` : '');
// Smartest and most quota first (owner's order, 2026-12-05): Neon, Carbon, the Orchestrators (Neon, Carbon, Argon), Hydrogen;
// within a model XHigh, High, Medium, Low. Google ranks none of them: Neon is its default and flagship, Hydrogen its fast one.
// A model this does not know goes last, in agy's own order.
function geminiRank(id) {
  const fam = /orchestrator/.test(id) ? 2 : /-neon/.test(id) ? 0 : /-carbon/.test(id) ? 1 : /-hydrogen/.test(id) ? 3 : 4;
  const sub = fam === 2 ? (/-neon$/.test(id) ? 0 : /-argon$/.test(id) ? 2 : 1)
    : ['xhigh', 'high', 'medium', 'low'].indexOf((/-(xhigh|high|medium|low)$/.exec(id) || [])[1]);
  return fam * 10 + (sub < 0 ? 9 : sub);
}
const geminiSorted = (list) => [...(list || [])].sort((a, b) => geminiRank(a.id) - geminiRank(b.id));
const geminiModels = () => (S.gemini?.connected ? geminiSorted(S.gemini.models) : []);
const geminiDefault = () => { const list = geminiModels(); return (list.find((m) => m.id.endsWith('-medium')) || list[0])?.id || ''; };
// "Gemini 4 Neon (High)" -> "Gemini 4 Neon · High". The model keeps its own name: the group and the switch say Antigravity.
const geminiLabel = (id) => {
  const label = (S.gemini?.models || []).find((m) => m.id === id)?.label;
  return label ? label.replace(/\s*\(([^)]+)\)$/, ' · $1') : id;
};
// An Antigravity session costs quota, not money.
const spent = (s) => (s.provider === 'gemini' ? 'Antigravity quota' : money(s.cost));

// An alias reads as the tier name and its version ("Opus 5.5"), a pinned id stays as written.
const claudeLabel = (m) => {
  if (m.id.startsWith('claude-')) return m.id;
  const ver = (/\(alias, Claude \S+ (.+)\)/.exec(m.label) || [])[1], p = priceOf(m.id);
  return ver ? `${p.label} ${ver}` : p.label;
};
function claudeOptions(value) {
  // The picker shows tier dots and price.
  const opt = (m) => {
    const p = priceOf(m.id), pinned = m.id.startsWith('claude-');
    const text = claudeLabel(m);
    return `<option value="${esc(m.id)}" ${m.id === value ? 'selected' : ''} data-tier="${tierOf(m.id)}" ${pinned ? 'data-mono="1"' : `data-meta="$${p.in} in · $${p.out} out"`}>${esc(text)}</option>`;
  };
  const alias = S.meta.models.filter((m) => !m.id.startsWith('claude-')), pin = S.meta.models.filter((m) => m.id.startsWith('claude-'));
  return `<optgroup label="Latest" data-prov="claude" data-note="moves to newer versions">${alias.map(opt).join('')}</optgroup><optgroup label="Pinned" data-note="stays on this exact version">${pin.map(opt).join('')}</optgroup>`;
}
const GEMINI_EFFORT_RE = /\s*\((XHigh|High|Medium|Low|Max)\)$/i;
function geminiParts(id) {
  const raw = (S.gemini?.models || []).find((m) => m.id === id)?.label;
  if (!raw) return { name: id, effort: '' };
  const m = GEMINI_EFFORT_RE.exec(raw);
  return m ? { name: raw.slice(0, m.index).trim(), effort: m[1] } : { name: raw.replace(/\s*\(([^)]+)\)$/, ' · $1'), effort: '' };
}
function geminiOptions(value) {
  const list = geminiModels();
  const rows = list.map((m) => {
    const { name, effort } = geminiParts(m.id);
    const pill = effort ? ` data-label="${esc(name)}" data-pill="${esc(effort)}"` : '';
    return `<option value="${esc(m.id)}" ${m.id === value ? 'selected' : ''} data-tier="gemini" data-meta="quota"${pill}>${esc(geminiLabel(m.id))}</option>`;
  }).join('');
  return `<optgroup label="Antigravity" data-prov="gemini">${rows || '<option value="__connect" disabled>Connect Antigravity in Settings first</option>'}</optgroup>`;
}
const modelKnown = (m) => (providerOf(m) === 'gemini' ? geminiModels() : S.meta.models).some((x) => x.id === m);

// ---- Settings > Antigravity, and the same rows in setup
// Setup's yes to the risk is kept here until Connect, because its step is drawn again on every event.
let geminiAccept = false;
function geminiState(g) {
  if (g.connecting) return ['wait', 'Connecting'];
  if (g.connected && g.checked && !g.installed) return ['err', 'CLI missing'];
  if (g.connected) return ['ok', 'Connected'];
  if (!g.checked) return ['off', 'Checking'];
  if (!g.installed) return ['off', 'Not installed'];
  if (!g.supported) return ['err', 'Too old'];
  return ['off', 'Not connected'];
}
const GEMINI_SIGN_IN = 'Antigravity CLI does the sign-in. Luma never sees your password or token.';
const geminiLink = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
// right: what stands at the end of the row
function geminiCliRow(g, right) {
  const cli = !g.checked ? 'Looking for it on this computer.'
    : !g.installed ? `Not found on this computer. ${geminiLink('https://antigravity.google/docs/install/', 'Install it')}, then check again.`
    : g.supported ? `Version ${esc(g.version)} is installed.`
    : `Version ${esc(g.version || 'unknown')} is too old. Update it to 1.5 or newer, then check again.`;
  return `<div class="set-row">
        <div class="sr-l"><b>Antigravity CLI</b><small>${cli}</small></div>
        ${right}
      </div>`;
}
// waiting, or connected with its models; '' when there is no account to show
function geminiAccountRow(g) {
  return g.connecting
    ? `<div class="set-row">
        <div class="sr-l"><b>Waiting for Google</b><small>If a browser window opened, finish signing in there.</small></div>
        <button type="button" class="btn sm" id="gm-cancel">Cancel</button>
      </div>`
    : g.connected
      ? `<div class="set-row">
        <div class="sr-l"><b>Google account</b><small>${geminiSorted(g.models).map((m) => esc(geminiLabel(m.id))).join(', ')}. Disconnect stops new Antigravity work in Luma; it does not sign agy out.</small></div>
        <div class="sr-r"><button type="button" class="btn sm" id="gm-refresh">Read models again</button><button type="button" class="btn sm" id="gm-disconnect">Disconnect</button></div>
      </div>`
      : '';
}
function geminiRiskBox() {
  const link = geminiLink;
  return `<div class="gm-risk" role="note">
        ${ico('alert')}
        <div>
          <b>Google may suspend your Antigravity access</b>
          <p>Since December 2026, Google's ${link('https://antigravity.google/terms', 'terms')} and ${link('https://antigravity.google/docs/faq', 'FAQ')} allow apps like Luma to run the Antigravity CLI. Google can still suspend Antigravity access when it judges misuse, with a way to appeal; the rest of your Google account is not affected. Connect your own account only, never one shared with other people.</p>
          <label><input type="checkbox" id="gm-accept" ${geminiAccept ? 'checked' : ''}> I understand Google may suspend my Antigravity access</label>
        </div>
      </div>`;
}
// Settings > Providers: what opens under the stage for Antigravity. The risk is asked when Connect is pressed (geminiConnectAsk).
function geminiDetails() {
  const g = S.gemini, [tone, label] = geminiState(g);
  const account = geminiAccountRow(g) || `<div class="set-row">
        <div class="sr-l"><b>Google account</b><small>${GEMINI_SIGN_IN}</small></div>
        <button type="button" class="btn sm" id="gm-connect" ${g.installed && g.supported ? '' : 'disabled'}>Connect</button>
      </div>`;
  return `<div class="dh"><span>${providerMark('gemini')}Antigravity</span><span class="dh-r"><span class="pill ${tone}">${tone !== 'off' ? '<span class="dot"></span>' : ''}${label}</span></span></div>
      ${geminiCliRow(g, '<button type="button" class="btn sm" id="gm-check">Check again</button>')}
      ${account}
      ${g.error ? `<p class="set-note err" role="alert">${ico('alert')}${esc(g.error)}</p>` : ''}
      <p class="set-note">Its file reads, its timers and anything allowed in ~/.gemini/config run without asking you.</p>`;
}
// root: where the rows were drawn. post(what, body) and accepted() are the caller's: Settings or setup.
function wireGeminiRows(root, { post, accepted }) {
  const on = (id, fn) => { const el = $(`#gm-${id}`, root); if (el) el.onclick = fn; };
  on('check', (ev) => { busy(ev.currentTarget, true); post('check'); });
  on('connect', geminiConnectAsk);
  on('refresh', () => post('connect', { accept: true })); // accepted when it was connected
  on('cancel', () => post('cancel'));
  on('disconnect', async () => {
    if (!(await confirmDelete('Disconnect Antigravity?', 'A turn already running finishes. Waiting sessions keep their questions until you connect again.', 'Disconnect', 'stop'))) return;
    geminiAccept = false;
    post('disconnect');
  });
  const box = $('#gm-accept', root);
  if (box) box.onchange = () => { geminiAccept = box.checked; accepted(); };
}
async function geminiPost(what, body) {
  try { S.gemini = await api('POST', `/api/gemini/${what}`, body || {}); } catch (e) { toast(e.message, true); }
  if (S.view === 'settings') renderSettings();
}
// Connect, in Settings: the risk first, and Continue only with the box ticked.
async function geminiConnectAsk() {
  const line = (icon, text, cls = '') => `<span class="gm-li${cls}">${ico(icon)}<span>${text}</span></span>`;
  const answer = modal({ title: 'Connect Antigravity', icon: 'alert',
    body: `${line('user', 'Use your own Google account, never a shared one.')}${line('alert', `Google can suspend your Antigravity access if it sees misuse. The rest of your account is not affected. Read its ${geminiLink('https://antigravity.google/terms', 'terms')} and ${geminiLink('https://antigravity.google/docs/faq', 'FAQ')}.`, ' warn')}${line('lock', 'Luma never sees your password.')}
      <label class="gm-yes"><input type="checkbox" id="gm-accept"> I understand Google may suspend my access</label>`,
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: 'Continue to Google', kind: 'primary' }] });
  const d = $$('dialog.modal').at(-1), go = $('[data-a="go"]', d), box = $('#gm-accept', d);
  d.classList.add('gm-ask'); $('.m-ic', d).innerHTML = providerMark('gemini');
  go.disabled = true; box.onchange = () => { go.disabled = !box.checked; }; box.focus();
  if (await answer === 'go') geminiPost('connect', { accept: true });
}
function openGeminiSettings() {
  setGo('providers', '#pv-gemini');
}
function geminiArrived(g) {
  S.gemini = g;
  if (S.view === 'settings') renderSettings();
  if (S.view === 'crew' && !S.crewDirty) renderCrew();
  if (S.view === 'teams' && !S.teamDirty) renderTeams();
  renderUsagePill(); // Antigravity's limits show in the footer beside Claude
  if (homeShowing()) paintHome(); // the usage cards
  $('#home')?._ns?.sync();
  setupProviders();
}
