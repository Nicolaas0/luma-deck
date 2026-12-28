// ---- Browser: the live browser of the computer Luma runs on (server/browser.js) ---------------
// The page shows its screen as pictures (/api/browser/stream) and sends back what the owner does on it: mouse, wheel, touch
// and keys. Every aura at work in it has a screen of its own (a lane), and so has the owner ('me'). One screen fills the page;
// with two or more they stand beside each other, small, and a click opens one. An aura keeps going until the owner takes
// control of its screen; then it waits until control is given back, and the others go on.
// What is typed goes to the page in the browser and nowhere else. The text field over the picture (.lb-type) catches it, so a
// phone shows its keyboard; for a password it is a password field, so the phone does not learn it.
// show: the screen the owner opened, 'all' for the grid, null: not chosen yet; pics: the last picture of each screen
const LB = { es: null, on: null, show: null, pics: new Map(), queue: [], sending: false, focus: 'none', asked: new Set() };
const LB_KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const LB_FILL = '\u200b'; // the field is never empty, so a phone's backspace is seen
const lbLanes = () => S.browser?.lanes || [];
// The screen that fills the page, or null: the grid, or none open yet.
function lbLane() {
  const all = lbLanes();
  return all.find((l) => l.id === LB.show) || (all.length === 1 ? all[0] : null);
}
const lbMine = (l = lbLane()) => !l || l.owner || !l.working;
const lbName = (l) => (l.me ? 'Your screen' : lbLanes().some((x) => x !== l && x.name === l.name) ? `${l.name} S-${l.code}` : l.name);
const lbFace = (l) => { const n = S.nakama.find((x) => x.id === l.aura); return n ? avatar(n.name, n.color, '', n.icon) : ico('globe'); };
const lbState = (l) => (l.ask && !l.owner ? ['ask', `Asks: ${l.ask}`] : l.owner ? ['you', 'You have control'] : l.working ? ['live', 'Working'] : ['', l.me ? '' : 'Quiet']);
function lbShow(id) { LB.show = id; if (S.view !== 'browser') return showView('browser'); lbWatch(); paintBrowser(); }

function browserArrived(b) {
  b.lanes ||= []; // a server from before the screens
  S.browser = b;
  $('.navbtn[data-view="browser"]').hidden = false;
  const asks = b.lanes.filter((l) => l.ask);
  setBadge('#badge-browser', asks.length, 'waiting for you');
  for (const l of asks) {
    if (LB.asked.has(l.id + l.ask)) continue;
    if (S.view !== 'browser' || (lbLane() && lbLane() !== l)) toast(`${l.name} needs you in the browser`, false, { label: 'Open', run: () => lbShow(l.id) });
    if (S.booted) notify(`${l.name}: ${l.ask}`, 'question');
  }
  LB.asked = new Set(asks.map((l) => l.id + l.ask));
  for (const id of LB.pics.keys()) if (!b.lanes.find((l) => l.id === id)?.tabs.length) LB.pics.delete(id);
  if (LB.show && LB.show !== 'all' && !b.lanes.some((l) => l.id === LB.show)) LB.show = null; // that screen closed
  if (S.view === 'browser') { lbWatch(); paintBrowser(); }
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
      <div class="lb-lanes" role="group" aria-label="Screens" hidden></div>
      <div class="lb-tabs" role="group" aria-label="Tabs" hidden></div>
      <div class="lb-say" role="status"></div>
      <div class="lb-grid" hidden></div>
      <div class="lb-stage"><div class="lb-empty"></div>
        <div class="lb-screen" hidden><img alt="Screen of the browser" draggable="false"><input class="lb-type" type="text" aria-label="Type in the browser" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></div></div>
    </div>`;
    lbWire(el);
  }
  lbWatch(); paintBrowser();
}

// The pictures come only while this view shows and the window is visible.
function lbWatch() {
  const want = S.view === 'browser' && !document.hidden && S.browser?.available, id = lbLane()?.id || '';
  if (LB.es && (!want || LB.on !== id)) { LB.es.close(); LB.es = null; }
  if (!want || LB.es) return;
  LB.on = id;
  const es = LB.es = new EventSource('/api/browser/stream' + (id ? `?lane=${encodeURIComponent(id)}` : ''));
  es.addEventListener('frame', (e) => {
    const at = e.data.indexOf(' '), lane = e.data.slice(0, at), first = !LB.pics.has(lane);
    LB.pics.set(lane, `data:image/jpeg;base64,${e.data.slice(at + 1)}`);
    if (first) paintBrowser(); else lbPic(lane);
  });
}
function lbPic(id) {
  const now = lbLane(), img = now ? now.id === id && $('.lb-screen img') : $(`.lb-tile[data-lane="${CSS.escape(id)}"] img`), pic = LB.pics.get(id);
  if (img && pic && img.getAttribute('src') !== pic) img.src = pic;
}
document.addEventListener('visibilitychange', lbWatch);

function paintBrowser() {
  const b = S.browser, el = $('#view-browser .lb-root'); if (!b || !el) return;
  const all = lbLanes(), l = lbLane(), grid = !l && all.length > 1;
  const open = l?.tabs || [], tab = open.find((t) => t.active), mine = lbMine(l), who = l?.name ? esc(l.name) : 'The aura', pic = !!l && LB.pics.has(l.id);
  if (LB.painted !== (l?.id || '')) { LB.painted = l?.id || ''; LB.focus = 'none'; $('.lb-type', el).type = 'text'; $('.lb-type', el).blur(); }
  lbLanesPaint(el, all, l); lbGridPaint(el, grid ? all : []);
  $('.lb-stage', el).hidden = grid;
  const at = $('.lb-at input', el);
  if (document.activeElement !== at) at.value = tab?.url || '';
  at.disabled = !b.available || !mine;
  at.placeholder = grid ? 'Type a web address to open it on your own screen' : 'Type a web address';
  $$('[data-lb="back"], [data-lb="reload"]', el).forEach((x) => { x.disabled = !tab || !mine; });
  $$('[data-size]', el).forEach((x) => { const on = x.dataset.size === (l?.size || 'desktop'); x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); x.disabled = grid || !mine; });
  segThumb($('.lb-w', el));
  el.classList.toggle('loading', !!tab?.loading);
  const tabs = $('.lb-tabs', el), th = open.length > 1 ? open.map((t) => `<span class="lb-tab${t.active ? ' on' : ''}"><button type="button" data-tab="${esc(t.id)}" aria-pressed="${t.active}" title="${esc(t.url)}"${mine ? '' : ' disabled'}>${esc(t.title || t.url || 'New tab')}</button><button type="button" class="x" data-shut="${esc(t.id)}" aria-label="Close ${esc(t.title || 'tab')}"${mine ? '' : ' disabled'}>${ico('x')}</button></span>`).join('') : '';
  tabs.hidden = !th; if (tabs._h !== th) tabs.innerHTML = tabs._h = th;
  // who has it, in one line, with the one next step
  const take = `<button class="btn sm primary" type="button" data-lb="take">Take control</button>`;
  const session = '<button class="btn sm quiet" type="button" data-lb="session">Open session</button>';
  const say = !l || !b.running ? ''
    : l.ask && !l.owner ? `<i class="ask"></i><span><b>${who} asks:</b> ${esc(l.ask)}</span>${take}`
    : l.owner ? `<i class="you"></i><span><b>You have control.</b> ${l.ask ? esc(l.ask) : `${who} waits. It cannot see what you type now.`}</span><button class="btn sm primary" type="button" data-lb="give">Give back to ${who}</button>`
    : l.working ? `<i class="live"></i><span><b>${who} is using this screen.</b> You are watching.</span>${session}${take}`
    : l.me ? '<i class="you"></i><span><b>Your screen.</b> Click and type as in any browser.</span>'
    : `<i></i><span><b>${who} is quiet now.</b> You can click and type here.</span>${session}`;
  const line = $('.lb-say', el); line.hidden = !say; if (line._h !== say) line.innerHTML = line._h = say;
  const screen = $('.lb-screen', el), empty = $('.lb-empty', el);
  screen.hidden = !b.running || !pic || !!tab?.error || !tab?.url;
  screen.classList.toggle('mine', mine);
  if (l) { screen.style.aspectRatio = `${l.width} / ${l.height}`; screen.style.setProperty('--ar', l.width / l.height); screen.style.maxWidth = `${l.width}px`; lbPic(l.id); }
  const eh = !screen.hidden || grid ? '' : !b.available ? `${ico('globe')}<b>No browser on this computer yet</b><p>Luma needs Google Chrome or Edge on the computer it runs on.</p>`
    : tab?.error ? `${ico('triangle')}<b>This page was not opened</b><p>${esc(tab.error)}</p>`
    : b.running && tab?.url ? '<span class="lb-spin"></span>'
    : `${ico('globe')}<b>${b.running ? 'Empty tab' : 'The browser is closed'}</b><p>Type a web address above. Auras open it by themselves when they need it.</p>${b.auras.length ? '' : '<button class="btn" type="button" data-lb="auras">Choose who may use it</button>'}`;
  empty.hidden = !eh; if (empty._h !== eh) empty.innerHTML = empty._h = eh;
}

// The row of screens: all of them, then each by name.
function lbLanesPaint(el, all, now) {
  const row = $('.lb-lanes', el), h = all.length < 2 ? '' : `<button type="button" data-lane="all" aria-pressed="${!now}">${ico('grid')}<span>All screens</span></button>`
    + all.map((l) => { const [tone, text] = lbState(l); return `<button type="button" data-lane="${esc(l.id)}" aria-pressed="${l === now}" title="${esc(text || lbName(l))}">${lbFace(l)}<span>${esc(lbName(l))}</span>${tone ? `<i class="${tone}"></i>` : ''}</button>`; }).join('');
  row.hidden = !h; if (row._h !== h) row.innerHTML = row._h = h;
}
// The grid. A tile stays the same element while its screen is open, so its picture does not blink.
function lbGridPaint(el, all) {
  const grid = $('.lb-grid', el); grid.hidden = !all.length;
  for (const t of [...grid.children]) if (!all.some((l) => l.id === t.dataset.lane)) t.remove();
  for (const l of all) {
    let t = $(`.lb-tile[data-lane="${CSS.escape(l.id)}"]`, grid);
    if (!t) {
      t = document.createElement('button'); t.type = 'button'; t.className = 'lb-tile'; t.dataset.lane = l.id;
      t.innerHTML = '<span class="lb-pic"><img alt="" draggable="false"><span class="lb-none"></span></span><span class="lb-cap"></span>';
      grid.append(t);
    }
    const tab = l.tabs.find((x) => x.active), [tone, text] = lbState(l), img = $('img', t), none = $('.lb-none', t);
    const cap = `${lbFace(l)}<b>${esc(lbName(l))}</b><span class="t">${esc(tab?.title || tab?.url || '')}</span>${text ? `<span class="s ${tone}"><i class="${tone}"></i><span>${esc(text)}</span></span>` : ''}`;
    const box = $('.lb-cap', t); if (box._h !== cap) box.innerHTML = box._h = cap;
    img.hidden = !LB.pics.has(l.id) || !tab?.url || !!tab.error;
    none.textContent = !img.hidden ? '' : tab?.error || (tab?.url ? 'Loading' : 'Empty tab');
    t.classList.toggle('ask', tone === 'ask'); t.title = `Open ${lbName(l)}`;
    lbPic(l.id);
  }
}

// To the server, for the screen that shows (or the one named in body).
async function lbDo(path, body, method = 'POST') {
  try { browserArrived(await api(method, `/api/browser/${path}`, { lane: lbLane()?.id, ...body })); return true; } catch (e) { toast(e.message, true); return false; }
}

// ---- hands on the picture: sent in order, one request at a time; moves in between are dropped, only the last counts
function lbSend(...events) {
  const lane = lbLane()?.id; if (!lane) return;
  for (const e of events) {
    e.lane = lane;
    const last = LB.queue[LB.queue.length - 1]?.lane === lane ? LB.queue[LB.queue.length - 1] : null;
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
    const lane = LB.queue[0].lane, end = LB.queue.findIndex((e) => e.lane !== lane), events = LB.queue.splice(0, Math.min(100, end < 0 ? 100 : end));
    try { const r = await api('POST', '/api/browser/input', { events, lane }); if (r.focus && lbLane()?.id === lane) lbFocus(r.focus); } catch (e) { LB.queue = []; toast(e.message, true); }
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
    const b = ev.target.closest('[data-lb], [data-size], [data-tab], [data-shut], [data-lane]'); if (!b) return;
    if (b.dataset.lane) return lbShow(b.dataset.lane);
    if (b.dataset.size) return lbDo('size', { size: b.dataset.size });
    if (b.dataset.tab) return lbDo('act', { do: 'tab', tab: b.dataset.tab });
    if (b.dataset.shut) return lbDo('act', { do: 'close', tab: b.dataset.shut });
    const k = b.dataset.lb;
    if (k === 'back' || k === 'reload') { busy(b, true); await lbDo('act', { do: k }); busy(b, false); paintBrowser(); }
    else if (k === 'take') { LB.show = lbLane().id; if (await lbDo('control', { on: true })) $('.lb-type').focus({ preventScroll: true }); }
    else if (k === 'give') lbDo('control', { on: false });
    else if (k === 'session') selectSession(lbLane().id);
    else if (k === 'auras') lbAuras();
    else if (k === 'more') {
      const r = b.getBoundingClientRect(), l = lbLane(), own = lbLanes().find((x) => x.me), aura = l && !l.me;
      const mineToo = async (what) => { if (await lbDo('act', { do: what, lane: 'me' })) lbShow('me'); };
      ctxMenu(r.right - 230, r.bottom + 4, [
        { icon: 'users', label: 'Who may use it', run: lbAuras },
        l && !aura ? { icon: 'plus', label: 'New tab', run: () => mineToo('new') } : own ? { icon: 'globe', label: 'Your screen', run: () => lbShow('me') } : { icon: 'plus', label: 'Open your own screen', run: () => mineToo('new') },
        ...(aura ? [{ icon: 'plus', label: 'New tab on this screen', disabled: !lbMine(l), run: () => lbDo('act', { do: 'new' }) }] : []), '-',
        ...(l && lbLanes().length > 1 ? [{ icon: 'x', label: 'Close this screen', disabled: !lbMine(l), run: () => lbDo('act', { do: 'shut' }) }] : []),
        { icon: 'x', label: 'Close the browser', disabled: !S.browser.running || lbLanes().some((x) => x.working), run: () => lbDo('act', { do: 'quit' }) },
      ], b);
    }
  });
  $('.lb-at', el).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const i = $('input', ev.target), url = i.value.trim(); if (!url) return;
    i.blur(); el.firstElementChild.classList.add('loading');
    const lane = lbLane()?.id || 'me'; // from the grid it opens on the owner's own screen
    LB.show = lane;
    await lbDo('go', { url, lane }); paintBrowser();
  });

  const screen = $('.lb-screen', el), type = $('.lb-type', el);
  const spot = (e) => { const r = screen.getBoundingClientRect(), b = lbLane(); return { x: Math.round((e.clientX - r.left) / r.width * b.width), y: Math.round((e.clientY - r.top) / r.height * b.height) }; };
  const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);
  type.value = LB_FILL;
  let down = null, clicks = 0, lastUp = 0, moved = 0;
  screen.addEventListener('pointerdown', (e) => {
    if (e.button || !lbMine()) return;
    e.preventDefault(); LB.show = lbLane().id; // a second screen does not take this one away while it is used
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
      const k = lbLane().width / screen.clientWidth;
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
