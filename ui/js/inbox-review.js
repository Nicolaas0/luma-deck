// ---- restart: a hand-in that changed Luma itself says what it needs (page, server or app) ------------------------
// The level is asked for by the agent in submit_for_review. In a browser tab there is no app to relaunch,
// so "app" falls back to the server.
const restartLevel = (r) => (r.restart === 'app' && !window.lumaShell?.restartApp ? 'server' : r.restart);
const RESTART_COPY = {
  page: { say: 'Only the page changed. Reload to see it.', btn: 'Reload page' },
  server: { say: 'Server code changed. A restart picks it up; running sessions stop and can be resumed.', btn: 'Restart server' },
  app: { say: 'The window code changed. Restarting closes and reopens Luma; running sessions stop and can be resumed.', btn: 'Restart app' },
};
function restartBannerHtml(r) {
  if (r.type !== 'review' || !r.restart || !RESTART_COPY[r.restart]) return '';
  if (['rejected', 'cancelled', 'changes_requested'].includes(r.status) || ['changes_requested', 'rejected'].includes(r.outcome?.decision)) return ''; // the work is not final
  const c = RESTART_COPY[restartLevel(r)];
  return `<div class="banner info restart">${ico('restart')}<div><b>Needs a restart</b><div class="fb">${esc(c.say)}${r.status === 'pending' && restartLevel(r) !== 'page' ? ' Approve first: a restart pauses this session.' : ''}</div></div><button type="button" class="btn" id="rv-restart">${ico('restart')}${esc(c.btn)}</button></div>`;
}
async function restartDeck(r, btn) {
  const level = restartLevel(r);
  if (level === 'page') return location.reload();
  const others = S.sessions.filter((s) => LIVE.includes(s.status) && s.id !== r.sessionId).length;
  const a = await modal({
    title: level === 'app' ? 'Restart Luma?' : 'Restart the server?',
    body: others ? `${others} other session${others === 1 ? ' is' : 's are'} running and will stop. You can resume ${others === 1 ? 'it' : 'them'} afterwards.` : 'No other session is running.',
    icon: 'restart', tone: 'warn',
    actions: [{ id: 'cancel', label: 'Cancel', focus: true }, { id: 'ok', label: RESTART_COPY[level].btn, kind: 'primary', icon: 'restart' }],
  });
  if (a !== 'ok') return;
  busy(btn, true);
  try {
    if (level === 'app') { toast('Restarting Luma…'); window.lumaShell.restartApp(); return; } // the window closes and opens again
    const { boot } = await api('POST', '/api/restart');
    toast('Restarting the server…');
    const until = Date.now() + 40000;
    for (;;) { // wait for a server with a new boot stamp, then load the page again
      await new Promise((ok) => setTimeout(ok, 500));
      const now = await fetch('/api/state').then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (now && now.boot !== boot) break;
      if (Date.now() > until) throw new Error('The server did not come back within 40 seconds. See data/server.log.');
    }
    location.reload();
  } catch (e) { toast(e.message, true); busy(btn, false); }
}

// ---- design 3 "Papan status" (20 Dec 2026, design/review-inbox-revisi-2026-12-20) --------------------------------------
// One column, no rail: a line of status chips, the answer, numbered points, the bad news in an amber band, the images,
// the decision, then How it was checked / Changes as dotted leader lines. The buttons sit in a bar at the bottom.

// Bad-news groups: "Risiko:" / "Risks:" (and "Gagal:") hold risks, "Belum:" / "Not done:" hold work left.
const RISK_WORD = /(risk|risiko|issue|masalah|kendala|caveat|problem|blocked|bad news|gagal|fail|error)/i;
const TODO_WORD = /^(not done|not checked|belum|yang belum|todo|left|open)\b/i;
const badKind = (label) => { const t = String(label || '').replace(/[*:]/g, '').trim(); return RISK_WORD.test(t) ? 'risk' : TODO_WORD.test(t) ? 'todo' : null; };
// Counted from the text, for the inbox row: bullets under a bad-news label, or the one line of prose under it.
function badCounts(src) {
  const n = { risk: 0, todo: 0 };
  let kind = null, items = 0;
  for (const raw of String(src || '').replace(/\r/g, '').split('\n')) {
    const l = raw.trim();
    if (!l || /^```/.test(l)) continue;
    if (/^([-*+]|\d+[.)])\s+/.test(l)) { if (kind) { n[kind]++; items++; } continue; }
    const m = l.replace(/\*\*/g, '').match(LABEL_RX);
    if (m && isLabel(m[1])) { kind = badKind(m[1]); items = 0; if (kind && m[2]) { n[kind]++; items++; } continue; }
    if (kind && !items) n[kind]++;
    kind = null;
  }
  return n;
}
// "42 passed, 0 failed, 1 skipped" in the verification text, summed the way markUp colours them
function checkCounts(src) {
  const c = { pass: 0, fail: 0, skip: 0 };
  for (const m of String(src || '').matchAll(COUNT_RX)) {
    const w = m[3].toLowerCase(), n = Number(m[1]);
    if (/^(pass|ok|green|lulus|berhasil)/.test(w)) c.pass += n; else if (/^(skip|warn|dilewati)/.test(w)) c.skip += n; else c.fail += n;
  }
  return c;
}
const GOOD_RX = /^(saranku|saran|rekomendasiku|rekomendasi|pilihanku|recommend|i recommend|recommended|my pick)\b/i;
const BAD_RX = /(gagal|fail|salah|palsu|rusak|broken|bug|hilang|missing|wrong|tidak bisa|tidak jalan|can't|cannot|crash|bocor|leak)/i;
const LEVEL_RX = /^\s*\[(tinggi|sedang|rendah|high|medium|low)\]\s*/i;
const LEVEL_TONE = { tinggi: 'lv-hi', high: 'lv-hi', sedang: 'lv-md', medium: 'lv-md', rendah: 'lv-lo', low: 'lv-lo' };
const firstNode = (el) => [...el.childNodes].find((x) => x.nodeType !== 3 || x.textContent.trim());
// Shapes the rendered summary in place: bold phrases get a tone, a point opening with one reads as headline + detail,
// and every bad-news group leaves the text for one amber band right under it. Returns what the band holds.
function shapeSummary(box, pending = true) {
  const md = box && $('.md.readable', box);
  if (!md) return { risk: 0, todo: 0 };
  $$('b', md).forEach((b) => { const t = b.textContent.trim(); if (GOOD_RX.test(t)) b.classList.add('tone-good'); else if (BAD_RX.test(t)) b.classList.add('tone-bad'); });
  $$(':scope > ul > li, :scope > ol > li', md).forEach((li) => {
    const b = firstNode(li);
    if (b?.tagName !== 'B') return;
    b.classList.add('pt-h');
    li.classList.add('has-h');
    const after = b.nextSibling; // "**X**: detail" / "**X**, detail": the detail starts on its own line, without the joint
    if (after?.nodeType === 3) after.textContent = after.textContent.replace(/^\s*[,:;.–—-]?\s*/, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase());
    if (b.classList.contains('tone-good')) li.classList.add('pt-good');
    if (b.classList.contains('tone-bad')) li.classList.add('pt-bad');
  });
  const groups = [];
  for (const h of [...md.children]) {
    if (!h.isConnected || !h.matches('h4.tone-warn, h4.tone-err')) continue;
    const g = { kind: badKind(h.textContent) || 'risk', err: h.classList.contains('tone-err'), items: [] };
    let x = h.nextElementSibling;
    h.remove();
    while (x && !x.matches('h1, h2, h3, h4, hr')) {
      const nx = x.nextElementSibling;
      if (x.matches('ul, ol')) g.items.push(...x.children); else g.items.push(x);
      x.remove(); x = nx;
    }
    groups.push(g);
  }
  const risks = groups.filter((g) => g.kind === 'risk').flatMap((g) => g.items.map((el) => ({ el, err: g.err })));
  const todos = groups.filter((g) => g.kind === 'todo').flatMap((g) => g.items.map((el) => ({ el, err: g.err })));
  if (!risks.length && !todos.length) return { risk: 0, todo: 0 };
  const row = ({ el, err }, i, todo) => {
    let html = el.innerHTML.trim(), lv = '';
    const m = html.match(LEVEL_RX);
    if (m) { html = html.slice(m[0].length); lv = `<span class="rv-lv ${LEVEL_TONE[m[1].toLowerCase()]}">${esc(m[1][0].toUpperCase() + m[1].slice(1).toLowerCase())}</span>`; }
    html = html.replace(/(^|[\s(>])((?:Akibat(?:nya)?|Dampak(?:nya)?|Impact|Consequence|Effect)\s*:)/g, '$1<span class="k">$2</span>');
    const hm = html.match(/^<b\b[^>]*>([\s\S]*?)<\/b>\s*/);
    const tail = hm ? html.slice(hm[0].length).replace(/^\s*[,:;.–—-]?\s*/, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : '';
    const body = hm ? `<b class="br-h">${hm[1]}</b>${tail ? `<p>${tail}</p>` : ''}` : `<p class="br-only">${html}</p>`;
    return `<div class="rv-br${todo ? ' todo' : ''}${err ? ' err' : ''}"><span class="bn">${todo ? ico('dashcircle') : i + 1}</span><div>${body}</div>${lv}</div>`;
  };
  const s = (n) => (n === 1 ? '' : 's');
  const title = risks.length ? `${risks.length} risk${s(risks.length)}` : `${todos.length} not done`;
  box.insertAdjacentHTML('afterend', `<div class="rv-band${risks.length ? '' : ' calm'}" id="rv-band">
    <div class="rv-band-h">${ico(risks.length ? 'triangle' : 'dashcircle')}<b>${title}</b>${pending ? '<span>Read before you approve</span>' : ''}</div>
    ${risks.map((x, i) => row(x, i, false)).join('')}
    ${todos.length && risks.length ? '<div class="rv-band-sub">Not done</div>' : ''}${todos.map((x, i) => row(x, i, true)).join('')}</div>`);
  return { risk: risks.length, todo: todos.length };
}
// The chips above the answer: what there is to look at and what is wrong, each jumps to its part.
const RV_BAD = new Map(); // review id -> { risk, todo } from the shaped summary
function renderChips(r) {
  const el = $('#review-detail'), box = $('#rv-chips', el);
  if (!box) return;
  const h = S.handins[r.id], ready = h && h !== 'loading' && !h.error, bad = RV_BAD.get(r.id) || { risk: 0, todo: 0 };
  const s = (n) => (n === 1 ? '' : 's');
  const chip = (tone, icon, text, go) => `<button type="button" class="rv-chip ${tone}" data-go="${go}">${ico(icon)}<span>${text}</span></button>`;
  const out = [];
  if (ready) {
    const items = visualsOf(r, h), opts = new Set(items.filter((x) => x.kind === 'option').map((x) => `${x.link.q.id}:${x.link.o.id}`)).size;
    if (opts) out.push(chip('ok', 'image', `${opts} option${s(opts)} to pick`, 'vis'));
    else if (items.length) out.push(chip('', 'image', `${items.length} image${s(items.length)}`, 'vis'));
  }
  if (bad.risk) out.push(chip('warn', 'triangle', `${bad.risk} risk${s(bad.risk)}`, 'band'));
  if (bad.todo) out.push(chip('mute', 'dashcircle', `${bad.todo} not done`, 'band'));
  if (r.type === 'review') {
    const c = checkCounts(r.verification);
    if (c.fail) out.push(chip('err', 'x', `${c.fail} failed`, 'ver'));
    else if (c.pass) out.push(chip('ok', 'check', `${c.pass} passed`, 'ver'));
    else if (r.verification) out.push(chip('', 'check', 'Checked', 'ver'));
    const text = ready ? h.files.filter((f) => f.kind === 'text' && !f.backupOnly) : [];
    if (text.length) out.push(chip('', 'code', `${text.length} file${s(text.length)} <span class="plus">+${text.reduce((a, f) => a + (f.added || 0), 0)}</span> <span class="minus">−${text.reduce((a, f) => a + (f.removed || 0), 0)}</span>`, 'chg'));
    else if (r.changes?.length) out.push(chip('', 'code', `${r.changes.length} file${s(r.changes.length)}`, 'chg'));
  }
  box.innerHTML = out.join('');
  box.hidden = !out.length;
  $$('[data-go]', box).forEach((b) => b.onclick = () => {
    const go = b.dataset.go;
    if (go === 'ver') { const d = $('.ver-fold', el); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); } return; }
    if (go === 'chg') { if (!S.handinChg.has(r.id)) $('[data-chgfold]', el)?.click(); $('#hi-changes', el)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    $({ vis: '#hi-visuals', band: '#rv-band', dec: '#rv-dec' }[go], el)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}
// "2 / 2 answered", under the decision and in the bar
function syncAnswered(el, r) {
  const qs = r.questions || [];
  if (!qs.length || r.status !== 'pending') return;
  const n = Object.keys(collectAnswers(el, qs)).length;
  $$('.rv-ans', el).forEach((x) => { x.innerHTML = `<b>${n} / ${qs.length}</b> answered`; x.classList.toggle('all', n === qs.length); });
}

// The summary shows its answer line and SUM_POINTS points; the rest waits behind "Read all". The bad news is in the band already.
const SUM_POINTS = 3;
function foldSummary(el, r) {
  const md = $('.sum .md.readable', el);
  if (!md) return;
  const kids = [...md.children];
  const bad = (c) => c?.matches('h4.tone-warn, h4.tone-err');
  let budget = SUM_POINTS, hidden = 0;
  const hide = (c) => { c.classList.add('rv-hid'); hidden++; };
  kids.forEach((c, k) => {
    if (c.classList.contains('lead') || bad(c) || bad(kids[k - 1])) return;
    if (c.tagName === 'H4' || c.tagName === 'HR') { if (budget <= 0) c.classList.add('rv-hid'); return; }
    if (c.matches('ul, ol')) {
      const li = [...c.children];
      li.forEach((x) => (budget > 0 ? budget-- : hide(x)));
      if (li.every((x) => x.classList.contains('rv-hid'))) c.classList.add('rv-hid');
      return;
    }
    budget > 0 ? budget-- : hide(c);
  });
  if (!hidden) return;
  const box = md.closest('.sum');
  const draw = () => {
    const open = S.sumOpen.has(r.id);
    box.classList.toggle('open', open);
    b.setAttribute('aria-expanded', open);
    $('span', b).textContent = open ? 'Show less' : `Read all · ${hidden} more`;
  };
  box.insertAdjacentHTML('beforeend', `<button type="button" class="sum-more">${ico('chevron')}<span></span></button>`);
  const b = $('.sum-more', box);
  b.onclick = () => { S.sumOpen.has(r.id) ? S.sumOpen.delete(r.id) : S.sumOpen.add(r.id); draw(); };
  draw();
}

const DECISION_TONE = { approved: 'ok', allowed: 'ok', answered: 'ok', changes_requested: 'warn', rejected: 'err', denied: 'err', cancelled: 'err' };
function renderReviewDetail() {
  const el = $('#review-detail');
  if (S.view === 'inbox') syncHash();
  const r = S.reviews.find((x) => x.id === S.sel.review);
  if (!r) {
    el.innerHTML = `<div class="detail-fill"><div class="empty">${ico('inbox')}<div class="t-title">Nothing selected</div><p>Pick an item on the left. Your decision goes straight back into the session.</p></div></div>`;
    return;
  }
  const s = S.sessions.find((x) => x.id === r.sessionId);
  const done = r.status !== 'pending';
  const outcome = r.outcome || {};
  const key = el.dataset.key; el.dataset.key = r.id;
  let decided = '';
  if (done) {
    const d = outcome.decision || r.status;
    const tone = DECISION_TONE[d] || 'info';
    const next = outcome.continuedIn && S.sessions.find((x) => x.id === outcome.continuedIn);
    decided = `<div class="banner ${tone}">${ico(tone === 'ok' ? 'checkcircle' : tone === 'err' ? 'x' : 'alert')}<div><b>${esc(d.replace('_', ' '))}</b> · ${ago(r.resolvedAt || r.createdAt)}${next ? ` · continued in <a href="#" data-goto="${next.id}">S-${next.code}</a>` : ''}${outcome.feedback ? `<div class="fb">${esc(outcome.feedback)}</div>` : ''}</div></div>`;
  }

  const rcwd = S.sessions.find((x) => x.id === r.sessionId)?.cwd || '';
  const hd = r.type === 'review' ? (loadHandin(r), S.handins[r.id]) : null;
  const thumbs = (q) => (hd ? optionThumbs(r, hd, q) : new Map());
  const qs = r.questions?.length ? `<section class="rv-sec rv-dec" id="rv-dec"><div class="box-head"><h3>${r.type === 'review' ? 'Your decision' : 'Questions'}</h3>${done ? '' : '<span class="box-sub rv-ans"></span>'}</div><div id="qs">${r.questions.map((q) => questionHtml(q, done, outcome.answers?.[q.id], thumbs(q))).join('')}</div></section>` : '';
  let main = '';
  if (r.type === 'review') {
    main += `<div class="rv-chips" id="rv-chips" hidden></div><div class="sum">${readable(r.summary, rcwd)}</div>`;
    main += `<div id="hi-visuals">${hd && hd !== 'loading' && !hd.error ? visualsHtml(r, hd) : ''}</div>${qs}`;
    if (r.verification) {
      const c = checkCounts(r.verification);
      const plain = r.verification.replace(/[`*_#>|]/g, '').replace(/\s+/g, ' ').trim();
      const meta = c.pass || c.fail || c.skip
        ? [c.pass ? `<span class="ok">${c.pass} passed</span>` : '', c.fail ? `<span class="err">${c.fail} failed</span>` : '', c.skip ? `<span>${c.skip} skipped</span>` : ''].join('')
        : `<span class="ld-snip">${esc(plain.length > 70 ? `${plain.slice(0, 70).trim()}…` : plain)}</span>`;
      main += `<details class="rv-fold ver-fold"><summary class="fold-btn">${ico('chevron')}<h3>How it was checked</h3><span class="ld-dots" aria-hidden="true"></span><span class="ld-meta">${meta}</span></summary>${readable(r.verification, rcwd, { lead: false })}</details>`;
    }
    main += `<div id="hi-changes">${changesHtml(r, hd)}</div>`;
  } else if (r.type === 'question') {
    main += `<div class="rv-chips" id="rv-chips" hidden></div><div class="sum">${readable(r.summary, rcwd)}</div>${qs}`;
  } else if (r.type === 'permission') {
    main += `<div class="box"><div class="c2">${esc(r.summary)}</div><div class="kv">${esc(JSON.stringify(r.input, null, 2))}</div></div>`;
  }

  // The bar (20 Dec 2026): the feedback box takes the width with the decision buttons beside it, icons only (the name in
  // the tooltip); what is answered and the New session switch sit on a small line under the box.
  let bar = '';
  if (!done) {
    const ans = r.questions?.length ? '<span class="rv-ans"></span>' : '';
    const side = (meta, btns) => `${meta ? `<div class="rv-meta">${meta}</div>` : ''}<div class="rv-btns">${btns}</div>`;
    const dbtn = (d, tone, icon, name) => `<button class="btn icon${tone ? ` ${tone}` : ''}" data-d="${d}" title="${name}" aria-label="${name}">${ico(icon)}</button>`;
    if (r.type === 'review') {
      // Changes requested can go on in a new session of the same aura: ticked by itself when this one is long (16 Dec 2026).
      const nm = s ? whoName(s) : 'the same aura';
      const newBox = s ? `<label class="ses-new rv-new" title="With Request changes: a new session of ${esc(nm)} starts with a short handover (the brief, this hand-in, your feedback and answers) instead of reading this whole conversation again. This session stops."><span class="switch sm"><input type="checkbox" id="rv-new" ${isLong(s) ? 'checked' : ''}><span></span></span>New session${s.steps ? `<span class="rv-new-n">${stepsHtml(s)}</span>` : ''}</label>` : '';
      bar = `<textarea id="rv-feedback" rows="2" aria-label="Feedback" placeholder="Feedback. Required for Request changes."></textarea>
        ${side(ans + newBox, dbtn('rejected', 'danger', 'x', 'Reject') + dbtn('changes_requested', '', 'undo', 'Request changes') + dbtn('approved', 'primary', 'check', 'Approve'))}`;
    } else if (r.type === 'question') {
      bar = `<textarea id="rv-feedback" rows="2" aria-label="Extra guidance" placeholder="Extra guidance (optional): anything the options do not cover."></textarea>
        ${side(ans, dbtn('answered', 'primary', 'send', 'Send answer'))}`;
    } else {
      bar = `<textarea id="rv-feedback" rows="2" aria-label="Note" placeholder="Note (optional), shown to the agent if you deny."></textarea>
        ${side('', dbtn('denied', 'danger', 'x', 'Deny') + dbtn('allowed', 'primary', 'check', 'Allow'))}`;
    }
  }
  el.innerHTML = `<div class="rv-body">
    <div class="scroll"><div class="rv-col${key !== r.id ? ' enter' : ''}">
      <div class="dhead">
        <div><h2 class="t-head">${esc(r.title)}</h2>
          <div class="who">${typePill(r.type)}<span>from</span>${r.nakamaName ? avatar(r.nakamaName, whoColor(r), 'sm', whoIcon(r)) : ''}<b>${esc(whoName(r))}</b>${whoClass(r) ? `<span>${esc(whoClass(r))}</span>` : ''}<span>·</span><a href="#" id="rv-session">${esc(r.sessionTitle)}</a><span>·</span><span>${ago(r.createdAt)}</span>${s ? statusPill(s.status) : ''}</div></div>
      </div>
      ${decided}${restartBannerHtml(r)}${main}
    </div></div>
    ${bar ? `<div class="rv-bar">${bar}</div>` : ''}
  </div>`;
  $('#rv-session').onclick = (ev) => { ev.preventDefault(); selectSession(r.sessionId); };
  $$('[data-goto]', el).forEach((a) => a.onclick = (ev) => { ev.preventDefault(); selectSession(a.dataset.goto); });
  RV_BAD.set(r.id, shapeSummary($('.sum', el), !done));
  foldSummary(el, r);
  renderChips(r);
  syncAnswered(el, r);
  el.onchange = (ev) => { if (ev.target.matches('input[data-q]')) { syncPicks(el); syncAnswered(el, r); } };
  el.oninput = (ev) => { if (ev.target.matches('textarea[data-q]')) syncAnswered(el, r); };
  if (r.type === 'review') wireHandin(r);
  const rb = $('#rv-restart', el); if (rb) rb.onclick = () => restartDeck(r, rb);
  $$('[data-d]', el).forEach((b) => b.onclick = async () => {
    const decision = b.dataset.d;
    const feedbackText = $('#rv-feedback').value.trim();
    const answers = collectAnswers(el, r.questions);
    const missing = (r.questions || []).filter((q) => answers[q.id] === undefined);
    if (decision === 'changes_requested' && !feedbackText) { toast('Say what should change.', true); $('#rv-feedback').focus(); return; }
    if (decision === 'answered' && missing.length && !feedbackText) return toast(`Answer every question or add guidance: ${missing.map((q) => q.id).join(', ')}`, true);
    $$('[data-d]', el).forEach((x) => x.disabled = true); busy(b, true);
    const newSession = decision === 'changes_requested' && !!$('#rv-new', el)?.checked;
    try {
      const res = await api('POST', `/api/reviews/${r.id}/decide`, { decision, feedback: feedbackText, answers, ...(newSession ? { newSession: true } : {}) });
      // The server's review event usually lands before this reply; only fade a row that is still pending here.
      if (S.reviews.find((x) => x.id === r.id)?.status === 'pending') S.leaving.add(r.id);
      if (S.inboxFilter === 'pending') S.sel.review = pendingReviews().find((x) => x.id !== r.id)?.id || null;
      renderReviewList(); renderReviewDetail();
      toast(`Sent: ${decision.replace('_', ' ')}${res?.code ? `, going on in S-${res.code}` : ''}`);
    } catch (e) { toast(e.message, true); $$('[data-d]', el).forEach((x) => x.disabled = false); busy(b, false); }
  });
}

