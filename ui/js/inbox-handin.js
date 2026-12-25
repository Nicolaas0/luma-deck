// ---- hand-in: images to look at and a diff of every changed file -------------------------------
// /api/reviews/:id/handin gives both, frozen at hand-in time (or worked out from the files now for
// hand-ins older than that). Fetched once per review; the boxes fill in when it arrives.
S.handins = {}; // review id -> data | 'loading' | { error }
S.handinOpen = new Map(); // review id -> Set of open file indexes
S.handinMore = new Set(); // `${review id}:${i}` long diffs shown in full
S.handinChg = new Set(); // review ids whose Changes box is unfolded (folded by default)
S.sumOpen = new Set(); // review ids whose whole summary is shown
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
function visualsHtml(r, h) {
  const items = visualsOf(r, h);
  if (!items.length) return '';
  const done = r.status !== 'pending';
  const img = (x, alt) => `<img src="${esc(visualSrc(r, h, x.file, x.path))}" alt="${esc(alt)}" loading="lazy" onerror="this.closest('.vis-shot, .vo-img')?.classList.add('broken')"><span class="vis-broken">${ico('image')}Image not found</span>`;
  const shot = (x, i, label) => `<button type="button" class="vis-shot" data-vis="${i}" aria-label="Open ${esc(x.caption || baseName(x.path))} large">${label ? `<span class="vis-tag">${label}</span>` : ''}${img(x, x.caption || baseName(x.path))}</button>`;
  const cap = (x) => `<figcaption>${x.caption ? `<span class="vis-cap">${esc(x.caption)}</span>` : ''}<span class="vis-file mono" title="${esc(x.path)}">${esc(baseName(x.path))}</span></figcaption>`;
  // a fix: the before laid over the after, a handle drags the line
  const fix = (x, i) => `<figure class="vis-fig pair"><div class="vis-cmp" style="--pos:50%">
      <div class="vis-shot">${img(x, x.caption || baseName(x.path))}<img class="vis-before" src="${esc(visualSrc(r, h, x.beforeFile, x.before))}" alt="Before" loading="lazy"></div>
      <span class="vis-tag">Before</span><span class="vis-tag after">After</span><span class="vis-line" aria-hidden="true"></span>
      <input type="range" min="0" max="100" value="50" class="vis-range" aria-label="Slide between before and after">
      <button type="button" class="vis-open" data-vis="${i}" title="View large, side by side" aria-label="Open ${esc(x.caption || baseName(x.path))} large">${ico('external')}</button></div>${cap(x)}</figure>`;
  const recd = (x) => (x.link.q.recommended || []).includes(x.link.o.id);
  const card = (x, i) => x.kind === 'base'
    ? `<figure class="vo base"><button type="button" class="vo-img" data-vis="${i}" aria-label="Open the current state large">${img(x, 'Current')}</button><figcaption><b>Current</b><span>${esc(x.caption && x.caption !== 'Current' ? x.caption : 'What it looks like today')}</span></figcaption></figure>`
    : `<figure class="vo" data-pick="${esc(x.link.q.id)}" data-opt="${esc(x.link.o.id)}"><button type="button" class="vo-img" data-vis="${i}" aria-label="Open ${esc(x.link.o.label)} large">${img(x, x.link.o.label)}${recd(x) ? '<span class="vo-rec">Recommended</span>' : ''}</button>
        <figcaption><b>${esc(x.link.o.label)}</b>${capRest(x) ? `<span>${esc(capRest(x))}</span>` : ''}</figcaption>
        ${done ? '' : `<button type="button" class="btn sm vo-pick" data-pickbtn>${ico('check')}<span>Pick</span></button>`}</figure>`;
  // One board per question (20 Dec 2026): options of several questions in one grid read as one choice. A baseline belongs
  // to the question of the next option image after it; one left over goes to the first question without one.
  const idx = items.map((x, i) => ({ x, i }));
  const qList = r.questions || [];
  const groups = [], byQ = new Map(), seen = new Set(), loose = [], rest = [], fixes = [];
  let wait = null;
  for (const it of idx) {
    const x = it.x;
    if (x.kind === 'base') { if (wait) loose.push(wait); wait = it; continue; }
    if (x.kind === 'option') {
      let g = byQ.get(x.link.q.id);
      if (!g) { g = { q: x.link.q, base: null, cards: [] }; byQ.set(x.link.q.id, g); groups.push(g); }
      if (wait && !g.base) { g.base = wait; wait = null; }
      const k = `${x.link.q.id}:${x.link.o.id}`;
      if (seen.has(k)) rest.push(it); else { seen.add(k); g.cards.push(it); }
    } else if (x.kind === 'fix') fixes.push(it); else rest.push(it);
  }
  if (wait) loose.push(wait);
  for (const it of loose) { const g = groups.find((y) => !y.base); if (g) g.base = it; else rest.push(it); }
  // questions in their order, options in the order the question lists them
  groups.sort((a, b) => qList.indexOf(a.q) - qList.indexOf(b.q));
  for (const g of groups) { const ord = (c) => g.q.options.findIndex((o) => o.id === c.x.link.o.id); g.cards.sort((a, b) => ord(a) - ord(b)); }
  const nOpts = groups.reduce((a, g) => a + g.cards.length, 0);
  const many = groups.length > 1;
  const group = (g) => `<div class="vo-group" data-qgroup="${esc(g.q.id)}">${many ? `<div class="vo-qh"><span class="vo-qn">Question ${qList.indexOf(g.q) + 1}</span><span class="vo-qt">${esc(g.q.text)}</span></div>` : ''}
      <div class="vo-board">${[g.base, ...g.cards].filter(Boolean).map(({ x, i }) => card(x, i)).join('')}</div></div>`;
  const restFig = (it) => { const label = it.x.kind === 'option' ? it.x.link.o.label : ''; return `<figure class="vis-fig">${shot(it.x, it.i, '')}<figcaption>${label ? `<span class="vis-opt">${esc(label)}</span>` : ''}${it.x.caption ? `<span class="vis-cap">${esc(it.x.caption)}</span>` : ''}</figcaption></figure>`; };
  const sub = [many ? `${groups.length} questions` : '', nOpts ? `${nOpts} options` : '', fixes.length ? `${fixes.length} before/after` : '', rest.length ? `${rest.length} image${rest.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  return `<section class="rv-sec vis-box"><div class="box-head"><h3>Visuals</h3><span class="box-sub">${sub}${nOpts && !done ? ' · pick an option from its image' : ''}</span></div>
    ${groups.length ? `<div class="vo-groups${many ? ' many' : ''}">${groups.map(group).join('')}</div>` : ''}
    ${fixes.length ? `<div class="vis-fixes">${fixes.map(({ x, i }) => fix(x, i)).join('')}</div>` : ''}
    ${rest.length ? `${groups.length || fixes.length ? '<div class="vis-more-h">More images</div>' : ''}<div class="vis-grid${groups.length || fixes.length ? ' small' : ''}${rest.length === 1 ? ' one' : ''}">${rest.map(restFig).join('')}</div>` : ''}</section>`;
}
// Cards follow the answers: a picked option's card is lit, and Pick on a card ticks the answer.
function syncPicks(el) {
  $$('.vo[data-pick]', el).forEach((c) => {
    const inp = $(`input[data-q="${CSS.escape(c.dataset.pick)}"][value="${CSS.escape(c.dataset.opt)}"]`, el);
    const on = !!inp?.checked;
    c.classList.toggle('picked', on);
    const b = $('[data-pickbtn] span', c); if (b) b.textContent = on ? 'Picked' : 'Pick';
  });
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
    why = 'Image, shown under Visuals';
  } else why = { nobefore: 'No before copy to compare with (changed by a command, no backup handed in)', big: 'Too large to diff', binary: 'Binary file', dir: 'Folder, not diffed', missing: 'File not found now', error: `Could not read: ${f.error || ''}` }[f.kind] || '';
  const head = `<div class="cf-row${canOpen ? ' can' : ''}"${canOpen ? ` role="button" tabindex="0" aria-expanded="${open}" data-cf="${i}"` : ''}>
      <span class="cf-chev">${canOpen ? ico('chevron') : ''}</span>${name}${act}${stat}${fileLink}
      ${f.note || why ? `<div class="cf-note">${f.note ? `<span>${mdInline(f.note, h.cwd)}</span>` : ''}${why ? `<span class="cf-why">${esc(why)}</span>` : ''}</div>` : ''}
    </div>`;
  return `<div class="cf${open ? ' open' : ''}${f.backupOnly ? ' dim' : ''}">${head}${canOpen && open ? `<div class="cf-body">${diffHtml(f, r.id, i)}</div>` : ''}</div>`;
}
function changesHtml(r, h) {
  if (!r.changes?.length) return '';
  if (!h || h === 'loading' || h.error) {
    const msg = h?.error ? `<div class="d-note">${ico('alert')}Diffs could not be loaded: ${esc(h.error)}</div>` : '<div class="d-note">Loading diffs…</div>';
    const row = (c) => `<div class="cf"><div class="cf-row"><span class="cf-chev"></span>${pathHtml(c.path)}<span class="chg ${esc(c.action)}">${esc(c.action)}</span>${c.note ? `<div class="cf-note"><span>${mdInline(c.note, h?.cwd)}</span></div>` : ''}</div></div>`;
    const expanded = S.handinChg.has(r.id);
    return `<div class="rv-fold chg-fold${expanded ? ' open' : ''}"><div class="fold-head"><button type="button" class="fold-btn" data-chgfold aria-expanded="${expanded}">${ico('chevron')}<h3>Changes</h3><span class="ld-dots" aria-hidden="true"></span><span class="ld-meta"><span>${r.changes.length} file${r.changes.length === 1 ? '' : 's'}${h?.error ? '' : ' · loading'}</span></span></button></div>${expanded || h?.error ? `${msg}<div class="cf-list">${r.changes.map(row).join('')}</div>` : ''}</div>`;
  }
  if (!S.handinOpen.has(r.id)) S.handinOpen.set(r.id, defaultOpen(h.files));
  const open = S.handinOpen.get(r.id);
  const text = h.files.filter((f) => f.kind === 'text' && !f.backupOnly);
  const add = text.reduce((a, f) => a + (f.added || 0), 0), rem = text.reduce((a, f) => a + (f.removed || 0), 0);
  const openable = h.files.map((f, i) => (f.kind === 'text' && !f.backupOnly && f.hunks?.length ? i : -1)).filter((i) => i >= 0);
  const allOpen = openable.length && openable.every((i) => open.has(i));
  const live = h.frozen ? '' : `<div class="d-note">${ico('info')}This hand-in is older than saved diffs, so it is compared with the files as they are now. Edits made after the hand-in show up too.</div>`;
  // images already under Visuals are counted, not listed again
  const slash = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const shown = new Set(visualsOf(r, h).flatMap((v) => [slash(v.path), slash(v.before)]));
  const inVis = (f) => f.kind === 'image' && shown.has(slash(f.path));
  const rows = h.files.map((f, i) => ({ f, i })).filter(({ f }) => !inVis(f));
  const imgs = h.files.length - rows.length;
  const expanded = S.handinChg.has(r.id);
  const what = [rows.length ? `${rows.length} file${rows.length === 1 ? '' : 's'}` : '', imgs ? `${imgs} image${imgs === 1 ? '' : 's'} under Visuals` : ''].filter(Boolean).join(' · ');
  return `<div class="rv-fold chg-fold${expanded ? ' open' : ''}">
    <div class="fold-head"><button type="button" class="fold-btn" data-chgfold aria-expanded="${expanded}">${ico('chevron')}<h3>Changes</h3><span class="ld-dots" aria-hidden="true"></span><span class="ld-meta"><span>${what}</span>${text.length ? `<span class="plus">+${add}</span><span class="minus">−${rem}</span>` : ''}</span></button>
      ${expanded && openable.length ? `<button type="button" class="btn sm quiet" data-cfall>${allOpen ? 'Collapse all' : 'Expand all'}</button>` : ''}</div>
    ${expanded ? `${live}${rows.length ? `<div class="cf-list">${rows.map(({ f, i }) => changeRowHtml(r, h, f, i, open.has(i))).join('')}</div>` : ''}` : ''}</div>`;
}
function fillHandin(r) {
  const el = $('#review-detail');
  const h = S.handins[r.id];
  const vis = $('#hi-visuals', el), chg = $('#hi-changes', el);
  if (vis) vis.innerHTML = h && h !== 'loading' && !h.error ? visualsHtml(r, h) : '';
  if (chg) chg.innerHTML = changesHtml(r, h);
  renderChips(r); // options, images and files are known now
  // the answers get their thumbnails now that the images are known; what is ticked stays ticked
  const qs = $('#qs', el);
  if (qs && r.questions?.length && h && h !== 'loading' && !h.error) {
    const done = r.status !== 'pending';
    const now = collectAnswers(el, r.questions);
    qs.innerHTML = r.questions.map((q) => questionHtml(q, done, done ? r.outcome?.answers?.[q.id] : now[q.id], optionThumbs(r, h, q))).join('');
    syncAnswered(el, r);
  }
  wireHandin(r);
}
function wireHandin(r) {
  const el = $('#review-detail');
  const h = S.handins[r.id];
  const fold = $('[data-chgfold]', el);
  if (fold) fold.onclick = () => { S.handinChg.has(r.id) ? S.handinChg.delete(r.id) : S.handinChg.add(r.id); $('#hi-changes', el).innerHTML = changesHtml(r, h); wireHandin(r); $('[data-chgfold]', el)?.focus(); };
  if (!h || h === 'loading' || h.error) return;
  const refresh = () => { $('#hi-changes', el).innerHTML = changesHtml(r, h); wireHandin(r); };
  $$('[data-vis]', el).forEach((b) => b.onclick = () => openGallery(r, h, Number(b.dataset.vis)));
  $$('.vis-cmp', el).forEach((c) => { const rg = $('.vis-range', c); rg.oninput = () => c.style.setProperty('--pos', `${rg.value}%`); });
  $$('.vo[data-pick] [data-pickbtn]', el).forEach((b) => b.onclick = () => { const c = b.closest('.vo'); pickOption(el, c.dataset.pick, c.dataset.opt); });
  syncPicks(el);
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
  const items = visualsOf(r, h);
  if (!items.length) return;
  let at = Math.max(0, Math.min(start, items.length - 1));
  $('dialog.fileview')?.close();
  const d = document.createElement('dialog');
  d.className = 'modal fileview gallery';
  const detail = $('#review-detail');
  const draw = () => {
    const x = items[at];
    const title = x.kind === 'option' ? `${x.link.o.label}${x.caption && normCap(x.caption) !== normCap(x.link.o.label) ? ` · ${x.caption}` : ''}` : x.kind === 'base' ? `Current${x.caption && x.caption !== 'Current' ? ` · ${x.caption}` : ''}` : x.caption || baseName(x.path);
    const img = (file, p, label) => `<figure>${label ? `<figcaption>${label}</figcaption>` : ''}<img src="${esc(visualSrc(r, h, file, p))}" alt="${esc(title)}"></figure>`;
    // an option can be picked from here too; it ticks the answer under Your decision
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

