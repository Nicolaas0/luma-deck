// ---- quick open: press Shift twice to find a project file by its handle (@proto) or name, Enter opens it -------
// The list holds the files of every project (ui/projects.js), the current project's first. Enter opens an HTML page in
// Luma's page viewer (pageview.js) and hands any other file to the computer's own app for its type, through the same
// Open the Explorer menu uses (server/explorer.js openPath): a folder in Explorer, a type that would run as a program
// in VS Code. A link opens in the browser. Arrows move, Esc or a click outside closes. Off while setup shows.
const QO = { d: null, items: [], act: 0, lastTap: 0, down: 0, dirty: false };
const QO_TAP = 300, QO_GAP = 400; // ms: one Shift tap at most, and between the two taps

// The project the person is in now: the one open in Projects, else the open session's, else the default folder's.
function qoCurrent() {
  if (S.view === 'projects' && S.sel.project && S.sel.project !== 'new') return projById(S.sel.project);
  const s = S.sel.session && S.sessions.find((x) => x.id === S.sel.session);
  return projOf(s) || projectForFolder(S.settings?.defaultCwd) || null;
}
// Where a file lives on this computer: the path given for a path or folder, the saved copy for an image, note or file.
const qoPath = (f) => (f.kind === 'path' || f.kind === 'folder' ? f.target : f.kind === 'link' ? '' : f.path || '');

// Best first: the handle itself, a handle or name that starts with it, then any part that holds every word typed.
function qoFind(q) {
  const cur = qoCurrent(), all = [];
  const projs = [...(S.projects || [])].sort((a, b) => (b === cur) - (a === cur));
  for (const p of projs) for (const f of projFiles(p)) all.push({ p, f });
  const t = q.trim().toLowerCase().replace(/^@/, '');
  if (!t) { const mine = all.filter((x) => x.p === cur); return (mine.length ? mine : all).slice(0, 40); } // nothing typed: this project's files, else everyone's
  const words = t.split(/\s+/);
  const out = [];
  for (const x of all) {
    const h = (x.f.handle || '').toLowerCase(), n = (x.f.slot || x.f.name || '').toLowerCase();
    const hay = [h, n, (x.f.name || '').toLowerCase(), pfWhere(x.p, x.f).toLowerCase(), x.p.name.toLowerCase()].join(' ');
    let s = h === t ? 100 : h.startsWith(t) ? 80 : n.startsWith(t) ? 60 : h.includes(t) ? 50 : n.includes(t) ? 40 : words.every((w) => hay.includes(w)) ? 20 : 0;
    if (!s) continue;
    if (x.p === cur) s += 5;
    out.push({ ...x, s });
  }
  return out.sort((a, b) => b.s - a.s).slice(0, 50);
}

function qoRow(x, i) {
  const { p, f } = x, where = pfWhere(p, f);
  return `<div class="qo-o${i === QO.act ? ' on' : ''}" role="option" id="qo-${i}" data-i="${i}" aria-selected="${i === QO.act}">
    <span class="qo-m">${pfMark(f)}</span>
    <span class="qo-t"><span class="qo-l"><b>${esc(f.slot || f.name || f.handle)}</b>${f.handle ? `<span class="qo-h">@${esc(f.handle)}</span>` : ''}</span><small>${esc(p.name)}${where ? ` · ${esc(where)}` : ''}</small></span>
    ${i === QO.act ? '<kbd>Enter</kbd>' : ''}
  </div>`;
}
function qoPaint() {
  const d = QO.d; if (!d) return;
  const q = $('.qo-in', d).value, list = $('.qo-list', d);
  QO.items = qoFind(q);
  QO.act = Math.min(QO.act, Math.max(0, QO.items.length - 1));
  const empty = q.trim() ? `No file matches "${q.trim()}".` : 'No project has files yet. Add them in Projects.';
  list.innerHTML = QO.items.length ? QO.items.map(qoRow).join('') : `<div class="qo-empty">${esc(empty)}</div>`;
  $('.qo-in', d).setAttribute('aria-activedescendant', QO.items.length ? `qo-${QO.act}` : '');
  list.querySelector('.qo-o.on')?.scrollIntoView({ block: 'nearest' });
}
function qoMove(dir) {
  const n = QO.items.length; if (!n) return;
  QO.act = (QO.act + dir + n) % n;
  qoPaint();
}
function qoClose() { const d = QO.d; if (!d) return; QO.d = null; d.close(); }
function qoPick(i) {
  const x = QO.items[i]; if (!x) return;
  const { f } = x, at = qoPath(f);
  qoClose();
  if (f.kind === 'link') { window.open(f.url, '_blank', 'noopener'); toast('Opening the link'); return; }
  if (!at) { toast(`${f.slot || f.handle} has no file on this computer to open`, true); return; }
  if (f.kind !== 'folder' && HTML_EXT.test(at)) return openFile(at, '');
  xpOpen(at);
}
function qoOpen() {
  if (QO.d) { $('.qo-in', QO.d).select(); return; }
  const d = document.createElement('dialog');
  d.className = 'modal qo';
  d.setAttribute('aria-label', 'Open a project file');
  d.innerHTML = `<label class="qo-bar">${ico('search')}<input class="qo-in" type="text" placeholder="Handle or name, like @proto" aria-label="Handle or name of a project file" role="combobox" aria-expanded="true" aria-controls="qo-list" autocomplete="off" spellcheck="false"></label>
    <div class="qo-list" id="qo-list" role="listbox" aria-label="Project files"></div>
    <div class="qo-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>`;
  document.body.appendChild(d);
  QO.d = d; QO.act = 0;
  const inp = $('.qo-in', d);
  inp.addEventListener('input', () => { QO.act = 0; qoPaint(); });
  d.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); qoMove(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); qoPick(QO.act); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); qoClose(); }
  });
  const list = $('.qo-list', d);
  list.addEventListener('mousemove', (e) => { const r = e.target.closest('[data-i]'); if (r && +r.dataset.i !== QO.act) { QO.act = +r.dataset.i; qoPaint(); } });
  list.addEventListener('click', (e) => { const r = e.target.closest('[data-i]'); if (r) qoPick(+r.dataset.i); });
  d.addEventListener('click', (e) => { if (e.target === d) qoClose(); }); // the backdrop
  d.addEventListener('close', () => { if (QO.d === d) QO.d = null; d.remove(); });
  qoPaint();
  d.showModal();
  inp.focus();
}

// Shift twice: two clean taps (nothing else pressed while Shift is down), the second within QO_GAP of the first.
// Typing capitals never trips it: the letter in between makes the tap not clean.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Shift') { QO.dirty = true; QO.lastTap = 0; return; }
  if (e.repeat) return;
  QO.down = Date.now(); QO.dirty = e.ctrlKey || e.altKey || e.metaKey;
}, true);
document.addEventListener('keyup', (e) => {
  if (e.key !== 'Shift') return;
  const now = Date.now();
  if (QO.dirty || now - QO.down > QO_TAP) { QO.lastTap = 0; return; }
  if (QO.lastTap && now - QO.lastTap <= QO_GAP) { QO.lastTap = 0; if (!setupShowing()) qoOpen(); return; }
  QO.lastTap = now;
}, true);
document.addEventListener('pointerdown', () => { QO.lastTap = 0; }, true);
