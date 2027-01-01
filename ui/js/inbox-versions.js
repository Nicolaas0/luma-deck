// ---- versions to choose from (1 Jan 2027) ------------------------------------------------------------------------------
// A question whose options have an image (visual.option) or a file (change.option) is a board: every version on the page at
// once, its picture, its name and one Pick button. A picture opens the compare view: the versions in a list, one large (or two
// side by side), the place on the page kept while you step through them, and a note per version.
// The pick itself is the question's own radio or checkbox, so collectAnswers and the drafts work as for any question.

// What is written on an unsent item besides the answers (S.rvDraft, inbox-review.js):
//   touched { question: true }   the owner picked it; without that a ticked answer is only the aura's suggestion
//   held    { question: bool }   with Request changes: leave it open (said by hand; without that, what is not touched stays open)
//   notes   { key: { on, text } } a note on a version or a file, sent along with the feedback
const draftOf = (r) => S.rvDraft.get(r.id) || {};
function patchDraft(r, patch) { if (r.status !== 'pending') return; S.rvDraft.set(r.id, { ...draftOf(r), ...patch }); storeDrafts(); }
function setNote(r, key, on, text) {
  const notes = { ...draftOf(r).notes };
  if (text.trim()) notes[key] = { on, text }; else delete notes[key];
  patchDraft(r, { notes });
}
const notesOf = (r) => Object.entries(draftOf(r).notes || {}).map(([key, n]) => ({ key, ...n }));
// The feedback as it is sent: what is typed, then every note under the name of what it is about
function feedbackText(el, r) {
  return [$('#rv-feedback', el)?.value.trim() || '', notesOf(r).map((n) => `- "${n.on}": ${n.text.trim().replace(/\s*\n\s*/g, ' ')}`).join('\n')].filter(Boolean).join('\n\n');
}

// "2 Keputusan dulu" -> { n: '2', name: 'Keputusan dulu' }; an option without a number gets its place
function verName(o, i) { const m = /^(\d{1,2})\s*[.):·–-]?\s+(.+)$/.exec(String(o.label || '').trim()); return m ? { n: m[1], name: m[2] } : { n: String(i + 1), name: o.label || '' }; }

// The boards of a hand-in: question id -> { q, base: [image], list: [{ o, n, name, images, file }] }. Images are
// { ...visual, i } with i its place in visualsOf. A "current" image belongs to the question of the option after it.
function boardsOf(r) {
  const out = new Map(), h = handinOf(r), qs = (r.questions || []).filter((q) => q.kind !== 'open' && q.options?.length);
  if (!qs.length) return out;
  const items = (h ? visualsOf(r, h) : visualModel(r, { visuals: r.visuals || [] })).map((x, i) => ({ ...x, i }));
  const files = h ? h.mains || [] : (r.changes || []).filter((c) => c.option).map((c) => ({ ...c, kind: '' }));
  for (const q of qs) {
    const list = q.options.map((o, i) => ({ o, ...verName(o, i), images: items.filter((x) => x.kind === 'option' && x.link.q.id === q.id && x.link.o.id === o.id), file: files.find((f) => f.option === o.id && qs.find((y) => y.options.some((z) => z.id === o.id)) === q) }));
    if (list.filter((v) => v.images.length || v.file).length > 1) out.set(q.id, { q, base: [], list });
  }
  items.forEach((x, i) => {
    if (x.kind !== 'base') return;
    const next = items.slice(i).find((y) => y.kind === 'option' && out.has(y.link.q.id));
    (next ? out.get(next.link.q.id) : [...out.values()].at(-1))?.base.push(x);
  });
  return out;
}
// The images that are on a board are not shown again with the other images
const boarded = (r) => new Set([...boardsOf(r).values()].flatMap((b) => [...b.base, ...b.list.flatMap((v) => v.images)]).map((x) => x.i));

function boardHtml(r, b, done, chosen) {
  const { q } = b, h = handinOf(r), rec = new Set(q.recommended || []), type = q.kind === 'multi' ? 'checkbox' : 'radio';
  const sel = new Set(chosen != null ? [].concat(chosen) : done ? [] : [...rec]);
  const pic = (images, name, id) => {
    const x = images[0];
    if (!x) return `<button type="button" class="vb-img none" data-cmp="${esc(q.id)}" data-o="${esc(id)}" aria-label="Open ${esc(name)}"><span>${ico('file')}</span></button>`;
    return `<button type="button" class="vb-img" data-cmp="${esc(q.id)}" data-o="${esc(id)}" aria-label="Open ${esc(name)} large">${h ? `<img src="${esc(visualSrc(r, h, x.file, x.path))}" alt="" loading="lazy" onerror="this.parentElement.classList.add('broken')"><span class="vis-broken">${ico('image')}Image not found</span>` : ''}${images.length > 1 ? `<span class="vb-more">${images.length} images</span>` : ''}<span class="vb-zoom" aria-hidden="true">${ico('maximize')}</span></button>`;
  };
  const card = (v) => `<article class="vb-c" data-v="${esc(v.o.id)}">
      ${pic(v.images, v.o.label, v.o.id)}
      <label class="vb-l"><input type="${type}" name="q-${esc(q.id)}" value="${esc(v.o.id)}" data-q="${esc(q.id)}" ${sel.has(v.o.id) ? 'checked' : ''} ${done ? 'disabled' : ''}>
        <span class="vb-t"><b><i>${esc(v.n)}</i>${esc(v.name)}</b>${v.o.detail ? `<small>${esc(v.o.detail)}</small>` : ''}</span><span class="vb-pick"></span></label>
      <p class="vb-note" hidden></p>
      ${done && !v.file ? '' : `<div class="vb-a">${rec.has(v.o.id) ? '<span class="rec-tag">Recommended</span>' : ''}<span></span>${v.file ? `<button type="button" class="btn sm quiet" data-vf="${esc(q.id)}" data-o="${esc(v.o.id)}">${ico('external')}Open ${esc(typeName(v.file))}</button>` : ''}${done ? '' : `<button type="button" class="btn sm quiet" data-cmp="${esc(q.id)}" data-o="${esc(v.o.id)}" data-note="1">${ico('message')}<span class="l">Note</span></button>`}</div>`}
    </article>`;
  const today = b.base.length ? `<article class="vb-c now">${pic(b.base, 'the current one', 'base')}<div class="vb-l"><span class="vb-t"><b>Today</b><small>${esc(b.base[0].caption && !/^current$/i.test(b.base[0].caption) ? b.base[0].caption : 'What it looks like now')}</small></span></div></article>` : '';
  return `<section class="q vb" data-vq="${esc(q.id)}">
    <div class="vb-top"><div class="qt">${esc(q.text)}</div><button type="button" class="btn sm" data-cmp="${esc(q.id)}">${ico('grid')}Compare</button></div>
    ${q.rationale ? `<div class="rationale">${esc(q.rationale)}</div>` : ''}
    <div class="vb-grid">${b.list.map(card).join('')}${today}</div></section>`;
}
// Picked, only suggested, or neither: on the cards and in their words. Called after every change instead of drawing again.
const isTouched = (r, qid) => r.status !== 'pending' || !!draftOf(r).touched?.[qid];
function syncBoards(el, r) {
  const notes = draftOf(r).notes || {};
  $$('.vb', el).forEach((box) => $$('.vb-c[data-v]', box).forEach((c) => {
    const inp = $('input', c), on = inp.checked, mine = on && isTouched(r, box.dataset.vq), note = notes[`v:${box.dataset.vq}:${c.dataset.v}`];
    c.classList.toggle('on', mine); c.classList.toggle('sug', on && !mine);
    const html = mine ? `${ico('check')}Picked` : inp.disabled ? '' : 'Pick', w = $('.vb-pick', c);
    if (w._h !== html) w.innerHTML = w._h = html;
    const p = $('.vb-note', c); p.hidden = !note; p.textContent = note?.text || '';
  }));
}

// ---- the compare view
function openCompare(r, qid, start, { note = false } = {}) {
  const b = boardsOf(r).get(qid), h = handinOf(r), detail = $('#review-detail');
  if (!b || !h) return;
  const all = [...b.list.map((v) => ({ id: v.o.id, n: v.n, name: v.name, detail: v.o.detail || '', label: v.o.label, images: v.images, file: v.file })), ...(b.base.length ? [{ id: 'base', n: '', name: 'Today', detail: 'What it looks like now', label: 'Today', images: b.base }] : [])];
  const input = (v) => (v.id === 'base' ? null : $(`.vb[data-vq="${CSS.escape(qid)}"] input[value="${CSS.escape(v.id)}"]`, detail));
  const mine = (v) => !!input(v)?.checked && isTouched(r, qid), open = r.status === 'pending';
  let at = Math.max(0, all.findIndex((v) => v.id === (start || b.list.find((x) => input({ id: x.o.id })?.checked)?.o.id)));
  let two = false, other = 0, state = 0, real = false, place = [0, 0];
  $('dialog.fileview')?.close();
  const d = document.createElement('dialog');
  d.className = 'modal fileview vcmp';
  d.setAttribute('aria-label', b.q.text);
  d.innerHTML = `<aside class="vc-side"><h2>${esc(b.q.text)}</h2><div class="vc-list"></div><div class="vc-act"></div></aside>
    <div class="vc-main"><div class="vc-head"><div class="vc-states"></div><div class="vc-tools"></div></div><div class="vc-panes" tabindex="-1" autofocus></div></div>`;
  const capOf = (x, i) => (x.kind === 'option' ? capRest(x) : x.caption && !/^current$/i.test(x.caption) ? x.caption : '') || `Image ${i + 1}`;
  // the same state of the next version: by its caption ("Empty", "390 px"), else by its place
  const imageOf = (v) => { const ref = all[at].images[state], want = ref && v !== all[at] ? normCap(capOf(ref, state)) : ''; return v.images.find((x, i) => want && normCap(capOf(x, i)) === want) || v.images[Math.min(state, v.images.length - 1)]; };
  function drawList() {
    $('.vc-list', d).innerHTML = all.map((v, i) => `<button type="button" data-at="${i}"${i === at ? ' aria-current="true"' : ''}><i>${esc(v.n) || ico('clock')}</i><span><b>${esc(v.name)}</b><small>${esc(v.detail)}</small>${(b.q.recommended || []).includes(v.id) ? '<em>Recommended</em>' : ''}</span>${mine(v) ? `<span class="vc-ok" title="Picked">${ico('check')}</span>` : ''}</button>`).join('');
    const v = all[at], inp = input(v), act = $('.vc-act', d);
    if (!open || v.id === 'base') { delete act.dataset.v; act.innerHTML = v.id === 'base' || !inp?.checked ? '' : `<p class="vc-was">${ico('check')}You picked this one</p>`; return; }
    if (act.dataset.v !== v.id) { // the note keeps its focus while the list is drawn again
      act.dataset.v = v.id;
      act.innerHTML = `<label>Note on ${esc(v.n)}<textarea rows="3" placeholder="What would you change about this one?">${esc(draftOf(r).notes?.[`v:${qid}:${v.id}`]?.text || '')}</textarea></label><button type="button" class="btn" data-vc="pick"></button>`;
      $('textarea', act).oninput = (ev) => { setNote(r, `v:${qid}:${v.id}`, v.label, ev.target.value); syncBoards(detail, r); paintDecision(detail, r); };
    }
    const p = $('[data-vc="pick"]', act), on = mine(v); p.classList.toggle('primary', !on); p.classList.toggle('on', on); p.setAttribute('aria-pressed', on);
    p.innerHTML = on ? `${ico('check')}Picked` : `Pick ${esc(v.n)}`;
  }
  function drawMain() {
    const v = all[at], w = two ? all[other] : null, panes = $('.vc-panes', d);
    $('.vc-states', d).innerHTML = v.images.length > 1 ? v.images.map((x, i) => `<button type="button" data-st="${i}"${i === state ? ' aria-current="true"' : ''}>${esc(capOf(x, i))}</button>`).join('') : `<span>${esc(v.images[0] ? capOf(v.images[0], 0).replace(/^Image 1$/, '') : '')}</span>`;
    $('.vc-tools', d).innerHTML = `${v.file ? `<button type="button" class="btn sm quiet" data-vc="file">${ico('external')}Open ${esc(typeName(v.file))}</button>` : ''}
      <button type="button" class="btn sm quiet" data-vc="real" aria-pressed="${real}" title="Fit to the window, or the real size (click the image)">${ico(real ? 'minus' : 'plus')}${real ? 'Fit' : 'Real size'}</button>
      <button type="button" class="btn sm quiet" data-vc="two" aria-pressed="${two}">${ico('panelright')}${two ? 'One at a time' : 'Side by side'}</button>
      <button type="button" class="btn icon quiet" data-vc="close" title="Close (Esc)" aria-label="Close">${ico('x')}</button>`;
    const pane = (x, second) => { const im = imageOf(x); return `<section class="vc-pane">${two ? `<header>${second ? `<span class="vc-pickers" role="group" aria-label="Second version">${all.map((y, i) => `<button type="button" data-oth="${i}"${i === other ? ' aria-current="true"' : ''}${i === at ? ' disabled' : ''} title="${esc(y.name)}">${esc(y.n) || 'Today'}</button>`).join('')}</span>` : `<i>${esc(x.n)}</i>`}<b>${esc(x.name)}</b></header>` : ''}<div class="vc-pic">${im ? `<img src="${esc(visualSrc(r, h, im.file, im.path))}" alt="${esc(x.label)}">` : `<p>${x.file ? `No picture. Open the ${esc(typeName(x.file))} to see it.` : 'No picture of this one.'}</p>`}</div></section>`; };
    panes.classList.toggle('two', two); panes.classList.toggle('real', real);
    panes.innerHTML = pane(v) + (w ? pane(w, true) : '');
    const pics = $$('.vc-pic', panes), put = (p) => { p.scrollTop = place[0]; p.scrollLeft = place[1]; };
    pics.forEach((p) => {
      put(p); const im = $('img', p); if (im && !im.complete) im.onload = () => put(p);
      p.onscroll = () => { if (im && !im.complete) return; place = [p.scrollTop, p.scrollLeft]; pics.forEach((o) => { if (o !== p && Math.abs(o.scrollTop - p.scrollTop) + Math.abs(o.scrollLeft - p.scrollLeft) > 1) put(o); }); }; // the two move together
    });
  }
  const go = (i) => { const n = all.length; i = (i + n) % n; if (two && i === other) other = at; const cap = all[at].images[state]; const to = imageOf(all[i]); at = i; state = Math.max(0, all[i].images.indexOf(to)); if (!cap) state = 0; drawList(); drawMain(); $('.vc-list [aria-current]', d)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
  const pick = () => { const v = all[at]; if (v.id === 'base' || !open) return; pickOption(detail, qid, v.id); drawList(); };
  drawList(); drawMain();
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (ev) => {
    if (ev.target === d) return d.close();
    const x = ev.target.closest('button');
    if (!x) { if (ev.target.matches('.vc-pic img')) { const q = ev.target.getBoundingClientRect(), box = ev.target.parentElement, fx = (ev.clientX - q.left) / q.width, fy = (ev.clientY - q.top) / q.height; real = !real; const nw = ev.target.naturalWidth, nh = ev.target.naturalHeight; place = real ? [fy * nh - box.clientHeight / 2, fx * nw - box.clientWidth / 2] : [0, 0]; drawMain(); } return; }
    const k = x.dataset.vc;
    if (x.dataset.at) go(Number(x.dataset.at));
    else if (x.dataset.st) { state = Number(x.dataset.st); drawMain(); }
    else if (x.dataset.oth) { other = Number(x.dataset.oth); drawMain(); }
    else if (k === 'pick') pick();
    else if (k === 'real') { real = !real; place = [0, 0]; drawMain(); $('[data-vc="real"]', d).focus(); }
    else if (k === 'two') { two = !two; if (other === at) other = all.at(-1).id === 'base' && at !== all.length - 1 ? all.length - 1 : (at + 1) % all.length; drawMain(); $('[data-vc="two"]', d).focus(); }
    else if (k === 'file') openMain(all[at].file);
    else if (k === 'close') d.close();
  });
  d.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.matches('textarea')) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (step && !(real && ev.target.closest('.vc-pic'))) { ev.preventDefault(); go(at + step); }
    const i = /^[1-9]$/.test(ev.key) ? all.findIndex((v) => v.n === ev.key) : -1; if (i >= 0) go(i);
  });
  d.showModal();
  if (note) $('.vc-act textarea', d)?.focus();
}

$('#review-detail').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-cmp], [data-vf]'), r = S.reviews.find((x) => x.id === S.sel.review);
  if (!b || !r) return;
  if (b.dataset.vf) { const f = boardsOf(r).get(b.dataset.vf)?.list.find((v) => v.o.id === b.dataset.o)?.file; if (f) openMain(f); return; }
  const v = b.classList.contains('none') && boardsOf(r).get(b.dataset.cmp)?.list.find((x) => x.o.id === b.dataset.o);
  if (v?.file) return openMain(v.file); // a version that is only a file: the file is what there is to see
  openCompare(r, b.dataset.cmp, b.dataset.o, { note: !!b.dataset.note });
});
