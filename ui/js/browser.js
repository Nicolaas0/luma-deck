// ---- Browser: the live browser of the computer Luma runs on (server/browser.js) ---------------
// The page shows its screen as pictures (/api/browser/stream) and sends back what the owner does on it: mouse, wheel, touch
// and keys. An aura that uses it keeps going until the owner takes control; then it waits until control is given back.
// What is typed goes to the page in the browser and nowhere else. The text field over the picture (.lb-type) catches it, so a
// phone shows its keyboard; for a password it is a password field, so the phone does not learn it.
const LB = { es: null, frame: false, queue: [], sending: false, move: null, focus: 'none', asked: null };
const LB_KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const LB_FILL = '\u200b'; // the field is never empty, so a phone's backspace is seen
const lbMine = () => { const b = S.browser; return !!b?.running && (b.owner || !b.holder); };

function browserArrived(b) {
  S.browser = b;
  $('.navbtn[data-view="browser"]').hidden = false;
  setBadge('#badge-browser', b.ask ? 1 : 0, 'waiting for you');
  if (b.ask && LB.asked !== b.ask.id + b.ask.reason) {
    LB.asked = b.ask.id + b.ask.reason;
    if (S.view !== 'browser') toast(`${b.holder?.name || 'An aura'} needs you in the browser`, false, { label: 'Open', run: () => showView('browser') });
    if (S.booted) notify(`${b.holder?.name || 'An aura'}: ${b.ask.reason}`, 'question');
  }
  if (!b.ask) LB.asked = null;
  if (S.view === 'browser') paintBrowser();
}

function renderBrowser() {
  const el = $('#view-browser');
  if (!$('.lb-root', el)) {
    el.innerHTML = `<div class="lb-root">
      <div class="lb-bar">
        <button class="btn icon quiet" type="button" data-lb="back" title="Back" aria-label="Back">${ico('back')}</button>
        <button class="btn icon quiet" type="button" data-lb="reload" title="Reload" aria-label="Reload">${ico('restart')}</button>
        <form class="lb-at"><input type="text" inputmode="url" aria-label="Web address" placeholder="Type a web address" autocomplete="off" autocapitalize="off" spellcheck="false"></form>
        <div class="seg lb-w" role="group" aria-label="Screen of the browser"><button type="button" data-size="desktop" title="Desktop, 1280 px" aria-label="Desktop, 1280 px">${ico('monitor')}</button><button type="button" data-size="phone" title="Phone, 390 px" aria-label="Phone, 390 px">${ico('phone')}</button><span class="thumb"></span></div>
        <button class="btn icon quiet" type="button" data-lb="more" title="More" aria-label="More" aria-haspopup="menu">${ico('dots')}</button>
      </div>
      <div class="lb-tabs" role="group" aria-label="Tabs" hidden></div>
      <div class="lb-say" role="status"></div>
      <div class="lb-stage"><div class="lb-empty"></div>
        <div class="lb-screen" hidden><img alt="Screen of the browser" draggable="false"><input class="lb-type" type="text" aria-label="Type in the browser" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></div></div>
    </div>`;
    lbWire(el);
  }
  lbWatch(); paintBrowser();
}

// The pictures come only while this view shows and the window is visible.
function lbWatch() {
  const want = S.view === 'browser' && !document.hidden && S.browser?.available;
  if (!want) { LB.es?.close(); LB.es = null; return; }
  if (LB.es) return;
  const es = LB.es = new EventSource('/api/browser/stream');
  es.addEventListener('frame', (e) => { $('.lb-screen img').src = `data:image/jpeg;base64,${e.data}`; if (!LB.frame) { LB.frame = true; paintBrowser(); } });
}
document.addEventListener('visibilitychange', lbWatch);

function paintBrowser() {
  const b = S.browser, el = $('#view-browser .lb-root'); if (!b || !el) return;
  const tab = b.tabs.find((t) => t.active), mine = b.running ? lbMine() : !b.holder, who = b.holder ? esc(b.holder.name) : 'The aura';
  if (!b.running) LB.frame = false;
  const at = $('.lb-at input', el);
  if (document.activeElement !== at) at.value = tab?.url || '';
  at.disabled = !b.available || !mine;
  $$('[data-lb="back"], [data-lb="reload"]', el).forEach((x) => { x.disabled = !b.running || !mine; });
  $$('[data-size]', el).forEach((x) => { const on = x.dataset.size === b.size; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); x.disabled = !mine; });
  segThumb($('.lb-w', el));
  el.classList.toggle('loading', !!tab?.loading);
  const tabs = $('.lb-tabs', el), th = b.tabs.length > 1 ? b.tabs.map((t) => `<span class="lb-tab${t.active ? ' on' : ''}"><button type="button" data-tab="${esc(t.id)}" aria-pressed="${t.active}" title="${esc(t.url)}"${mine ? '' : ' disabled'}>${esc(t.title || t.url || 'New tab')}</button><button type="button" class="x" data-shut="${esc(t.id)}" aria-label="Close ${esc(t.title || 'tab')}"${mine ? '' : ' disabled'}>${ico('x')}</button></span>`).join('') : '';
  tabs.hidden = !th; if (tabs._h !== th) tabs.innerHTML = tabs._h = th;
  // who has it, in one line, with the one next step
  const take = `<button class="btn sm primary" type="button" data-lb="take">Take control</button>`;
  const say = !b.running ? ''
    : b.ask && !b.owner ? `<i class="ask"></i><span><b>${who} asks:</b> ${esc(b.ask.reason)}</span>${take}`
    : b.owner && b.holder ? `<i class="you"></i><span><b>You have control.</b> ${b.ask ? esc(b.ask.reason) : `${who} waits. It cannot see what you type now.`}</span><button class="btn sm primary" type="button" data-lb="give">Give back to ${who}</button>`
    : b.holder ? `<i class="live"></i><span><b>${who} is using the browser.</b> You are watching.</span>${b.holder.id ? '<button class="btn sm quiet" type="button" data-lb="session">Open session</button>' : ''}${take}`
    : '<i class="you"></i><span>No aura is using it. Click and type as in any browser.</span>';
  const line = $('.lb-say', el); line.hidden = !say; if (line._h !== say) line.innerHTML = line._h = say;
  const screen = $('.lb-screen', el), empty = $('.lb-empty', el);
  screen.hidden = !b.running || !LB.frame || !!tab?.error || !tab?.url;
  screen.classList.toggle('mine', mine);
  screen.style.aspectRatio = `${b.width} / ${b.height}`; screen.style.setProperty('--ar', b.width / b.height); screen.style.maxWidth = `${b.width}px`;
  const eh = !screen.hidden ? '' : !b.available ? `${ico('globe')}<b>No browser on this computer yet</b><p>Luma needs Google Chrome or Edge on the computer it runs on.</p>`
    : tab?.error ? `${ico('triangle')}<b>This page was not opened</b><p>${esc(tab.error)}</p>`
    : b.running && tab?.url ? '<span class="lb-spin"></span>'
    : `${ico('globe')}<b>${b.running ? 'Empty tab' : 'The browser is closed'}</b><p>Type a web address above. Auras open it by themselves when they need it.</p>${b.auras.length ? '' : '<button class="btn" type="button" data-lb="auras">Choose who may use it</button>'}`;
  empty.hidden = !eh; if (empty._h !== eh) empty.innerHTML = empty._h = eh;
}

async function lbDo(path, body, method = 'POST') {
  try { browserArrived(await api(method, `/api/browser/${path}`, body)); return true; } catch (e) { toast(e.message, true); return false; }
}

// ---- hands on the picture: sent in order, one request at a time; moves in between are dropped, only the last counts
function lbSend(...events) {
  for (const e of events) {
    const last = LB.queue[LB.queue.length - 1];
    if (e.t === 'move' && last?.t === 'move') LB.queue.pop();
    if (e.t === 'wheel' && last?.t === 'wheel') { last.dx += e.dx; last.dy += e.dy; continue; }
    if (e.t === 'text' && last?.t === 'text') { last.text += e.text; continue; }
    LB.queue.push(e);
  }
  lbFlush();
}
async function lbFlush() {
  if (LB.sending) return;
  LB.sending = true;
  while (LB.queue.length) {
    const events = LB.queue.splice(0, 100);
    try { const r = await api('POST', '/api/browser/input', { events }); if (r.focus) lbFocus(r.focus); } catch (e) { LB.queue = []; toast(e.message, true); }
  }
  LB.sending = false;
}
function lbFocus(kind) {
  const f = $('.lb-type'); LB.focus = kind;
  f.type = kind === 'password' ? 'password' : 'text';
  if (kind === 'none' && LB.touch) f.blur(); // the phone's keyboard goes when there is nothing to fill in
}

function lbAuras() {
  const d = document.createElement('dialog'); d.className = 'modal info'; d.setAttribute('aria-labelledby', 'lb-a-t');
  const on = new Set(S.browser.auras);
  d.innerHTML = `<form class="m-card"><div class="m-in"><span class="m-ic">${ico('users')}</span><div class="m-b"><h2 class="m-t" id="lb-a-t">Who may use the browser</h2>
      <p class="m-p">They can open pages and click, also where you are signed in. It counts from their next session or message.</p>
      <div class="lb-auras">${S.nakama.map((n) => `<label><input type="checkbox" value="${esc(n.id)}"${on.has(n.id) ? ' checked' : ''}>${avatar(n.name, n.color, '', n.icon)}<span>${esc(n.name)}</span></label>`).join('')}</div></div></div>
      <div class="m-act"><button type="button" class="btn" data-no>Cancel</button><button type="submit" class="btn primary">Save</button></div></form>`;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-no]')) d.close(); });
  $('form', d).addEventListener('submit', async (e) => { e.preventDefault(); if (await lbDo('auras', { ids: $$('input:checked', d).map((x) => x.value) }, 'PUT')) { d.close(); toast('Saved'); } });
  d.showModal();
}

function lbWire(el) {
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-lb], [data-size], [data-tab], [data-shut]'); if (!b) return;
    if (b.dataset.size) return lbDo('size', { size: b.dataset.size });
    if (b.dataset.tab) return lbDo('act', { do: 'tab', tab: b.dataset.tab });
    if (b.dataset.shut) return lbDo('act', { do: 'close', tab: b.dataset.shut });
    const k = b.dataset.lb;
    if (k === 'back' || k === 'reload') { busy(b, true); await lbDo('act', { do: k }); busy(b, false); paintBrowser(); }
    else if (k === 'take') { if (await lbDo('control', { on: true })) $('.lb-type').focus({ preventScroll: true }); }
    else if (k === 'give') lbDo('control', { on: false });
    else if (k === 'session') selectSession(S.browser.holder.id);
    else if (k === 'auras') lbAuras();
    else if (k === 'more') {
      const r = b.getBoundingClientRect(), off = !lbMine();
      ctxMenu(r.right - 230, r.bottom + 4, [
        { icon: 'users', label: 'Who may use it', run: lbAuras },
        { icon: 'plus', label: 'New tab', disabled: off, run: () => lbDo('act', { do: 'new' }) }, '-',
        { icon: 'x', label: 'Close the browser', disabled: off, run: () => lbDo('act', { do: 'quit' }) },
      ], b);
    }
  });
  $('.lb-at', el).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const i = $('input', ev.target), url = i.value.trim(); if (!url) return;
    i.blur(); el.firstElementChild.classList.add('loading');
    await lbDo('go', { url }); paintBrowser();
  });

  const screen = $('.lb-screen', el), type = $('.lb-type', el);
  const spot = (e) => { const r = screen.getBoundingClientRect(), b = S.browser; return { x: Math.round((e.clientX - r.left) / r.width * b.width), y: Math.round((e.clientY - r.top) / r.height * b.height) }; };
  const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);
  type.value = LB_FILL;
  let down = null, clicks = 0, lastUp = 0, moved = 0;
  screen.addEventListener('pointerdown', (e) => {
    if (e.button || !lbMine()) return;
    e.preventDefault();
    LB.touch = e.pointerType === 'touch'; screen.setPointerCapture(e.pointerId);
    down = { x: e.clientX, y: e.clientY, at: spot(e), drag: false };
    clicks = Date.now() - lastUp < 400 ? Math.min(3, clicks + 1) : 1;
    if (!LB.touch) { type.focus({ preventScroll: true }); lbSend({ t: 'down', ...down.at, clicks, mods: mods(e) }); }
  });
  screen.addEventListener('pointermove', (e) => {
    if (!lbMine()) return;
    if (LB.touch && down) { // a finger that moves scrolls the page
      const dx = down.x - e.clientX, dy = down.y - e.clientY;
      if (!down.drag && Math.hypot(dx, dy) < 8) return;
      const k = S.browser.width / screen.clientWidth;
      down.drag = true; down.x = e.clientX; down.y = e.clientY;
      return lbSend({ t: 'wheel', ...down.at, dx: dx * k, dy: dy * k });
    }
    if (Date.now() - moved < 40) return; moved = Date.now();
    lbSend({ t: 'move', ...spot(e), held: !!down });
  });
  const up = (e) => {
    if (!down) return; const d = down; down = null; lastUp = Date.now();
    if (!LB.touch) return lbSend({ t: 'up', ...spot(e), clicks, mods: mods(e) });
    if (d.drag || e.type === 'pointercancel') return;
    type.focus({ preventScroll: true }); // only inside a tap may a page call up the phone's keyboard
    lbSend({ t: 'move', ...d.at }, { t: 'down', ...d.at, clicks }, { t: 'up', ...d.at, clicks });
  };
  screen.addEventListener('pointerup', up); screen.addEventListener('pointercancel', up);
  screen.addEventListener('contextmenu', (e) => { if (lbMine()) e.preventDefault(); });
  screen.addEventListener('wheel', (e) => { if (!lbMine()) return; e.preventDefault(); const k = e.deltaMode ? 32 : 1; lbSend({ t: 'wheel', ...spot(e), dx: e.deltaX * k, dy: e.deltaY * k }); }, { passive: false });

  type.addEventListener('keydown', (e) => {
    if (!lbMine() || e.isComposing || e.key === 'Unidentified' || e.keyCode === 229) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (LB_KEYS.has(e.key) || (ctrl && /^[azy]$/i.test(e.key))) { e.preventDefault(); e.stopPropagation(); lbSend({ t: 'key', key: e.key, mods: mods(e) }); }
  });
  type.addEventListener('input', (e) => {
    if (e.isComposing) return;
    lbTyped(type);
  });
  type.addEventListener('compositionend', () => lbTyped(type));
}
// What came into the field goes to the browser and out of the field.
function lbTyped(f) {
  const v = f.value;
  f.value = LB_FILL; f.setSelectionRange?.(1, 1);
  if (!lbMine()) return;
  if (!v.includes(LB_FILL) && !v) return lbSend({ t: 'key', key: 'Backspace' });
  const text = v.replaceAll(LB_FILL, '');
  if (text) lbSend({ t: 'text', text });
}
