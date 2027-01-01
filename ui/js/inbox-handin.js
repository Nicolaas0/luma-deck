// ---- hand-in: images to look at and a diff of every changed file -------------------------------
// /api/reviews/:id/handin gives both, frozen at hand-in time (or worked out from the files now for
// hand-ins older than that). Fetched once per review; the boxes fill in when it arrives.
S.handins = {}; // review id -> data | 'loading' | { error }
S.handinOpen = new Map(); // review id -> Set of open file indexes
S.handinMore = new Set(); // `${review id}:${i}` long diffs shown in full
const DIFF_FIRST = 600;
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
function visualSrc(r, h, file, p) { return file ? `/api/reviews/${encodeURIComponent(r.id)}/asset/${encodeURIComponent(file)}` : fileUrl(p, h.cwd); }
function loadHandin(r) {
  if (S.handins[r.id]) return;
  S.handins[r.id] = 'loading';
  api('GET', `/api/reviews/${r.id}/handin`).then((d) => { S.handins[r.id] = d; }).catch((e) => { S.handins[r.id] = { error: e.message }; })
    .finally(() => { if (S.sel.review === r.id) fillHandin(r); });
}
// Small diffs open by themselves; big ones and whole new files wait for a click.
function defaultOpen(files) {
  const text = files.map((f, i) => ({ f, i })).filter(({ f }) => f.kind === 'text' && !f.backupOnly && f.hunks?.length);
  const size = (f) => f.hunks.reduce((a, h) => a + h.lines.length, 0);
  const total = text.reduce((a, { f }) => a + size(f), 0);
  return new Set(text.filter(({ f }) => f.beforeFrom !== 'new' && (total <= 400 || size(f) <= 80)).map(({ i }) => i));
}
// ---- the images, sorted by kind (20 Dec 2026) -------------------------------------------------------
// A hand-in's images are one of three kinds: a fix (after + before, shown as a slider), options (one "current" baseline
// plus one image per question option, picked from the image) or a result (just the image). New hand-ins say so with
// visual.option / visual.baseline; older ones are read from their captions ("1 Tab rapi" = option "1 Tab rapi") and
// from a before shared by several images (that before is the baseline, not a before of each).
const normCap = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
// the caption minus the option label it starts with: "1 Tab rapi, Analyst sweep" under "1 Tab rapi" reads "Analyst sweep"
function capRest(x) {
  const c = String(x.caption || '').trim(), lab = String(x.link?.o.label || '');
  if (!c || normCap(c) === normCap(lab)) return '';
  return normCap(c).startsWith(normCap(lab)) ? c.slice(lab.length).replace(/^[\s,.:;·–-]+/, '') : c;
}
function optionLink(r, v, explicit) {
  const qs = (r.questions || []).filter((q) => q.kind !== 'open' && q.options?.length);
  if (v.option) { for (const q of qs) { const o = q.options.find((x) => x.id === v.option); if (o) return { q, o }; } return null; }
  if (explicit) return null;
  const cap = normCap(v.caption || baseName(v.path).replace(/\.[a-z]+$/i, '').replace(/[-_]+/g, ' '));
  for (const q of qs) {
    const numbered = q.options.every((o) => /^\d+\b/.test(normCap(o.label)));
    for (const o of q.options) {
      const lab = normCap(o.label);
      if (lab && (cap === lab || cap.startsWith(lab + ' ') || cap.startsWith(lab + ','))) return { q, o };
      const n = numbered && lab.match(/^(\d+)\b/);
      if (n && new RegExp(`^${n[1]}\\b(?![.,]\\d)`).test(cap)) return { q, o };
    }
  }
  return null;
}
function visualModel(r, h) {
  const src = h.visuals || [];
  const explicit = src.some((v) => v.option || v.baseline);
  const befores = new Map(); // before path -> how many images use it
  src.forEach((v) => { if (v.before) befores.set(v.before, (befores.get(v.before) || 0) + 1); });
  const items = [], seenBase = new Set();
  for (const v of src) {
    const link = optionLink(r, v, explicit);
    let x = { ...v, link, kind: v.baseline ? 'base' : link ? 'option' : v.before ? 'fix' : 'result' };
    if (v.before && (befores.get(v.before) > 1 || link)) { // a before reused by several options is the baseline
      if (!seenBase.has(v.before)) { seenBase.add(v.before); items.push({ path: v.before, file: v.beforeFile, caption: 'Current', kind: 'base' }); }
      x = { ...x, before: '', beforeFile: '', kind: link ? 'option' : 'result' };
    }
    items.push(x);
  }
  // an option shown by one image only is not worth the board when nothing else links; keep them as results
  if (!items.some((x) => x.kind === 'option')) items.forEach((x) => { if (x.kind === 'base') x.kind = 'result'; });
  return items;
}
const visModels = new WeakMap(); // handin data -> model, so the gallery and the cards agree on indexes
function visualsOf(r, h) { if (!visModels.has(h)) visModels.set(h, visualModel(r, h)); return visModels.get(h); }
// option id -> first image of it, for the thumbnails next to the answers
function optionThumbs(r, h, q) {
  const out = new Map();
  if (!h || h === 'loading' || h.error) return out;
  visualsOf(r, h).forEach((x, i) => { if (x.kind === 'option' && x.link.q.id === q.id && !out.has(x.link.o.id)) out.set(x.link.o.id, { i, src: visualSrc(r, h, x.file, x.path) }); });
  return out;
}
function pickOption(el, qid, oid) {
  const inp = $(`input[data-q="${CSS.escape(qid)}"][value="${CSS.escape(oid)}"]`, el);
  if (!inp || inp.disabled) return false;
  inp.checked = inp.type === 'checkbox' ? !inp.checked : true;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}
// Paired - and + runs get the changed middle of each line marked.
function markPair(a, b) {
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  if (p + s < 3 && a.length > 6 && b.length > 6) return [esc(a), esc(b)]; // almost nothing shared: no marks
  const m = (t) => esc(t.slice(0, p)) + (t.length - s > p ? `<mark>${esc(t.slice(p, t.length - s))}</mark>` : '') + esc(t.slice(t.length - s));
  return [m(a), m(b)];
}
function diffHtml(f, rid, i) {
  const all = S.handinMore.has(`${rid}:${i}`);
  let html = '', shown = 0, total = 0, prevEndOld = 0;
  for (const h of f.hunks) total += h.lines.length;
  const gapRow = (n) => `<tr class="d-gap"><td colspan="3">${n} unchanged line${n === 1 ? '' : 's'}</td></tr>`;
  for (const h of f.hunks) {
    if (!all && shown >= DIFF_FIRST) break;
    const gap = h.oldStart - 1 - prevEndOld;
    if (gap > 0) html += gapRow(gap);
    let o = h.oldStart, n = h.newStart;
    const L = h.lines;
    const marked = new Map();
    for (let k = 0; k < L.length;) {
      if (L[k][0] !== '-') { k++; continue; }
      let d = k; while (d < L.length && L[d][0] === '-') d++;
      let a = d; while (a < L.length && L[a][0] === '+') a++;
      const pairs = Math.min(d - k, a - d);
      for (let q = 0; q < pairs; q++) { const [x, y] = markPair(L[k + q][1], L[d + q][1]); marked.set(k + q, x); marked.set(d + q, y); }
      k = a;
    }
    for (let k = 0; k < L.length; k++) {
      if (!all && shown >= DIFF_FIRST) break;
      const [t, text] = L[k];
      const code = marked.get(k) ?? esc(text);
      if (t === ' ') html += `<tr><td class="ln">${o++}</td><td class="ln">${n++}</td><td class="code"><span class="sig"> </span>${code}</td></tr>`;
      else if (t === '-') html += `<tr class="d-del"><td class="ln">${o++}</td><td class="ln"></td><td class="code"><span class="sig">−</span>${code}</td></tr>`;
      else html += `<tr class="d-add"><td class="ln"></td><td class="ln">${n++}</td><td class="code"><span class="sig">+</span>${code}</td></tr>`;
      shown++;
    }
    prevEndOld = o - 1;
  }
  if ((all || shown >= total) && f.beforeFrom !== 'new') { const tail = (f.oldLines || 0) - prevEndOld; if (tail > 0) html += gapRow(tail); }
  const more = !all && shown < total ? `<button type="button" class="btn sm quiet d-more" data-more="${i}">Show the other ${total - shown} lines</button>` : '';
  const cut = f.truncated ? `<div class="d-note">${ico('info')}The diff was cut at 4,000 lines. Open the file for the rest.</div>` : '';
  const rew = f.rewritten ? `<div class="d-note">${ico('info')}Too different to line up, so it is shown as removed and rewritten.</div>` : '';
  return `${rew}<div class="diff"><table>${html}</table></div>${more}${cut}`;
}
function pathHtml(p) {
  const dir = p.replace(/[\\/]?[^\\/]*$/, '');
  return `<span class="cf-path" title="${esc(p)}">${dir ? `<span class="cf-dir">${esc(dir)}/</span>` : ''}<b>${esc(baseName(p))}</b></span>`;
}
function changeRowHtml(r, h, f, i, open) {
  const name = pathHtml(f.path);
  const act = `<span class="chg ${esc(f.action)}">${esc(f.action)}</span>`;
  const fileLink = f.action === 'deleted' ? '' : `<a class="flink cf-open" href="${esc(fileUrl(f.path, h.cwd))}" data-file="${esc(f.path)}" data-cwd="${esc(h.cwd || '')}" title="Open the file as it is now" aria-label="Open ${esc(baseName(f.path))}">${ico('external')}</a>`;
  let stat = '', why = '', canOpen = false;
  if (f.kind === 'text' && f.backupOnly) why = `Backup copy of ${baseName(f.backupOf) || 'a changed file'}, not diffed`;
  else if (f.kind === 'text') {
    canOpen = !!f.hunks?.length;
    const tot = (f.added || 0) + (f.removed || 0);
    const blocks = tot ? Array.from({ length: 5 }, (_, b) => `<i class="${b < Math.round((f.added / tot) * 5) ? 'a' : 'r'}"></i>`).join('') : '';
    stat = `<span class="cf-stat">${f.added ? `<span class="plus">+${f.added}</span>` : ''}${f.removed ? `<span class="minus">−${f.removed}</span>` : ''}${!tot ? '<span class="same">no change</span>' : ''}<span class="cf-blocks" aria-hidden="true">${blocks}</span></span>`;
    if (f.beforeFrom === 'backup') why = `Compared with ${baseName(f.backup)}`;
    else if (f.beforeFrom === 'new') why = 'New file';
  } else if (f.kind === 'image') {
    const vm = visualsOf(r, h), vi = vm.findIndex((v) => v.path === f.path);
    stat = vi >= 0 ? `<button type="button" class="cf-thumb" data-vis="${vi}" aria-label="Open ${esc(baseName(f.path))}"><img src="${esc(visualSrc(r, h, vm[vi].file, f.path))}" alt="" loading="lazy"></button>` : '';
    why = vi >= 0 ? 'Image, shown under Images' : 'Image';
  } else why = { nobefore: 'No before copy to compare with (changed by a command, no backup handed in)', big: 'Too large to diff', binary: 'Binary file', dir: 'Folder, not diffed', missing: 'File not found now', error: `Could not read: ${f.error || ''}` }[f.kind] || '';
  const head = `<div class="cf-row${canOpen ? ' can' : ''}"${canOpen ? ` role="button" tabindex="0" aria-expanded="${open}" data-cf="${i}"` : ''}>
      <span class="cf-chev">${canOpen ? ico('chevron') : ''}</span>${name}${act}${stat}${fileLink}
      ${f.note || why ? `<div class="cf-note">${f.note ? `<span>${mdInline(f.note, h.cwd)}</span>` : ''}${why ? `<span class="cf-why">${esc(why)}</span>` : ''}</div>` : ''}
    </div>`;
  return `<div class="cf${open ? ' open' : ''}${f.backupOnly ? ' dim' : ''}">${head}${canOpen && open ? `<div class="cf-body">${diffHtml(f, r.id, i)}</div>` : ''}</div>`;
}
// images already under Images are not listed again: [{ f, i }], the index is the hand-in's own
function changedRows(r, h) {
  const slash = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const shown = new Set(visualsOf(r, h).flatMap((v) => [slash(v.path), slash(v.before)]));
  return h.files.map((f, i) => ({ f, i })).filter(({ f }) => !(f.kind === 'image' && shown.has(slash(f.path))));
}
const filesOf = (r) => { const h = S.handins[r.id]; return !r.changes?.length ? 0 : h && h !== 'loading' && !h.error ? changedRows(r, h).length : r.changes.length; };
const plusMinus = (r) => {
  const h = S.handins[r.id], text = h && h !== 'loading' && !h.error ? h.files.filter((f) => f.kind === 'text' && !f.backupOnly) : [];
  return text.length ? `<span class="plus">+${text.reduce((a, f) => a + (f.added || 0), 0)}</span> <span class="minus">−${text.reduce((a, f) => a + (f.removed || 0), 0)}</span>` : '';
};
const filesLineHtml = (r) => { const n = filesOf(r); return `${ico('file')}<b>${n} changed file${n === 1 ? '' : 's'}</b><span>${plusMinus(r)}</span>${ico('chevron')}`; };
// What the Files line opens
function changesHtml(r, h) {
  if (!r.changes?.length) return '';
  if (!h || h === 'loading' || h.error) {
    const msg = h?.error ? `<div class="d-note">${ico('alert')}Diffs could not be loaded: ${esc(h.error)}</div>` : '<div class="d-note">Loading diffs…</div>';
    const row = (c) => `<div class="cf"><div class="cf-row"><span class="cf-chev"></span>${pathHtml(c.path)}<span class="chg ${esc(c.action)}">${esc(c.action)}</span>${c.note ? `<div class="cf-note"><span>${mdInline(c.note, h?.cwd)}</span></div>` : ''}</div></div>`;
    return `${msg}<div class="cf-list">${r.changes.map(row).join('')}</div>`;
  }
  if (!S.handinOpen.has(r.id)) S.handinOpen.set(r.id, defaultOpen(h.files));
  const open = S.handinOpen.get(r.id);
  const openable = h.files.map((f, i) => (f.kind === 'text' && !f.backupOnly && f.hunks?.length ? i : -1)).filter((i) => i >= 0);
  const allOpen = openable.length && openable.every((i) => open.has(i));
  const live = h.frozen ? '' : `<div class="d-note">${ico('info')}This hand-in is older than saved diffs, so it is compared with the files as they are now. Edits made after the hand-in show up too.</div>`;
  const rows = changedRows(r, h);
  return `${live}${openable.length > 1 ? `<div class="cf-top"><button type="button" class="btn sm quiet" data-cfall>${allOpen ? 'Collapse all' : 'Expand all'}</button></div>` : ''}<div class="cf-list">${rows.map(({ f, i }) => changeRowHtml(r, h, f, i, open.has(i))).join('')}</div>`;
}
function fillHandin(r) {
  const el = $('#review-detail');
  const h = S.handins[r.id];
  const chg = $('#hi-changes', el);
  if (chg) chg.innerHTML = changesHtml(r, h);
  // the answers get their thumbnails now that the images are known; what is ticked stays ticked
  const qs = $('#qs', el);
  if (qs && r.questions?.length && h && h !== 'loading' && !h.error) {
    const now = r.status !== 'pending' ? r.outcome?.answers || {} : collectAnswers(el, r.questions);
    paintQuestions(el, r, now);
  }
  paintMains(r);
  paintViewer(r); // after the answers: it reads what is ticked
  paintParts(r); // the images and files are known now
  wireHandin(r);
}
function wireHandin(r) {
  const el = $('#review-detail');
  const h = S.handins[r.id];
  if (!h || h === 'loading' || h.error) return;
  const refresh = () => { $('#hi-changes', el).innerHTML = changesHtml(r, h); wireHandin(r); };
  $$('[data-cf]', el).forEach((row) => {
    const toggle = () => { const i = Number(row.dataset.cf); const s = S.handinOpen.get(r.id); s.has(i) ? s.delete(i) : s.add(i); refresh(); $(`[data-cf="${i}"]`, el)?.focus(); };
    row.onclick = (ev) => { if (ev.target.closest('a, button')) return; toggle(); };
    row.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } };
  });
  $$('[data-more]', el).forEach((b) => b.onclick = () => { S.handinMore.add(`${r.id}:${b.dataset.more}`); refresh(); });
  const all = $('[data-cfall]', el);
  if (all) all.onclick = () => {
    const s = S.handinOpen.get(r.id);
    const idx = h.files.map((f, i) => (f.kind === 'text' && !f.backupOnly && f.hunks?.length ? i : -1)).filter((i) => i >= 0);
    const every = idx.every((i) => s.has(i));
    idx.forEach((i) => (every ? s.delete(i) : s.add(i)));
    refresh();
  };
}
// Large view of the hand-in's images, with previous / next (arrow keys too).
function openGallery(r, h, start) {
  const every = visualsOf(r, h), row = shownImages(r), items = (row.length ? row : every.map((_, i) => i)).map((i) => every[i]);
  if (!items.length) return;
  let at = Math.max(0, items.indexOf(every[start]));
  $('dialog.fileview')?.close();
  const d = document.createElement('dialog');
  d.className = 'modal fileview gallery';
  const detail = $('#review-detail');
  const draw = () => {
    const x = items[at];
    const title = x.kind === 'option' ? `${x.link.o.label}${x.caption && normCap(x.caption) !== normCap(x.link.o.label) ? ` · ${x.caption}` : ''}` : x.kind === 'base' ? `Current${x.caption && x.caption !== 'Current' ? ` · ${x.caption}` : ''}` : x.caption || baseName(x.path);
    const img = (file, p, label) => `<figure>${label ? `<figcaption>${label}</figcaption>` : ''}<img src="${esc(visualSrc(r, h, file, p))}" alt="${esc(title)}"></figure>`;
    // an option can be picked from here too; it ticks the answer under Question
    const inp = x.kind === 'option' && r.status === 'pending' ? $(`input[data-q="${CSS.escape(x.link.q.id)}"][value="${CSS.escape(x.link.o.id)}"]`, detail) : null;
    const pick = inp ? `<button class="btn sm${inp.checked ? '' : ' primary'}" type="button" data-gl="pick">${ico('check')}${inp.checked ? 'Picked' : 'Pick this'}</button>` : '';
    d.setAttribute('aria-label', title);
    d.innerHTML = `<div class="fv-head">
        <span class="fv-ic">${ico('image')}</span>
        <div class="fv-t"><b>${esc(title)}</b><span class="mono" title="${esc(x.path)}">${esc(x.path)}</span></div>${pick}
        ${items.length > 1 ? `<span class="gl-count">${at + 1} / ${items.length}</span><button class="btn icon quiet gl-prev" type="button" data-gl="prev" title="Previous (←)" aria-label="Previous image">${ico('chevron')}</button><button class="btn icon quiet" type="button" data-gl="next" title="Next (→)" aria-label="Next image">${ico('chevron')}</button>` : ''}
        ${zoomCtlHtml()}
        <a class="btn sm quiet" href="${esc(visualSrc(r, h, x.file, x.path))}" target="_blank" rel="noopener">${ico('external')}Raw</a>
        <button class="btn icon quiet" type="button" data-gl="close" title="Close" aria-label="Close">${ico('x')}</button>
      </div>
      <div class="fv-body gl-body${x.before ? ' pair' : ''}" tabindex="-1">${x.before ? img(x.beforeFile, x.before, 'Before') + img(x.file, x.path, 'After') : img(x.file, x.path, '')}</div>`;
  };
  const bindZoom = attachZoom(d);
  const go = (k) => { at = (at + k + items.length) % items.length; draw(); bindZoom(); };
  draw();
  bindZoom();
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('keydown', (ev) => { if (items.length > 1 && ev.key === 'ArrowRight') go(1); if (items.length > 1 && ev.key === 'ArrowLeft') go(-1); });
  d.addEventListener('click', (ev) => {
    if (ev.target === d) return d.close();
    const b = ev.target.closest('[data-gl]');
    if (!b) return;
    if (b.dataset.gl === 'close') d.close();
    else if (b.dataset.gl === 'pick') { const x = items[at]; pickOption(detail, x.link.q.id, x.link.o.id); draw(); bindZoom(); }
    else go(b.dataset.gl === 'next' ? 1 : -1);
  });
  d.showModal();
}

