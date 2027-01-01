// ---- the images of a hand-in (26 Dec 2026, design/review-inbox-2026-12-26/baca, "Satu halaman") ------------------------
// Under the answer, as wide as the text: one image at a time, its name and its place in the row, the others as thumbnails.
// Versions to choose from are not here but on their board (inbox-versions.js).
S.rvAt = new Map(); // review id -> index of the image in view (visualsOf)
const handinOf = (r) => { const h = S.handins[r.id]; return h && h !== 'loading' && !h.error ? h : null; };

// The image to open with: the answer when there is one, the agent's pick, the first option, a fix, whatever is first.
function firstImage(r, items, row) {
  const says = (o) => { const a = (r.outcome || S.rvDraft.get(r.id))?.answers?.[o.link.q.id]; return a !== undefined ? [].concat(a).includes(o.link.o.id) : (o.link.q.recommended || []).includes(o.link.o.id); };
  for (const test of [(x) => x.kind === 'option' && says(x), (x) => x.kind === 'option', (x) => x.kind === 'fix']) { const i = row.find((k) => test(items[k])); if (i !== undefined) return i; }
  return row[0];
}
const optInput = (x) => (x.kind === 'option' ? $(`#rv-dec input[data-q="${CSS.escape(x.link.q.id)}"][value="${CSS.escape(x.link.o.id)}"]`) : null);
const shotName = (x) => (x.kind === 'option' ? x.link.o.label : x.kind === 'base' ? 'Current' : x.caption || baseName(x.path));

function paintViewer(r) {
  const box = $('#hi-visuals'), h = handinOf(r);
  if (!box) return;
  if (!h) { box.innerHTML = S.handins[r.id] === 'loading' && r.visuals?.length ? '<div class="ss-pic"><span class="ss-wait">Loading images…</span></div>' : ''; return; }
  const items = visualsOf(r, h), row = shownImages(r);
  if (!row.length) { box.innerHTML = ''; return; }
  const want = S.rvAt.get(r.id) ?? firstImage(r, items, row), at = row.includes(want) ? want : row[0], x = items[at], place = row.indexOf(at);
  const src = (file, p) => esc(visualSrc(r, h, file, p));
  const gone = `onerror="this.parentElement.classList.add('broken')"`, broken = `<span class="vis-broken">${ico('image')}Image not found</span>`;
  const name = shotName(x), inp = optInput(x), rec = x.kind === 'option' && (x.link.q.recommended || []).includes(x.link.o.id);
  const small = x.kind === 'option' ? capRest(x) || x.link.o.detail || '' : x.kind === 'base' ? (x.caption && x.caption !== 'Current' ? x.caption : 'What it looks like today') : '';
  // a fix: the before laid over the after, a handle drags the line between them
  const pic = x.kind === 'fix'
    ? `<div class="vis-cmp" style="--pos:50%"><img src="${src(x.file, x.path)}" alt="${esc(name)}" ${gone}><img class="vis-before" src="${src(x.beforeFile, x.before)}" alt="Before">${broken}
        <span class="vis-tag">Before</span><span class="vis-tag after">After</span><span class="vis-line" aria-hidden="true"></span>
        <input type="range" min="0" max="100" value="50" class="vis-range" aria-label="Slide between before and after"></div>`
    : `<button type="button" class="ss-shot" data-vis="${at}" title="View large" aria-label="Open ${esc(name)} large"><img src="${src(x.file, x.path)}" alt="${esc(x.caption || name)}" ${gone}>${broken}</button>`;
  const pick = !inp ? '' : inp.disabled ? (inp.checked ? `<span class="ss-pick on">${ico('check')}Picked</span>` : '')
    : `<button type="button" class="ss-pick${inp.checked ? ' on' : ''}" aria-pressed="${inp.checked}">${ico('check')}${inp.checked ? 'Picked' : 'Pick this'}</button>`;
  const act = document.activeElement, strip = $('.ss-strip', box), left = strip?.scrollLeft || 0, had = strip?.contains(act), step = box.contains(act) && act.dataset.step;
  const of = x.kind === 'option' && r.questions.length > 1 ? `<span class="ss-q" title="${esc(x.link.q.text)}">${esc(x.link.q.text)}</span>` : ''; // which question it answers
  const go = (k, name, cls) => `<button type="button" class="btn icon quiet${cls}" data-step="${k}" title="${name} (${k < 0 ? '←' : '→'})" aria-label="${name}">${ico('chevron')}</button>`;
  box.innerHTML = `<div class="ss-pic">${pic}</div>
    <div class="ss-name"><div>${of}<b>${esc(name)}${rec ? '<span class="rec-tag">Recommended</span>' : ''}</b>${small ? `<small>${esc(small)}</small>` : ''}</div>
      ${pick}${row.length > 1 ? `<span class="ss-n">${place + 1} / ${row.length}</span>${go(-1, 'Previous image', ' prev')}${go(1, 'Next image', '')}` : ''}<button type="button" class="btn icon quiet" data-vis="${at}" title="View large" aria-label="View large">${ico('maximize')}</button></div>
    ${row.length > 1 ? `<div class="ss-strip">${row.map((i) => [items[i], i]).map(([v, i]) => `<button type="button" class="ss-st" data-at="${i}" ${i === at ? 'aria-current="true"' : ''} title="${esc(shotName(v))}" aria-label="${esc(shotName(v))}"><img src="${src(v.file, v.path)}" alt="" loading="lazy">${optInput(v)?.checked ? `<span>${ico('check')}</span>` : ''}</button>`).join('')}</div>` : ''}`;
  if (step) $(`[data-step="${step}"]`, box)?.focus({ preventScroll: true });
  const now = $('.ss-strip', box);
  if (now) {
    now.scrollLeft = left;
    const on = $('[aria-current]', now), end = on.offsetLeft + on.offsetWidth - now.clientWidth;
    if (now.scrollLeft < end) now.scrollLeft = end + 20; else if (now.scrollLeft > on.offsetLeft) now.scrollLeft = on.offsetLeft - 20;
    if (had) on.focus({ preventScroll: true });
  }
}
const shownImages = (r) => { const h = handinOf(r), off = h && boarded(r); return h ? visualsOf(r, h).map((_, i) => i).filter((i) => !off.has(i)) : []; }; // indexes in visualsOf
function showImage(r, i) { if (!shownImages(r).includes(i)) return; S.rvAt.set(r.id, i); paintViewer(r); }
function stepImage(r, k) { const row = shownImages(r); if (row.length) showImage(r, row[(row.indexOf(imageAt(r)) + k + row.length) % row.length]); }
const imageAt = (r) => Number($('#hi-visuals .ss-shot')?.dataset.vis ?? $('#hi-visuals [data-vis]')?.dataset.vis ?? 0);

$('#review-detail').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'), r = S.reviews.find((x) => x.id === S.sel.review);
  if (!b || !r) return;
  if (b.dataset.step) return stepImage(r, Number(b.dataset.step));
  if (b.dataset.at) return showImage(r, Number(b.dataset.at));
  if (b.matches('button.ss-pick')) {
    const at = imageAt(r), x = visualsOf(r, handinOf(r))[at];
    S.rvAt.set(r.id, at); // picking does not move to another image
    pickOption($('#review-detail'), x.link.q.id, x.link.o.id); // its change event repaints the viewer
    $('#hi-visuals .ss-pick')?.focus();
    return;
  }
  if (b.dataset.vis) openGallery(r, handinOf(r), Number(b.dataset.vis));
});
$('#review-detail').addEventListener('input', (ev) => { if (ev.target.matches('.vis-range')) ev.target.parentElement.style.setProperty('--pos', `${ev.target.value}%`); });
// Left and right walk the images.
document.addEventListener('keydown', (ev) => {
  const k = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
  if (!k || S.view !== 'inbox' || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || $('dialog[open]')) return;
  if (ev.target.closest?.('input, textarea, select, [role="separator"], [contenteditable]')) return;
  const r = S.reviews.find((x) => x.id === S.sel.review);
  if (!r || !shownImages(r).length) return;
  ev.preventDefault();
  stepImage(r, k);
});
