// ---- image zoom, shared by the file viewer and the hand-in gallery -------------------------
// 100% is the picture fitted to the modal. Zoom with the buttons, + / - / 0, Ctrl+wheel or pinch, or double-click;
// drag to move around once it is bigger. The gallery redraws its body on every image, so call the returned bind() again then.
const zoomCtlHtml = (fit = 'Fit to window', lv = '100%') => `<span class="zoom-ctl"><button class="btn icon quiet" type="button" data-zm="out" title="Zoom out (-)" aria-label="Zoom out">${ico('minus')}</button><button class="btn sm quiet zm-lv" type="button" data-zm="fit" title="${fit} (0)" aria-label="${fit}">${lv}</button><button class="btn icon quiet" type="button" data-zm="in" title="Zoom in (+)" aria-label="Zoom in">${ico('plus')}</button></span>`;
function attachZoom(d) {
  let body, scale = 1;
  const set = (next, px, py) => {
    const imgs = $$('img', body);
    next = Math.max(1, Math.min(8, Math.round(next * 100) / 100));
    if (!imgs.length || next === scale) return;
    if (scale === 1) imgs.forEach((im) => { im.dataset.fit = im.getBoundingClientRect().width; }); // the fitted width is the 100% mark
    const box = body.getBoundingClientRect();
    const ax = px ?? box.left + box.width / 2, ay = py ?? box.top + box.height / 2;
    const fx = (body.scrollLeft + ax - box.left) / body.scrollWidth, fy = (body.scrollTop + ay - box.top) / body.scrollHeight;
    scale = next;
    body.classList.toggle('zoomed', scale > 1);
    imgs.forEach((im) => { im.style.maxWidth = scale > 1 ? 'none' : ''; im.style.width = scale > 1 ? `${im.dataset.fit * scale}px` : ''; });
    body.scrollLeft = fx * body.scrollWidth - (ax - box.left);
    body.scrollTop = fy * body.scrollHeight - (ay - box.top);
    const lv = $('.zm-lv', d); if (lv) lv.textContent = `${Math.round(scale * 100)}%`;
  };
  const bind = () => {
    body = $('.fv-body', d); scale = 1;
    $$('[data-zm]', d).forEach((b) => b.onclick = () => set(b.dataset.zm === 'fit' ? 1 : scale * (b.dataset.zm === 'in' ? 1.5 : 1 / 1.5)));
    body.addEventListener('wheel', (ev) => { if (!ev.ctrlKey) return; ev.preventDefault(); set(scale * Math.exp(-ev.deltaY * 0.01), ev.clientX, ev.clientY); }, { passive: false }); // pinch arrives as Ctrl+wheel
    body.addEventListener('dblclick', (ev) => { if (ev.target.closest('img')) set(scale > 1 ? 1 : 2, ev.clientX, ev.clientY); });
    body.addEventListener('pointerdown', (ev) => {
      if (scale === 1 || ev.button) return;
      const x = ev.clientX, y = ev.clientY, sl = body.scrollLeft, st = body.scrollTop;
      body.classList.add('panning'); body.setPointerCapture(ev.pointerId);
      const move = (e) => { body.scrollLeft = sl - (e.clientX - x); body.scrollTop = st - (e.clientY - y); };
      const up = () => { body.classList.remove('panning'); body.removeEventListener('pointermove', move); body.removeEventListener('pointerup', up); body.removeEventListener('pointercancel', up); };
      body.addEventListener('pointermove', move); body.addEventListener('pointerup', up); body.addEventListener('pointercancel', up);
      ev.preventDefault();
    });
  };
  d.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === '+' || ev.key === '=') set(scale * 1.5); else if (ev.key === '-' || ev.key === '_') set(scale / 1.5); else if (ev.key === '0') set(1);
  });
  return bind;
}

// ---- file viewer: a linked .md opens formatted, an image opens large ---------------------
// Opens the file in the computer's own app (an HTML page in the browser, a PDF in its reader), or with
// reveal selects it in Explorer. The server only does this for the folders it serves files from.
async function openOnComputer(p, cwd, reveal) {
  if (AWAY) return isEnvFile(p) && !reveal && termHere() ? fillInTerm(p, cwd) : download(p, cwd); // a .env an aura links to: the terminal, ready to fill in
  try {
    const r = await api('POST', '/api/open-file', { path: p, cwd, reveal: !!reveal });
    const html = !r.revealed && /\.html?$/i.test(r.path || '');
    toast(r.revealed ? 'Showing it in the folder' : 'Opened on this computer', false, html ? { label: 'Open together', run: () => openTogether(r.path, '', false) } : null);
  } catch (e) { toast(`Could not open it: ${e.message}`, true); }
}
// "Open together" (server/lan-viewer.js): the page opens in Chrome here (unless here is false: it already is) and on
// every phone or laptop on the same Wi-Fi that has the viewer link open. The link comes up while no device has it.
async function openTogether(p, cwd, here = true) {
  let r;
  try { r = await api('POST', '/api/lan-view', { path: p, cwd, here }); } catch (e) { return toast(e.message === 'not found' ? 'Restart Luma once to use Open together' : `Could not open it together: ${e.message}`, true); }
  const devices = (n) => `${n} device${n === 1 ? '' : 's'}`;
  if (r.viewers) return toast(`Showing on ${devices(r.viewers)} on the Wi-Fi`, false, { label: 'Link', run: () => lanLink(r) });
  lanLink(r);
}
async function lanLink(r) {
  try { await navigator.clipboard.writeText(r.url); } catch {}
  const a = await modal({
    title: 'Open together on the same Wi-Fi',
    icon: 'globe', tone: 'info',
    body: `Open this link on a phone or laptop on the same Wi-Fi. It shows each page you open together and reloads when the file changes. The link is copied.<br><code class="lan-url">${esc(r.url)}</code>`,
    actions: [
      { id: 'stop', label: 'Stop sharing', kind: 'quiet', lead: true },
      { id: 'done', label: 'Done' },
      { id: 'copy', label: 'Copy link', kind: 'primary', icon: 'clipboard', focus: true },
    ],
  });
  if (a === 'copy') { try { await navigator.clipboard.writeText(r.url); toast('Link copied'); } catch { toast('Could not copy', true); } }
  if (a === 'stop') { try { await api('POST', '/api/lan-view/stop'); toast('Stopped sharing on the Wi-Fi'); shareTick(); } catch (e) { toast(`Could not stop: ${e.message}`, true); } }
}
// "Open over the internet": the same viewer through a Cloudflare quick tunnel, for someone who is not on this Wi-Fi.
// The page opens in Chrome here too, unless here is false. Every page has a link of its own; a stopped link never works again.
async function openOnline(p, cwd, here = true) {
  toast('Opening a Cloudflare link (a few seconds)…');
  let r;
  try { r = await api('POST', '/api/lan-view', { path: p, cwd, online: true, here }); } catch (e) { return toast(e.message === 'not found' ? 'Restart Luma once to use Open over the internet' : `Could not open it over the internet: ${e.message}`, true); }
  if (!r.publicUrl) return toast('Restart Luma once to use Open over the internet', true);
  const devices = (n) => `${n} device${n === 1 ? '' : 's'}`;
  if (r.viewers) return toast(`Showing on ${devices(r.viewers)}`, false, { label: 'Link', run: () => onlineLink(r) });
  onlineLink(r);
}
// What a shared page is called: its folder says more than "index.html" does.
const shareName = (v) => (/^index\.html?$/i.test(v.name) ? v.folder : v.name);
// The pages on the internet now, each with its own link, Copy and Stop; the one just shared (r) is copied already.
async function onlineLink(r) {
  if (r.publicUrl) try { await navigator.clipboard.writeText(r.publicUrl); } catch {}
  let sites = [...(r.sites || [])].sort((a, b) => (b.id === r.id) - (a.id === r.id)), wifi = r.wifi; // the one just shared first
  const row = (v, net) => `<span class="sh-row" data-id="${net ? v.id : 'wifi'}"><span class="sh-rh"><b title="${esc(v.file)}">${esc(shareName(v))}</b><span class="sh-rn">${[net ? '' : 'Wi-Fi', v.viewers ? `${v.viewers} watching` : ''].filter(Boolean).join(' · ')}</span>
      <button type="button" class="btn sm quiet" data-sh="copy">${ico('clipboard')}Copy</button><button type="button" class="btn sm quiet" data-sh="stop" aria-label="Stop sharing ${esc(shareName(v))}">Stop</button></span>
    <code class="lan-url">${esc(net ? v.publicUrl || 'No link: the internet link stopped' : v.url)}</code></span>`;
  const rows = () => sites.map((v) => row(v, true)).join('') + (wifi ? row(wifi, false) : '');
  const many = sites.length > 1;
  const closed = modal({
    title: many ? `${sites.length} pages on the internet` : 'Open over the internet',
    icon: 'link', tone: 'info',
    body: `Anyone with a link can see that page only, from anywhere. ${r.publicUrl ? (many ? 'The first link is copied. ' : 'The link is copied. ') : ''}Links work while the deck is open and change each time sharing starts again. Viewers can download an offline copy.<span class="sh-rows">${rows()}</span>`,
    actions: [
      { id: 'stop', label: many ? 'Stop all internet sharing' : 'Stop internet sharing', kind: 'quiet', lead: true },
      { id: 'done', label: 'Done', kind: 'primary', focus: true },
    ],
  });
  const d = document.body.lastElementChild, box = $('.sh-rows', d);
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-sh]'); if (!b) return;
    const id = b.closest('.sh-row').dataset.id, v = id === 'wifi' ? wifi : sites.find((x) => String(x.id) === id);
    if (b.dataset.sh === 'copy') { try { await navigator.clipboard.writeText(id === 'wifi' ? v.url : v.publicUrl); b.innerHTML = `${ico('check')}Copied`; setTimeout(() => { b.innerHTML = `${ico('clipboard')}Copy`; }, 1500); } catch { toast('Could not copy', true); } return; }
    b.disabled = true;
    try {
      const s = await api('POST', id === 'wifi' ? '/api/lan-view/stop' : '/api/lan-view/offline', id === 'wifi' ? undefined : { id: v.id });
      sites = s.sites || []; wifi = s.wifi; shareTick();
      if (!sites.length) { $('[data-a="done"]', d).click(); return toast(`Stopped sharing ${shareName(v)}. Its link no longer works`); }
      box.innerHTML = rows(); $('.m-t', d).textContent = sites.length > 1 ? `${sites.length} pages on the internet` : 'Open over the internet';
      $('[data-a="stop"]', d).textContent = sites.length > 1 ? 'Stop all internet sharing' : 'Stop internet sharing'; $('[data-a="done"]', d).focus();
    } catch (e) { b.disabled = false; toast(`Could not stop: ${e.message}`, true); }
  });
  if (await closed === 'stop') { try { await api('POST', '/api/lan-view/offline', {}); toast('Stopped sharing on the internet. Old links no longer work'); shareTick(); } catch (e) { toast(`Could not stop: ${e.message}`, true); } }
}
// ---- sharing status in the footer ---------------------------------------------------------
// Shown only while a page is shared (Wi-Fi or internet). The dot says whether the internet link answers from outside
// (server/lan-viewer.js asks it every 20 s); the number is the viewer pages open now. Hover for detail, click for the link.
const SHARE_STATE = {
  live: { cls: 'ok', label: 'Sharing', row: 'Live' },
  checking: { cls: 'wait', label: 'Checking', row: 'Checking…' },
  down: { cls: 'bad', label: 'Link down', row: 'Not answering' },
  lost: { cls: 'bad', label: 'Link stopped', row: 'Stopped' },
  wifi: { cls: 'ok', label: 'Wi-Fi', row: 'Off (Wi-Fi only)' },
};
let shareLast = null;
async function shareTick() {
  let r; try { r = await api('GET', '/api/lan-view'); } catch { return; }
  shareLast = r;
  const b = $('#tb-share'); if (!b) return;
  if (!r.running && r.internet !== 'lost') { b.hidden = true; return; }
  const st = SHARE_STATE[r.internet || 'wifi'];
  const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
  const n = r.viewers || 0;
  const pages = [...(r.sites || []), ...(r.wifi ? [r.wifi] : [])];
  b.hidden = false;
  b.className = `tb-ug tb-share s-${st.cls}`;
  b.setAttribute('aria-label', `Sharing: ${st.row}, ${n} viewer${n === 1 ? '' : 's'}`);
  b.innerHTML = `<span class="sh-dot" aria-hidden="true"></span><span class="sh-l">${st.label}</span><span class="sh-n" aria-hidden="true">${ico('users')}${n}</span>
    <span class="tb-ug-pop" role="tooltip">
      <span class="tb-ug-ph"><b>Sharing</b><span>${pages.length === 1 ? esc(shareName(pages[0])) : `${pages.length} pages`}</span></span>
      <span class="tb-ug-r"><span class="tb-ug-rl"><span>Internet</span><b class="${st.cls === 'bad' ? 't-err' : ''}">${st.row}</b></span></span>
      ${r.internet && r.checkedAt ? `<span class="tb-ug-r"><span class="tb-ug-rl"><span>Last check</span><b>${ago(r.checkedAt)}${r.checkMs ? ` · ${r.checkMs} ms` : ''}</b></span></span>` : ''}
      <span class="tb-ug-r"><span class="tb-ug-rl"><span>Watching now</span><b>${n}</b></span>
        ${pages.length > 1 ? pages.map((v) => `<span class="tb-ug-rl"><span class="sh-pg">${esc(shareName(v))}</span><b>${v.viewers}</b></span>`).join('') : ''}
        ${n ? `<span class="tb-ug-rl"><span>Internet · Wi-Fi</span><b>${r.viewersNet || 0} · ${r.viewersWifi || 0}</b></span>` : ''}</span>
      <span class="sh-note">Counts open viewer tabs: one person with two tabs counts twice.</span>
    </span>`;
}
$('#tb-share')?.addEventListener('click', () => {
  const r = shareLast; if (!r) return;
  if (r.internet === 'lost') return toast('The internet link stopped by itself. Use Open over the internet again for a new link', true, { label: 'Clear', run: async () => { try { await api('POST', '/api/lan-view/offline', {}); shareTick(); } catch {} } });
  if (r.sites?.length) onlineLink(r); else if (r.wifi) lanLink(r.wifi);
});
setTimeout(shareTick, 1500); setInterval(shareTick, 4000);

// .md reading size: steps kept across files. CSS zoom scales text, tables and figures together. Buttons, + / - / 0
// and Ctrl+wheel or pinch, as on an image. Returns reapply() for after the body is redrawn (Reload).
const MD_ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const mdZoomAt = () => { const i = MD_ZOOMS.indexOf(Number(localStorage.getItem('fv.mdZoom'))); return i < 0 ? 2 : i; };
function attachTextZoom(d) {
  let i = mdZoomAt(), acc = 0;
  const body = $('.fv-body', d);
  const apply = (next) => {
    i = Math.max(0, Math.min(MD_ZOOMS.length - 1, next));
    localStorage.setItem('fv.mdZoom', MD_ZOOMS[i]);
    const at = body.scrollTop / (body.scrollHeight || 1); // keep the reading place
    const doc = $('.md.doc', body); if (doc) doc.style.zoom = MD_ZOOMS[i] === 1 ? '' : MD_ZOOMS[i];
    body.scrollTop = at * body.scrollHeight;
    $('.zm-lv', d).textContent = `${Math.round(MD_ZOOMS[i] * 100)}%`;
  };
  $$('[data-zm]', d).forEach((b) => b.onclick = () => apply(b.dataset.zm === 'fit' ? 2 : i + (b.dataset.zm === 'in' ? 1 : -1)));
  body.addEventListener('wheel', (ev) => {
    if (!ev.ctrlKey) return;
    ev.preventDefault(); acc += ev.deltaY; // a wheel notch is ~100, a pinch many small steps
    if (Math.abs(acc) >= 60) { apply(i + (acc < 0 ? 1 : -1)); acc = 0; }
  }, { passive: false });
  d.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest('input, textarea')) return;
    if (ev.key === '+' || ev.key === '=') apply(i + 1); else if (ev.key === '-' || ev.key === '_') apply(i - 1); else if (ev.key === '0') apply(2);
  });
  apply(i);
  return () => apply(i);
}
// The outline: the doc's headings (h1 to h3) down the left, once there are three or more. Click one to jump to it;
// the one being read is marked as the body scrolls. Called again after Reload.
function buildOutline(d) {
  const body = $('.fv-body', d), nav = $('.fv-toc', d);
  const hs = $$('.md.doc :is(h1, h2, h3)', body);
  d.classList.toggle('has-toc', hs.length >= 3);
  if (hs.length < 3) { nav.innerHTML = ''; body.onscroll = null; return; }
  const top = Math.min(...hs.map((h) => Number(h.tagName[1])));
  nav.innerHTML = `<div class="fv-toc-h">Outline</div>` + hs.map((h, i) => {
    const t = h.textContent.trim();
    return `<button type="button" class="fv-toc-i l${Number(h.tagName[1]) - top}" data-h="${i}" title="${esc(t)}">${esc(t)}</button>`;
  }).join('');
  nav.onclick = (ev) => { const b = ev.target.closest('[data-h]'); if (b) hs[Number(b.dataset.h)].scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const items = $$('.fv-toc-i', nav);
  let on = -1;
  const mark = () => {
    const y = body.getBoundingClientRect().top + 48;
    let k = 0; hs.forEach((h, i) => { if (h.getBoundingClientRect().top <= y) k = i; });
    if (body.scrollHeight > body.clientHeight && body.scrollTop + body.clientHeight >= body.scrollHeight - 2) k = hs.length - 1; // at the end, the last one
    if (k === on) return;
    on = k; items.forEach((b, i) => b.classList.toggle('on', i === k));
    const b = items[k]; // keep it in sight in a long outline
    if (b.offsetTop < nav.scrollTop || b.offsetTop + b.offsetHeight > nav.scrollTop + nav.clientHeight) nav.scrollTop = b.offsetTop - nav.clientHeight / 2;
  };
  body.onscroll = mark; mark();
}
// An .html opens live in the page viewer (pageview.js); hash is the #/route or ?query it starts on.
// src: a ready URL for a file that has no path on disk to show (an image saved inside a project); p is then its name.
async function openFile(p, cwd, reveal, src, hash = '') {
  const page = /^(.+?\.html?)([?#].*)?$/i.exec(p); // a file:/// link still carries its #/route
  if (page && !reveal) return openPage(page[1], cwd, hash || page[2] || '');
  const url = src || fileUrl(p, cwd);
  const name = decodeURIComponentSafe(p.replace(/^file:\/+/i, '').split(/[\\/]/).pop());
  if (reveal || (!IMG_EXT.test(p) && !MD_EXT.test(p))) return openOnComputer(p, cwd, reveal);
  const img = IMG_EXT.test(p);
  const load = async () => {
    let res;
    try { res = await fetch(url, { cache: 'no-store' }); } catch (e) { toast(`Could not open ${name}: ${e.message}`, true); return null; }
    if (!res.ok) { const d = await res.json().catch(() => ({})); toast(d.error || `Could not open ${name}`, true); return null; }
    const full = decodeURIComponentSafe(res.headers.get('X-File-Path') || '') || p;
    return { full, body: img ? `<div class="fv-img"><img src="${esc(url)}" alt="${esc(name)}"></div>` : md(await res.text(), dirOf(full)).replace('class="md"', 'class="md doc"') };
  };
  const got = await load(); if (!got) return;
  const { full } = got;
  $('dialog.fileview')?.close();
  const d = document.createElement('dialog');
  d.className = `modal fileview${img ? '' : ' is-md'}${localStorage.getItem('fv.toc') === '0' ? ' toc-off' : ''}`;
  d.setAttribute('aria-label', name);
  d.innerHTML = `<div class="fv-head">
      ${img ? '' : `<button class="btn icon quiet" type="button" data-fv="toc" title="Show or hide the outline" aria-label="Outline">${ico('panelclose')}</button>`}
      <span class="fv-ic">${ico(img ? 'image' : 'file')}</span>
      <div class="fv-t"><b>${esc(name)}</b><span class="mono" title="${esc(full)}">${esc(full)}</span></div>
      ${img ? zoomCtlHtml() : zoomCtlHtml('Normal size', `${Math.round(MD_ZOOMS[mdZoomAt()] * 100)}%`)}
      ${img ? '' : `<button class="btn icon quiet" type="button" data-fv="reload" title="Reload: read the file again" aria-label="Reload">${ico('restart')}</button>
      ${AWAY ? '' : `<button class="btn sm quiet" type="button" data-fv="code" title="Open in VS Code to edit">${ico('code')}VS Code</button>`}`}
      ${AWAY ? `<button class="btn sm quiet" type="button" data-fv="download">${ico('download')}Download</button>` : ''}
      ${src ? '' : `<button class="btn sm quiet" type="button" data-fv="copy">${ico('clipboard')}Copy path</button>
      ${AWAY ? '' : `<button class="btn sm quiet" type="button" data-fv="reveal">${ico('folder')}Show in folder</button>`}`}
      <a class="btn sm quiet" href="${esc(url)}" target="_blank" rel="noopener">${ico('external')}Raw</a>
      <button class="btn icon quiet" type="button" data-fv="close" title="Close" aria-label="Close">${ico('x')}</button>
    </div>
    <div class="fv-main">${img ? '' : '<nav class="fv-toc" aria-label="Outline"></nav>'}<div class="fv-body" tabindex="-1" autofocus>${got.body}</div></div>`;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  let reZoom = null;
  d.addEventListener('click', async (ev) => {
    if (ev.target === d) return d.close(); // the backdrop
    const b = ev.target.closest('[data-fv]');
    if (b?.dataset.fv === 'close') d.close();
    if (b?.dataset.fv === 'reveal') openOnComputer(full, '', true);
    if (b?.dataset.fv === 'download') { if (src) saveUrl(src, name); else download(full); }
    if (b?.dataset.fv === 'copy') { try { await navigator.clipboard.writeText(full); toast('Path copied'); } catch { toast('Could not copy', true); } }
    if (b?.dataset.fv === 'code') xpOpenCode(full);
    if (b?.dataset.fv === 'toc') { const off = d.classList.toggle('toc-off'); localStorage.setItem('fv.toc', off ? '0' : '1'); b.innerHTML = ico(off ? 'panelopen' : 'panelclose'); }
    if (b?.dataset.fv === 'reload') {
      const body = $('.fv-body', d), st = body.scrollTop;
      const again = await load(); if (!again) return;
      body.innerHTML = again.body; reZoom(); buildOutline(d); body.scrollTop = st;
      toast('Reloaded');
    }
  });
  if (img) attachZoom(d)();
  else {
    reZoom = attachTextZoom(d); buildOutline(d);
    if (d.classList.contains('toc-off')) $('[data-fv="toc"]', d).innerHTML = ico('panelopen');
  }
  d.showModal();
  $('.fv-body', d).scrollTop = 0;
  $('.fv-body', d).onscroll?.(); // mark the outline now that it has a size
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }
// Any linked local file, anywhere in the app: transcript, inbox, the viewer itself.
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a.flink[data-file]');
  if (!a || ev.ctrlKey || ev.metaKey || ev.altKey || ev.button) return;
  ev.preventDefault();
  openFile(a.dataset.file, a.dataset.cwd, ev.shiftKey, undefined, a.dataset.hash); // Shift+click: show it in its folder
});

