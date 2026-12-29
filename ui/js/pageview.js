// ---- page viewer: a linked .html opens live inside Luma ------------------------------------
// The page runs in a frame served from an address of its own (server/page-view.js), so it works as in a browser and
// cannot reach the deck. Same head as the file viewer (viewer.js), close to the whole window. The page is not trusted:
// a few words pass by postMessage ("up", "esc", "field"; "reload" the other way), checked by origin, and the most a page
// can do with them is close its own viewer. Never give the frame allow-top-navigation, or an address on the deck's own origin.
// From another device the page has the deck's name with another port, and Tailscale brings it here.
const PV_WIDTHS = [['full', 'monitor', 'Full width', 0], ['tablet', 'tablet', 'Tablet, 820 px', 820], ['phone', 'phone', 'Phone, 390 px', 390]];
const PV_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock';

async function openPage(p, cwd, hash = '') {
  const name = decodeURIComponentSafe(p.replace(/^file:\/+/i, '').split(/[\\/]/).pop());
  const from = document.activeElement;
  $('dialog.fileview')?.close();
  const d = document.createElement('dialog');
  d.className = 'modal fileview is-page';
  d.setAttribute('aria-label', name);
  d.innerHTML = `<div class="fv-head">
      <span class="fv-ic">${ico('globe')}</span>
      <div class="fv-t"><b>${esc(name)}</b><span class="mono">&nbsp;</span></div>
      <div class="seg pv-w" role="group" aria-label="Page width">${PV_WIDTHS.map(([k, ic, label], i) => `<button type="button" data-w="${k}"${i ? '' : ' class="on"'} aria-pressed="${!i}" title="${label}" aria-label="${label}">${ico(ic)}</button>`).join('')}<span class="thumb"></span></div>
      <button class="btn icon quiet" type="button" data-pv="reload" title="Reload" aria-label="Reload">${ico('restart')}</button>
      <button class="btn icon quiet" type="button" data-pv="big" title="Full screen (Esc to leave)" aria-label="Full screen">${ico('maximize')}</button>
      <button class="btn sm quiet" type="button" data-pv="browser" title="Open in browser" aria-label="Open in browser">${ico('external')}<span class="l">Open in browser</span></button>
      <button class="btn icon quiet" type="button" data-pv="more" title="More" aria-label="More" aria-haspopup="menu">${ico('dots')}</button>
      <button class="btn icon quiet" type="button" data-pv="close" title="Close (Esc)" aria-label="Close">${ico('x')}</button>
    </div>
    <div class="pv-stage" tabindex="-1" autofocus><div class="pv-sheet"></div></div>`;
  document.body.appendChild(d);
  const stage = $('.pv-stage', d), sheet = $('.pv-sheet', d), seg = $('.pv-w', d);
  const act = (k) => $(`[data-pv="${k}"]`, d);
  let r = null, link = '', frame = null, full = p, up = false, rev = 0, timer = 0, leftBig = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Toasts live outside the dialog, so they would be hidden behind it: they come in while it is open.
  const toasts = $('#toasts'), toastHome = document.body;
  d.appendChild(toasts);

  const ready = () => d.classList.add('ready');
  const showPath = () => { $('.fv-t b', d).textContent = full.split(/[\\/]/).pop(); const s = $('.fv-t .mono', d); s.textContent = s.title = full; };
  function fail(message) {
    clearTimeout(timer);
    d.classList.remove('ready'); d.classList.add('failed'); act('browser').hidden = AWAY; // away there is no address to open
    const [, run] = /^No address for pages yet: (.+)$/.exec(message) || [];
    const title = run ? 'This server has no address for pages yet' : /^Not found/.test(message) ? 'This page is not there anymore' : /outside the folders/.test(message) ? 'Luma may not open this page' : 'This page could not open';
    const text = run ? 'Run this once on the server, as root. The Server view of the Luma on your laptop has a terminal for it.' : /^Not found/.test(message) ? 'It was moved, renamed or deleted.' : /outside the folders/.test(message) ? 'It is outside the folders of your sessions and projects.' : message;
    sheet.innerHTML = `<div class="pv-fail" role="alert">${ico('triangle')}<b>${title}</b><p>${esc(text)}</p><code>${esc(run || decodeURIComponentSafe(p))}</code>${AWAY && !/^Not found/.test(message)
      ? `<div class="btnrow"><button class="btn" type="button" data-pv="dl">${ico('download')}Download</button><button class="btn primary" type="button" data-pv="dlf">${ico('folder')}${DL_FOLDER}</button>${run ? `<button class="btn" type="button" data-pv="again">${ico('restart')}Try again</button>` : ''}</div>`
      : `<button class="btn" type="button" data-pv="again">${ico('restart')}Try again</button>`}</div>`;
  }
  async function start() {
    d.classList.remove('failed'); sheet.innerHTML = '<div class="pv-load" role="status"><i></i><span>Opening the page…</span></div>';
    let got;
    try { got = await api('POST', '/api/page-view', { path: p, cwd }); } catch (e) {
      if (!d.isConnected) return;
      if (e.message !== 'not found') return fail(e.message);
      d.close(); toast('Opening it in the browser. Restart Luma once to see pages in here'); return openOnComputer(p, cwd); // a server from before /api/page-view
    }
    if (!d.isConnected) return;
    r = got; rev = r.rev; full = r.file; up = false; showPath(); act('browser').hidden = false;
    frame = document.createElement('iframe');
    frame.title = name;
    frame.setAttribute('sandbox', PV_SANDBOX);
    frame.allow = 'fullscreen; clipboard-write';
    frame.addEventListener('load', ready);
    setTimeout(ready, 2500); // a page that waits on something slow is shown as far as it is
    let src = r.url; if (hash) try { src = new URL(hash, r.url).href; } catch {}
    frame.src = link = src.startsWith(r.root || r.origin + '/') ? src : r.url;
    sheet.appendChild(frame);
    clearTimeout(timer); timer = setTimeout(watch, 1500);
  }
  // A page that is up reloads itself and keeps its route and scroll places; one that is not is loaded again.
  function reload() {
    if (!frame) return start();
    if (!up) { frame.src = 'about:blank'; setTimeout(() => { frame.src = r.url; }, 30); return; }
    up = false; frame.contentWindow.postMessage({ luma: 'reload' }, r.origin);
  }
  // The file, or one the page loaded, was saved: the page reloads by itself.
  async function watch() {
    if (!d.isConnected) return;
    if (!document.hidden) try { const s = await api('GET', `/api/page-view/${r.id}`); if (s.rev > rev) { rev = s.rev; reload(); } } catch {}
    if (d.isConnected) timer = setTimeout(watch, 1500);
  }
  const heard = (ev) => {
    if (!r || ev.origin !== r.origin) return;
    const say = ev.data?.luma;
    if (say === 'up' && ev.source === frame.contentWindow) {
      up = true; ready();
      let at = ''; try { const to = new URL(String(ev.data.at), r.origin).href, root = r.root || r.origin + '/'; if (to.startsWith(root)) { at = decodeURIComponent(to.slice(root.length)); if (to !== link.replace(/#.*/, '')) link = to; } } catch {} // a link inside led to another page of the folder: the head follows
      const sep = r.base.includes('\\') ? '\\' : '/';
      if (HTML_EXT.test(at) && !/(^|\/)\.|[\\:]/.test(at)) { full = r.base.replace(/[\\/]$/, '') + sep + at.split('/').join(sep); showPath(); }
    }
    // Esc pressed inside the page, which did nothing with it. From a text field the first one only leaves the field.
    if (document.fullscreenElement || Date.now() - leftBig < 400) return;
    if (say === 'esc') d.close(); else if (say === 'field') act('close').focus();
  };
  addEventListener('message', heard);

  function setWidth(k) {
    const b = $(`[data-w="${k}"]`, seg); if (b.classList.contains('on')) return;
    $$('[data-w]', seg).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    segThumb(seg);
    const was = sheet.offsetWidth, w = PV_WIDTHS.find((x) => x[0] === k)[3];
    stage.classList.toggle('dev', !!w); sheet.style.width = w ? `${w}px` : '';
    if (still) return;
    // The page takes its new width once; what moves is only a sheet behind it, by transform, while the page fades in.
    const back = document.createElement('div'); back.className = 'pv-back'; sheet.prepend(back);
    const ease = { duration: 200, easing: 'cubic-bezier(.2,0,0,1)' };
    back.animate([{ transform: `scaleX(${was / sheet.offsetWidth})` }, { transform: 'none' }], ease).onfinish = () => back.remove();
    frame?.animate([{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1 }], ease);
  }
  const away = (fn) => () => fn(full, '');
  function more(b) {
    const at = b.getBoundingClientRect();
    ctxMenu(at.right - 250, at.bottom + 4, AWAY ? [...dlItems(full, false), { icon: 'clipboard', label: 'Copy path', run: away(xpCopy) }, ...(S.meta?.cloudflared === false ? [] : ['-', { icon: 'link', label: 'Open over the internet', run: () => openOnline(full, '', false) }])] : [
      { icon: 'code', label: 'Open in VS Code', run: away(xpOpenCode) },
      { icon: 'folder', label: 'Show in folder', run: away(xpReveal) },
      { icon: 'clipboard', label: 'Copy path', run: away(xpCopy) },
      ...(r?.solo ? [] : ['-',
        { icon: 'monitor', label: 'Open together (same Wi-Fi)', run: () => openTogether(full, '', false) },
        { icon: 'link', label: 'Open over the internet', run: () => openOnline(full, '', false) }]),
    ], b);
  }
  d.addEventListener('click', (ev) => {
    if (ev.target === d) return d.close(); // the backdrop
    const w = ev.target.closest('[data-w]'); if (w) return setWidth(w.dataset.w);
    const b = ev.target.closest('[data-pv]'); if (!b) return;
    const k = b.dataset.pv;
    if (k === 'close') d.close();
    else if (k === 'reload') { b.firstElementChild.animate(still ? [] : [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 220, easing: 'ease-out' }); reload(); }
    else if (k === 'again') start();
    else if (k === 'dl' || k === 'dlf') download(p, cwd, k === 'dlf');
    else if (k === 'more') more(b);
    else if (k === 'browser') AWAY ? r && window.open(link, '_blank', 'noopener') : r?.solo ? xpOpen(full) : openOnComputer(full, r ? '' : cwd);
    else if (k === 'big') stage.requestFullscreen().catch(() => toast('Full screen is not available here', true));
  });
  d.addEventListener('cancel', (ev) => { if (Date.now() - leftBig < 400) ev.preventDefault(); }); // that Esc was for full screen
  stage.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) leftBig = Date.now(); });
  const refit = () => segThumb(seg);
  addEventListener('resize', refit);
  d.addEventListener('close', () => {
    removeEventListener('message', heard); removeEventListener('resize', refit); clearTimeout(timer);
    if (d.contains(toasts)) toastHome.appendChild(toasts);
    d.remove();
    // The list behind may have been drawn again meanwhile: back to the same link, if there is one.
    if (from && !from.isConnected && from.dataset?.file) $(`a.flink[data-file="${CSS.escape(from.dataset.file)}"]`)?.focus();
  });
  if (!document.fullscreenEnabled) act('big').hidden = true;
  d.showModal(); segThumb(seg);
  await start();
}
