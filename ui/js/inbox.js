// ---- inbox ---------------------------------------------------------------------------------------------
// One list (26 Dec 2026, design/review-inbox-2026-12-26/baca, "Satu halaman"): what waits for you on top, the decided ones
// under it by day. The item itself is one page to read beside it (inbox-review.js).
const INBOX_CAP = 20;
S.inboxQ = '';
const RV_WORD = { approved: 'Approved', changes_requested: 'Changes', rejected: 'Rejected', answered: 'Answered', allowed: 'Allowed', denied: 'Denied', cancelled: 'Cancelled' };
// What an item is at now, for its row and for the head of its page: a tone, an icon and a word
function reviewState(r) {
  if (r.status === 'pending') return { tone: 'warn', icon: r.type === 'review' ? 'clock' : TYPE_ICON[r.type], word: { question: 'Question', permission: 'Permission' }[r.type] || '' };
  const d = r.outcome?.decision || r.status, tone = DECISION_TONE[d] || 'ok';
  return { tone, icon: { ok: 'checkcircle', warn: 'undo', err: 'x' }[tone], word: RV_WORD[d] || 'Decided' };
}
// A decided item comes light with the page (server/store.js leanReview): its text, images and files are read when it is opened.
// Filled in place, so whoever holds the item has it whole.
function reviewFill(full) {
  const r = S.reviews.find((x) => x.id === full.id);
  if (!r?.cold) return; // whole already, by an event
  Object.assign(r, full); delete r.cold; delete r.outline;
}
const reviewWarm = async (r) => reviewFill(await api('GET', `/api/reviews/${r.id}`));
// Nothing open (or it is gone): the first one that waits. When nothing waits the page says so.
function inboxFirst() {
  if (S.reviews.some((r) => r.id === S.sel.review)) return false;
  S.sel.review = onPhone() ? null : pendingReviews()[0]?.id || null; // a phone shows the list first (ui/js/mobile.js)
  return true;
}
function inboxRowHtml(r) {
  const st = reviewState(r), name = whoName(r) || 'Session', risk = r.type === 'permission' ? 0 : badCounts(r.outline ?? r.summary).risk, on = S.sel.review === r.id;
  return `<button type="button" class="ib-r ${fresh('r:' + r.id)}${S.leaving.has(r.id) ? ' leaving' : ''}" data-id="${r.id}"${on ? ' aria-current="true"' : ''} title="${esc(`${name} · ${r.sessionTitle || ''}`)}">
    ${avatar(name, whoColor(r), 'sm', whoIcon(r))}<b>${esc(r.title)}</b>
    <small><span class="ib-s ${st.tone}">${ico(st.icon)}</span><i>${st.word ? st.word + ' ' : ''}${ago(r.createdAt)}</i>${risk ? `<i>${risk} risk${risk > 1 ? 's' : ''}</i>` : ''}</small></button>`;
}
function renderReviewList() {
  if (S.view === 'inbox' && inboxFirst() && S.sel.review) renderReviewDetail();
  const list = $('#review-list'), q = S.inboxQ.trim().toLowerCase();
  const hit = (r) => !q || `${r.title} ${whoName(r)} ${r.sessionTitle}`.toLowerCase().includes(q);
  const waits = S.reviews.filter((r) => r.status === 'pending' && hit(r));
  const all = S.reviews.filter((r) => r.status !== 'pending' && hit(r)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  // Decided ones keep to the history window, plus the open one; a search looks at every day.
  const inWin = q ? all : all.filter((r) => (r.createdAt || 0) >= S.histFrom.reviews || r.id === S.sel.review);
  // The first INBOX_CAP rows (and the open one); "Show all" opens the rest and the older days, for this visit
  const long = inWin.length > INBOX_CAP + 1, capped = !S.inboxAll && long;
  const rows = capped ? inWin.filter((r, i) => i < INBOX_CAP || r.id === S.sel.review) : inWin;
  const more = long ? `<button class="dg-more" type="button" id="rl-all" aria-expanded="${!capped}">${capped ? `Show all ${inWin.length}` : 'Show less'}</button>` : '';
  const older = capped ? '' : olderHtml('reviews', all.filter((r) => !inWin.includes(r)).map((r) => r.createdAt || 0));
  let html = waits.length ? `<h3 class="ib-h">Waiting for you</h3>${waits.map(inboxRowHtml).join('')}` : '', day = '';
  for (const r of rows) {
    const d = dayLabel(r.createdAt || 0);
    if (d !== day) { day = d; html += `<h3 class="ib-h">${esc(d)}</h3>`; }
    html += inboxRowHtml(r);
  }
  if (!waits.length && !rows.length) {
    html = q ? '<p class="hist-none">No item matches.</p>' : all.length ? `<p class="hist-none">Nothing decided in the last ${HIST_DAYS} days.</p>`
      : `<div class="empty">${ico('inbox')}<div class="t-title">Nothing here yet</div><p>Hand-ins, questions and permissions land here.</p></div>`;
  }
  html += more + older;
  const moved = list._sel !== S.sel.review; list._sel = S.sel.review;
  if (list._html === html) return; // sessions repaint this often: the same rows keep the focus and the hover
  list._html = html;
  const had = list.contains(document.activeElement) && document.activeElement.dataset.id;
  list.innerHTML = html;
  $$('.ib-r', list).forEach((b) => b.onclick = () => {
    if (b.dataset.id === S.sel.review) return;
    S.sel.review = b.dataset.id; renderReviewList(); renderReviewDetail();
    if (innerWidth <= 900 && !onPhone()) $('#review-detail').scrollIntoView(); // the list lies above the page there
  });
  if (had) $(`.ib-r[data-id="${CSS.escape(had)}"]`, list)?.focus({ preventScroll: true });
  if (moved) $('.ib-r[aria-current]', list)?.scrollIntoView({ block: 'nearest' }); // opened from elsewhere: its row is in sight
  const ra = $('#rl-all', list); if (ra) ra.onclick = () => { S.inboxAll = !S.inboxAll; renderReviewList(); if (!S.inboxAll) list.scrollTop = 0; };
  wireOlder(list, renderReviewList);
}
$('#inbox-q').oninput = (ev) => { S.inboxQ = ev.target.value; $('#review-list').scrollTop = 0; renderReviewList(); };
$('#inbox-q').onkeydown = (ev) => {
  if (ev.key === 'Escape' && ev.target.value) { ev.preventDefault(); ev.stopPropagation(); ev.target.value = S.inboxQ = ''; renderReviewList(); }
  else if (ev.key === 'Enter' && !ev.isComposing) $('#review-list .ib-r')?.click(); // the first match opens
};
document.addEventListener('keydown', (e) => { // "/" jumps to the search, as on Sessions
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || S.view !== 'inbox' || picker.el || setupShowing() || $('dialog[open]')) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  e.preventDefault(); $('#inbox-q').focus(); $('#inbox-q').select();
});

// thumbs: option id -> { i, src } of the hand-in image that shows it (inbox-handin.js optionThumbs)
function questionHtml(q, disabled, chosen, thumbs = new Map()) {
  const rec = new Set(q.recommended || []);
  const isOpen = q.kind === 'open' || !q.options?.length;
  let body = '';
  if (isOpen) {
    body = `<div class="openq">${ico('help')}Open question${rec.size ? '' : ' · no recommendation'}</div><textarea data-q="${esc(q.id)}" ${disabled ? 'disabled' : ''} placeholder="Your answer">${esc(chosen ?? '')}</textarea>`;
  } else {
    const type = q.kind === 'multi' ? 'checkbox' : 'radio';
    const sel = new Set(Array.isArray(chosen) ? chosen : chosen != null ? [chosen] : [...rec]);
    body = q.options.map((o) => { const th = thumbs.get(o.id); return `
      <label class="opt${th ? ' has-th' : ''}">
        <input type="${type}" name="q-${esc(q.id)}" value="${esc(o.id)}" data-q="${esc(q.id)}" ${sel.has(o.id) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
        ${th ? `<button type="button" class="opt-th" data-vis="${th.i}" aria-label="View ${esc(o.label)} large"><img src="${esc(th.src)}" alt="" loading="lazy"></button>` : ''}<span><span class="ol">${esc(o.label)}${rec.has(o.id) ? '<span class="rec-tag">Recommended</span>' : ''}</span>${o.detail ? `<div class="od">${esc(o.detail)}</div>` : ''}</span>
      </label>`; }).join('');
    if (!rec.size) body = `<div class="openq">${ico('help')}No recommendation given</div>` + body;
  }
  return `<div class="q"><div class="qt">${esc(q.text)}</div>${body}${q.rationale ? `<div class="rationale">${esc(q.rationale)}</div>` : ''}</div>`;
}
function collectAnswers(root, questions) {
  const answers = {};
  for (const q of questions || []) {
    if (q.kind === 'open' || !q.options?.length) { const t = $(`textarea[data-q="${CSS.escape(q.id)}"]`, root); if (t && t.value.trim()) answers[q.id] = t.value.trim(); continue; }
    const picked = $$(`input[data-q="${CSS.escape(q.id)}"]:checked`, root).map((i) => i.value);
    if (picked.length) answers[q.id] = q.kind === 'multi' ? picked : picked[0];
  }
  return answers;
}
