// ---- inbox ---------------------------------------------------------------------------------------------
const INBOX_CAP = 10;
function typePill(type) { return `<span class="pill ${TYPE_TONE[type] || 'ask'}">${esc(TYPE_LABEL[type] || type)}</span>`; }
function renderReviewList() {
  const list = $('#review-list');
  const all = S.reviews.filter((r) => (S.inboxFilter === 'pending' ? r.status === 'pending' : r.status !== 'pending'));
  // Pending items all show (they wait for you); resolved ones keep to the history window, plus the open one.
  const inWin = S.inboxFilter === 'pending' ? all : all.filter((r) => (r.createdAt || 0) >= S.histFrom.reviews || r.id === S.sel.review);
  // Resolved shows its first INBOX_CAP rows (and the open one); "Show all" opens the rest and the older days, for this visit
  const capped = S.inboxFilter === 'resolved' && !S.inboxAll && inWin.length > INBOX_CAP + 1;
  const rows = capped ? inWin.filter((r, i) => i < INBOX_CAP || r.id === S.sel.review) : inWin;
  const older = capped ? '' : olderHtml('reviews', all.filter((r) => !inWin.includes(r)).map((r) => r.createdAt || 0));
  const more = capped ? `<button class="dg-more" type="button" id="rl-all" aria-expanded="false">Show all ${inWin.length}</button>`
    : S.inboxFilter === 'resolved' && S.inboxAll && inWin.length > INBOX_CAP + 1 ? `<button class="dg-more" type="button" id="rl-all" aria-expanded="true">Show less</button>` : '';
  if (!all.length) {
    list.innerHTML = S.inboxFilter === 'pending'
      ? `<div class="empty">${ico('inbox')}<div class="t-title">Inbox zero</div><p>Agents post here when they hand in work, have a question or need a permission.</p></div>`
      : `<div class="empty">${ico('checkcircle')}<div class="t-title">Nothing resolved yet</div><p>Decisions you have made stay here for the record.</p></div>`;
    return;
  }
  // what waits for you, and the bad news the summary carries (inbox-review.js badCounts)
  const act = (r) => {
    const b = r.type === 'permission' ? { risk: 0, todo: 0 } : badCounts(r.summary);
    const out = [r.questions?.length ? `<span>${r.questions.length} question${r.questions.length > 1 ? 's' : ''} for you</span>` : '',
      b.risk ? `<span class="rk">${ico('triangle')}${b.risk} risk${b.risk > 1 ? 's' : ''}</span>` : '', b.todo ? `<span class="td">${b.todo} not done</span>` : ''].filter(Boolean);
    return out.length ? `<div class="act">${out.join('')}</div>` : '';
  };
  list.innerHTML = (rows.length ? '' : `<p class="hist-none">Nothing decided in the last ${HIST_DAYS} days.</p>`) + rows.map((r) => `
    <button class="row ${fresh('r:' + r.id)} ${S.sel.review === r.id ? 'sel' : ''} ${S.leaving.has(r.id) && r.status === 'pending' ? 'leaving' : ''}" data-id="${r.id}">
      <div class="head"><span class="title">${esc(r.title)}</span>${typePill(r.type)}</div>
      <div class="sub">${whoHtml(r)}<span class="sep"></span><span>${esc(r.sessionTitle)}</span><span class="sep"></span><span>${ago(r.createdAt)}</span>${r.outcome ? `<span class="sep"></span><b>${esc(r.outcome.decision.replace('_', ' '))}</b>` : ''}</div>
      ${act(r)}
    </button>`).join('') + more + older;
  $$('.row', list).forEach((c) => c.onclick = () => { S.sel.review = c.dataset.id; renderReviewList(); renderReviewDetail(); });
  const ra = $('#rl-all', list); if (ra) ra.onclick = () => { S.inboxAll = !S.inboxAll; renderReviewList(); if (!S.inboxAll) list.scrollTop = 0; };
  wireOlder(list, renderReviewList);
}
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
