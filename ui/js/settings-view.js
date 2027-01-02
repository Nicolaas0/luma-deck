// ---- Settings (design/settings-revamp-2026-12-26): a menu that says what each page is set to, one page at a time ----
// The shell (menu, search, stage) is built once and stays; a page's rows are drawn again only when they changed, so an event
// never takes the focus, the scroll or a running animation. What the pages are made of is in ui/settings.js.
const SET_PANES = [
  { id: 'look', icon: 'image', name: 'Look', lead: 'Point at anything to try it on. Click to keep it.' },
  { id: 'work', icon: 'layers', name: 'Sessions', lead: 'Where work starts, and how much of it runs at the same time.' },
  { id: 'notify', icon: 'activity', name: 'Notifications', lead: 'How Luma calls you when a session finishes or needs you.' },
  { id: 'providers', icon: 'bot', name: 'Providers', lead: '' },
  { id: 'chrome', icon: 'globe', name: 'Chrome extension', lead: 'Send a screenshot or a page scan from Chrome straight to a session.' },
  { id: 'server', icon: 'server', name: 'Your server', lead: 'Optional, beta. Run Luma on a Linux server of your own: agents keep working while this computer is off, and you review from your phone.' },
  { id: 'discord', icon: 'user', name: 'Discord', lead: 'Show on your Discord profile that Luma is working. You pick what others can read.' },
  { id: 'mcp', icon: 'package', name: 'MCP servers', lead: 'The tools your sessions can use, from your Claude Code settings and claude.ai connectors.' },
  { id: 'ask', icon: 'lock', name: 'Permissions', lead: 'What has to wait for your yes in the inbox. The rest runs without stopping.' },
];
// The search: [page, where on it, name, other words people look for]
const SET_FIND = [
  ['look', '.theme-row', 'Theme', 'dark light colour color palette spotify discord github solarized catppuccin latte one dope tema gelap terang'],
  ['look', '.ac-row', 'Accent colour', 'color button lime warna aksen'],
  ['look', '.lp-row', 'Logo', 'icon mark favicon taskbar ikon'],
  ['look', '#set-chat-size', 'Chat text size', 'font zoom bigger smaller ukuran huruf teks'],
  ['work', '#set-max-active', 'Sessions at once', 'limit queue parallel slow batas antre'],
  ['work', '#set-cwd', 'Default folder', 'directory path project start'],
  ['notify', '#set-note-row', 'Desktop notifications', 'windows alert browser notifikasi'],
  ['notify', '.st-board', 'Notification sound', 'bell ring mute silent suara bunyi cat'],
  ['providers', '#pv-claude', 'Claude', 'login anthropic api key account plan'],
  ['providers', '#pv-gemini', 'Antigravity', 'gemini google login account'],
  ['providers', '#set-pill', 'Usage in the status bar', 'plan limit quota percent footer kuota'],
  ['chrome', '#ext-folder', 'Extension folder', 'load unpacked install browser'],
  ['chrome', '#ext-key', 'Pairing code', 'connect key browser kode'],
  ['server', '#srv-guide', 'Put Luma on a server', 'vps remote linux tailscale phone hp guide always on laptop off'],
  ['server', '#srv-list', 'Pick a server', 'vps ssh host terminal monitor cpu sync'],
  ['discord', '#dc-on', 'Show Luma on Discord', 'rich presence activity status profile game aktivitas profil'],
  ['discord', '#dc-id', 'Application ID', 'discord developer portal client id'],
  ['mcp', '.mcp-list', 'MCP servers', 'connector tools logo ask first figma docs'],
];

// Sessions at once: settings.maxActiveSessions, read the way server/runner.js maxActive() reads it (0 = no limit).
const MAX_ACTIVE_DEFAULT = 3; // DEFAULT_MAX_ACTIVE in server/runner.js
const maxActive = () => { const v = S.settings?.maxActiveSessions, n = v === undefined || v === null || v === '' ? MAX_ACTIVE_DEFAULT : Number(v); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : MAX_ACTIVE_DEFAULT; };
// a number saved some other way stays in the list; No limit comes last
const maxActiveChoices = () => [...new Set([1, 2, 3, 4, 5, 6, 8, 10, maxActive()])].filter(Boolean).sort((a, b) => a - b).concat(0);
// Permissions: [settings.askBefore key, icon, name, what it covers]. All off unless saved as true.
const ASK_ROWS = [
  ['deletes', 'trash', 'Deleting files', '<span class="m">rm</span>, <span class="m">del</span>, <span class="m">Remove-Item</span>'],
  ['git', 'branch', 'Git history', '<span class="m">commit</span>, <span class="m">push</span>, <span class="m">reset</span>, <span class="m">checkout</span> and similar'],
  ['remote', 'monitor', 'Another machine', '<span class="m">ssh</span>, <span class="m">scp</span>, <span class="m">rsync</span>'],
  ['installs', 'download', 'Installing packages', '<span class="m">npm install</span>, <span class="m">pip install</span>, <span class="m">winget</span>'],
  ['system', 'terminal', 'System changes', 'Stopping processes, registry, execution policy'],
  ['other', 'wrench', 'Other tools', 'Anything that is not a file, shell or MCP tool, such as leaving plan mode'],
  ['mcpRisky', 'external', 'MCP delete or share', 'A tool whose name says delete, trash, share, send or publish'],
];
for (const [key, , name, what] of ASK_ROWS) SET_FIND.push(['ask', `[data-ask-before="${key}"]`, name, `${what.replace(/<[^>]+>/g, '')} permission approve izin`]);
// Discord: [settings.discord key, icon, name, what it does]. The names of your work are off unless picked (server/discord.js DEFAULTS).
const DC_ROWS = [
  ['running', 'layers', 'Sessions working', 'How many are working right now.'],
  ['waiting', 'inbox', 'Waiting for you', 'How many finished or asked you something.'],
  ['time', 'clock', 'Time', 'How long Luma has been working without a break.'],
  ['project', 'briefcase', 'Project name', 'Others can read it. The project of the session that started first.'],
  ['title', 'message', 'Session title', 'Others can read it. The title of the session that started first.'],
];
for (const [key, , name, what] of DC_ROWS) SET_FIND.push(['discord', `[data-dc="${key}"]`, name, `${what} discord profile`]);
const MCP_STATUS = { connected: ['ok', 'Connected'], failed: ['err', 'Failed'], 'needs-auth': ['wait', 'Needs sign-in'], pending: ['off', 'Starting'], disabled: ['off', 'Off'], gone: ['off', 'Not configured'] };

// What had the focus in a part that is drawn again gets it back, with the caret and an open list.
// Call before the redraw; call what it returns after it.
function keepFocus(root) {
  const at = document.activeElement;
  if (!at || !root.contains(at)) return () => {};
  const who = (e) => [e.tagName, e.id, JSON.stringify(e.dataset), e.getAttribute('href') || '', e.closest('.mcp-row')?.dataset.name || ''].join('|');
  const was = who(at), caret = /^(text|password)$/.test(at.type) ? [at.selectionStart, at.selectionEnd, at.selectionDirection] : null;
  const listOpen = at.tagName === 'SELECT' && picker.sel === at;
  return () => {
    const now = $$('button, input, select, a[href]', root).find((e) => who(e) === was);
    if (!now) return;
    now.focus({ preventScroll: true });
    if (caret) now.setSelectionRange(...caret);
    if (listOpen) pickerOpen(now);
  };
}

// ---- small parts
// One pick out of a few: the app's segmented control as a radio group. items: [value, label].
const setSeg = (id, label, items, on) => `<div class="seg st-seg" id="${id}" role="radiogroup" aria-label="${label}"><span class="thumb"></span>${items.map(([v, text]) => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === on}" tabindex="${v === on ? 0 : -1}"${v === on ? ' class="on"' : ''}>${text}</button>`).join('')}</div>`;
// Click or arrow keys pick. The pick shows at once, in place (the thumb slides); onPick saves it.
function wireRadios(group, onPick) {
  const all = $$('[role="radio"]', group);
  const pick = (b) => {
    all.forEach((x) => { const on = x === b; x.setAttribute('aria-checked', on); x.tabIndex = on ? 0 : -1; x.classList.toggle('on', on); });
    b.focus({ preventScroll: true }); segThumb(group); onPick(b.dataset.v, b);
  };
  group.onclick = (ev) => { const b = ev.target.closest('[role="radio"]'); if (b) pick(b); };
  group.onkeydown = (ev) => {
    const i = all.indexOf(document.activeElement), step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (i < 0 || !(step || ev.key === 'Home' || ev.key === 'End')) return;
    ev.preventDefault();
    pick(ev.key === 'Home' ? all[0] : ev.key === 'End' ? all[all.length - 1] : all[(i + step + all.length) % all.length]);
  };
}
// A sound as a drawing: a bar per slice of time, as tall as it is loud, higher up when the note is higher.
const WAVES = {};
function soundWave(id, n) {
  return (WAVES[`${id}|${n}`] ||= (() => {
    const def = SOUNDS[id], W = n * 4 - 1.5, H = 32;
    if (!def) return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<rect x="${i * 4}" y="15" width="2.5" height="2" rx="1"/>`).join('')}</svg>`;
    const at = (pts, t) => { for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const [a, x] = pts[i - 1], [b, y] = pts[i]; return x + (y - x) * ((t - a) / (b - a || 1)); } return pts[pts.length - 1][1]; };
    const notes = def.notes || [], voices = def.voices || [];
    const end = Math.max(...notes.map(([s, , len, , decay]) => s + Math.min(len, 3.2 / decay)), ...voices.map((v) => v.at + v.amp[v.amp.length - 1][0]));
    const cut = Array.from({ length: n }, (_, i) => {
      const t = ((i + .5) / n) * end; let loud = 0, hz = 0;
      for (const [s, f, len, vol, decay, glide] of notes) if (t >= s && t < s + len) { const l = vol * Math.exp(-(t - s) * decay); if (l > loud) { loud = l; hz = f * (1 + glide * Math.max(0, 1 - (t - s) / .06)); } }
      for (const v of voices) { const u = t - v.at; if (u < 0 || u > v.amp[v.amp.length - 1][0]) continue; const l = at(v.amp, u) * (v.trem ? 1 - v.trem[1] * .35 * (1 + Math.sin(2 * Math.PI * v.trem[0] * u)) : 1); if (l > loud) { loud = l; hz = at(v.pitch, u); } }
      return [loud, hz ? Math.log2(hz) : 0];
    });
    const top = Math.max(...cut.map((c) => c[0])), pitch = cut.filter((c) => c[1]).map((c) => c[1]), lo = Math.min(...pitch), span = Math.max(.5, Math.max(...pitch) - lo);
    return `<svg viewBox="0 0 ${W} ${H}" style="--d:${Math.round((end * 1000) / n)}ms" aria-hidden="true">${cut.map(([l, p], i) => {
      const h = 2 + 20 * (l / top) ** .8, y = Math.max(0, Math.min(H - h, H / 2 - h / 2 - (p ? ((p - lo) / span - .5) * 10 : 0)));
      return `<rect style="--i:${i}" x="${i * 4}" y="${y.toFixed(1)}" width="2.5" height="${h.toFixed(1)}" rx="1.25"/>`;
    }).join('')}</svg>`;
  })());
}

// ---- Look: the stage. A small deck and Luma behind it, wearing what is picked, or what the pointer is on.
let setTry = null; // { theme | accent | logo | size } under the pointer, or null
function stagePaint() {
  const st = $('#st-stage');
  if (!st) return;
  const t = themeById(setTry?.theme) || themeById(currentPalette()), own = setTry?.accent !== undefined ? setTry.accent || null : accentChoice();
  const accent = own || t.sw.accent, logo = setTry?.logo || logoChoice(), size = setTry?.size || chatSize();
  const mix = (n) => `color-mix(in srgb, ${t.sw.text} ${n}%, ${t.sw.bg})`;
  const vars = { '--bg': t.sw.bg, '--surface': t.sw.surface, '--well': t.sw.surface, '--text': t.sw.text, '--text-2': mix(82), '--text-3': mix(80), '--text-4': mix(74), '--hairline': mix(14), '--lime': accent, '--primary-fg': textOn(hexRgb(accent)), '--st-bar': t.bar, '--st-sym': t.sym, '--st-z': size };
  for (const k in vars) st.style.setProperty(k, vars[k]);
  st.dataset.mode = t.mode;
  const m = markFor(logo), mark = $('.mark', st);
  if (mark.dataset.logo !== logo || mark.innerHTML === '') { mark.className = m.cls; mark.innerHTML = m.html; mark.dataset.logo = logo; }
  const name = (a) => ACCENTS.find((p) => p.hex === a)?.name || a;
  const head = setTry?.accent !== undefined ? (own ? name(own) : 'Follow theme') : setTry?.logo ? LOGOS.find((l) => l.id === logo).name : setTry?.size ? `${Math.round(size * 100)}% text` : t.name;
  const same = !setTry || (setTry.theme ? t.id === currentPalette() : setTry.logo ? logo === logoChoice() : setTry.size ? size === chatSize() : own === accentChoice());
  $('.st-cap', st).innerHTML = `<b>${esc(head)}</b><span>${same ? 'You are wearing this' : 'Trying it on, click to keep it'}</span>
    <dl><dt>Theme</dt><dd>${esc(t.name)}, ${t.mode}</dd><dt>Accent</dt><dd><i style="background:${accent}"></i>${esc(own ? name(own) : 'From the theme')}</dd><dt>Logo</dt><dd>${esc(LOGOS.find((l) => l.id === logo).name)}</dd></dl>`;
}
// a few still characters behind Luma, as in setup's sky: [left %, top px, character]
const STAGE_SKY = [[4, 30, '+'], [13, 74, '.'], [22, 22, '.'], [31, 58, '*'], [42, 34, '.'], [49, 82, '+'], [55, 18, '.'], [92, 26, '.'], [95, 78, '+'], [-28, 36, '.'], [-16, 88, '*'], [-36, 110, '+'], [-8, 20, '.']];
const bigLuma = () => `<span class="st-luma"><span class="luma-face" style="--lf:168px;--lf-k:1"><span class="lf-ball"><span class="lf-strip">${lumaBall(28, 16, 168)}</span></span><i></i><i></i></span></span>`;
function stageHtml() {
  const crew = S.nakama.slice(0, 5), what = ['Settings page', 'Stock report', 'Login test', 'Release notes', 'Price list'];
  return `<div class="st-pin"><div class="st-stage" id="st-stage" inert>
      <div class="st-cap"></div>
      <div class="st-scene">
        <span class="st-sky" aria-hidden="true">${STAGE_SKY.map(([x, y, c]) => `<i style="left:${x}%;top:${y}px">${c}</i>`).join('')}</span>
        ${bigLuma()}
        <div class="st-win">
          <div class="st-bar"><span class="ob-minimark"><span class="mark"></span></span>${['layers', 'briefcase', 'inbox', 'flag', 'users'].map(ico).join('')}</div>
          <div class="st-in">
            <div class="st-side">${crew.map((n, i) => `<div${i ? '' : ' class="on"'}>${avatar(n.name, n.color, 'sm', n.icon)}<span>${what[i]}</span></div>`).join('')}</div>
            <div class="st-chat"><div class="st-zoom"><p class="u">Make the settings page nicer</p><p class="a">Done. Try a theme, then pick a colour of your own.</p></div>
              <div class="st-act"><span class="p">Approve</span><span class="q">Request changes</span></div></div>
          </div>
        </div>
      </div>
    </div></div>`;
}
function wireStage(pane) {
  const from = (el) => {
    const b = el.closest?.('[data-p], [data-accent], [data-logo], #set-chat-size [data-v]');
    if (!b) return null;
    const d = b.dataset;
    return d.p ? { theme: d.p } : d.logo ? { logo: d.logo } : d.v ? { size: Number(d.v) } : d.accent === 'custom' ? null : { accent: d.accent };
  };
  const show = (next) => { if (JSON.stringify(next) !== JSON.stringify(setTry)) { setTry = next; stagePaint(); } };
  const face = $('.st-luma', pane);
  for (const l of LOGOS) if (l.kind === 'colour') new Image().src = `/logos/${l.id}-20.svg`; // ready before the first try-on
  pane.addEventListener('mouseover', (ev) => show(from(ev.target)));
  pane.addEventListener('mouseleave', () => { show(null); face.style.setProperty('--ex', 0); face.style.setProperty('--ey', 0); });
  pane.addEventListener('focusin', (ev) => { if (ev.target.matches(':focus-visible')) show(from(ev.target)); });
  pane.addEventListener('focusout', () => show(null));
  lumaLooks(pane, face);
}
// Luma looks at the pointer while it is over el
function lumaLooks(el, face) {
  el.addEventListener('pointermove', (ev) => {
    if (reduced()) return;
    const r = face.getBoundingClientRect(), dx = ev.clientX - r.left - r.width / 2, dy = ev.clientY - r.top - r.height / 2, far = Math.hypot(dx, dy) || 1, k = Math.min(1, far / 160);
    face.style.setProperty('--ex', ((dx / far) * k).toFixed(2)); face.style.setProperty('--ey', ((dy / far) * k).toFixed(2));
  });
}
function lumaNods(root = $('#st-stage')) {
  const f = $('.st-luma .luma-face', root);
  if (!f || reduced()) return;
  f.classList.add('lf-talk'); clearTimeout(f._t); f._t = setTimeout(() => f.classList.remove('lf-talk'), 900);
}
function lookHtml() {
  return `<div class="set-row theme-row"><div class="sr-l"><b>Theme</b><small>The moon button in the status bar (on a phone: in More) flips between the last light and the last dark one you used.</small></div>${themeCards()}</div>
    ${brandRows()}
    <div class="set-row"><div class="sr-l"><b>Chat text size</b><small>The conversation in a session. Icons, code and spacing grow with the text.</small></div>
      ${setSeg('set-chat-size', 'Chat text size', CHAT_SIZES.map((v) => [v, `${Math.round(v * 100)}%`]), chatSize())}</div>`;
}
function wireLook(box) {
  wireBrandRows(box, (patch, { live, focus }) => {
    if (live) { S.settings = { ...S.settings, ...patch }; applyBrand(); stagePaint(); return; } // the picker previews as you drag, saves when it closes
    lumaNods(); saveBrand(patch, focus);
  });
  wireThemeCards(box, (id, ev) => {
    $$('.tp-card[data-p]', box).forEach((b) => b.setAttribute('aria-pressed', b.dataset.p === id));
    if (currentPalette() !== id) { setPalette(id, ev); lumaNods(); }
    setTimeout(renderSettings, 380);
  });
  wireRadios($('#set-chat-size', box), (v) => { PREF.chatSize = Number(v); savePref(); applyChatSize(); setNav(); stagePaint(); });
}

// ---- Sessions: a seat for each session that may work, with who sits on it now
function seatsHtml() {
  const max = maxActive(), on = S.sessions.filter((s) => !s.queued && !isChat(s) && ['starting', 'running'].includes(s.status)), wait = S.sessions.filter((s) => s.queued).length;
  const free = Math.max(0, max - on.length);
  const seat = (s) => `<div class="st-seat">${avatar(whoName(s), whoColor(s), '', whoIcon(s))}<span><b>${esc(whoName(s) || 'Session')}</b><small title="${esc(s.title || '')}">${esc(s.title || 'Working')}</small></span></div>`;
  return `<div class="st-count"><b>${on.length}</b><span>working now${max ? `, ${free} seat${free === 1 ? '' : 's'} free` : ', and always room for one more'}${wait ? `, ${wait} in the queue` : ''}</span></div>
    <div class="st-seats">${on.map(seat).join('')}${'<div class="st-seat free"><i></i><span><small>Free</small></span></div>'.repeat(max ? free : 1)}</div>`;
}
// Also called when a session starts or stops (ui/js/connect.js): the seats alone.
function seatsPaint() {
  const box = $('#st-seats'); if (!box) return;
  const html = seatsHtml(); if (box._html !== html) { box.innerHTML = html; box._html = html; }
}
function workHtml() {
  const cwd = S.settings?.defaultCwd || '';
  return `<div class="set-row stack"><div class="sr-l"><b>Sessions at once</b><small>The rest wait in a queue. A session that waits for you gives its seat away. More at once can slow this computer.</small></div>
      ${setSeg('set-max-active', 'Sessions at once', maxActiveChoices().map((v) => [v, v || 'No limit']), maxActive())}
      <div id="st-seats"></div></div>
    <div class="set-row"><div class="sr-l"><b>Default folder</b><small>New sessions start here. Picking a project for a new session changes it too.</small></div>
      <div class="sr-r"><span class="path" title="${esc(cwd)}"><bdi>${esc(cwd || 'Not set')}</bdi></span><button type="button" class="btn" id="set-cwd">${ico('folder')}Change…</button></div></div>`;
}
function wireWork(box) {
  $('#st-seats', box)._html = null; seatsPaint();
  wireRadios($('#set-max-active', box), async (v) => {
    const was = S.settings, patch = { maxActiveSessions: Number(v) };
    S.settings = { ...was, ...patch }; seatsPaint(); setNav();
    try { await api('PUT', '/api/settings', patch); } catch (e) { S.settings = was; toast(e.message, true); setPaint('work', true); setNav(); }
  });
  $('#set-cwd', box).onclick = async (ev) => {
    const btn = ev.currentTarget; busy(btn, true);
    try {
      const next = (await pickFolder({ start: S.settings?.defaultCwd })).path;
      if (next) { S.settings = { ...S.settings, defaultCwd: next }; await api('PUT', '/api/settings', { defaultCwd: next }); }
    } catch (e) { toast(e.message, true); }
    busy(btn, false); renderSettings();
  };
}

// ---- Notifications: the board of sounds
const soundIs = () => { const id = soundChoice(); return { id, name: SOUNDS[id]?.name || 'No sound', note: SOUNDS[id]?.note || 'Notifications stay silent' }; };
const soundNow = () => { const s = soundIs(); return `<span class="st-wave" data-s="${s.id}">${soundWave(s.id, 64)}</span><span class="st-nm"><b>${esc(s.name)}</b><small>${esc(s.note)}</small></span><button type="button" class="btn" id="set-sound-play" ${s.id === 'off' ? 'disabled' : ''}>${ico('play')}Play</button>`; };
function notifyHtml() {
  const notif = !('Notification' in window) ? 'unsupported' : Notification.permission, on = soundChoice();
  const tile = (id, name) => `<button type="button" role="radio" class="st-snd" data-v="${id}" aria-checked="${id === on}" tabindex="${id === on ? 0 : -1}" title="${esc(SOUNDS[id]?.note || 'Notifications stay silent')}"><span class="st-wave" data-s="${id}">${soundWave(id, 26)}</span><b>${esc(name)}</b></button>`;
  const ids = Object.keys(SOUNDS), bells = ids.filter((id) => SOUNDS[id].notes), fun = ids.filter((id) => SOUNDS[id].voices);
  return `<div class="set-row" id="set-note-row"><div class="sr-l"><b>Desktop notifications</b><small>A note when a session finishes or needs you while the window is in the background.</small></div>
      <div class="sr-r">${notif === 'granted' ? '<span class="pill ok"><span class="dot"></span>On</span>' : notif === 'denied' ? '<small class="hint2">Allow it in the window settings</small><span class="pill err">Blocked</span>' : notif === 'unsupported' ? '<span class="pill off">Not available</span>' : '<button type="button" class="btn" id="set-notif">Turn on</button>'}</div></div>
    <div class="set-row stack"><div class="sr-l"><b>Sound</b><small>Click one to hear it and keep it.</small></div>
      <div class="st-now">${soundNow()}</div>
      <div class="st-board" role="radiogroup" aria-label="Notification sound"><h4>Bells and taps</h4><div>${bells.map((id) => tile(id, SOUNDS[id].name)).join('')}${tile('off', 'No sound')}</div><h4>Playful</h4><div>${fun.map((id) => tile(id, SOUNDS[id].name)).join('')}</div></div></div>`;
}
function wireNotify(box) {
  const play = () => {
    const id = soundChoice(); playSound(id);
    for (const w of $$(`.st-wave[data-s="${id}"]`, box)) { w.classList.remove('play'); void w.offsetWidth; w.classList.add('play'); }
  };
  const wirePlay = () => { $('#set-sound-play', box).onclick = play; };
  wirePlay();
  wireRadios($('.st-board', box), (v) => { PREF.sound = v; savePref(); $('.st-now', box).innerHTML = soundNow(); wirePlay(); setNav(); play(); });
  const ask = $('#set-notif', box);
  if (ask) ask.onclick = async () => { try { await Notification.requestPermission(); } catch {} renderSettings(); };
}

// ---- Providers (design/providers-2026-12-26, 3 "Kabel"): Luma with a cable to each provider, plugged in when it is connected.
// A click on a provider opens its rows under the stage (S.provOpen); what those are is in onboarding-providers.js and gemini.js.
const provIds = () => [S.claude && 'claude', S.gemini && 'gemini'].filter(Boolean); // none from a server before them
// { name, on: plugged in, sub, tone, use: its limits, act: [what, label] }
function provNode(id) {
  if (id === 'claude') {
    const c = S.claude, v = claudeView(claudeInSettings().w, { settings: true }), [tone, word] = v.pill, on = obClaudeOn();
    const how = { key: 'API key', env: 'Set on this computer' }[c.via] || (c.plan ? (/ plan$/i.test(c.plan) ? c.plan : `${c.plan} plan`) : 'Claude Code login');
    if (tone === 'wait') return { name: 'Claude', on, sub: word };
    if (on) return { name: 'Claude', on, sub: v.error ? 'Needs a look' : how, tone: v.error && 'err', use: S.usage };
    return { name: 'Claude', on, sub: tone === 'err' ? word : 'Unplugged', tone: tone === 'err' && 'err', act: ['open', tone === 'err' ? 'Fix' : 'Connect'] };
  }
  const g = S.gemini, [tone, word] = geminiState(g), name = 'Antigravity', n = g.models?.length || 0;
  if (tone === 'wait') return { name, sub: 'Waiting for Google', act: ['cancel', 'Cancel'] };
  if (tone === 'ok') return { name, on: true, sub: g.error ? 'Needs a look' : `${n} model${n === 1 ? '' : 's'}`, tone: g.error && 'err', use: S.agUsage };
  if (!g.checked) return { name, sub: word };
  if (!g.installed || !g.supported) return { name, sub: g.installed ? 'CLI too old' : 'CLI not installed', tone: tone === 'err' && 'err', act: ['open', g.installed ? 'Update' : 'Install'] };
  return { name, sub: g.error ? 'Did not connect' : 'Unplugged', tone: g.error && 'err', act: ['connect', 'Connect'] };
}
function provNodeHtml(id, p) {
  const h = p.use?.available ? p.use.fiveHour?.percent ?? null : null, w = p.use?.available ? p.use.week?.percent ?? null : null, pct = h ?? w;
  const open = S.provOpen === id, tip = [h != null && `${Math.round(h)}% of the current ${id === 'claude' ? 'session' : '5 hours'}`, w != null && `${Math.round(w)}% of the week`].filter(Boolean).join(', ');
  return `<button type="button" class="pv-open" data-do="toggle" aria-expanded="${open}" aria-controls="set-${id}"${tip ? ` title="Used: ${tip}"` : ''}><img src="/logos/providers/${PROVIDER_MARKS[id]}" width="36" height="36" alt=""><span class="pv-tx"><b>${p.name}</b><small${p.tone ? ` class="${p.tone}"` : ''}>${esc(p.sub)}</small></span>${pct == null ? '' : `<span class="pv-pc"><b class="t-${usedTone(pct)}">${Math.round(pct)}%</b><small>${h == null ? 'of the week' : 'used'}</small></span>`}${p.act ? '' : ico('chevron')}</button>${p.act ? `<button type="button" class="btn${p.act[0] === 'cancel' ? '' : ' primary'}" data-do="${p.act[0]}" aria-label="${p.act[1]} ${p.name}">${p.act[1]}</button>` : ''}`;
}
// The cables, from where Luma and the providers stand now. Beside each other on a wide page, down the left edge on a narrow one.
function provCables() {
  const st = $('#pv-stage'), svg = $('svg.pv-wires', st); if (!st?.clientWidth) return; // the page is not open: setShow draws them
  const o = st.getBoundingClientRect(), f = $('.st-luma', st).getBoundingClientRect(), tall = f.bottom - o.top < $('.pv-nd', st).getBoundingClientRect().top - o.top;
  const html = $$('.pv-nd', st).map((nd, i) => {
    const r = nd.getBoundingClientRect(), x = r.left - o.left - 1, y = r.top - o.top - 1 + r.height / 2, on = nd.classList.contains('on');
    const sx = tall ? f.left - o.left + f.width / 2 : f.right - o.left + 1, sy = tall ? f.bottom - o.top + 2 : f.top - o.top + f.height / 2, gx = 12 + (1 - i) * 10;
    const ex = on ? x - 18 : x - 128, ey = on ? y : y + 14;
    const d = tall ? `M${sx} ${sy} C ${sx} ${sy + 26}, ${gx} ${sy - 6}, ${gx} ${sy + 40} V ${on ? `${y - 12} Q ${gx} ${y}, ${gx + 12} ${y} H ${x - 10}` : y - 34}`
      : on ? `M${sx} ${sy} C ${sx + (ex - sx) * .45} ${sy}, ${sx + (ex - sx) * .5} ${ey}, ${ex} ${ey}` : `M${sx} ${sy} C ${sx + (ex - sx) * .5} ${sy}, ${sx + (ex - sx) * .45} ${ey + 8}, ${ex} ${ey}`;
    const end = on ? `<rect class="pv-end" x="${x - (tall ? 10 : 18)}" y="${y - 9}" width="${tall ? 10 : 18}" height="18" rx="${tall ? 4 : 5}"/>`
      : `<g class="pv-end" transform="translate(${tall ? `${gx} ${y - 34}) rotate(90) scale(.8` : `${ex} ${ey}) rotate(-7`})"><rect y="-11" width="24" height="22" rx="6"/><rect x="24" y="-7" width="10" height="3.5" rx="1.5"/><rect x="24" y="3.5" width="10" height="3.5" rx="1.5"/></g><circle class="pv-hole" cx="${x}" cy="${y}" r="9"/>`;
    return `<g class="pv-w ${nd.dataset.id}${on ? ' on' : ''}"><path d="${d}"/>${on ? `<path class="pv-run" d="${d}"/>` : ''}${end}</g>`;
  }).join('');
  if (svg._html !== html) { svg.innerHTML = html; svg._html = html; }
}
// The stage and the open rows, each part only when it changed. Also called when a limit or an account changes.
function provPaint() {
  const st = $('#pv-stage'); if (!st || setupShowing()) return;
  for (const id of provIds()) {
    const nd = $(`#pv-${id}`, st), p = provNode(id), html = provNodeHtml(id, p), was = nd.classList.contains('on');
    if (nd._html !== html) { const refocus = keepFocus(nd); nd.innerHTML = html; nd._html = html; refocus(); }
    nd.classList.toggle('on', !!p.on); nd.classList.toggle('open', S.provOpen === id);
    if (p.on && !was && nd._drawn && S.view === 'settings') lumaNods(st); // just plugged in
    nd._drawn = true;
    $(`#set-${id}`).hidden = S.provOpen !== id;
  }
  const box = $('#set-gemini');
  if (box) {
    const html = geminiDetails();
    if (box._html !== html) { const refocus = keepFocus(box); box.innerHTML = html; box._html = html; wireGeminiRows(box, { post: geminiPost }); refocus(); }
  }
  provCables();
}
function providersHtml() {
  return `<div class="pv-stage" id="pv-stage"><svg class="pv-wires" aria-hidden="true"></svg><div class="pv-luma" aria-hidden="true">${bigLuma()}</div><div class="pv-nds">${provIds().map((id) => `<div class="pv-nd" id="pv-${id}" data-id="${id}"></div>`).join('')}</div></div>
    ${S.claude ? claudeSection() : ''}${S.gemini ? '<section class="set-sec" id="set-gemini" hidden></section>' : ''}
    <section class="set-sec"><div class="set-row"><div class="sr-l"><b>Usage in the status bar</b></div>
      <label class="switch"><input type="checkbox" id="set-pill" aria-label="Usage in the status bar" ${PREF.hideUsagePill ? '' : 'checked'}><span></span></label></div></section>`;
}
function wireProviders(box) {
  if (S.claude) wireClaudeSection();
  const st = $('#pv-stage', box);
  st.onclick = (ev) => {
    const b = ev.target.closest('[data-do]'); if (!b) return;
    const id = b.closest('.pv-nd').dataset.id, what = b.dataset.do;
    if (what === 'connect') return geminiConnectAsk();
    if (what === 'cancel') return geminiPost('cancel');
    S.provOpen = what === 'toggle' && S.provOpen === id ? '' : id;
    provPaint();
    if (S.provOpen) $(`#set-${id}`).scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
  };
  lumaLooks(st, $('.luma-face', st));
  provPaint();
  $('#set-pill', box).onchange = (ev) => { PREF.hideUsagePill = !ev.target.checked; savePref(); renderUsagePill(); };
}

// ---- Chrome extension: install once, in three steps
function chromeHtml() {
  const x = S.extension;
  return `<ol class="st-steps">
      <li><div class="sr-l"><b>Open the extensions page</b><small>Paste <span class="m">chrome://extensions</span> in Chrome's address bar and turn on Developer mode, top right.</small></div>
        <div class="sr-r"><button type="button" class="btn" id="ext-url">${ico('clipboard')}Copy address</button></div></li>
      <li><div class="sr-l"><b>Load the extension</b><small>Press Load unpacked and pick this folder.</small><span class="path" title="${esc(x?.folder || '')}"><bdi>${esc(x?.folder || '…')}</bdi></span></div>
        ${AWAY ? '' : `<div class="sr-r"><button type="button" class="btn" id="ext-folder" ${x ? '' : 'disabled'}>${ico('folder')}Open</button></div>`}</li>
      <li><div class="sr-l"><b>Pair it with Luma</b><small>Paste this code in the extension's box. Only the extension with this code can send here.</small><span class="st-code" id="ext-key">${esc(x?.key || '…')}</span></div>
        <div class="sr-r"><button type="button" class="btn quiet" id="ext-renew">New code</button><button type="button" class="btn" id="ext-copy" ${x ? '' : 'disabled'}>${ico('clipboard')}Copy code</button></div></li>
    </ol>
    <p class="set-note">After that: take a screenshot, or scan what on the page gets looked at first and what to fix, write a prompt, and it starts a session here or goes to one as a follow-up.</p>`;
}
function wireChrome(box) {
  const copy = async (text, done, fail) => { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast(fail, true); } };
  $('#ext-url', box).onclick = () => copy('chrome://extensions', 'Address copied.', 'Could not copy; type chrome://extensions in Chrome.');
  if (!AWAY) $('#ext-folder', box).onclick = async () => { try { await api('POST', '/api/open-path', { path: S.extension.folder }); } catch (e) { toast(e.message, true); } };
  $('#ext-copy', box).onclick = () => copy(S.extension.key, 'Pairing code copied.', 'Could not copy; select the code and copy it.');
  $('#ext-renew', box).onclick = async () => {
    const a = await modal({ title: 'Make a new pairing code?', body: 'The extension stops working until you paste the new code in its box.', icon: 'lock',
      actions: [{ id: 'renew', label: 'New code', kind: 'danger', lead: true }, { id: 'cancel', label: 'Keep this one', kind: 'primary', focus: true }] });
    if (a !== 'renew') return;
    try { S.extension = await api('POST', '/api/extension/renew'); toast('New pairing code made.'); } catch (e) { toast(e.message, true); }
    renderSettings();
  };
}

// ---- Your server: how to put Luma on one, and which one this computer uses (ui/js/server.js, docs/SERVER.md)
const SRV_GUIDE = 'https://github.com/Nicolaas0/luma-deck/blob/main/docs/SERVER.md';
// [tone, word, what to know about it]
function srvState() {
  const s = S.server;
  if (s.phase === 'up') return ['ok', 'Running', s.about?.luma ? 'Luma runs on it.' : 'Luma was not found on it, or Tailscale does not open it yet. Numbers, alerts and the terminal work.'];
  if (s.phase === 'offline') return ['off', 'Offline', 'This computer has no internet.'];
  if (s.phase === 'connecting') return ['wait', 'Connecting', ''];
  return s.phase === 'refused' ? ['err', 'Cannot sign in', s.error] : ['err', 'Not answering', s.error];
}
function serverHtml() {
  const s = S.server;
  if (!s) return '<p class="set-note">There is no Server page in this Luma.</p>';
  if (s.local) return `<div class="set-row"><div class="sr-l"><b>This Luma runs on your server</b><small>Its numbers, log and terminal are on the Server page.</small></div><div class="sr-r"><button type="button" class="btn" data-srv="open">Open Server</button></div></div>`;
  const row = (h) => {
    if (h !== s.host) return `<div class="set-row"><div class="sr-l"><b>${esc(h)}</b></div><div class="sr-r"><button type="button" class="btn" data-srv-host="${esc(h)}" aria-label="Use ${esc(h)}">Use this server</button></div></div>`;
    const [tone, word, say] = srvState();
    return `<div class="set-row"><div class="sr-l"><b>${esc(h)} <span class="pill ${tone}"><span class="dot"></span>${word}</span></b>${say ? `<small>${esc(say)}</small>` : ''}</div><div class="sr-r"><button type="button" class="btn quiet" data-srv-host="" aria-label="Stop using ${esc(h)}">Stop using</button><button type="button" class="btn" data-srv="open">Open Server</button></div></div>`;
  };
  return `<ol class="st-steps">
      <li><div class="sr-l"><b>Put Luma on the server</b><small>You need a Linux server, its login and a free Tailscale account. The guide has every command. Only want to watch a server? Skip this step.</small></div>
        <div class="sr-r"><a class="btn" id="srv-guide" href="${SRV_GUIDE}" target="_blank" rel="noopener noreferrer">${ico('external')}Open the guide</a></div></li>
      <li><div class="sr-l"><b>Let this computer in</b><small>Add the server to the SSH config on this computer, then connect once from a terminal. Luma uses that key and never asks for a password.</small><span class="path"><bdi>~/.ssh/config</bdi></span></div></li>
      <li id="srv-list"><div class="sr-l"><b>Pick it here</b><small>A server icon then appears in the top bar. Its menu opens the numbers, alerts and a terminal; with Luma on it also Sync all and, in the desktop app, Laptop or VPS.</small></div>
        <div class="sr-r"><button type="button" class="btn quiet" data-srv="look">${ico('restart')}Look again</button></div></li>
    </ol>
    ${s.hosts.map(row).join('') || '<p class="set-note">No server in the SSH config yet.</p>'}`;
}
function wireServer(box) {
  box.onclick = async (ev) => {
    const b = ev.target.closest('button[data-srv], button[data-srv-host]'); if (!b) return;
    if (b.dataset.srv === 'open') return showView('server');
    const look = b.dataset.srv === 'look', host = look ? S.server.host : b.dataset.srvHost;
    if (!look) SV.shut = false; // the terminal of another server opens by itself
    busy(b, true);
    await svDo('', { host }, 'PUT');
    if (b.isConnected) busy(b, false);
    if (look) toast(S.server.hosts.length ? `${S.server.hosts.length} server${S.server.hosts.length === 1 ? '' : 's'} in the SSH config.` : 'No server in the SSH config yet.');
  };
}

// ---- Discord: the profile as others see it, and a switch for each thing on it (server/discord.js)
const DC_DEFAULTS = { on: false, appId: '', running: true, waiting: false, time: true, project: false, title: false, idle: false }; // DEFAULTS in server/discord.js
const dcCfg = () => ({ ...DC_DEFAULTS, ...S.settings?.discord });
// [tone, word, what to do about it]
function dcState() {
  const d = S.discord, c = dcCfg();
  if (!d) return ['wait', 'Restart needed', 'Restart Luma once (quit from the tray, open it again) to use this.'];
  if (!c.on) return ['off', 'Off', 'Nothing is sent to Discord.'];
  if (!c.appId) return ['wait', 'Needs an ID', 'Paste your Application ID below.'];
  if (d.link === 'error') return ['err', 'Refused', `Discord said: ${d.error} Check the Application ID.`];
  if (d.link !== 'on') return ['wait', 'Looking for Discord', 'Open the Discord app on this computer. Luma looks again every 30 seconds.'];
  if (d.error) return ['err', 'Not shown', `Discord said: ${d.error}`];
  return ['ok', 'Connected', [d.user && `As ${d.user}.`, d.sample && (c.idle ? 'It says Idle now, because nothing is running.' : 'Hidden now, because nothing is running.')].filter(Boolean).join(' ')];
}
function dcLiveHtml() {
  const d = S.discord, c = dcCfg(), p = d?.preview, [tone, word, say] = dcState(), lines = [p?.details, p?.state].filter(Boolean);
  const mins = p?.since ? Math.floor((Date.now() - p.since) / 60000) : 84, clock = `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
  return `<div class="dc-card"><small>${d && !d.sample ? 'On your profile' : 'Example, nothing is running'}</small><div><img src="/logos/${logoChoice()}.svg" width="56" height="56" alt=""><span><b>Luma</b>${lines.map((l) => `<span>${esc(l)}</span>`).join('')}${c.time ? `<span class="dc-time">${clock} elapsed</span>` : ''}</span></div></div>
    <div class="dc-say" role="status"><span class="pill ${tone}"><span class="dot"></span>${word}</span><p>${esc(say)}</p></div>`;
}
// Also called when the server says something changed (ui/js/connect.js): the card and the state alone.
function dcPaint() {
  const box = $('#dc-live'); if (!box) return;
  const html = dcLiveHtml(); if (box._html !== html) { box.innerHTML = html; box._html = html; }
  setNav();
}
function discordHtml() {
  const c = dcCfg(), draft = S.dcDraft ?? c.appId;
  return `<div id="dc-live"></div>
    <label class="set-row dc-row"><span class="sr-l"><b>Show Luma on Discord</b><small>Off means nothing leaves this computer.</small></span><span class="switch"><input type="checkbox" id="dc-on" data-dc="on" ${c.on ? 'checked' : ''}><span></span></span></label>
    <h3 class="dc-h">What it shows</h3>
    ${DC_ROWS.map(([key, icon, name, what]) => `<label class="set-row st-ask"><span class="st-ic">${ico(icon)}</span><span class="sr-l"><b>${name}</b><small>${what}</small></span>
      <span class="switch"><input type="checkbox" data-dc="${key}" aria-label="Show on Discord: ${name}" ${c[key] ? 'checked' : ''}><span></span></span></label>`).join('')}
    <div class="set-row"><div class="sr-l"><b>When nothing is running</b><small>Hidden leaves room for a game or your music.</small></div>${setSeg('dc-idle', 'When nothing is running', [['hide', 'Hidden'], ['idle', 'Show Idle']], c.idle ? 'idle' : 'hide')}</div>
    <div class="set-row stack"><div class="sr-l"><b>Application ID</b><small>Once: open the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">Discord Developer Portal</a>, press New Application and call it Luma. That name and its icon are what Discord shows. Copy the Application ID here; it is not a secret.</small></div>
      <form class="dc-id" id="dc-form"><input type="text" id="dc-id" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="17 to 20 digits" aria-label="Application ID" value="${esc(draft)}"><button class="btn">Save</button></form></div>`;
}
function wireDiscord(box) {
  $('#dc-live', box)._html = null; dcPaint();
  const save = async (patch) => {
    const was = S.settings;
    S.settings = { ...was, discord: { ...dcCfg(), ...patch } }; dcPaint();
    try { S.settings = await api('PUT', '/api/settings', { discord: S.settings.discord }); dcPaint(); return true; } catch (e) { S.settings = was; toast(e.message, true); setPaint('discord', true); return false; }
  };
  $$('input[data-dc]', box).forEach((sw) => sw.onchange = () => save({ [sw.dataset.dc]: sw.checked }));
  wireRadios($('#dc-idle', box), (v) => save({ idle: v === 'idle' }));
  $('#dc-id', box).oninput = (ev) => { S.dcDraft = ev.target.value; };
  $('#dc-form', box).onsubmit = async (ev) => {
    ev.preventDefault();
    if (await save({ appId: $('#dc-id', box).value.trim() })) { delete S.dcDraft; toast(dcCfg().appId ? 'Application ID saved.' : 'Application ID removed.'); renderSettings(); }
  };
}

// ---- MCP servers
function mcpHtml() {
  const m = S.mcp || { servers: [] };
  const servers = [...m.servers].sort((a, b) => String(a.scope).localeCompare(String(b.scope)) || String(a.title).localeCompare(String(b.title)));
  const row = (s) => {
    const [tone, label] = MCP_STATUS[s.status] || ['off', s.status];
    const where = s.type === 'stdio' ? (s.command || '').split(/[\\/]/).pop() : (() => { try { return new URL(s.url).hostname; } catch { return s.url; } })();
    const meta = [s.scope === 'claudeai' ? 'claude.ai connector' : s.scope ? `${s.scope} config` : '', s.tools ? `${s.tools} tool${s.tools > 1 ? 's' : ''}` : '', /^\d/.test(s.version || '') ? `v${s.version}` : '', where].filter(Boolean).join(' · ');
    const from = s.logoFrom === 'custom' ? 'your logo' : s.logoFrom === 'app' ? 'logo from the app' : s.logoFrom === 'web' ? 'logo from the web' : 'no logo yet';
    return `<div class="mcp-row${s.status === 'gone' ? ' gone' : ''}" data-name="${esc(s.name)}">
      <button type="button" class="mcp-pic" data-a="upload" title="Upload a logo (now: ${from})" aria-label="Upload a logo for ${esc(s.title)}">${mcpLogo({ name: s.label || s.title, logo: s.logoUrl })}<span class="mcp-edit">${ico('image')}</span></button>
      <div class="mcp-txt">
        <b>${esc(s.label || s.title || s.name)}</b>
        <small title="${esc(s.command || s.url || '')}">${esc(meta)}</small>
        ${s.error ? `<small class="mcp-err">${esc(s.error)}</small>` : ''}
      </div>
      <div class="mcp-act">
        <button type="button" class="btn icon quiet sm" data-a="fetch" title="Find the logo again" aria-label="Find the logo for ${esc(s.title)} again">${ico('restart')}</button>
        ${s.logoFrom === 'custom' ? `<button type="button" class="btn icon quiet sm" data-a="reset" title="Back to the found logo" aria-label="Remove your logo for ${esc(s.title)}">${ico('undo')}</button>` : ''}
      </div>
      <span class="mcp-st ${tone}"><i></i>${esc(label)}</span>
      <label class="mcp-ask" title="Every call to this server waits for you in the inbox"><span>Ask first</span><span class="switch"><input type="checkbox" data-ask ${s.askFirst ? 'checked' : ''} aria-label="Ask before ${esc(s.title)} runs"><span></span></span></label>
    </div>`;
  };
  const live = servers.filter((s) => s.status !== 'gone'), gone = servers.filter((s) => s.status === 'gone');
  return `<div class="st-bar2"><span>${m.scanning ? '<i class="spark"></i>Reading your servers…' : m.scannedAt ? `Read ${esc(ago(m.scannedAt))}` : 'Not read yet'}</span><button type="button" class="btn" id="mcp-scan" ${m.scanning ? 'disabled' : ''}>${ico('restart')}Read again</button></div>
    ${m.error ? `<p class="set-note err">${ico('alert')}${esc(m.error)}</p>` : ''}
    <div class="mcp-list">${live.map(row).join('') || `<p class="set-note">${m.scanning ? 'Reading your servers…' : 'No MCP servers found. Add one with <span class="m">claude mcp add</span>, then read again.'}</p>`}
      ${gone.length ? `<details class="mcp-gone"${S.mcpGone ? ' open' : ''}><summary>${ico('chevron')}Not configured now<span>${gone.length}</span></summary>${gone.map(row).join('')}</details>` : ''}</div>
    <p class="set-note">MCP tools run without asking. "Ask first" makes every call to a server wait for you; to stop only deleting or sharing tools, use <button type="button" class="hm-link" data-go="ask">Permissions</button>.</p>`;
}
let mcpTarget = null; // the server a picked logo file is for
function wireMcp(box) {
  $('#mcp-scan', box).onclick = async () => { try { S.mcp = await api('POST', '/api/mcp/scan'); } catch (e) { toast(/not found/i.test(e.message) ? 'Restart Luma once (quit from the tray, open it again) to read MCP servers.' : e.message, true); } renderSettings(); };
  const gone = $('.mcp-gone', box), list = $('.mcp-list', box);
  if (gone) gone.ontoggle = () => { S.mcpGone = gone.open; };
  $('[data-go]', box).onclick = () => setGo('ask');
  list.onchange = async (ev) => {
    const sw = ev.target.closest('input[data-ask]'); if (!sw) return;
    try { S.mcp = await api('PUT', '/api/mcp/ask', { name: sw.closest('.mcp-row').dataset.name, ask: sw.checked }); setNav(); } catch (e) { toast(/not found/i.test(e.message) ? 'Restart Luma once to change this.' : e.message, true); sw.checked = !sw.checked; }
  };
  list.onclick = async (ev) => {
    const b = ev.target.closest('[data-a]'); if (!b) return;
    const name = b.closest('.mcp-row').dataset.name;
    if (b.dataset.a === 'upload') { mcpTarget = name; $('#mcp-file').click(); return; }
    busy(b, true);
    try { S.mcp = await api('POST', b.dataset.a === 'reset' ? '/api/mcp/logo/reset' : '/api/mcp/logo/fetch', { name }); } catch (e) { toast(e.message, true); }
    busy(b, false); renderSettings();
  };
}

// ---- Permissions
const askOn = () => ASK_ROWS.filter(([key]) => S.settings?.askBefore?.[key] === true);
const askSum = () => { const n = askOn().length; return n ? `<b>${n} of ${ASK_ROWS.length}</b><span>kinds of step wait for you. Everything else runs.</span>` : '<b>Nothing waits</b><span>Sessions run every step by themselves, like the Claude extension.</span>'; };
function askHtml() {
  return `<div class="st-count" id="st-ask-sum" role="status">${askSum()}</div>
    ${ASK_ROWS.map(([key, icon, name, what]) => `<label class="set-row st-ask"><span class="st-ic">${ico(icon)}</span><span class="sr-l"><b>${name}</b><small>${what}</small></span>
      <span class="switch"><input type="checkbox" data-ask-before="${key}" aria-label="Ask before: ${name}" ${S.settings?.askBefore?.[key] === true ? 'checked' : ''}><span></span></span></label>`).join('')}`;
}
function wireAsk(box) {
  $$('input[data-ask-before]', box).forEach((sw) => sw.onchange = async () => {
    const was = S.settings, askBefore = Object.fromEntries(ASK_ROWS.map(([key]) => [key, $(`input[data-ask-before="${key}"]`, box).checked]));
    S.settings = { ...was, askBefore }; $('#st-ask-sum', box).innerHTML = askSum(); setNav();
    try { await api('PUT', '/api/settings', { askBefore }); } catch (e) { S.settings = was; toast(e.message, true); setPaint('ask', true); setNav(); }
  });
}

// ---- the page
const SET_DRAW = { look: [lookHtml, wireLook], work: [workHtml, wireWork], notify: [notifyHtml, wireNotify], providers: [providersHtml, wireProviders], chrome: [chromeHtml, wireChrome], server: [serverHtml, wireServer], discord: [discordHtml, wireDiscord], mcp: [mcpHtml, wireMcp], ask: [askHtml, wireAsk] };
const setPane = () => (SET_PANES.some((p) => p.id === S.setPane) ? S.setPane : 'look');
// what a page is set to, for the menu: [words, tone]
function setSays(id) {
  if (id === 'look') { const a = accentChoice(); return [themeById(currentPalette()).name + (a ? `, ${ACCENTS.find((p) => p.hex === a)?.name || 'own accent'}` : '')]; }
  if (id === 'work') return [maxActive() ? `${maxActive()} at once` : 'No limit'];
  if (id === 'notify') return [soundIs().name];
  if (id === 'providers') { const on = [obClaudeOn() && 'Claude', S.gemini?.connected && 'Antigravity'].filter(Boolean); return on.length ? [on.join(', ')] : S.claude && !S.claude.checked ? ['Checking'] : ['None connected', 'err']; }
  if (id === 'chrome') return ['Screenshots and scans'];
  if (id === 'server') { const s = S.server; if (!s?.host) return ['Optional']; if (s.local) return ['Runs here']; const [tone, word] = srvState(); return [`${s.host}, ${word.toLowerCase()}`, tone === 'err' ? 'err' : '']; }
  if (id === 'discord') { const [tone, word] = dcState(); return [word, tone === 'err' ? 'err' : '']; }
  if (id === 'mcp') { const all = S.mcp?.servers || [], bad = all.filter((s) => s.status === 'failed' || s.status === 'needs-auth').length, n = all.filter((s) => s.status === 'connected').length; return bad ? [`${bad} need${bad === 1 ? 's' : ''} a look`, 'err'] : [n ? `${n} connected` : 'None yet']; }
  const n = askOn().length, m = (S.mcp?.servers || []).filter((s) => s.askFirst && s.status !== 'gone').length;
  return [[n && `${n} ask first`, m && `${m} server${m === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'Nothing waits'];
}
function setNav() {
  for (const p of SET_PANES) {
    const small = $(`.st-i[data-go="${p.id}"] small`); if (!small) return;
    const [text, tone = ''] = setSays(p.id);
    if (small.textContent !== text) small.textContent = text;
    small.className = tone;
  }
}
// One page's rows, only when they changed (or force). Providers draws its frame here; provPaint and paintClaudeSection keep what is in it.
function setPaint(id, force = false) {
  const box = $(`#set-p-${id} > .st-body`), [html, wire] = SET_DRAW[id], next = html();
  if (!force && box._html === next) return;
  const refocus = keepFocus(box);
  box.innerHTML = next; box._html = next; wire(box); refocus();
  if (!box.parentElement.hidden) $$('.seg', box).forEach(segThumb);
}
function setShow() {
  const id = setPane(), el = $('#settings-body');
  $$('.st-p', el).forEach((p) => { p.hidden = p.id !== `set-p-${id}`; });
  $$('.st-i', el).forEach((b) => { if (b.dataset.go === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const on = $('.st-i[aria-current]', el), thumb = $('.st-thumb', el);
  thumb.style.height = `${on.offsetHeight}px`; thumb.style.transform = `translateY(${on.offsetTop}px)`;
  $$(`#set-p-${id} .seg`, el).forEach(segThumb);
  if (id === 'providers') provCables();
}
// Opens a page, and one setting on it when `to` says where (a selector).
function setGo(id, to = '') {
  S.setPane = id;
  if (S.view !== 'settings') showView('settings');
  const el = $('#settings-body'), was = $('.st-p:not([hidden])', el);
  setShow(); syncHash();
  const now = $(`#set-p-${id}`);
  if (was !== now) {
    el.scrollTop = 0; if (innerWidth <= 900) scrollTo(0, 0);
    $('.st-i[aria-current]', el).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!reduced()) now.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,0,0,1)' });
  }
  const at = to && $(to, now);
  if (!at) return;
  const row = at.closest('.set-row, .st-steps > li, .set-sec') || at;
  row.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
  row.classList.remove('st-flash'); void row.offsetWidth; row.classList.add('st-flash');
  (at.matches('button, input') ? at : $('[aria-checked="true"], [aria-pressed="true"], button, input', at))?.focus({ preventScroll: true });
}
function wireSearch(el) {
  const q = $('#set-q', el), list = $('.st-list', el), hits = $('.st-hits', el);
  const words = (s) => s.toLowerCase();
  const draw = () => {
    const ask = words(q.value).trim().split(/\s+/).filter(Boolean);
    list.hidden = !!ask.length; hits.hidden = !ask.length;
    if (!ask.length) { hits.innerHTML = ''; return; }
    const page = (id) => SET_PANES.find((p) => p.id === id);
    const found = SET_FIND.filter(([id, , name, more]) => ask.every((w) => words(`${name} ${more} ${page(id).name}`).includes(w)))
      .sort((a, b) => words(b[2]).includes(ask[0]) - words(a[2]).includes(ask[0]));
    hits.innerHTML = found.map((f) => `<button type="button" class="st-hit" data-n="${SET_FIND.indexOf(f)}"><span><b>${esc(f[2])}</b><small>${esc(page(f[0]).name)}</small></span></button>`).join('') || `<p>Nothing called "${esc(q.value.trim())}"</p>`;
  };
  const open = (b) => { const [id, to] = SET_FIND[b.dataset.n]; q.value = ''; draw(); setGo(id, to); };
  q.oninput = draw;
  q.onkeydown = (ev) => {
    const first = $('.st-hit', hits);
    if (ev.key === 'Enter' && first) { ev.preventDefault(); open(first); }
    if (ev.key === 'ArrowDown' && first) { ev.preventDefault(); first.focus(); }
    if (ev.key === 'Escape' && q.value) { ev.preventDefault(); ev.stopPropagation(); q.value = ''; draw(); }
  };
  hits.onclick = (ev) => { const b = ev.target.closest('.st-hit'); if (b) open(b); };
  hits.onkeydown = (ev) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key], all = $$('.st-hit', hits), i = all.indexOf(document.activeElement);
    if (step) { ev.preventDefault(); (all[i + step] || (step < 0 ? q : null))?.focus(); }
    if (ev.key === 'Escape') { q.value = ''; draw(); q.focus(); }
  };
}
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || S.view !== 'settings' || e.ctrlKey || e.metaKey || e.altKey || setupShowing() || e.target.closest?.('input, textarea, select, dialog, [contenteditable]')) return;
  const q = $('#set-q'); if (q) { e.preventDefault(); q.focus(); q.select(); }
});
addEventListener('resize', () => { if (S.view === 'settings' && $('#settings-body > .set')) setShow(); });
function setShell(el) {
  el.innerHTML = `<div class="set">
    <aside class="st-nav">
      <h2>Settings</h2>
      <label class="mx-search st-q">${ico('search')}<input type="search" id="set-q" placeholder="Find a setting" aria-label="Find a setting" aria-keyshortcuts="/" autocomplete="off" spellcheck="false"></label>
      <nav class="st-list" aria-label="Settings"><i class="st-thumb" aria-hidden="true"></i>${SET_PANES.map((p) => `<button type="button" class="st-i" data-go="${p.id}">${ico(p.icon)}<span><b>${p.name}</b><small></small></span></button>`).join('')}</nav>
      <div class="st-hits" hidden></div>
      <button type="button" class="btn quiet" id="set-setup" title="Name, look, providers, folder and team, one step at a time. Nothing changes unless you pick again." hidden>${ico('restart')}Run setup again</button>
    </aside>
    <div class="st-panes">${SET_PANES.map((p) => `<section class="st-p" id="set-p-${p.id}" aria-labelledby="set-h-${p.id}" hidden><header><h2 id="set-h-${p.id}">${p.name}</h2>${p.lead ? `<p>${p.lead}</p>` : ''}</header>${p.id === 'look' ? stageHtml() : ''}<div class="st-body"></div></section>`).join('')}</div>
    <input type="file" id="mcp-file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/x-icon,.ico" hidden>
  </div>`;
  $('.st-list', el).onclick = (ev) => { const b = ev.target.closest('.st-i'); if (b) setGo(b.dataset.go); };
  $('#set-setup', el).onclick = () => openSetup({ rerun: true });
  wireSearch(el);
  wireStage($('#set-p-look', el));
  const file = $('#mcp-file', el);
  file.onchange = async () => {
    const f = file.files?.[0]; file.value = '';
    if (!f || !mcpTarget) return;
    if (f.size > 1024 * 1024) return toast('The logo is over 1 MB.', true);
    try { const data = await readFileAs(f, 'dataURL'); S.mcp = await api('POST', '/api/mcp/logo', { name: mcpTarget, data }); toast('Logo saved.'); } catch (e) { toast(e.message, true); }
    renderSettings();
  };
}
function renderSettings() {
  const el = $('#settings-body');
  if (!el || setupShowing()) return; // setup draws the same controls: never two copies on the page
  const first = !$('.set', el);
  if (first) setShell(el);
  if (S.extension === undefined) { S.extension = null; api('GET', '/api/extension').then((x) => { S.extension = x; if (S.view === 'settings') renderSettings(); }, () => { S.extension = undefined; }); }
  const top = el.scrollTop;
  $('#set-setup', el).hidden = S.settings?.onboarded !== true;
  for (const p of SET_PANES) setPaint(p.id);
  setNav(); stagePaint(); seatsPaint(); paintClaudeSection(); provPaint(); dcPaint(); setShow();
  if (first) document.fonts?.ready.then(() => { if ($('.set', el)) setShow(); }); // the menu's mark and the tabs measure with the real font
  el.scrollTop = top;
}
