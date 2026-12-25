/* Map (reports/peta-website-di-projects.md stage 1, design/peta-website-2026-12-18 direction A "Papan lajur", made simpler in
   design/map-simple-2026-12-20): the Map node of a project, under Dev in the Projects tree. One canvas, two lenses, one
   detail panel:
   - Page flow, in three modes (2026-12-20, owner: "terlalu rapih", wants the old board back next to the simple one):
     - Detailed: the board before it was made simpler: a lane is one row of big cards (title, route, counts, shot), a
       column per step from the way in, every line drawn with its button name; menu links behind a toggle.
     - Pages only: menu sections as lanes under their group, pages as small cards in flow order that wrap to the canvas
       width. Only the page-to-page lines (navigation, menu, and redirects drawn as plain lines), no submit: that belongs
       to a form. Lines only
       for the page you point at or pick (or every line with "All lines").
     - Mind map: one page in the middle, branches around it for where it comes from and goes to, its fields, buttons,
       data, notes and findings. A page on a branch moves to the middle when clicked; the page list on the left picks one.
     Lines: navigation grey, submit ink, redirect blue, guessed dashed purple, dead links red. The panel (not in the mind
     map) says where the page comes from and goes to first, then its fields, buttons, data, notes and findings in tabs.
   - Data flow: one thing at a time. Pick an entity in the list on the left: the pages that write it and read it line up
     beside it, thick lines write, thin lines read. Pick a page: the entities it touches line up beside it.
   A guessed fact (an agent inferred it) carries a small purple spark; everything else the scan saw.
   Server: server/sitemap.js, routes /api/projects/:id/maps*. Layout: ui/js/sitemap-layout.js. Uses ui/projects.js
   (pjHeadHtml, pjWirePane, projApi) and the ui/js/ helpers. No crawler yet (stage 2): a project without a map can load the
   hand-made sample. "Export HTML" (ui/js/sitemap-export.js) puts this same file and the map in one standalone .html, so
   what this file uses from the deck has a stand-in in ui/js/sitemap-standalone.js: a new helper here needs one there. */

const SM_LIST = {};               // pid -> { at, maps } the last list of maps, for the tree count and the pane
const SM_LIST_BUSY = new Set();
const SM_DP_W = 372;              // the detail panel's width; the board is laid out for the room left beside it
const SM_LIST_W = 212;            // the entity list of the data lens
const SM_FLOW_MAX = 8;            // page chips shown under "Comes from" / "Goes to" before "+n more"
const smUrl = (pid, tail = '') => `/api/projects/${encodeURIComponent(pid)}/maps${tail}`;
// a page's screenshot; scannedAt in the address, so a new scan of the same map is not served from the cache
// (an exported map carries its screenshots: smShotData in sitemap-standalone.js)
const smShotUrl = (pid, m, shot) => (typeof smShotData === 'function' ? smShotData(shot) : smUrl(pid, `/${encodeURIComponent(m.id)}/shot/${encodeURIComponent(shot)}?v=${m.scannedAt}`));
const SM_PATHS = {
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  form: '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.4 2.6a2 2 0 1 1 3 3L12 15l-4 1 1-4Z"/>',
  detail: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  dash: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>',
  wizard: '<path d="M10 6h11M10 12h11M10 18h11"/><circle cx="5" cy="6" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="5" cy="18" r="1.5"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  page: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/>',
  gone: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  flow: '<rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M10 7h4a3 3 0 0 1 3 3v4"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  fit: '<path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/>',
  lines: '<path d="M4 7c6 0 10 10 16 10M4 17c6 0 10-10 16-10"/>',
  in: '<path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>',
  out: '<path d="M7 17 17 7M8 7h9v9"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  mind: '<circle cx="12" cy="12" r="2.6"/><circle cx="4.5" cy="6" r="1.6"/><circle cx="4.5" cy="18" r="1.6"/><circle cx="19.5" cy="6" r="1.6"/><circle cx="19.5" cy="18" r="1.6"/><path d="M9.8 10.6 5.8 7M9.8 13.4 5.8 17M14.2 10.6l4-3.6M14.2 13.4l4 3.6"/>',
  btn: '<rect x="3" y="8" width="18" height="8" rx="4"/>',
  field: '<path d="M4 7h16M4 12h10M4 17h7"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M8 13h8M8 17h5"/>',
  api: '<path d="m8 8-5 4 5 4M16 8l5 4-5 4"/>',
};
const SM_MODES = [['detail', 'Detailed'], ['pages', 'Pages only'], ['mind', 'Mind map']];
// page-to-page lines only, for "Pages only": a submit belongs to a form, not to the page flow. A redirect (Sign in to
// Dashboard) is a move between pages, so it stays, drawn as a plain line (owner, 2026-12-20)
const smPageLink = (l) => l.kind !== 'submit';
const smIco = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SM_PATHS[n] || ''}</svg>`;
const SM_KIND = { list: ['List', 'list'], form: ['Form', 'form'], detail: ['Detail', 'detail'], dashboard: ['Dashboard', 'dash'], login: ['Sign-in', 'login'], wizard: ['Wizard', 'wizard'], chat: ['Chat', 'chat'], static: ['Page', 'page'], missing: ['Not there', 'gone'] };
const smKind = (p) => SM_KIND[p.kind] || SM_KIND.static;
// Where a fact came from: the scan saw it (the default, no mark) or an agent guessed it (a small purple spark).
const smSrc = (s) => (s === 'seen' ? '' : `<span class="sm-src g" title="Guessed: an agent inferred this; check before you rely on it" aria-label="guessed">${smIco('spark')}</span>`);
const smPl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const smWhen = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
// Short counts under a Detailed card's title, one fact that fits: "1 form · 5 fields", else "writes Person", else "reads 2".
function smCounts(p) {
  const fields = p.forms.reduce((n, f) => n + f.fields.length, 0);
  if (p.forms.length) return `${smPl(p.forms.length, 'form')} · ${smPl(fields, 'field')}`;
  const w = [...new Set(p.data.filter((d) => d.mode === 'write').map((d) => d.entity))], r = new Set(p.data.filter((d) => d.mode === 'read').map((d) => d.entity));
  return w.length ? `writes ${w.join(', ')}` : r.size ? `reads ${smPl(r.size, 'entity').replace(/ys$/, 'ies')}` : '';
}

// The list of maps is read once per project and kept (the Map tab's count, the Galeri's card: ui/projects.js pjgMapPages).
async function smListFetch(pid) {
  if (SM_LIST_BUSY.has(pid)) return;
  SM_LIST_BUSY.add(pid);
  try { SM_LIST[pid] = { at: Date.now(), maps: (await projApi('GET', smUrl(pid))).maps || [] }; }
  catch { SM_LIST[pid] = { at: Date.now(), maps: [] }; } // an old server without maps: no count, no retry loop
  finally { SM_LIST_BUSY.delete(pid); }
  if (S.view === 'projects') projectTree();
}
const smSetList = (pid, maps) => { SM_LIST[pid] = { at: Date.now(), maps }; if (S.view === 'projects') projectTree(); };
// The newest good map in full, for the Overview's Map tile (ui/projects.js): undefined while the list or the map is read,
// null when there is none (or it fails). Read once per map and scan.
const SM_MINI = {};               // pid -> { key, map } the map read for the tile ('reading' while it is read)
function smNewest(pid) {
  const l = SM_LIST[pid];
  if (!l) { smListFetch(pid); return undefined; }
  const m = l.maps.find((x) => !x.error); if (!m) return null;
  const key = `${m.id}@${m.scannedAt}`, had = SM_MINI[pid];
  if (had?.key === key) return had.map === 'reading' ? undefined : had.map;
  SM_MINI[pid] = { key, map: 'reading' };
  projApi('GET', smUrl(pid, '/' + encodeURIComponent(m.id)))
    .then((full) => { SM_MINI[pid] = { key, map: full }; }, () => { SM_MINI[pid] = { key, map: null }; })
    .then(() => { if (S.view === 'projects') projectTree(); });
  return undefined;
}

function mapPane(el, p) {
  el.innerHTML = `<div class="pj-in" data-pane="map"><div class="pj-hwrap"></div><div class="stmap"></div></div>`;
  const root = $('.pj-in', el), body = $('.stmap', root);
  const me = () => projById(p.id) || p;
  PREF.smMap ||= {}; PREF.smFold ||= {};
  const st = {
    maps: SM_LIST[p.id]?.maps || null, listErr: '', mapId: PREF.smMap[p.id] || '', map: null, mapErr: '',
    lens: PREF.smLens === 'data' ? 'data' : 'page', sel: null, open: false, tab: '', ent: null, pick: null, hov: null,
    q: '', hits: new Set(), all: !!PREF.smAll, more: false, z: 1, tx: 0, ty: 0,
    mode: SM_MODES.some(([id]) => id === PREF.smMode) ? PREF.smMode : 'pages', menu: !!PREF.smMenu, mopen: new Set(),
  };
  let lay = null, fold = new Set(), view = null; // view: the elements of the map view once it is built

  // ---- head -----------------------------------------------------------------------------------------------------------
  const head = () => {
    const pj = me(), m = st.map, good = (st.maps || []).filter((x) => !x.error);
    let sub;
    if (m) {
      const real = m.pages.filter((x) => x.kind !== 'missing').length, found = m.pages.reduce((n, x) => n + x.findings.length, 0) + (m.pages.length - real);
      sub = `${m.source ? `<span class="mono">${esc(m.source)}</span> · ` : ''}${m.sample ? '<span class="sm-sample">hand-made sample</span>' : `scanned ${esc(smWhen(m.scannedAt))}`} · ${smPl(real, 'page')} · ${m.entities.length} ${m.entities.length === 1 ? 'entity' : 'entities'}${found ? ` · <span class="sm-warn">${smPl(found, 'finding')}</span>` : ''}`;
    } else sub = st.maps && !good.length ? 'No map yet' : 'Website map';
    const pick = good.length > 1 ? `<select class="sm-pick" aria-label="Map">${good.map((x) => `<option value="${esc(x.id)}"${x.id === st.mapId ? ' selected' : ''}>${esc(x.site)}</option>`).join('')}</select>` : '';
    const act = m ? `<div class="btnrow head-act">${pick}<button class="btn quiet" type="button" data-export title="Save this map as one HTML file that opens in any browser">${ico('download')}Export HTML</button><button class="btn quiet" type="button" data-remove title="Remove this map from the project">${ico('trash')}Remove map</button></div>` : '';
    pjSet($('.pj-hwrap', root), pjHeadHtml(projLogo(pj, 40), pj.name, 'map', sub, act));
  };

  // ---- loading ----------------------------------------------------------------------------------------------------------
  const loadList = async () => {
    try { st.maps = (await projApi('GET', smUrl(p.id))).maps || []; st.listErr = ''; smSetList(p.id, st.maps); }
    catch (e) { st.listErr = e.message; st.maps ||= []; }
    if (!root.isConnected) return;
    const good = st.maps.filter((x) => !x.error);
    if (!good.some((x) => x.id === st.mapId)) st.mapId = good[0]?.id || '';
    if (st.mapId) await loadMap(st.mapId); else { st.map = null; paint(); }
  };
  const loadMap = async (id) => {
    st.mapId = id; PREF.smMap[p.id] = id; savePref();
    try { st.map = await projApi('GET', smUrl(p.id, '/' + encodeURIComponent(id))); st.mapErr = ''; }
    catch (e) { st.map = null; st.mapErr = e.message; }
    if (!root.isConnected) return;
    fold = new Set(PREF.smFold[`${p.id}/${id}`] || []);
    st.sel = null; st.open = false; st.pick = null; st.hov = null; st.q = ''; st.hits = new Set(); st.mopen = new Set();
    st.ent =st.map ? smEntityRank(st.map)[0]?.name || null : null;
    view = null;
    paint();
  };
  // entities by how many pages touch them, busiest first; between equals, the one we know more columns of
  const smEntityRank = (m) => {
    const n = new Map(m.entities.map((e) => [e.name, new Set()]));
    for (const pg of m.pages) for (const d of pg.data) n.get(d.entity)?.add(pg.id);
    return m.entities.map((e) => ({ name: e.name, n: n.get(e.name).size, c: e.columns.length })).sort((a, b) => b.n - a.n || b.c - a.c || a.name.localeCompare(b.name));
  };

  // ---- the pane body: empty, error or the map view ----------------------------------------------------------------------
  const paint = () => {
    head();
    if (st.map) { if (!view) buildView(); render(); return; }
    view = null;
    const bad = (st.maps || []).filter((x) => x.error);
    let html;
    if (!st.maps) html = `<p class="sm-note">Reading maps…</p>`;
    else if (st.mapErr || st.listErr) html = `<p class="sm-note">${ico('alert')} ${esc(st.mapErr || st.listErr)}</p>`;
    else html = `<div class="sm-empty">
        <span class="sm-empty-ic">${ico('map')}</span>
        <h3>No map of this project's website yet</h3>
        <p>A map shows every page of a website as a card: its forms and fields, where its buttons go, and which data it reads or writes. Click a page to see all of it.</p>
        <p class="sm-dim">Scanning a website comes in the next step. For now you can open a hand-made sample, an invented helpdesk, to try the map.</p>
        <button class="btn primary" type="button" data-sample>${ico('map')}Open the sample</button>
        ${bad.map((x) => `<p class="sm-note">${ico('alert')} ${esc(x.error)}</p>`).join('')}
      </div>`;
    pjSet(body, html);
  };

  const buildView = () => {
    body._h = ''; // pjSet's memory of the empty state: drawn over here, so the next empty state paints again
    body.innerHTML = `<div class="sm-bar">
        <div class="seg sm-lens" role="radiogroup" aria-label="Lens"><span class="thumb"></span>
          <button type="button" role="radio" data-lens="page">${smIco('flow')}Page flow</button>
          <button type="button" role="radio" data-lens="data">${smIco('db')}Data flow</button>
        </div>
        <div class="seg sm-mode sm-pg" role="radiogroup" aria-label="Page flow mode"><span class="thumb"></span>
          ${SM_MODES.map(([id, label]) => `<button type="button" role="radio" data-mode="${id}">${label}</button>`).join('')}
        </div>
        <div class="sm-search">${ico('search')}<input type="search" placeholder="Find a page or field" aria-label="Find a page or field" spellcheck="false" autocomplete="off"><kbd>/</kbd></div>
        <span class="sm-hits" aria-live="polite"></span>
        <div class="sm-legend" aria-label="Legend"></div>
      </div>
      <div class="sm-stage">
        <div class="sm-canvas" tabindex="0" aria-label="Map canvas. Arrow keys move between pages, Enter opens one, Escape closes it, slash finds.">
          <div class="sm-world"></div>
          <div class="sm-tags"></div>
          <div class="sm-elist" aria-label="Entities"></div>
          <div class="sm-khint" aria-hidden="true"></div>
          <div class="sm-zoom">
            <button type="button" data-zoom="-1" title="Zoom out (-)" aria-label="Zoom out">${ico('minus')}</button><span class="sm-zv"></span><button type="button" data-zoom="1" title="Zoom in (+)" aria-label="Zoom in">${ico('plus')}</button>
            <span class="sm-zs"></span><button type="button" data-fit title="Back to the start (F)" aria-label="Back to the start">${smIco('fit')}</button>
            <span class="sm-zs sm-pg sm-board"></span><button type="button" class="sm-menu sm-pg sm-simple" data-all aria-pressed="false" title="Show the lines of every page, not only the one you point at">${smIco('lines')}<span>All lines</span></button><button type="button" class="sm-menu sm-pg sm-wide" data-menu aria-pressed="false">${smIco('menu')}<span></span></button>
          </div>
          <div class="sm-mm sm-pg" aria-hidden="true"></div>
        </div>
        <aside class="sm-dp" aria-label="Details" hidden></aside>
      </div>`;
    view = { canvas: $('.sm-canvas', body), world: $('.sm-world', body), tags: $('.sm-tags', body), dp: $('.sm-dp', body), mm: $('.sm-mm', body), elist: $('.sm-elist', body), search: $('.sm-search input', body), stage: $('.sm-stage', body) };
    wireView();
    requestAnimationFrame(() => { render(); fitView(); applyView(); });
  };

  // ---- drawing --------------------------------------------------------------------------------------------------------------
  const pageById = (id) => st.map.pages.find((x) => x.id === id);
  const mind = () => st.lens === 'page' && st.mode === 'mind';
  const wide = () => st.mode === 'detail';
  const panelOn = () => (st.lens === 'page' ? !mind() && !!(st.open && st.sel) : !!st.pick);
  // the room the board has: the stage, less the panel when one is open
  const boardW = () => Math.max(380, (view.stage.clientWidth || 1000) - (panelOn() ? SM_DP_W : 0));
  const render = () => {
    const lens = $('.sm-lens', body), modes = $('.sm-mode', body);
    $$('button', lens).forEach((b) => { const on = b.dataset.lens === st.lens; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $$('button', modes).forEach((b) => { const on = b.dataset.mode === st.mode; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    segThumb(lens); if (st.lens === 'page') segThumb(modes);
    body.dataset.lens = st.lens; body.dataset.mode = st.mode;
    const spark = `<span class="lg-sp">${smIco('spark')}guessed fact</span>`;
    $('.sm-legend', body).innerHTML = st.lens === 'data'
      ? `<span><i class="lg-rd"></i>reads</span><span><i class="lg-wr"></i>writes</span><span><i class="lg-gs"></i>guessed</span>${spark}`
      : st.mode === 'mind' ? spark
      : st.mode === 'pages' ? `<span><i></i>page to page</span><span><i class="lg-gs"></i>guessed</span>${spark}`
      : `<span><i></i>navigation</span><span><i class="lg-sub"></i>submit</span><span><i class="lg-red"></i>redirect</span><span><i class="lg-gs"></i>guessed</span>${st.menu ? '<span><i class="lg-mn"></i>menu</span>' : ''}${spark}`;
    const hits = $('.sm-hits', body);
    hits.textContent = st.q ? (st.hits.size ? `${smPl(st.hits.size, 'page')}` : 'No page matches') : '';
    if (st.lens === 'data') renderData(); else if (st.mode === 'mind') renderMind(); else renderPage();
    renderPanel();
    applyView();
  };

  const renderPage = () => {
    const m = st.map, big = wide();
    // a lane with a search hit opens while the search lasts
    const eff = st.q ? new Set([...fold].filter((id) => !m.pages.some((x) => x.lane === id && st.hits.has(x.id)))) : fold;
    lay = big ? smLayoutWide(m, eff) : smLayout(m, eff, boardW());
    if (st.sel && !lay.pos[st.sel]) { st.sel = null; st.open = false; }
    const sel = st.sel, nbs = new Set(sel ? [sel] : []);
    if (sel) for (const l of m.links) if (big ? st.menu || l.kind !== 'menu' : smPageLink(l)) { if (l.from === sel) nbs.add(l.to); if (l.to === sel) nbs.add(l.from); }
    const searching = !!st.q;
    let h = lay.lanes.map((l) => `<div class="sm-lane" style="top:${l.top + (big ? 8 : 15)}px;width:${lay.W}px"></div>`).join('');
    h += `<svg class="sm-edges" width="${lay.W}" height="${lay.H}" style="width:${lay.W}px;height:${lay.H}px" aria-hidden="true"></svg>`;
    for (const pg of m.pages) {
      const P = lay.pos[pg.id]; if (!P) continue;
      const k = smKind(pg), gone = pg.kind === 'missing', nf = pg.findings.length;
      const shot = big && pg.shot && !gone && !P.fold;
      const cls = ['sm-card', gone ? 'gone' : '', pg.src === 'guessed' ? 'guess' : '', P.fold ? 'pill' : '', shot ? 'has-shot' : '',
        pg.id === sel ? 'sel' : sel && nbs.has(pg.id) ? 'nb' : sel ? 'dim' : '',
        searching ? (st.hits.has(pg.id) ? 'hit' : 'dim') : ''].filter(Boolean).join(' ');
      const label = `${pg.title}, ${k[0]}${pg.entry ? ', way in' : ''}${pg.src === 'guessed' ? ', guessed' : ''}${nf ? `, ${smPl(nf, 'finding')}` : ''}`;
      const at = `class="${cls}" data-id="${esc(pg.id)}" role="button" aria-label="${esc(label)}"`;
      if (!big) h += `<div ${at} title="${esc(pg.title)}${pg.route ? '\n' + esc(pg.route) : ''}" style="left:${P.x}px;top:${P.y}px;width:${P.w}px;height:${P.h}px">${smIco(k[1])}<span class="sm-tt">${esc(pg.title)}</span>${nf ? `<b class="sm-f" title="${smPl(nf, 'finding')}">${nf}</b>` : ''}${pg.entry ? '<span class="sm-entry">Way in</span>' : ''}</div>`;
      else if (P.fold) h += `<div ${at} style="left:${P.x}px;top:${P.y}px;width:${P.w}px"><div class="sm-tt">${smIco(k[1])}<span>${esc(pg.title)}</span>${nf ? `<b class="sm-f" aria-hidden="true">${ico('alert')}</b>` : ''}</div></div>`;
      else h += `<div ${at} style="left:${P.x}px;top:${P.y}px;width:${P.w}px;height:${P.h}px">
          <div class="sm-tt">${smIco(k[1])}<span>${esc(pg.title)}</span></div>
          <div class="sm-rt">${esc(pg.route)}</div>
          <div class="sm-ct"><span>${gone ? 'not there · dead link' : esc(smCounts(pg))}</span>${nf ? `<b class="sm-f">${ico('alert')}${nf}</b>` : ''}</div>
          ${shot ? `<img class="sm-shot" src="${esc(smShotUrl(p.id, m, pg.shot))}" alt="" draggable="false" decoding="async">` : ''}
        </div>`;
    }
    if (big) for (const pg of m.pages.filter((x) => x.entry)) { const P = lay.pos[pg.id]; if (P && !P.fold) h += `<span class="sm-entry" style="left:${P.x + 8}px;top:${P.y - 9}px">Way in</span>`; }
    h += '<div class="sm-labs"></div>';
    view.world.style.width = lay.W + 'px'; view.world.style.height = lay.H + 'px';
    view.world.innerHTML = h;
    // a shot named in the map but not on disk: the card looks like one without a shot
    for (const im of $$('.sm-shot', view.world)) im.addEventListener('error', () => { im.closest('.sm-card')?.classList.remove('has-shot'); im.remove(); }, { once: true });
    view.tags.innerHTML = lay.groups.map((g) => `<div class="sm-gh" data-top="${g.top}">${esc(g.name)}</div>`).join('')
      + lay.lanes.map((l) => `<button type="button" class="sm-tag${l.fold ? ' folded' : ''}${l.group ? ' in-g' : ''}" data-lane="${esc(l.id)}" aria-expanded="${!l.fold}" title="${esc(l.name)}: ${l.fold ? 'unfold' : 'fold'} this lane">${ico('chevron')}${esc(l.short)} <span>${l.count}${l.fold ? ' · folded' : ''}</span></button>`).join('');
    $('[data-all]', body).setAttribute('aria-pressed', st.all);
    const mb = $('[data-menu]', body), nMenu = m.links.filter((l) => l.kind === 'menu').length;
    mb.classList.toggle('none', !nMenu); mb.setAttribute('aria-pressed', st.menu);
    $('span', mb).textContent = `Menu links: ${st.menu ? 'shown' : 'hidden'}`;
    renderEdges();
    paintMinimap(nbs);
  };

  // The lines of the page lens. Detailed: every line (menu links behind their toggle) with its button name, the picked
  // page's lit. Pages only: page-to-page lines of the picked page and the one under the pointer, or all of them (faint) with
  // "All lines", no names. Drawn apart from the cards, so pointing does not redraw the cards.
  const renderEdges = () => {
    if (st.lens !== 'page' || mind() || !lay?.pos) return;
    const svg = $('.sm-edges', view.world), labs = $('.sm-labs', view.world); if (!svg) return;
    const big = wide();
    const focus = new Set((big ? [st.sel] : [st.sel, st.hov]).filter((id) => id && lay.pos[id]));
    const links = big ? st.map.links.filter((l) => st.menu || l.kind !== 'menu')
      : st.map.links.filter((l) => smPageLink(l) && ((focus.has(l.from) || focus.has(l.to)) || (st.all && l.kind !== 'menu')));
    let s = `<defs>
      <marker id="smm-nav" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9" fill="none" stroke="var(--sm-edge)" stroke-width="1.6"/></marker>
      <marker id="smm-submit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--text)"/></marker>
      <marker id="smm-redirect" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9" fill="none" stroke="var(--live)" stroke-width="1.8"/></marker>
      <marker id="smm-guess" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9" fill="none" stroke="var(--info)" stroke-width="1.6"/></marker>
      <marker id="smm-dead" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8"><path d="M2,2 L8,8 M8,2 L2,8" stroke="var(--err)" stroke-width="1.8"/></marker></defs>`;
    let l2 = '';
    for (const l of links) {
      const A = lay.pos[l.from], B = lay.pos[l.to]; if (!A || !B) continue;
      const dead = pageById(l.to)?.kind === 'missing', g = l.src === 'guessed', on = big ? !focus.size || focus.has(l.from) || focus.has(l.to) : focus.has(l.from) || focus.has(l.to);
      const kind = dead ? 'dead' : g ? 'guess' : l.kind === 'menu' || (!big && l.kind === 'redirect') ? 'nav' : l.kind;
      const col = { dead: 'var(--err)', guess: 'var(--info)', submit: 'var(--text)', redirect: 'var(--live)', nav: 'var(--sm-edge)' }[kind];
      const w = kind === 'submit' ? 2 : on && focus.size ? 1.6 : big ? 1.3 : 1.2, dash = dead ? '2 3' : g ? '5 4' : l.kind === 'menu' ? '1 4' : '';
      const e = smEdge(A, B, big);
      const op = big ? (focus.size ? (on ? 1 : 0.3) : st.q ? 0.35 : 0.75) : on ? 1 : 0.32;
      s += `<path d="${e.d}" fill="none" stroke="${col}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''} marker-end="url(#smm-${kind})" opacity="${op}"/>`;
      if (big) {
        // Detailed: every line says what it is, the button name first; a link between two cards side by side has no
        // room for its name, so it sits above the gap
        const lab = l.label || (dead ? '404' : g ? 'guessed' : l.kind === 'submit' ? 'submit' : l.kind === 'redirect' ? 'redirect' : '');
        const short = Math.abs(A.y - B.y) < 1 && B.x > A.x && B.x - (A.x + A.w) < 60;
        if (lab && !(A.fold && B.fold)) l2 += `<span class="sm-elab ${dead ? 'dead' : g ? 'gs' : l.kind === 'submit' ? 'sub' : l.kind === 'redirect' ? 'red' : ''}${focus.size && !on ? ' dim' : ''}" style="left:${e.mid[0]}px;top:${e.mid[1] - (short ? A.h / 2 + 10 : 0)}px">${esc(lab)}</span>`;
      } else if (on && dead) l2 += `<span class="sm-elab dead" style="left:${e.mid[0]}px;top:${e.mid[1]}px">404</span>`;
      // Pages only: only a dead link says so on the line; the button names are in the panel
    }
    svg.innerHTML = s; labs.innerHTML = l2;
  };

  const renderData = () => {
    const m = st.map, pick = st.pick ? pageById(st.pick) : null;
    const rank = smEntityRank(m), q = st.q.trim().toLowerCase();
    if (!pick && !m.entities.some((e) => e.name === st.ent)) st.ent = rank[0]?.name || null;
    const ent = pick ? null : m.entities.find((e) => e.name === st.ent);
    const touched = new Set(pick ? pick.data.map((d) => d.entity) : []);
    // the list on the left: every entity, the busiest first; a search keeps the ones it names
    const shown = q ? rank.filter((r) => r.name.toLowerCase().includes(q)) : rank;
    view.elist.innerHTML = `<div class="sm-elh">Entities <span>${m.entities.length}</span></div>`
      + (shown.map((r) => `<button type="button" class="sm-erow${ent && r.name === ent.name ? ' on' : ''}${touched.has(r.name) ? ' lit' : ''}" data-ent-pick="${esc(r.name)}">${smIco('db')}<span>${esc(r.name)}</span><i title="${smPl(r.n, 'page')}">${r.n}</i></button>`).join('')
        || '<p class="sm-dim">No entity matches.</p>');
    const on = $('.sm-erow.on, .sm-erow.lit', view.elist);
    if (on && (on.offsetTop < view.elist.scrollTop || on.offsetTop + on.offsetHeight > view.elist.scrollTop + view.elist.clientHeight)) view.elist.scrollTop = on.offsetTop - 60;

    const PW = 250, EX = PW + 90, EW = 250, ROW = 34;
    let h = '', svg = '', y = 0;
    const line = (y1, y2, d, hot = true) => `<path d="M${PW},${y1} C${PW + 50},${y1} ${EX - 50},${y2} ${EX},${y2}" fill="none" stroke="${hot ? 'var(--live)' : 'var(--sm-edge)'}" stroke-width="${d.mode === 'write' ? 3.25 : 1.4}"${d.src === 'guessed' ? ' stroke-dasharray="5 4"' : ''} stroke-linecap="round"/>`;
    const prow = (pg, top, extra = '') => `<div class="sm-prow${st.q && st.hits.has(pg.id) ? ' hit' : ''}${extra}" data-page="${esc(pg.id)}" role="button" aria-label="${esc(pg.title)}" style="top:${top}px;width:${PW}px">${smIco(smKind(pg)[1])}<span>${esc(pg.title)}</span></div>`;
    const rw = (d) => `<b class="sm-rw ${d.mode === 'write' ? 'w' : d.src === 'guessed' ? 'g' : 'r'}">${d.mode === 'write' ? 'writes' : 'reads'}</b>`;
    if (ent) {
      const u = smEntityUse(m, ent.name), ey = 22;
      const group = (label, list) => {
        const seen = new Set(), rows = list.filter((x) => !seen.has(x.page.id) && seen.add(x.page.id));
        h += `<div class="sm-sech" style="left:0;top:${y}px">${label} <span>${rows.length}</span></div>`; y += 22;
        if (!rows.length) { h += `<p class="sm-dim sm-none" style="top:${y}px;width:${PW}px">None seen.</p>`; y += ROW; }
        rows.forEach((x, i) => { h += prow(x.page, y); svg += line(y + 13, ey + (i - rows.length / 2) * 2.2, x.use); y += ROW; });
        y += 14;
      };
      group('Writes it', u.write); group('Reads it', u.read);
      h += `<div class="sm-ent sel" data-ent="${esc(ent.name)}" style="left:${EX}px;top:0;width:${EW}px">
          <div class="sm-eh">${smIco('db')}<span>${esc(ent.name)}</span><i>${smPl(ent.columns.length, 'column')}</i></div>
          ${ent.purpose ? `<p class="sm-ep">${esc(ent.purpose.text)} ${smSrc(ent.purpose.src)}</p>` : ''}
          ${ent.columns.length ? `<div class="sm-cols">${ent.columns.map((c) => `<div><span>${esc(c.name)}</span>${smSrc(c.src)}<i>${esc(c.type)}</i></div>`).join('')}</div>` : ''}
          ${ent.stores.length ? `<div class="sm-st">Stored in ${ent.stores.map((s) => `<code>${esc(s.text)}</code>`).join(', ')}</div>` : ''}
        </div>`;
    } else if (pick) {
      h += `<div class="sm-sech" style="left:0;top:0">Page</div>` + prow(pick, 22, ' sel');
      h += `<div class="sm-sech" style="left:${EX}px;top:0">Its data <span>${pick.data.length}</span></div>`;
      let ey = 22;
      if (!pick.data.length) h += `<p class="sm-dim sm-none" style="left:${EX}px;top:${ey}px;width:${EW}px">No data seen on this page.</p>`;
      for (const d of pick.data) {
        h += `<div class="sm-ent" data-ent="${esc(d.entity)}" role="button" aria-label="${esc(d.entity)}, entity" style="left:${EX}px;top:${ey}px;width:${EW}px"><div class="sm-eh">${smIco('db')}<span>${esc(d.entity)}</span>${rw(d)}${smSrc(d.src)}</div>${d.cols.length ? `<div class="sm-ecl"><code>${d.cols.map(esc).join(', ')}</code></div>` : ''}</div>`;
        svg += line(35, ey + 20, d);
        ey += (d.cols.length ? 62 : 40) + 10;
      }
      y = Math.max(y, ey);
    } else h += '<p class="sm-dim sm-none" style="top:0">This map has no entities.</p>';
    const W = EX + EW + 8;
    view.world.style.width = W + 'px';
    view.world.innerHTML = `<svg class="sm-edges" width="${W}" height="${Math.max(y, 400)}" style="width:${W}px;height:${Math.max(y, 400)}px" aria-hidden="true">${svg}</svg>` + h;
    const card = $('.sm-ent.sel', view.world), H = Math.max(y, card ? card.offsetHeight + 4 : 0);
    view.world.style.height = H + 'px';
    lay = { W, H, data: true };
    view.tags.innerHTML = '';
  };

  // ---- the mind map: one page in the middle, what belongs to it on branches; the page list on the left picks the page ------
  const mindStart = () => (st.map.pages.find((x) => x.entry) || st.map.pages.find((x) => x.kind !== 'missing') || st.map.pages[0])?.id || null;
  const renderPageList = () => {
    const m = st.map, q = !!st.q;
    let h = `<div class="sm-elh">Pages <span>${m.pages.filter((x) => x.kind !== 'missing').length}</span></div>`;
    for (const l of m.lanes) {
      const ps = m.pages.filter((x) => x.lane === l.id && (!q || st.hits.has(x.id)));
      if (!ps.length) continue;
      h += `<div class="sm-plh">${esc(l.name)}</div>` + ps.map((x) => `<button type="button" class="sm-erow${x.id === st.sel ? ' on' : ''}${x.kind === 'missing' ? ' gone' : ''}" data-go="${esc(x.id)}" title="${esc(x.title)}">${smIco(smKind(x)[1])}<span>${esc(x.title)}</span>${x.findings.length ? `<i class="w" title="${smPl(x.findings.length, 'finding')}">${x.findings.length}</i>` : ''}</button>`).join('');
    }
    if (q && !st.hits.size) h += '<p class="sm-dim">No page matches.</p>';
    view.elist.innerHTML = h;
    const on = $('.sm-erow.on', view.elist);
    if (on && (on.offsetTop < view.elist.scrollTop || on.offsetTop + on.offsetHeight > view.elist.scrollTop + view.elist.clientHeight)) view.elist.scrollTop = on.offsetTop - 60;
  };
  const MIND_IC = { in: 'in', out: 'out', fields: 'field', buttons: 'btn', data: 'db', notes: 'note', findings: 'gone' };
  const mindLeaf = (L, side) => {
    const box = `style="left:${L.x}px;top:${L.y}px;width:${L.w}px;height:${L.h}px"`, cls = `sm-ml ${side === 'left' ? 'l' : 'r'}`;
    if (L.more != null) return `<button type="button" class="${cls} more" data-mopen="${esc(L.branch)}" ${box}>${L.open ? 'Show less' : `+${L.more} more`}</button>`;
    const it = L.item, sp = smSrc(it.src);
    if (it.t === 'page') {
      const x = pageById(it.id), note = it.src === 'guessed' ? '' : it.kind === 'nav' || it.kind === 'menu' ? '' : it.kind;
      return `<button type="button" class="${cls} pg${x.kind === 'missing' ? ' gone' : ''}" data-go="${esc(x.id)}" title="${esc(x.title)}${it.via ? ` (via “${esc(it.via)}”)` : ''}" ${box}>${smIco(smKind(x)[1])}<span>${esc(x.title)}</span>${note ? `<i>${esc(note)}</i>` : ''}${sp}</button>`;
    }
    if (it.t === 'field') {
      const tip = [it.form && `form ${it.form}`, it.rule, it.to && `saves to ${it.to}`].filter(Boolean).join(' · ');
      return `<div class="${cls}" ${tip ? `title="${esc(tip)}"` : ''} ${box}><span><b>${esc(it.label)}</b>${it.required === true ? '<em title="required">*</em>' : ''}</span><i class="ty">${esc(it.type)}</i>${sp}</div>`;
    }
    if (it.t === 'button') {
      const to = it.to ? pageById(it.to) : null;
      return to ? `<button type="button" class="${cls} pg" data-go="${esc(to.id)}" title="${esc(it.label)} → ${esc(to.title)}" ${box}><span><b>${esc(it.label)}</b> → ${esc(to.title)}</span>${sp}</button>`
        : `<div class="${cls}" title="${esc(it.label)}${it.effect ? ' · ' + esc(it.effect) : ''}" ${box}><span><b>${esc(it.label)}</b>${it.effect ? ` <em class="d">${esc(it.effect)}</em>` : ''}</span>${sp}</div>`;
    }
    if (it.t === 'data') return `<button type="button" class="${cls} pg" data-ent-go="${esc(it.entity)}" title="${esc(it.entity)}${it.cols.length ? ': ' + esc(it.cols.join(', ')) : ''}" ${box}>${smIco('db')}<span>${esc(it.entity)}</span><b class="sm-rw ${it.mode === 'write' ? 'w' : it.src === 'guessed' ? 'g' : 'r'}">${it.mode === 'write' ? 'writes' : 'reads'}</b>${sp}</button>`;
    if (it.t === 'api') return `<div class="${cls}" title="${esc(it.text)}" ${box}>${smIco('api')}<span><code>${esc(it.text)}</code></span>${sp}</div>`;
    if (it.t === 'note') return `<div class="${cls} note" title="${esc(it.text)}" ${box}><span>${esc(it.text)}</span>${sp}</div>`;
    return `<div class="${cls} warn" title="${esc(it.title)}\n${esc(it.text)}" ${box}>${ico('alert')}<span>${esc(it.title)}</span>${sp}</div>`;
  };
  const renderMind = () => {
    const m = st.map;
    if (!st.sel || !pageById(st.sel)) st.sel = mindStart();
    renderPageList();
    view.tags.innerHTML = '';
    const pg = pageById(st.sel);
    if (!pg) { view.world.innerHTML = '<p class="sm-dim sm-none" style="top:0">This map has no pages.</p>'; lay = { W: 400, H: 40, mind: true }; return; }
    const ml = smMindLayout(smMindBranches(m, pg.id), st.mopen);
    const k = smKind(pg), gone = pg.kind === 'missing', nf = pg.findings.length, shot = pg.shot && !gone, C = ml.center;
    const lane = m.lanes.find((l) => l.id === pg.lane)?.name || '';
    let h = `<svg class="sm-edges" width="${ml.W}" height="${ml.H}" style="width:${ml.W}px;height:${ml.H}px" aria-hidden="true">${ml.edges.map((e) => `<path d="${e.d}" fill="none" stroke="${e.branch === 'findings' ? 'var(--warn)' : 'var(--sm-edge)'}" stroke-width="${e.trunk ? 2 : 1.2}" stroke-linecap="round"${e.trunk ? '' : ' opacity=".8"'}/>`).join('')}</svg>`;
    h += `<div class="sm-mc${gone ? ' gone' : ''}${pg.src === 'guessed' ? ' guess' : ''}" style="left:${C.x}px;top:${C.y}px;width:${C.w}px;height:${C.h}px" title="${esc(pg.title)}${pg.route ? '\n' + esc(pg.route) : ''}">
        ${shot ? `<button type="button" class="sm-mc-shot" data-shot="${esc(pg.id)}" title="Open the screenshot"><img src="${esc(smShotUrl(p.id, m, pg.shot))}" alt="" draggable="false" decoding="async"></button>` : `<span class="sm-mc-ic">${smIco(k[1])}</span>`}
        <div class="sm-mc-t"><b>${esc(pg.title)}</b>${smSrc(pg.src)}<span>${esc(k[0])}${lane ? ` · ${esc(lane)}` : ''}${nf ? ` · <em>${smPl(nf, 'finding')}</em>` : ''}</span></div>
      </div>`;
    for (const b of ml.branches) {
      h += `<div class="sm-mb ${b.side === 'left' ? 'l' : 'r'}${b.id === 'findings' ? ' warn' : ''}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px">${b.id === 'findings' ? ico('alert') : smIco(MIND_IC[b.id])}<span>${esc(b.name)}</span><i>${b.n}</i></div>`;
      for (const L of b.leaves) h += mindLeaf({ ...L, branch: b.id }, b.side);
    }
    if (!ml.branches.length) h += `<p class="sm-dim sm-none" style="left:${C.x}px;top:${C.y + C.h + 12}px;width:${C.w}px;text-align:center">Nothing else known about this page yet.</p>`;
    view.world.style.width = ml.W + 'px'; view.world.style.height = ml.H + 'px';
    view.world.innerHTML = h;
    const sh = $('.sm-mc-shot img', view.world);
    if (sh) sh.addEventListener('error', () => { sh.parentElement.outerHTML = `<span class="sm-mc-ic">${smIco(k[1])}</span>`; }, { once: true });
    lay = { W: ml.W, H: ml.H, mind: true, center: C };
  };

  // ---- the detail panel ----------------------------------------------------------------------------------------------------
  const renderPanel = () => {
    const dp = view.dp;
    const pg = st.lens === 'page' ? (!mind() && st.open && st.sel ? pageById(st.sel) : null) : st.pick ? pageById(st.pick) : null;
    const html = pg ? pagePanel(pg) : '';
    dp.hidden = !html;
    body.classList.toggle('sm-has-dp', !!html);
    if (dp._h === html) return;
    const keepTab = dp.contains(document.activeElement) && document.activeElement.dataset.tab;
    const top = dp._for === pg?.id ? $('.sm-dp-b', dp)?.scrollTop || 0 : 0;
    dp.innerHTML = html; dp._h = html; dp._for = pg?.id;
    const sh = $('.sm-dp-shot img', dp); // a shot named in the map but not on disk: the kind icon instead
    if (sh) sh.addEventListener('error', () => { const b = sh.parentElement; b.outerHTML = `<span class="sm-dp-ic">${smIco(smKind(pg)[1])}</span>`; }, { once: true });
    const b = $('.sm-dp-b', dp); if (b) b.scrollTop = top;
    if (keepTab) $(`[data-tab="${keepTab}"]`, dp)?.focus();
  };
  const pageChip = (id, note = '', via = '') => { const x = pageById(id); return x ? `<button type="button" class="sm-chip${x.kind === 'missing' ? ' gone' : ''}" data-go="${esc(x.id)}" title="${esc(x.title)}${via ? ` (via “${esc(via)}”)` : ''}${note ? ' · ' + esc(note) : ''}">${smIco(smKind(x)[1])}<span>${esc(x.title)}</span>${note ? `<i>${esc(note)}</i>` : ''}</button>` : ''; };
  // "Comes from" / "Goes to": one chip per page, the way the link goes in small type when it is not plain navigation
  const flowRow = (label, icon, links, end) => {
    const seen = new Set(), list = links.filter((l) => !seen.has(l[end]) && seen.add(l[end]));
    if (!list.length) return `<div class="sm-fl"><span class="lb">${smIco(icon)}${label}</span><span class="sm-dim">nothing</span></div>`;
    const cut = st.more ? list : list.slice(0, SM_FLOW_MAX);
    const note = (l) => (l.src === 'guessed' ? 'guessed' : l.kind === 'nav' ? '' : l.kind);
    return `<div class="sm-fl"><span class="lb">${smIco(icon)}${label}</span><div class="chips">${cut.map((l) => pageChip(l[end], note(l), l.label)).join('')}${list.length > cut.length ? `<button type="button" class="sm-chip more" data-more>+${list.length - cut.length} more</button>` : ''}</div></div>`;
  };
  const pagePanel = (pg) => {
    const k = smKind(pg), lane = st.map.lanes.find((l) => l.id === pg.lane)?.name || '';
    const fields = pg.forms.reduce((n, f) => n + f.fields.length, 0), gone = pg.kind === 'missing';
    const linksIn = st.map.links.filter((l) => l.to === pg.id), linksOut = st.map.links.filter((l) => l.from === pg.id);
    const tabs = [['fields', 'Fields', fields], ['buttons', 'Buttons', pg.actions.length], ['data', 'Data', pg.data.length + pg.api.length], ['notes', 'Notes', pg.notes.length], ['findings', 'Findings', pg.findings.length]].filter(([, , n]) => n);
    if (!tabs.some(([id]) => id === st.tab)) st.tab = tabs[0]?.[0] || '';
    let tab = '';
    if (st.tab === 'fields') tab = pg.forms.map((f) => `<div class="sm-formh">${pg.forms.length > 1 || f.name ? `<code>${esc(f.name || 'form')}</code>` : ''}${f.submit ? `<span>${pg.forms.length > 1 || f.name ? '· ' : ''}sends with <b>${esc(f.submit.text)}</b> ${smSrc(f.submit.src)}</span>` : ''}</div>
        ${f.fields.map((x) => `<div class="sm-fr"><div class="a"><b>${esc(x.label)}</b>${x.required === true ? '<span class="rq" title="required">*</span>' : ''}${smSrc(x.src)}<span class="ty">${esc(x.type)}</span></div>
          ${x.rule || x.to ? `<div class="z">${x.rule ? esc(x.rule) : ''}${x.to ? `${x.rule ? ' · ' : ''}saves to <code class="to">${esc(x.to)}</code>` : ''}</div>` : ''}
          ${x.options.length ? `<div class="opts">${x.options.slice(0, 8).map((o) => `<span>${esc(o)}</span>`).join('')}${x.options.length > 8 ? `<span>+${x.options.length - 8}</span>` : ''}</div>` : ''}</div>`).join('')}`).join('');
    else if (st.tab === 'buttons') tab = pg.actions.map((a) => `<div class="sm-er"><b>${esc(a.label)}</b>${smSrc(a.src)}${a.to ? `<span class="ar">→</span>${pageChip(a.to)}` : a.effect ? `<span class="sm-dim">${esc(a.effect)}</span>` : ''}</div>`).join('');
    else if (st.tab === 'data') tab = `${pg.data.map((d) => `<div class="sm-er"><button type="button" class="sm-pl" data-ent-go="${esc(d.entity)}">${smIco('db')}${esc(d.entity)}</button><b class="sm-rw ${d.mode === 'write' ? 'w' : d.src === 'guessed' ? 'g' : 'r'}">${d.mode === 'write' ? 'writes' : 'reads'}</b>${smSrc(d.src)}${d.cols.length ? `<div class="z"><code>${d.cols.map(esc).join(', ')}</code></div>` : ''}</div>`).join('')}
        ${pg.api.length ? `<div class="sm-lbl">Calls</div>${pg.api.map((a) => `<div class="sm-er sm-api"><code>${esc(a.text)}</code>${smSrc(a.src)}</div>`).join('')}` : ''}`;
    else if (st.tab === 'notes') tab = pg.notes.map((n) => `<div class="sm-note-r">${esc(n.text)} ${smSrc(n.src)}</div>`).join('');
    else if (st.tab === 'findings') tab = pg.findings.map((f, i) => `<details class="sm-fd"${i === 0 ? ' open' : ''}><summary>${ico('alert')}<span>${esc(f.title)}</span>${smSrc(f.src)}</summary><p>${esc(f.text)}</p></details>`).join('');
    const nf = pg.findings.length;
    const shot = pg.shot && !gone;
    return `<div class="sm-dp-h">${shot ? `<button type="button" class="sm-dp-shot" data-shot="${esc(pg.id)}" title="Open the screenshot"><img src="${esc(smShotUrl(p.id, st.map, pg.shot))}" alt="Screenshot of ${esc(pg.title)}" draggable="false" decoding="async"></button>` : `<span class="sm-dp-ic${gone ? ' gone' : ''}">${smIco(k[1])}</span>`}
        <div class="sm-dp-t"><h3>${esc(pg.title)}${smSrc(pg.src)}</h3>
        <div class="sm-meta"><span>${esc(k[0])}</span>${lane ? `<span>·</span><span>${esc(lane)}</span>` : ''}</div>${pg.route ? `<code class="sm-route" title="${esc(pg.route)}">${esc(pg.route)}</code>` : ''}</div>
        <button type="button" class="sm-x" data-mind="${esc(pg.id)}" title="See this page as a mind map" aria-label="See this page as a mind map">${smIco('mind')}</button>
        <button type="button" class="sm-x" data-close title="Close (Esc)" aria-label="Close">${ico('x')}</button></div>
      <div class="sm-dp-b">
        ${gone ? `<div class="sm-finding err">${ico('alert')}<div><b>This page is not there.</b> A link points at it, but the scan found nothing at this address.</div></div>` : ''}
        ${pg.purpose ? `<p class="sm-purpose">${esc(pg.purpose.text)} ${smSrc(pg.purpose.src)}</p>` : ''}
        ${nf ? `<button type="button" class="sm-fchip" data-tab="findings">${ico('alert')}${smPl(nf, 'finding')}<span>see them</span></button>` : ''}
        <div class="sm-flow">${flowRow('Comes from', 'in', linksIn, 'from')}${flowRow('Goes to', 'out', linksOut, 'to')}</div>
        ${tabs.length ? `<div class="sm-tabs" role="tablist">${tabs.map(([id, t, n]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === st.tab}" class="${id === st.tab ? 'on' : ''}${id === 'findings' ? ' warn' : ''}">${t} <span>${n}</span></button>`).join('')}</div>
        <div class="sm-tab" role="tabpanel">${tab}</div>` : ''}
      </div>`;
  };

  // ---- pan and zoom ------------------------------------------------------------------------------------------------------
  const freeW = () => view.canvas.clientWidth;
  const clampZ = (z) => Math.min(1.6, Math.max(0.3, z));
  const applyView = () => {
    if (!view || !lay) return;
    view.world.style.transform = `translate(${st.tx}px,${st.ty}px) scale(${st.z})`;
    $('.sm-zv', body).textContent = Math.round(st.z * 100) + '%';
    if (mind()) view.mm.hidden = true;
    else if (st.lens === 'page') {
      for (const t of $$('.sm-tag', view.tags)) { const l = lay.lanes.find((x) => x.id === t.dataset.lane); if (l) t.style.top = `${st.ty + (l.top + 4) * st.z}px`; }
      for (const g of $$('.sm-gh', view.tags)) g.style.top = `${st.ty + (+g.dataset.top + 2) * st.z}px`;
      // the minimap only helps when the board runs past the canvas on the side; up and down the wheel does it
      view.mm.hidden = !(lay.W * st.z > freeW() + 4);
    }
    $('.sm-khint', body).textContent = st.lens === 'data' ? '' : mind() ? 'Click a page on a branch to put it in the middle · ↑↓ the list'
      : st.sel ? '↑↓←→ move · Esc close' : wide() ? 'Click a page to open it' : 'Point at a page to see its links · click to open it';
    paintViewport();
  };
  // the start: 100%, the board's top left; in the data lens, right of the entity list; the mind map: its middle page in the
  // middle of the room right of the page list, small enough to show every branch (not below 55%)
  const fitView = () => {
    if (!view || !lay) return;
    if (lay.mind) {
      const cw = freeW() - SM_LIST_W, ch = view.canvas.clientHeight, c = lay.center || { x: 0, y: 0, w: 0, h: 0 };
      st.z = Math.max(0.55, Math.min(1, (cw - 32) / lay.W, (ch - 60) / lay.H));
      st.tx = SM_LIST_W + cw / 2 - (c.x + c.w / 2) * st.z;
      const cy = ch / 2 - (c.y + c.h / 2) * st.z;
      st.ty = lay.H * st.z <= ch - 24 ? (ch - lay.H * st.z) / 2 : Math.min(16, Math.max(ch - 16 - lay.H * st.z, cy));
      return;
    }
    const cw = freeW(), left = st.lens === 'data' ? SM_LIST_W + 20 : 0;
    st.z = Math.max(0.6, Math.min(1, (cw - left - 16) / lay.W));
    st.tx = left + (st.lens === 'data' ? 4 : 0);
    st.ty = st.lens === 'data' ? 18 : 6;
  };
  // bring a card into view: sideways only when the board is wider than the canvas, up or down only when it is off screen
  const centerOn = (id) => {
    const P = lay?.pos?.[id]; if (!P) return;
    const cw = freeW(), ch = view.canvas.clientHeight, cx = st.tx + P.x * st.z, cy = st.ty + P.y * st.z;
    if (lay.W * st.z <= cw) st.tx = 0;
    else if (cx < 20 || cx + P.w * st.z > cw - 20) st.tx = cw / 2 - (P.x + P.w / 2) * st.z;
    if (cy < 40 || cy + P.h * st.z > ch - 70) st.ty = Math.min(6, ch / 2 - (P.y + P.h / 2) * st.z);
  };
  const zoomAt = (f, cx, cy) => {
    const z = clampZ(st.z * f); if (z === st.z) return;
    st.tx = cx - (cx - st.tx) * (z / st.z); st.ty = cy - (cy - st.ty) * (z / st.z); st.z = z; applyView();
  };

  // the minimap: the whole page flow, the selected page, its neighbours and the part on screen
  const MM_W = 150;
  const paintMinimap = (nbs) => {
    if (!lay?.pos) return;
    const s = MM_W / lay.W, H = Math.max(24, lay.H * s), cnt = st.map.pages.filter((x) => x.kind !== 'missing').length;
    view.mm.innerHTML = `<div class="cap"><span>Whole map</span><span>${cnt}</span></div><div class="in" style="width:${MM_W}px;height:${H}px">${Object.entries(lay.pos).map(([id, P]) => `<i class="n${id === st.sel ? ' s' : nbs?.has(id) ? ' l' : ''}" style="left:${P.x * s}px;top:${P.y * s}px;width:${Math.max(2, P.w * s)}px;height:${Math.max(2, P.h * s)}px"></i>`).join('')}<i class="vp"></i></div>`;
    view.mm._s = s; view.mm._H = H;
  };
  const paintViewport = () => {
    const vp = $('.vp', view.mm); if (!vp || st.lens !== 'page' || mind()) return;
    const s = view.mm._s, H = view.mm._H, cw = view.canvas.clientWidth, ch = view.canvas.clientHeight;
    const vx = (-st.tx / st.z) * s, vy = (-st.ty / st.z) * s, vw = (cw / st.z) * s, vh = (ch / st.z) * s;
    const l = Math.max(0, vx), t = Math.max(0, vy);
    Object.assign(vp.style, { left: l + 'px', top: t + 'px', width: Math.max(4, Math.min(MM_W, vx + vw) - l) + 'px', height: Math.max(4, Math.min(H, vy + vh) - t) + 'px' });
  };

  // ---- selecting --------------------------------------------------------------------------------------------------------------
  const selectPage = (id, { center = true } = {}) => {
    if (!pageById(id)) return;
    if (st.pick !== id && st.sel !== id) st.more = false;
    if (st.lens === 'data') { st.pick = id; render(); return; }
    if (mind()) { if (st.sel !== id) st.mopen = new Set(); st.sel = id; st.hov = null; render(); fitView(); applyView(); return; }
    // a page in a folded lane: open the lane first
    const lane = pageById(id).lane;
    if (fold.has(lane)) { fold.delete(lane); PREF.smFold[`${p.id}/${st.mapId}`] = [...fold]; savePref(); }
    st.sel = id; st.open = true; st.hov = null;
    render();
    if (center) centerOn(id);
    applyView();
  };
  const closePanel = () => {
    if (st.lens === 'data') { if (st.pick) { st.pick = null; render(); fitView(); applyView(); } return; }
    if (mind() || (!st.sel && !st.open)) return; // the mind map always has a page in the middle
    st.sel = null; st.open = false; render();
  };
  const setLens = (lens) => {
    if (lens === st.lens) return;
    st.lens = lens; PREF.smLens = lens; savePref();
    render(); fitView();
    if (lens === 'page' && st.sel && st.open) centerOn(st.sel);
    applyView();
  };
  // Detailed, Pages only, Mind map. The page you looked at goes along: the mind map puts it in the middle, the boards open it.
  const setMode = (mode) => {
    if (mode === st.mode || !SM_MODES.some(([id]) => id === mode)) return;
    const from = st.mode;
    st.mode = mode; PREF.smMode = mode; savePref(); st.hov = null; st.more = false;
    if (from === 'mind' && st.sel) st.open = true;
    render(); fitView();
    if (mode !== 'mind' && st.sel && st.open) centerOn(st.sel);
    applyView();
  };
  const runSearch = (q) => { st.q = q; st.hits = smSearch(st.map, q); render(); };

  // ---- events -------------------------------------------------------------------------------------------------------------
  const wireView = () => {
    const cv = view.canvas;
    let drag = null;
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.sm-zoom, .sm-tag, .sm-mm, .sm-elist')) return;
      drag = { x: e.clientX, y: e.clientY, tx: st.tx, ty: st.ty, moved: false, id: e.pointerId };
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) { drag.moved = true; cv.setPointerCapture(e.pointerId); cv.classList.add('panning'); }
      st.tx = drag.tx + dx; st.ty = drag.ty + dy; applyView();
    });
    // pointing at a card shows its lines; the cards are not redrawn, only the lines
    view.world.addEventListener('pointerover', (e) => {
      if (st.lens !== 'page' || st.mode !== 'pages' || drag?.moved) return;
      const id = e.target.closest('.sm-card')?.dataset.id || null;
      if (id !== st.hov) { st.hov = id; renderEdges(); }
    });
    view.world.addEventListener('pointerleave', () => { if (st.hov) { st.hov = null; renderEdges(); } });
    const end = (e) => {
      if (!drag) return;
      const d = drag; drag = null; cv.classList.remove('panning');
      if (d.moved || e.type === 'pointercancel') return;
      // Detailed: the shot on a card opens the image viewer, large with zoom
      const shot = e.target.closest('.sm-shot'), sp = shot && pageById(shot.closest('.sm-card')?.dataset.id);
      if (sp?.shot) { openFile(sp.shot, '', false, smShotUrl(p.id, st.map, sp.shot)); return; }
      const card = e.target.closest('.sm-card, .sm-prow'), ent = e.target.closest('.sm-ent');
      if (card) { if (st.lens === 'data' && card.classList.contains('sel')) closePanel(); else selectPage(card.dataset.id || card.dataset.page); }
      else if (ent) { st.ent = ent.dataset.ent; st.pick = null; render(); fitView(); applyView(); }
      else if (!e.target.closest('.sm-zoom, .sm-tag, .sm-mm')) closePanel();
      cv.focus({ preventScroll: true });
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('wheel', (e) => {
      if (e.target.closest('.sm-elist')) return; // the entity list scrolls on its own
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { const r = cv.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top); }
      else { st.tx -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX; st.ty -= e.shiftKey && !e.deltaX ? 0 : e.deltaY; applyView(); }
    }, { passive: false });
    cv.addEventListener('keydown', (e) => {
      if (e.target !== cv) return;
      const k = e.key;
      if (k.startsWith('Arrow')) {
        e.preventDefault();
        if (st.lens === 'data') {
          if (k !== 'ArrowDown' && k !== 'ArrowUp') return;
          const names = $$('.sm-erow', view.elist).map((b) => b.dataset.entPick), i = names.indexOf(st.ent);
          const nx = names[Math.max(0, Math.min(names.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))];
          if (nx) { st.ent = nx; st.pick = null; render(); }
          return;
        }
        if (mind()) { // up and down the page list
          if (k !== 'ArrowDown' && k !== 'ArrowUp') return;
          const ids = $$('.sm-erow', view.elist).map((b) => b.dataset.go), i = ids.indexOf(st.sel);
          const nx = ids[Math.max(0, Math.min(ids.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))];
          if (nx && nx !== st.sel) selectPage(nx);
          return;
        }
        const first = Object.keys(lay.pos)[0];
        const to = st.sel ? smNeighbour(lay, st.sel, k) : (st.map.pages.find((x) => x.entry && lay.pos[x.id])?.id || first);
        if (to) { st.sel = to; st.more = false; render(); centerOn(to); applyView(); }
      } else if (k === 'Enter' && st.lens === 'page' && st.sel) { e.preventDefault(); selectPage(st.sel); }
      else if (k === 'Escape') { if (st.open || st.pick || st.sel) { e.preventDefault(); closePanel(); } }
      else if (k === '+' || k === '=') { e.preventDefault(); zoomAt(1.2, cv.clientWidth / 2, cv.clientHeight / 2); }
      else if (k === '-') { e.preventDefault(); zoomAt(1 / 1.2, cv.clientWidth / 2, cv.clientHeight / 2); }
      else if (k === 'f' || k === 'F') { e.preventDefault(); fitView(); applyView(); }
    });
    // the minimap: click or drag to move the view there
    const mmGo = (e) => { const r = $('.in', view.mm)?.getBoundingClientRect(); if (!r) return; const s = view.mm._s, wx = (e.clientX - r.left) / s, wy = (e.clientY - r.top) / s; st.tx = freeW() / 2 - wx * st.z; st.ty = view.canvas.clientHeight / 2 - wy * st.z; applyView(); };
    view.mm.addEventListener('pointerdown', (e) => { e.preventDefault(); view.mm.setPointerCapture(e.pointerId); view.mm._drag = true; mmGo(e); });
    view.mm.addEventListener('pointermove', (e) => { if (view.mm._drag) mmGo(e); });
    view.mm.addEventListener('pointerup', () => { view.mm._drag = false; });
    const inp = view.search;
    inp.addEventListener('input', () => runSearch(inp.value));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const first = st.map.pages.find((x) => st.hits.has(x.id)); if (first) { selectPage(first.id); view.canvas.focus({ preventScroll: true }); } }
      else if (e.key === 'Escape') { e.preventDefault(); if (inp.value) { inp.value = ''; runSearch(''); } else view.canvas.focus({ preventScroll: true }); }
    });
    // a wider or narrower pane lays the board out again for the room it has
    let seen = view.stage.clientWidth;
    const ro = new ResizeObserver(() => {
      if (!root.isConnected) { ro.disconnect(); return; }
      if (Math.abs(view.stage.clientWidth - seen) > 1) { seen = view.stage.clientWidth; segThumb($('.sm-lens', body)); render(); if (st.sel && st.lens === 'page') centerOn(st.sel); applyView(); }
    });
    ro.observe(body);
  };

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-tab]');
    if (!t) return;
    if (t.dataset.sample != null) {
      busy(t, true);
      try { const out = await projApi('POST', smUrl(p.id, '/sample')); st.maps = out.maps; smSetList(p.id, out.maps); await loadMap(out.map.id); }
      catch (e2) { toast(e2.message, true); busy(t, false); }
      return;
    }
    if (t.dataset.export != null) { if (st.map) smExport(p, st.map, t); return; } // ui/js/sitemap-export.js
    if (t.dataset.remove != null) {
      const m = st.map; if (!m) return;
      const a = await modal({ title: `Remove the map ${m.site}?`, body: esc(m.sample ? 'This is the hand-made sample; you can open it again from the empty Map.' : 'The scan result is deleted from this computer. The website itself is not touched.'), icon: 'trash', tone: 'plain', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Remove map', kind: 'primary', focus: true }] });
      if (a !== 'ok') return;
      try { const out = await projApi('DELETE', smUrl(p.id, '/' + encodeURIComponent(m.id))); st.maps = out.maps; smSetList(p.id, out.maps); st.map = null; view = null; st.mapId = ''; await loadList(); toast(`${m.site} removed`); }
      catch (e2) { toast(e2.message, true); }
      return;
    }
    if (t.dataset.lens) { setLens(t.dataset.lens); return; }
    if (t.dataset.mode) { setMode(t.dataset.mode); return; }
    if (t.dataset.menu != null) { st.menu = !st.menu; PREF.smMenu = st.menu; savePref(); render(); return; }
    if (t.dataset.mind) { const id = t.dataset.mind; st.sel = id; if (st.lens === 'data') { st.pick = null; setLens('page'); } if (st.mode === 'mind') selectPage(id); else setMode('mind'); return; }
    if (t.dataset.mopen) { const b = t.dataset.mopen; if (st.mopen.has(b)) st.mopen.delete(b); else st.mopen.add(b); render(); return; }
    if (t.dataset.zoom) { const cv = view.canvas; zoomAt(t.dataset.zoom === '1' ? 1.2 : 1 / 1.2, cv.clientWidth / 2, cv.clientHeight / 2); return; }
    if (t.dataset.fit != null) { fitView(); applyView(); return; }
    if (t.dataset.all != null) { st.all = !st.all; PREF.smAll = st.all; savePref(); $('[data-all]', body).setAttribute('aria-pressed', st.all); renderEdges(); return; }
    if (t.dataset.lane) {
      const id = t.dataset.lane; if (fold.has(id)) fold.delete(id); else fold.add(id);
      PREF.smFold[`${p.id}/${st.mapId}`] = [...fold]; savePref(); render(); return;
    }
    if (t.dataset.close != null) { closePanel(); view.canvas.focus({ preventScroll: true }); return; }
    if (t.dataset.more != null) { st.more = true; renderPanel(); return; }
    if (t.dataset.tab) { st.tab = t.dataset.tab; renderPanel(); if (t.classList.contains('sm-fchip')) $('.sm-tabs', view.dp)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    if (t.dataset.shot) { const sp = pageById(t.dataset.shot); if (sp?.shot) openFile(sp.shot, '', false, smShotUrl(p.id, st.map, sp.shot)); return; }
    if (t.dataset.go) { if (st.lens === 'data') setLens('page'); selectPage(t.dataset.go); return; }
    if (t.dataset.entPick) { st.ent = t.dataset.entPick; st.pick = null; render(); fitView(); applyView(); return; }
    if (t.dataset.entGo) { st.ent = t.dataset.entGo; st.pick = null; setLens('data'); render(); fitView(); applyView(); }
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === '/' && view && !e.target.closest('input, textarea, select, [contenteditable]')) { e.preventDefault(); view.search.focus(); view.search.select(); return; }
    if (e.key === 'Escape' && view && view.dp.contains(e.target)) { e.preventDefault(); closePanel(); view.canvas.focus({ preventScroll: true }); return; }
    const tab = e.target.closest?.('.sm-tabs [data-tab]');
    if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const all = $$('.sm-tabs [data-tab]', view.dp), i = all.indexOf(tab), n = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
      st.tab = n.dataset.tab; renderPanel(); $(`[data-tab="${st.tab}"]`, view.dp)?.focus();
    }
  });
  root.addEventListener('change', (e) => { if (e.target.classList.contains('sm-pick')) loadMap(e.target.value); });
  pjWirePane(root, p);
  paint();
  loadList();
  return { keep: () => true, refresh: head };
}
