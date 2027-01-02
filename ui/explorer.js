/* Explorer: the panel behind the Folder button (New session, the message box, Project knowledge). It takes the place
   of the list column on the left (the session list, or the crew list) and shows the working folder as a tree of
   folders and files; the back icon in its head brings the list back. The brief or message box stays in view on the
   right. Ctrl+Shift+E opens it from the Folder button on screen, and closes it again. Tagging is by hand: right-click
   a row (or its ⋯) for Tag as @folder / @path, Open (an HTML page in Luma's own viewer, any other file in its own app), Open in
   Chrome, Open in VS Code, Preview (md and images), Show in Explorer, Copy path. A folder tagged here becomes @folder-N, a file
   @path-N, at the caret, through the tray (ui/refs.js), and the panel stays open for the next one. Files carry a
   small coloured mark for their type (JS, TS, PY, <>, MD…). The Windows dialog stays one click away in the head.
   Right-clicking a @folder / @path card or chip anywhere gives the same actions.
   Server side: /api/list-folder, /api/open-path, /api/open-code, /api/reveal (server/explorer.js).
   Loaded after refs.js; uses the ui/js/ helpers (ico, esc, api, toast, openFile, IMG_EXT, MD_EXT, HTML_EXT) only when called. */

const xpSep = (p) => (/\\/.test(p) || /^[a-zA-Z]:/.test(p) ? '\\' : '/');
const xpJoin = (dir, name) => dir.replace(/[\\/]+$/, '') + xpSep(dir) + name;
const xpParts = (p) => { // "C:\a\b" -> [["C:", "C:\"], ["a", "C:\a"], ["b", "C:\a\b"]]
  const sep = xpSep(p), bits = String(p).replace(/[\\/]+$/, '').split(/[\\/]/);
  const out = []; let acc = '';
  bits.forEach((b, i) => {
    if (i === 0) { acc = b ? (/:$/.test(b) ? b + sep : b) : sep; out.push([b || sep, acc]); return; }
    if (!b) return;
    acc = acc.endsWith(sep) ? acc + b : acc + sep + b; out.push([b, acc]);
  });
  return out;
};
const xpPreviewable = (p) => IMG_EXT.test(p) || MD_EXT.test(p) || HTML_EXT.test(p);
const xpSize = (b) => (b == null ? '' : b < 1024 ? `${b} B` : refBytes(b));
const xpHtml = (p) => HTML_EXT.test(p);

// The mark in front of a file: a short label in a square tinted by its type (style.css .xp-ft.k-*), the image icon
// for images, the plain file icon for anything not listed.
const XP_KINDS = [
  [/^[mc]?js$/, 'JS', 'js'], [/^jsx$/, 'JSX', 'js'], [/^tsx?$/, 'TS', 'ts'], [/^(py|pyw|ipynb)$/, 'PY', 'py'],
  [/^html?$/, '<>', 'html'], [/^(css|scss|sass|less)$/, '#', 'css'], [/^(json|jsonl)$/, '{}', 'json'],
  [/^(md|markdown)$/, 'MD', 'md'], [/^pdf$/, 'PDF', 'pdf'], [/^csv$/, 'CSV', 'sheet'], [/^xlsx?$/, 'XLS', 'sheet'],
  [/^docx?$/, 'DOC', 'doc'], [/^pptx?$/, 'PPT', 'ppt'], [/^(txt|log)$/, 'TXT', 'txt'],
  [/^(sh|bash|ps1|bat|cmd)$/, '>_', 'sh'], [/^(ya?ml|toml|ini|cfg|conf|env|xml|lock)$/, '⚙', 'cfg'],
  [/^(zip|7z|rar|gz|tar)$/, 'ZIP', 'zip'], [/^figcraft$/, 'FC', 'fig'], [/^(sql|db|sqlite)$/, 'DB', 'db'],
  [/^(java|go|rs|php|rb|c|h|cpp|cs|kt|swift)$/, null, 'src'],
];
function xpFileMark(name) {
  if (IMG_EXT.test(name)) return `<span class="xp-ft k-img">${ico('image')}</span>`;
  const ext = (/\.([^.]+)$/.exec(name)?.[1] || (/^\.env/i.test(name) ? 'env' : '')).toLowerCase();
  const k = ext && XP_KINDS.find(([re]) => re.test(ext));
  if (!k) return `<span class="xp-fi f">${ico('file')}</span>`;
  const label = k[1] || ext.slice(0, 3).toUpperCase();
  return `<span class="xp-ft k-${k[2]}${label.length > 2 ? ' w' : ''}">${esc(label)}</span>`;
}

// ---- actions on one path ------------------------------------------------------------------------------
const XP_VIA = { chrome: 'Opening in Chrome', app: 'Opening it', code: 'Opening in VS Code: this type would run as a program', explorer: 'Showing it in Explorer' };
async function xpOpen(p) {
  if (AWAY) return download(p);
  try { const r = await api('POST', '/api/open-path', { path: p }); toast(XP_VIA[r.via] || 'Opening it'); } catch (e) { toast(e.message === 'not found' ? 'Restart Luma once to use Open' : `Could not open it: ${e.message}`, true); }
}
async function xpOpenCode(p) {
  try { await api('POST', '/api/open-code', { path: p }); toast('Opening in VS Code'); } catch (e) { toast(`Could not open it in VS Code: ${e.message}`, true); }
}
async function xpReveal(p) {
  try { await api('POST', '/api/reveal', { path: p }); toast('Showing it in Explorer'); } catch (e) { toast(`Could not show it: ${e.message}`, true); }
}
async function xpCopy(p) {
  try { await navigator.clipboard.writeText(p); toast('Path copied'); } catch { toast('Could not copy', true); }
}
// The menu for a path: { p, dir, tray?, tag?, onTag?, enter? }.
function xpItems({ p, dir, tray, onTag, enter, browse }) {
  const tag = tray ? tray.tagOf(p, dir) : '';
  return [
    tray && (tag
      ? { icon: 'at', label: `Tagged as @${tag}`, disabled: true }
      : { icon: 'at', label: `Tag as @${dir ? 'folder' : 'path'}`, run: () => onTag ? onTag([{ target: p, dir }]) : tray.addPaths([{ target: p, dir }]) }),
    enter && dir && { icon: 'folder', label: 'Open this folder here', run: enter },
    browse && { icon: 'search', label: dir ? 'Browse this folder' : 'Browse its folder', run: browse },
    '-',
    ...(AWAY ? [ // from another device: what opens in here, and Download (ui/js/download.js)
      !dir && xpPreviewable(p) && { icon: 'file', label: 'Open', run: () => openFile(p, '') },
      !dir && termItem(p),
      ...dlItems(p, dir),
      !dir && xpHtml(p) && S.meta?.cloudflared !== false && { icon: 'link', label: 'Open over the internet (Cloudflare)', run: () => openOnline(p, '', false) },
    ] : [
    // A .md and an .html open in the deck's own viewers; Open in VS Code is the way to edit them.
    !dir && (MD_EXT.test(p) || xpHtml(p) ? { icon: 'file', label: 'Open', run: () => openFile(p, '') } : { icon: 'external', label: 'Open', run: () => xpOpen(p) }),
    !dir && xpHtml(p) && { icon: 'globe', label: 'Open in Chrome', run: () => xpOpen(p) },
    !dir && xpHtml(p) && { icon: 'monitor', label: 'Open together (same Wi-Fi)', run: () => openTogether(p, '') },
    !dir && xpHtml(p) && { icon: 'link', label: 'Open over the internet (Cloudflare)', run: () => openOnline(p, '') },
    { icon: 'code', label: 'Open in VS Code', run: () => xpOpenCode(p) },
    !dir && IMG_EXT.test(p) && { icon: 'image', label: 'Preview', run: () => openFile(p, '') },
    { icon: 'foldersearch', label: 'Show in Explorer', run: () => xpReveal(p) },
    ]),
    { icon: 'clipboard', label: 'Copy path', run: () => xpCopy(p) },
  ].filter(Boolean).filter((x, i, a) => x !== '-' || (i > 0 && i < a.length - 1));
}

// ---- a small context menu --------------------------------------------------------------------------------
// items: [{ icon, label, hint?, dot?, on?, disabled?, run }] or '-' for a line. on: true or false for one of a set, true has the tick; dot: the hint is news. It sits inside an open modal when there is
// one (a modal is in the top layer, so a menu outside it would be hidden behind), else in the body.
let xpMenuEl = null;
function closeCtxMenu(refocus = true) {
  if (!xpMenuEl) return;
  const m = xpMenuEl; xpMenuEl = null;
  m._off(); m.remove();
  if (refocus && m._back?.isConnected) m._back.focus();
}
function ctxMenu(x, y, items, back = null) {
  closeCtxMenu(false);
  const host = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
  const m = document.createElement('div');
  m.className = 'ctxmenu'; m.setAttribute('role', 'menu');
  m.innerHTML = items.map((it, i) => (it === '-' ? '<div class="cm-sep" role="separator"></div>'
    : `<button type="button" role="${it.on === undefined ? 'menuitem' : `menuitemradio" aria-checked="${it.on}`}" class="cm-i" data-i="${i}"${it.disabled ? ' disabled' : ''}>${ico(it.icon)}<span>${esc(it.label)}</span>${it.hint ? `<span class="cm-k${it.dot ? ' new' : ''}">${esc(it.hint)}</span>` : ''}${it.on ? ico('check') : ''}</button>`)).join('');
  host.appendChild(m);
  m._back = back;
  // place it at the pointer, kept on screen; corrected for a containing block that is not the viewport
  const w = m.offsetWidth, h = m.offsetHeight;
  const want = { x: Math.max(8, Math.min(x, innerWidth - w - 8)), y: y + h > innerHeight - 8 ? Math.max(8, y - h) : y };
  m.style.left = want.x + 'px'; m.style.top = want.y + 'px';
  const r = m.getBoundingClientRect();
  m.style.left = (want.x + want.x - r.left) + 'px'; m.style.top = (want.y + want.y - r.top) + 'px';
  const btns = () => [...m.querySelectorAll('.cm-i:not(:disabled)')];
  m.addEventListener('click', (e) => {
    const b = e.target.closest('.cm-i'); if (!b || b.disabled) return;
    const it = items[Number(b.dataset.i)];
    closeCtxMenu(); it.run();
  });
  m.addEventListener('keydown', (e) => {
    const list = btns(), i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); (e.key === 'Home' ? list[0] : list[list.length - 1])?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCtxMenu(); }
    else if (e.key === 'Tab') { e.preventDefault(); closeCtxMenu(); }
  });
  const away = (e) => { if (!m.contains(e.target)) closeCtxMenu(false); };
  const gone = () => closeCtxMenu(false);
  document.addEventListener('pointerdown', away, true);
  addEventListener('resize', gone); addEventListener('blur', gone);
  m._off = () => { document.removeEventListener('pointerdown', away, true); removeEventListener('resize', gone); removeEventListener('blur', gone); };
  xpMenuEl = m;
  btns()[0]?.focus();
  return m;
}

// ---- the Explorer panel ------------------------------------------------------------------------------------
// It takes the place of the list column (.col.list) of the view the text box is in. The column's own children are
// hidden by a class, not removed, so the list, its filter and its scroll come back as they were; the list redraws
// (renderSessions, crewList: the 30 s timer, SSE) only refill their .rows, which stays hidden under the panel.
// One panel at a time. It closes on its back icon, on Esc inside it, when the view changes, or when the text box
// leaves the page (another session, the New session form or the nakama editor closed). The same text box drawn
// again (the editor redrawn for the same aura or session) keeps the panel and moves its tray to the new one.
// start: the folder it opens on. tray: where tags go. back: what gets focus when it closes and the text box is gone.
// browse: "Browse this folder" moves an open panel to start; the Folder button only focuses an open one.
let XP = null;
const XP_BACK = { sessions: 'Back to sessions', crew: 'Back to crew', inbox: 'Back to the inbox', teams: 'Back to teams', projects: 'Back to projects' };
const XP_OLD = 'Restart Luma once to use the Explorer'; // a server from before /api/list-folder answers 404
function closeExplorer(refocus = true) { XP?.close(refocus); }
function openExplorer({ start, tray, back = null, browse = false }) {
  const view = (tray?.ta || back)?.closest?.('.view') || $('.view:not(.hidden)');
  const col = view && $('.col.list', view);
  if (!col || !tray) return null;
  if (XP && XP.col === col && XP.tray() === tray) { if (browse && start) XP.go(start); else XP.focus(); return XP.el; }
  XP?.close(false);

  const st = { root: start || S.settings.defaultCwd || '', cache: new Map(), open: new Set(), q: '', focus: '' };
  let ta = tray.ta;
  const backLabel = XP_BACK[view.id.replace(/^view-/, '')] || 'Back';
  const el = document.createElement('section');
  el.className = 'xpp';
  el.setAttribute('aria-label', 'Tag files and folders');
  el.innerHTML = `<div class="colhead xp-head">
      <button class="btn icon quiet" type="button" data-x="back" title="${backLabel} (Esc)" aria-label="${backLabel}">${ico('back')}</button>
      <div class="xp-t"><b>Tag files and folders</b><nav class="xp-crumbs" aria-label="Folder path"></nav></div>
      <button class="btn icon quiet" type="button" data-x="up" title="Up one folder (Backspace)" aria-label="Up one folder">${ico('up')}</button>
      <button class="btn sm quiet xp-win" type="button" data-x="win" title="Pick a folder in the Windows dialog instead" aria-label="Windows dialog">${ico('external')}<span class="l">Windows dialog</span></button>
    </div>
    <div class="xp-bar"><span class="xp-find">${ico('search')}<input type="search" placeholder="Filter by name" aria-label="Filter by name" spellcheck="false"></span></div>
    <div class="xp-list" role="tree" tabindex="-1" aria-label="Files and folders"></div>
    <div class="xp-foot">
      <span class="xp-help">Right-click a row to tag it, open it and more</span>
      <span class="grow"></span>
      <button class="btn quiet" type="button" data-x="here">${ico('folder')}Tag this folder</button>
    </div>`;
  // where the list was scrolled: a hidden element loses its scroll, so it is put back on close
  const scrolls = [...col.querySelectorAll('*')].filter((x) => x.scrollTop > 0).map((x) => [x, x.scrollTop]);
  col.classList.add('xp-on');
  col.appendChild(el);
  const list = $('.xp-list', el), find = $('.xp-find input', el);
  const crumbs = $('.xp-crumbs', el);
  const fitCrumbs = () => { crumbs.scrollLeft = crumbs.scrollWidth; crumbs.classList.toggle('cut', crumbs.scrollWidth > crumbs.clientWidth + 1); }; // the last folder stays in view
  const ro = window.ResizeObserver ? new ResizeObserver(fitCrumbs) : null;
  ro?.observe(crumbs);

  async function load(dir) {
    if (st.cache.has(dir)) return;
    st.cache.set(dir, { loading: true });
    try {
      const res = await fetch(`/api/list-folder?path=${encodeURIComponent(dir)}`);
      const r = await res.json().catch(() => ({}));
      st.cache.set(dir, res.ok ? r : res.status === 404 ? { error: XP_OLD, old: true } : { error: r.error || res.statusText });
    } catch (e) { st.cache.set(dir, { error: e.message }); }
    draw();
  }
  function go(dir) {
    st.root = dir; st.open.clear(); st.focus = ''; find.value = ''; st.q = '';
    load(dir); draw(); list.focus();
  }
  // The rows on screen: the root's entries, and the entries of every open folder under its row.
  function rows() {
    const q = st.q.toLowerCase();
    const walk = (dir, lv) => {
      const c = st.cache.get(dir);
      if (!c || c.loading) return [{ note: 'Loading…', lv }];
      if (c.error) return [{ note: c.error, lv, err: !c.old }];
      const out = [];
      for (const e of c.entries) {
        const p = xpJoin(c.path || dir, e.name);
        const open = e.dir && st.open.has(p);
        const kids = open ? walk(p, lv + 1) : [];
        const hit = !q || e.name.toLowerCase().includes(q);
        if (hit || kids.some((k) => k.p)) out.push({ p, e, lv, open }, ...kids);
      }
      if (c.more) out.push({ note: `${c.more.toLocaleString()} more not shown`, lv });
      if (!c.entries.length) out.push({ note: 'Empty folder', lv });
      else if (!out.length && q) out.push({ note: `Nothing here matches "${st.q}"`, lv });
      return out;
    };
    return walk(st.root, 1);
  }
  let shown = [];
  function draw() {
    if (!el.isConnected) return;
    const c = st.cache.get(st.root);
    const root = c?.path || st.root;
    crumbs.innerHTML = xpParts(root).map(([name, p], i, a) => `${i ? `<span class="xp-cs">${ico('chevron')}</span>` : ''}<button type="button" class="xp-c${i === a.length - 1 ? ' on' : ''}" data-go="${esc(p)}" title="${esc(p)}">${esc(name)}</button>`).join('');
    fitCrumbs();
    $('[data-x="up"]', el).disabled = !c?.parent;
    shown = rows();
    if (!shown.some((r) => r.p === st.focus)) st.focus = shown.find((r) => r.p)?.p || '';
    const had = document.activeElement === list || (el.contains(document.activeElement) && document.activeElement.classList.contains('xp-row'));
    list.innerHTML = shown.map((r) => {
      if (!r.p) return `<div class="xp-note${r.err ? ' err' : ''}" style="--lv:${r.lv}">${esc(r.note)}</div>`;
      const { e, p } = r, tag = tray.tagOf(p, e.dir);
      return `<div class="xp-row${e.dir ? ' d' : ''}${tag ? ' tagged' : ''}${e.name.startsWith('.') ? ' dim' : ''}" role="treeitem" aria-level="${r.lv}"${e.dir ? ` aria-expanded="${r.open}"` : ''} tabindex="${p === st.focus ? 0 : -1}" data-p="${esc(p)}" data-d="${e.dir ? 1 : 0}" style="--lv:${r.lv}" title="${esc(p)}">
        <span class="xp-chev${r.open ? ' open' : ''}" ${e.dir ? 'data-tg' : ''} aria-hidden="true">${e.dir ? ico('chevron') : ''}</span>
        ${e.dir ? `<span class="xp-fi d">${ico(r.open ? 'mfolderopen' : 'mfolder')}</span>` : xpFileMark(e.name)}
        <span class="xp-n">${esc(e.name)}</span>
        ${tag ? `<span class="rtag k-${e.dir ? 'folder' : 'path'}">@${esc(tag)}</span>` : ''}
        <span class="xp-m">${e.dir ? '' : xpSize(e.size)}</span>
        <button type="button" class="xp-more" data-more tabindex="-1" aria-label="More for ${esc(e.name)}" title="More (right-click)">${ico('dots')}</button>
      </div>`;
    }).join('');
    if (had) list.querySelector('.xp-row[tabindex="0"]')?.focus();
    $('[data-x="here"]', el).title = `Tag ${root} as a folder`;
  }

  const rowOf = (x) => x?.closest?.('.xp-row');
  const info = (row) => ({ p: row.dataset.p, dir: row.dataset.d === '1' });
  const toggleOpen = (p) => { if (st.open.has(p)) st.open.delete(p); else { st.open.add(p); load(p); } draw(); };
  const setFocus = (p) => { st.focus = p; list.querySelectorAll('.xp-row').forEach((r) => { r.tabIndex = r.dataset.p === p ? 0 : -1; if (r.dataset.p === p) { r.focus(); r.scrollIntoView({ block: 'nearest' }); } }); };
  // Tags land at the caret of the text box on the right; the panel stays open for the next one.
  function tag(listIn) {
    const tags = tray.addPaths(listIn);
    if (!tags.length) return;
    toast(tags.length === 1 ? `Tagged @${tags[0]}` : `Tagged ${tags.length}`);
    draw();
  }
  function menuFor(row, x, y) {
    const { p, dir } = info(row);
    setFocus(p);
    ctxMenu(x, y, xpItems({ p, dir, tray, onTag: (l) => tag(l), enter: () => go(p) }), row);
  }
  function openRow(row) {
    const { p, dir } = info(row);
    if (dir) go(p); else if (xpPreviewable(p)) openFile(p, ''); else if (isEnvFile(p) && termHere()) fillInTerm(p); else if (AWAY) download(p); else xpOpenCode(p);
  }

  list.addEventListener('click', (e) => {
    const row = rowOf(e.target); if (!row) return;
    const { p, dir } = info(row);
    setFocus(p);
    if (e.target.closest('[data-more]')) { const b = e.target.closest('[data-more]').getBoundingClientRect(); menuFor(row, b.right - 4, b.bottom + 2); return; }
    if (dir) toggleOpen(p);
  });
  list.addEventListener('dblclick', (e) => { const row = rowOf(e.target); if (row && !e.target.closest('[data-more]')) openRow(row); });
  list.addEventListener('contextmenu', (e) => { const row = rowOf(e.target); if (!row) return; e.preventDefault(); menuFor(row, e.clientX, e.clientY); });
  list.addEventListener('keydown', (e) => {
    const row = rowOf(document.activeElement); if (!row) return;
    const rs = [...list.querySelectorAll('.xp-row')], i = rs.indexOf(row), { p, dir } = info(row);
    const lv = Number(row.getAttribute('aria-level'));
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); const to = rs[i + (k === 'ArrowDown' ? 1 : -1)]; if (to) setFocus(to.dataset.p); }
    else if (k === 'Home' || k === 'End') { e.preventDefault(); const to = k === 'Home' ? rs[0] : rs[rs.length - 1]; if (to) setFocus(to.dataset.p); }
    else if (k === 'ArrowRight' && dir) { e.preventDefault(); if (!st.open.has(p)) toggleOpen(p); else if (rs[i + 1] && Number(rs[i + 1].getAttribute('aria-level')) > lv) setFocus(rs[i + 1].dataset.p); }
    else if (k === 'ArrowLeft') { e.preventDefault(); if (dir && st.open.has(p)) toggleOpen(p); else { const up = rs.slice(0, i).reverse().find((r) => Number(r.getAttribute('aria-level')) < lv); if (up) setFocus(up.dataset.p); } }
    else if (k === ' ') { e.preventDefault(); if (dir) toggleOpen(p); }
    else if (k === 'Enter') { e.preventDefault(); openRow(row); }
    else if (k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) { e.preventDefault(); const b = row.getBoundingClientRect(); menuFor(row, b.left + 40, b.bottom); }
    else if (k === 'Backspace') { e.preventDefault(); const c = st.cache.get(st.root); if (c?.parent) go(c.parent); }
    else if (k.length === 1 && /\S/.test(k) && !e.ctrlKey && !e.metaKey && !e.altKey) { find.focus(); }
  });
  find.addEventListener('input', () => { st.q = find.value.trim(); draw(); });
  find.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); const r = list.querySelector('.xp-row'); if (r) setFocus(r.dataset.p); } });
  el.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]'); if (g) return go(g.dataset.go);
    const b = e.target.closest('[data-x]'); if (!b) return;
    const x = b.dataset.x, c = st.cache.get(st.root);
    if (x === 'back') close();
    else if (x === 'up' && c?.parent) go(c.parent);
    else if (x === 'here') tag([{ target: c?.path || st.root, dir: true }]);
    else if (x === 'win') tray.addFolder(c?.path || st.root, b).then(draw);
  });
  // Esc anywhere inside closes it (and does not reach the page, where Esc would leave the New session form)
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation();
    close();
  });

  // Close with the view; follow the text box when it is drawn again for the same session or nakama.
  const detail = $('.col.detail', view), key0 = detail?.dataset.key;
  const mo = new MutationObserver(() => {
    if (view.classList.contains('hidden')) return close(false);
    if (ta && !ta.isConnected) {
      const next = ta.id && detail?.dataset.key === key0 ? view.querySelector('#' + CSS.escape(ta.id)) : null;
      const t = next && xpNearTray(next);
      if (t && t.ta === next) { tray = t; ta = next; draw(); } else close(false);
    }
  });
  mo.observe(view, { attributes: true, attributeFilter: ['class'] });
  if (detail) mo.observe(detail, { childList: true, subtree: true });

  // On close the list comes back as it was, and focus and caret go back to the text box (refocus).
  function close(refocus = true) {
    if (XP !== self) return;
    XP = null;
    mo.disconnect(); ro?.disconnect(); closeCtxMenu(false);
    el.remove();
    col.classList.remove('xp-on');
    for (const [x, top] of scrolls) if (x.isConnected) x.scrollTop = top;
    col.querySelectorAll('.seg').forEach((s) => segThumb(s)); // measured while hidden if the list redrew meanwhile
    if (!refocus) return;
    if (ta?.isConnected) { const a = ta.selectionStart, b = ta.selectionEnd; ta.focus(); ta.setSelectionRange(a, b); } else if (back?.isConnected) back.focus();
  }
  const self = { el, col, tray: () => tray, go, close, focus: () => (list.querySelector('.xp-row[tabindex="0"]') || list).focus() };
  XP = self;
  load(st.root); draw(); list.focus();
  return el;
}

// ---- Ctrl+Shift+E: the Folder button on screen, as if clicked; pressed again it closes the panel --------------
// The button next to the text box that has focus wins; else the first one in view (New session, the message box,
// Project knowledge).
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'e') return;
  e.preventDefault();
  if (setupShowing()) return; // off during setup, like Alt+number (ui/js/onboarding.js)
  if (XP) return closeExplorer();
  const shown = [...document.querySelectorAll('#btn-folder, #ns-folder, #pm-folder, #pj-folder')].filter((b) => b.offsetParent && !b.disabled);
  const near = document.activeElement?.closest?.('.view, dialog');
  const b = shown.find((x) => near && near.contains(x)) || shown[0];
  if (b) b.click(); else toast('No Folder button on this screen', true);
});

// ---- right-click on a @folder / @path card or chip, anywhere ---------------------------------------------
// The tray to browse into: the nearest one up the page (the card's own; the message box's for a chip in the
// transcript; the knowledge form's for a saved knowledge item).
function xpNearTray(el) {
  for (let a = el; a && a !== document; a = a.parentElement) {
    const h = a.matches('#ns-refs, #msg-refs, #pm-tray, #pj-tray') ? a : a.querySelector('#ns-refs, #msg-refs, #pm-tray, #pj-tray');
    if (h?._tray) return h._tray;
  }
  return null;
}
document.addEventListener('contextmenu', (e) => {
  const el = e.target.closest?.('[data-fsp]'); if (!el) return;
  e.preventDefault();
  const p = el.dataset.fsp, dir = el.dataset.fsd === '1';
  const tray = xpNearTray(el);
  const folder = dir ? p : p.replace(/[\\/][^\\/]*$/, '');
  ctxMenu(e.clientX, e.clientY, xpItems({ p, dir, browse: tray && folder ? () => openExplorer({ start: folder, tray, browse: true }) : null }), el.matches('button, a, [tabindex]') ? el : null);
});
