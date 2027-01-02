// ---- Server: the owner's Linux server, watched over SSH, and a terminal in it (server/server-watch.js) ---------------
// The numbers and the terminal's output come over /api/server/stream while this view shows; keys go back in order, one request
// at a time. The terminal itself is xterm.js (ui/vendor/xterm), loaded when the view first opens. Its shell keeps running at the
// other end while another view is open: coming back asks for what was missed.
const SV = { es: null, xt: null, fit: null, id: '', end: 0, mute: 0, queue: '', sending: false, tab: 'term', hint: '', shut: false, opening: false, seen: null, unit: '', log: '' };
const SV_ANSI = {
  dark: { black: '#3f3f46', red: '#ff8577', green: '#5fd6a2', yellow: '#e9bb45', blue: '#86b4e6', magenta: '#bba3dd', cyan: '#6fcfd6', white: '#d4d4d8', brightBlack: '#8b8b94', brightRed: '#ffa79c', brightGreen: '#8be3bd', brightYellow: '#f2d27f', brightBlue: '#aecdf0', brightMagenta: '#d3c2ea', brightCyan: '#9be0e5', brightWhite: '#fafafa' },
  light: { black: '#18181b', red: '#b42318', green: '#1a7446', yellow: '#855800', blue: '#1f5f9e', magenta: '#6b4a9c', cyan: '#0f6e77', white: '#71717a', brightBlack: '#52525b', brightRed: '#c9382b', brightGreen: '#23895a', brightYellow: '#9a6a08', brightBlue: '#2f74b8', brightMagenta: '#7f5db3', brightCyan: '#1c828c', brightWhite: '#3f3f46' },
};
const svOpen = () => S.view === 'server' && !document.hidden;
const svGb = (n) => { const g = n / 1073741824; return g >= 100 ? Math.round(g) : g.toFixed(1); };
const svFor = (sec) => { const m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? `${d} d ${h % 24} h` : h ? `${h} h ${m % 60} min` : `${m} min`; };
const svAt = (t) => { const d = new Date(t), hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? hm : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${hm}`; };
const SV_UNIT = { luma: 'Luma', tailscaled: 'Tailscale' }, svUnit = (u) => SV_UNIT[u] || u;
function svSay(a) {
  if (a.kind === 'down') return a.until ? `Did not answer from ${svAt(a.at)} to ${svAt(a.until)}` : `Has not answered since ${svAt(a.at)}`;
  if (a.kind === 'restart') return `Restarted at ${svAt(a.at)}`;
  if (a.kind === 'disk') return `The disk was ${a.pct}% full at ${svAt(a.at)}`;
  return `${svUnit(a.unit)} stopped at ${svAt(a.at)}`;
}

function serverArrived(s) {
  S.server = s;
  $('.navbtn[data-view="server"]').hidden = !s.host; // picked in Settings > Your server
  svBadge();
  const fresh = SV.seen ? s.alerts.filter((a) => !SV.seen.has(a.id)) : [];
  SV.seen = new Set(s.alerts.map((a) => a.id));
  for (const a of fresh) {
    if (S.view !== 'server') toast(`${s.host}: ${svSay(a)}`, true, { label: 'Open', run: () => showView('server') });
    if (S.booted) notify(`${s.host}: ${svSay(a)}`, 'server');
  }
  if (S.view === 'server') paintServer();
  if (S.booted && S.far.list.length && !S.far.up) sessionsSoon(); // the note above the list says why
  if (S.view === 'settings' && !setupShowing() && $('#set-p-server')) { setPaint('server'); setNav(); }
  // the desktop app's switch to the Luma on that server (electron/main.cjs); an address once found is kept while it does not answer
  if (!s.local && (!s.host || s.about?.luma)) window.lumaShell?.setServer?.(s.host ? s.about.luma : '');
}

// ---- the one icon in the top bar for all that is about the server: a menu with the two Lumas of the desktop app (electron/preload.cjs
// tells which one this is and what waits in the other), the page below, Sync all and the settings
const SV_PLACE = { laptop: 'Laptop', server: 'VPS' };
const svOther = () => (SV.places?.server ? (SV.places.place === 'laptop' ? 'server' : 'laptop') : '');
const svCount = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
function svBadge() {
  const a = S.server?.alerts.length || 0, to = svOther(), w = to ? SV.places.waiting[to] || 0 : 0;
  setBadge('#badge-server', a + w, a && w ? 'to look at' : w ? `waiting on the ${to === 'server' ? 'VPS' : 'laptop'}` : a === 1 ? 'alert' : 'alerts');
}
function svItems() {
  const s = S.server, p = SV.places, a = s.alerts.length;
  const at = (k) => { const on = p.place === k, n = on ? 0 : p.waiting[k] || 0, away = !on && k === 'server' && p.away; return { icon: k === 'server' ? 'server' : 'monitor', label: SV_PLACE[k], on, dot: !away && n > 0, hint: away ? 'Cannot be reached' : n ? `${n} waiting` : '', run: () => { if (!on) window.lumaShell.goPlace(k); } }; };
  return [
    ...(svOther() ? [at('laptop'), at('server'), '-'] : []),
    { icon: 'terminal', label: 'Status and terminal', dot: a > 0, hint: a ? svCount(a, 'alert') : 'Alt+9', run: () => navGo($('.navbtn[data-view="server"]')) },
    ...(syCan() ? [{ icon: 'sync', label: 'Sync all', hint: syBusy() ? 'Syncing' : '', run: () => syncOpen() }] : []),
    ...(s.local ? [] : ['-', { icon: 'sliders', label: 'Server settings', run: () => setGo('server') }]),
  ];
}
// false: nothing to choose from (a phone has its own sheet, a Luma on the server outside the app only the page), so the click opens the page
function svMenu(b) {
  const items = onPhone() ? [] : svItems(); if (items.length < 2) return false;
  if (performance.now() - (SV.shutAt || 0) < 400) return true; // this click closed it
  const r = b.getBoundingClientRect(), m = ctxMenu(r.left, r.bottom + 4, items, b), off = m._off;
  m.classList.add('sv-menu'); m.setAttribute('aria-label', 'Server'); b.setAttribute('aria-expanded', 'true');
  const press = (e) => { if (b.contains(e.target)) SV.shutAt = performance.now(); };
  addEventListener('pointerdown', press, true);
  m._off = () => { off(); removeEventListener('pointerdown', press, true); b.setAttribute('aria-expanded', 'false'); };
  return true;
}
if (window.lumaShell?.onPlaces) {
  const b = $('.navbtn[data-view="server"]');
  b.dataset.places = ''; // the app's own switch steps back while this button shows (style.css)
  window.lumaShell.onPlaces((p) => {
    SV.places = p; b.classList.toggle('far', p.server && p.place === 'server'); // on the VPS the icon says so, whatever view is open
    b.setAttribute('aria-description', b.classList.contains('far') ? 'This is the Luma on the VPS' : '');
    if (S.server) svBadge();
  });
}

async function svDo(path, body, method = 'POST') {
  try { const s = await api(method, `/api/server${path}`, body); if (s.hosts) serverArrived(s); return true; } catch (e) { toast(e.message, true); return false; }
}

function renderServer() {
  const el = $('#view-server');
  if (!$('.sv-root', el)) {
    el.innerHTML = `<div class="sv-root">
      <div class="sv-head"><i></i><div><h2></h2><span></span></div><button class="btn icon quiet" type="button" data-sv="more" title="More" aria-label="More" aria-haspopup="menu">${ico('dots')}</button></div>
      <div class="sv-alerts" role="status" hidden></div>
      <div class="sv-nums"></div>
      <div class="sv-bar">
        <div class="seg" role="group" aria-label="Show"><button type="button" data-tab="term">Terminal</button><button type="button" data-tab="log">Log</button><span class="thumb"></span></div>
        <select aria-label="Log of" hidden></select><span class="sv-note"></span>
        <button class="btn sm quiet" type="button" data-sv="shut" hidden>Close terminal</button>
      </div>
      <div class="sv-hint" role="status" hidden></div>
      <div class="sv-keys" role="group" aria-label="Keys a phone does not have" hidden>${SV_KEYS.map(([l, s, name]) => `<button class="btn sm" type="button" data-key="${s}"${name ? ` aria-label="${name}"` : ''}>${l}</button>`).join('')}</div>
      <div class="sv-stage"><div class="sv-term"></div><div class="sv-log" tabindex="0" role="log" aria-label="Log" hidden></div><div class="sv-over" hidden></div></div>
      <div class="lb-empty sv-none" hidden></div>
    </div>`;
    el.addEventListener('click', svClick);
    $('.sv-keys', el).addEventListener('pointerdown', (e) => e.preventDefault()); // the keyboard of the phone stays open
    $('select', el).onchange = (e) => { SV.unit = e.target.value; SV.log = ''; svLog(); };
    new ResizeObserver(svFit).observe($('.sv-stage', el));
  }
  svWatch(); paintServer();
}

// What a phone's keyboard lacks (shown on a touch screen only): the label, what it sends, its name when the label is a sign
const SV_KEYS = [['Ctrl+X', '\\u0018'], ['Ctrl+C', '\\u0003'], ['Esc', '\\u001b'], ['Tab', '\\t'], ['←', '\\u001b[D', 'Left'], ['↑', '\\u001b[A', 'Up'], ['↓', '\\u001b[B', 'Down'], ['→', '\\u001b[C', 'Right']];
function svClick(ev) {
  const b = ev.target.closest('[data-sv], [data-tab], [data-key]'); if (!b) return;
  if (b.dataset.key) { SV.xt?.input(JSON.parse(`"${b.dataset.key}"`)); SV.xt?.focus(); return; }
  if (b.dataset.tab) { SV.tab = b.dataset.tab; paintServer(); if (SV.tab === 'log') svLog(); else { svFit(); SV.xt?.focus(); } return; }
  const k = b.dataset.sv;
  if (k === 'clear') svDo('/clear');
  else if (k === 'pick') setGo('server');
  else if (k === 'open') { SV.shut = false; svStart(); }
  else if (k === 'shut') { SV.shut = true; svDo('/term/close'); }
  else if (k === 'more') {
    const r = b.getBoundingClientRect();
    ctxMenu(r.right - 230, r.bottom + 4, [
      { icon: 'restart', label: 'Check now', run: () => svWatch(true) },
      ...(S.server.local ? [] : ['-', { icon: 'sliders', label: 'Choose another server', run: () => setGo('server') }]),
    ], b);
  }
}

// ---- the stream: only while this view shows and the window is visible
function svWatch(again) {
  if (again || !svOpen() || !S.server?.host) { SV.es?.close(); SV.es = null; }
  clearInterval(SV.logs); SV.logs = null;
  if (!svOpen() || !S.server?.host) return;
  SV.logs = setInterval(() => { if (SV.tab === 'log') svLog(); }, 10000);
  if (SV.es) return;
  const es = SV.es = new EventSource(`/api/server/stream?id=${SV.id}&from=${SV.end}`);
  es.addEventListener('state', (e) => serverArrived(JSON.parse(e.data)));
  es.addEventListener('term', (e) => svOut(JSON.parse(e.data)));
  // Luma restarted, or the line fell away: ask again from where this page is, not from where it was
  es.onerror = () => { es.close(); if (SV.es === es) { SV.es = null; setTimeout(svWatch, 2000); } };
}
document.addEventListener('visibilitychange', () => svWatch());

const svDot = (state) => (state === 'active' ? 'ok' : /ing$/.test(state) ? 'warn' : 'err');
function paintServer() {
  const s = S.server, el = $('#view-server .sv-root'); if (!s || !el) return;
  const set = (sel, h) => { const x = $(sel, el); if (x._h !== h) x.innerHTML = x._h = h; return x; };
  const v = s.sample, on = s.phase === 'up', none = !s.host;
  for (const x of ['.sv-head', '.sv-nums', '.sv-bar', '.sv-stage']) $(x, el).hidden = none;
  set('.sv-none', none ? `${ico('server')}<b>No server picked</b><p>Pick one in Settings, under Your server.</p><button class="btn" type="button" data-sv="pick">Open Settings</button>` : '').hidden = !none;
  if (none) { $('.sv-alerts', el).hidden = true; return; }
  const WORD = { up: ['ok', 'Running'], connecting: ['wait', 'Connecting'], offline: ['wait', 'This computer is offline'], down: ['err', 'Not answering'], refused: ['err', 'Cannot sign in'] }[s.phase];
  $('.sv-head > i', el).className = WORD[0];
  set('.sv-head h2', esc(s.host));
  set('.sv-head div > span', [WORD[1], !on && s.at ? `numbers from ${svAt(s.at)}` : '', s.about?.os, s.about?.user && `signed in as ${s.about.user}`].filter(Boolean).map(esc).join(' · '));
  // what needs a look: what is wrong now, then what happened
  const rows = [...(s.phase === 'refused' ? [['err', s.error]] : []), ...s.alerts.map((a) => [a.kind === 'down' && !a.until ? 'err' : 'warn', svSay(a)]), ...(v?.reboot && on ? [['', 'Updates are installed and wait for a restart of the server']] : [])];
  set('.sv-alerts', rows.slice(0, 4).map(([c, t]) => `<div><i class="${c}"></i><span>${esc(t)}</span></div>`).join('') + (rows.length > 4 ? `<div><i></i><span>${rows.length - 4} more</span></div>` : '') + (s.alerts.some((a) => a.kind !== 'down' || a.until) ? '<button class="btn sm quiet" type="button" data-sv="clear">Clear</button>' : '')).hidden = !rows.length;
  const num = (label, big, small, pct) => `<div class="sv-num"><span>${label}</span><b>${big}</b><small>${small}</small>${pct === undefined ? '' : `<u class="${pct >= 90 ? 'err' : pct >= 75 ? 'warn' : ''}"><s style="transform:scaleX(${(pct || 0) / 100})"></s></u>`}</div>`;
  const mem = v ? Math.round(v.mem.used / v.mem.total * 100) : 0;
  const nums = $('.sv-nums', el); nums.classList.toggle('old', !on);
  set('.sv-nums', v ? num('CPU', v.cpu === null ? '–' : `${v.cpu}%`, `${s.about?.cores || '?'} cores`, v.cpu ?? 0)
    + num('Memory', `${mem}%`, `${svGb(v.mem.used)} of ${svGb(v.mem.total)} GB`, mem)
    + num('Disk', `${v.disk.pct}%`, `${svGb(v.disk.used)} of ${svGb(v.disk.total)} GB`, v.disk.pct)
    + num('Up for', svFor(v.up), `since ${svAt(s.at - v.up * 1000)}`)
    + `<div class="sv-num sv-units"><span>Services</span>${v.units.map((u) => `<div><i class="${svDot(u.state)}"></i>${esc(svUnit(u.name))}<small>${u.state === 'active' ? svFor(u.up) : esc(u.state)}</small></div>`).join('') || '<small>None to watch</small>'}</div>`
    : ['CPU', 'Memory', 'Disk', 'Up for', 'Services'].map((l) => num(l, '–', '&nbsp;')).join(''));
  // the lower half: terminal or log
  const log = SV.tab === 'log', t = s.term;
  $$('.sv-bar [data-tab]', el).forEach((b) => { const x = b.dataset.tab === SV.tab; b.classList.toggle('on', x); b.setAttribute('aria-pressed', x); }); segThumb($('.sv-bar .seg', el));
  const sel = $('.sv-bar select', el), units = v?.units.map((u) => u.name) || [];
  if (!units.includes(SV.unit)) SV.unit = units[0] || '';
  const opts = units.map((u) => `<option value="${esc(u)}"${u === SV.unit ? ' selected' : ''}>${esc(svUnit(u))}</option>`).join('');
  if (sel._h !== opts) sel.innerHTML = sel._h = opts;
  sel.hidden = !log || !units.length;
  set('.sv-note', log ? 'Last 200 lines' : t?.open && s.about?.user === 'root' ? 'You are root: a command runs at once and cannot be undone' : '');
  $('[data-sv="shut"]', el).hidden = log || !t?.open;
  if (!t?.open && !SV.opening) SV.hint = '';
  set('.sv-hint', esc(SV.hint)).hidden = log || !SV.hint;
  $('.sv-keys', el).hidden = log || !t?.open;
  $('.sv-log', el).hidden = !log; $('.sv-term', el).hidden = log;
  const over = log || t?.open ? '' : SV.opening ? '<span class="lb-spin"></span>'
    : `<span>${esc(t ? t.error || 'The terminal is closed' : on ? 'The terminal is closed' : 'The terminal opens when the server answers')}</span>${on || t ? '<button class="btn sm" type="button" data-sv="open">Open terminal</button>' : ''}`;
  set('.sv-over', over).hidden = !over;
  if (!log && on && !t && !SV.shut && svOpen()) svStart(); // the page opens in the server
}

// ---- log
async function svLog() {
  const box = $('.sv-log'), unit = SV.unit; if (!unit || S.server?.phase !== 'up') return;
  let h;
  try { const { lines } = await api('GET', `/api/server/log?unit=${encodeURIComponent(unit)}`); h = lines.map((l) => `<div>${l.at ? `<time>${svAt(l.at)}</time>` : ''}<span>${esc(l.text)}</span></div>`).join('') || '<p>No lines yet</p>'; } catch (e) { h = `<p>${esc(e.message)}</p>`; }
  if (unit !== SV.unit || h === SV.log) return;
  const end = !SV.log || box.scrollHeight - box.scrollTop - box.clientHeight < 40, top = box.scrollTop;
  box.innerHTML = SV.log = h; box.scrollTop = end ? box.scrollHeight : top;
}

// ---- terminal
const svLoad = (() => {
  let p;
  const add = (tag, at) => new Promise((yes, no) => { const e = Object.assign(document.createElement(tag), at); e.onload = yes; e.onerror = () => { p = null; no(new Error('The terminal could not load')); }; document.head.appendChild(e); });
  return () => (p ||= Promise.all([add('link', { rel: 'stylesheet', href: '/vendor/xterm/xterm.css' }), add('script', { src: '/vendor/xterm/xterm.js' }).then(() => add('script', { src: '/vendor/xterm/addon-fit.js' })), document.fonts.load('13px "Geist Mono"')]));
})();
function svTheme() {
  const c = getComputedStyle($('.sv-stage')), mode = currentTheme();
  return { ...SV_ANSI[mode], background: c.backgroundColor, foreground: c.color, cursor: c.color, cursorAccent: c.backgroundColor, selectionBackground: mode === 'dark' ? 'rgba(134,180,230,.35)' : 'rgba(31,95,158,.25)' };
}
async function svReady() {
  await svLoad();
  if (SV.xt) return;
  const xt = SV.xt = new Terminal({ fontFamily: '"Geist Mono", ui-monospace, Consolas, monospace', fontSize: 13, lineHeight: 1.25, scrollback: 5000, cursorBlink: !reduced(), minimumContrastRatio: 4.5, theme: svTheme() });
  SV.fit = new FitAddon.FitAddon(); xt.loadAddon(SV.fit); xt.open($('.sv-term'));
  xt.attachCustomKeyEventHandler((e) => {
    if (e.altKey && !e.ctrlKey && /^\d$/.test(e.key)) return false; // Alt+number: another view of Luma
    const k = e.key.toLowerCase();
    if (!e.ctrlKey || e.altKey) return true;
    if (k === 'v') return false; // the browser pastes, xterm gets the paste
    if (k === 'c' && (e.shiftKey || xt.hasSelection())) {
      if (e.type === 'keydown') { e.preventDefault(); if (xt.hasSelection()) navigator.clipboard.writeText(xt.getSelection()).then(() => xt.clearSelection(), () => toast('Could not copy', true)); }
      return false;
    }
    return true;
  });
  xt.onData((d) => { if (!SV.mute && S.server?.term?.open) { SV.queue += d; svFlush(); } });
  new MutationObserver(() => { xt.options.theme = svTheme(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-palette', 'data-theme'] });
  svFit();
}
async function svFlush() {
  if (SV.sending) return;
  SV.sending = true;
  while (SV.queue) { const text = SV.queue; SV.queue = ''; try { await api('POST', '/api/server/term/type', { text }); } catch (e) { SV.queue = ''; toast(e.message, true); } }
  SV.sending = false;
}
let svSizing = null;
function svFit() {
  if (!SV.xt || S.view !== 'server' || !$('.sv-term')?.offsetHeight) return;
  SV.fit.fit();
  clearTimeout(svSizing);
  svSizing = setTimeout(() => { if (S.server?.term?.open) api('POST', '/api/server/term/size', { cols: SV.xt.cols, rows: SV.xt.rows }).catch(() => {}); }, 200);
}
async function svStart() {
  if (SV.opening) return;
  SV.opening = true; paintServer();
  try { await svReady(); if (S.server.host) serverArrived(await api('POST', '/api/server/term', { cols: SV.xt.cols, rows: SV.xt.rows })); if (S.view === 'server') SV.xt.focus(); } catch (e) { SV.shut = true; toast(e.message, true); }
  SV.opening = false; paintServer();
}
// Output in the order it came: SV.end is how far this page is. A new terminal, or a page that starts over, clears first.
let svOutLine = Promise.resolve();
function svOut(m) {
  svOutLine = svOutLine.then(async () => {
    await svReady();
    const b = Uint8Array.from(atob(m.b), (c) => c.charCodeAt(0));
    if (m.id !== SV.id || m.at !== SV.end) SV.xt.reset();
    SV.id = m.id; SV.end = m.at + b.length;
    if (!b.length) return;
    // old output drawn again can hold questions to the terminal; answering those now would type into the shell
    if (m.fresh) SV.mute++;
    SV.xt.write(b, () => { if (m.fresh) SV.mute--; });
  }).catch((e) => toast(e.message, true));
}
