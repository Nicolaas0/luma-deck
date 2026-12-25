/* The Map outside Luma: goes into every exported map file (ui/js/sitemap-export.js), before sitemap.js. The deck never loads it.
   It stands in for what the Map asks of the deck: the map itself (from the file, not the server), the head, the screenshot
   viewer, the memory of the view, and light or dark. $, $$, esc, ico, pjSet and segThumb come from the deck as they are. */
const MAP_FILE = JSON.parse(document.getElementById('map-data').textContent);
const S = { projects: [{ id: 'map', name: MAP_FILE.project }] };
const MAP_KEY = `luma-map/${MAP_FILE.map.id}/${MAP_FILE.exportedAt}`;
const PREF = (() => { try { return JSON.parse(localStorage.getItem(MAP_KEY)) || MAP_FILE.pref; } catch { return MAP_FILE.pref; } })();
const savePref = () => { try { localStorage.setItem(MAP_KEY, JSON.stringify(PREF)); } catch {} };
const projById = () => S.projects[0];
const projLogo = () => '';
const projectTree = () => {};
const pjWirePane = () => {};
const projApi = async (method, url) => (url.endsWith('/maps') ? { maps: [{ id: MAP_FILE.map.id, site: MAP_FILE.map.site, scannedAt: MAP_FILE.map.scannedAt }] } : MAP_FILE.map);

// a screenshot: its bytes in the file, turned into an address once, so a redraw does not carry them along
const MAP_SHOTS = {};
function smShotData(shot) {
  if (MAP_SHOTS[shot]) return MAP_SHOTS[shot];
  const [head, b64] = (MAP_FILE.shots[shot] || 'data:,').split(',');
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return (MAP_SHOTS[shot] = URL.createObjectURL(new Blob([bytes], { type: head.slice(5).split(';')[0] })));
}
// a click on a screenshot: large, over the page; a click on it switches between fitted and full size
function openFile(name, cwd, reveal, src) {
  const d = document.createElement('dialog'); d.className = 'map-shot';
  const page = MAP_FILE.map.pages.find((x) => x.shot === name);
  d.setAttribute('aria-label', `Screenshot of ${page?.title || name}`);
  d.innerHTML = `<div class="map-shot-h"><b>${esc(page?.title || name)}</b><button type="button" class="map-btn" data-x title="Close (Esc)" aria-label="Close">${ico('x')}</button></div><div class="map-shot-b"><img src="${esc(src)}" alt=""></div>`;
  d.addEventListener('click', (e) => { if (e.target.tagName === 'IMG') d.classList.toggle('full'); else if (e.target.closest('[data-x]') || !e.target.closest('.map-shot-h')) d.close(); });
  d.addEventListener('close', () => d.remove());
  document.body.appendChild(d); d.showModal();
}

// the head: the site's name, the Map's own line under it (its buttons belong to the deck and stay out), light or dark
const mapDay = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const mapDark = () => document.documentElement.dataset.theme === 'dark';
const mapThemeBtn = () => { const t = mapDark() ? 'Switch to light' : 'Switch to dark'; return `<button type="button" class="map-btn" data-theme-flip title="${t}" aria-label="${t}">${mapDark() ? ico('sun') : ico('moon')}</button>`; };
const pjHeadHtml = (logo, name, node, sub) => `<header class="map-head"><div><h1>${esc(MAP_FILE.map.site)}</h1><div class="pj-sub">${sub} · exported ${mapDay(MAP_FILE.exportedAt)}</div></div>${mapThemeBtn()}</header>`;

function mapStart() {
  const style = document.createElement('style');
  style.textContent = `
    body { height: 100vh; height: 100dvh; overflow: hidden; display: flex; flex-direction: column; background: var(--bg); color: var(--text); }
    .map-page { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; container: pjpane / inline-size; }
    .map-head { display: flex; align-items: center; gap: 16px; padding: 14px 20px 12px 28px; }
    .map-head > div { flex: 1; min-width: 0; }
    .map-head h1 { margin: 0 0 2px; font-size: 18px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .map-btn { flex: none; display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--text-3); transition: background 120ms, color 120ms; }
    .map-btn:hover { background: var(--well); color: var(--text); }
    .map-btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .map-btn svg { width: 16px; height: 16px; }
    .map-shot { width: min(1400px, 94vw); max-width: none; height: 92vh; max-height: none; padding: 0; border: 1px solid var(--hairline-strong); border-radius: 12px; background: var(--surface); color: var(--text); overflow: hidden; }
    .map-shot[open] { display: flex; flex-direction: column; }
    .map-shot::backdrop { background: rgba(9, 9, 11, .55); }
    .map-shot-h { flex: none; display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--hairline); }
    .map-shot-h b { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .map-shot-b { flex: 1; min-height: 0; overflow: auto; display: flex; background: var(--well); }
    .map-shot-b img { margin: auto; max-width: 100%; max-height: 100%; cursor: zoom-in; }
    .map-shot.full img { max-width: none; max-height: none; cursor: zoom-out; }
    @media (max-width: 700px) { .map-head { padding: 12px 12px 10px 20px; } }`;
  document.head.appendChild(style);
  const page = document.createElement('main'); page.className = 'map-page';
  document.body.appendChild(page);
  const pane = mapPane(page, S.projects[0]);
  page.addEventListener('click', (e) => {
    if (!e.target.closest('[data-theme-flip]')) return;
    const r = document.documentElement, to = mapDark() ? 'light' : 'dark';
    r.dataset.theme = to; r.dataset.palette = 'luma-' + to; PREF.theme = to; savePref();
    pane.refresh(); $('[data-theme-flip]', page).focus();
  });
  if (PREF.theme) { document.documentElement.dataset.theme = PREF.theme; document.documentElement.dataset.palette = 'luma-' + PREF.theme; pane.refresh(); }
}
