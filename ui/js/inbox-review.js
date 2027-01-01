// ---- restart: a hand-in that changed Luma itself says what it needs (page, server or app) ------------------------
// The level is asked for by the agent in submit_for_review. In a browser tab there is no app to relaunch,
// so "app" falls back to the server.
const restartLevel = (r) => (r.restart === 'app' && !window.lumaShell?.restartApp ? 'server' : r.restart);
const RESTART_COPY = {
  page: { say: 'Reload to see it.', btn: 'Reload page' },
  server: { say: 'Running sessions stop, you can resume them.', btn: 'Restart server' },
  app: { say: 'Luma closes and opens again. Running sessions stop, you can resume them.', btn: 'Restart app' },
};
function restartHtml(r) {
  if (r.type !== 'review' || !r.restart || !RESTART_COPY[r.restart]) return '';
  if (['rejected', 'cancelled', 'changes_requested'].includes(r.status) || ['changes_requested', 'rejected'].includes(r.outcome?.decision)) return ''; // the work is not final
  const level = restartLevel(r), c = RESTART_COPY[level];
  // it already happened: the server, or this page, started after the hand-in. An app window does not say when it started.
  if (level !== 'app' && (level === 'server' ? S.boot : performance.timeOrigin) > r.createdAt) return '';
  return `<div class="rv-rs"><div><b>Needs a ${level === 'page' ? 'reload' : 'restart'}</b><p>${r.status === 'pending' && level !== 'page' ? 'Approve first: a restart pauses this session.' : esc(c.say)}</p></div><button type="button" class="btn sm" id="rv-restart">${ico('restart')}${esc(c.btn)}</button></div>`;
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

// ---- the page (26 Dec 2026, design/review-inbox-2026-12-26/baca, "Satu halaman") --------------------------------------
// One column to read from top to bottom: who, the title, the answer, the versions to choose from (inbox-versions.js), the files
// to read (inbox-files.js), the other images (inbox-images.js), what to know before approving, the points, the other
// questions, how it was checked, the changed files. Beside it: where the item stands and what is on the page.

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
// and every bad-news group moves up, right under the answer.
function shapeSummary(box, pending = true) {
  const md = box && $('.md.readable', box);
  if (!md) return;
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
  const first = $(':scope > .lead', md), lead = first?.nextElementSibling?.matches('p') ? first.nextElementSibling : first; // the answer, with the sentence that belongs to it
  const label = (text) => `<h4 class="rv-lab">${text}</h4>`;
  const next = lead ? lead.nextElementSibling : md.firstElementChild;
  if (lead && next && !next.matches('h1, h2, h3, h4, hr')) next.insertAdjacentHTML('beforebegin', label('Summary'));
  if (!risks.length && !todos.length) return;
  const row = ({ el, err }, todo) => {
    let html = el.innerHTML.trim(), lv = todo ? '<em>Not done</em>' : '<em>Risk</em>', tone = todo ? 'todo' : '';
    const m = html.match(LEVEL_RX);
    if (m) { html = html.slice(m[0].length); tone = LEVEL_TONE[m[1].toLowerCase()]; lv = `<em>${esc(m[1][0].toUpperCase() + m[1].slice(1).toLowerCase())}</em>`; }
    html = html.replace(/(^|[\s(>])((?:Akibat(?:nya)?|Dampak(?:nya)?|Impact|Consequence|Effect)\s*:)/g, '$1<span class="k">$2</span>');
    const hm = html.match(/^<b\b[^>]*>([\s\S]*?)<\/b>\s*/);
    const tail = hm ? html.slice(hm[0].length).replace(/^\s*[,:;.–—-]?\s*/, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : '';
    return `<li class="rv-br ${tone}${err ? ' err' : ''}"${todo ? ' data-todo="1"' : ''}>${hm ? `<b class="br-h">${hm[1]}</b>${lv}${tail ? `<p>${tail}</p>` : ''}` : `<p class="br-only">${html} ${lv}</p>`}</li>`;
  };
  const band = `<div class="rv-band" id="rv-band">${label(pending ? 'Read before you approve' : 'Risks and open ends')}<ul>${risks.map((x) => row(x, false)).join('')}${todos.map((x) => row(x, true)).join('')}</ul></div>`;
  if (lead) lead.insertAdjacentHTML('afterend', band); else md.insertAdjacentHTML('afterbegin', band);
}
function splitAnswer(el) {
  const md = $('#rv-sum .md', el), lead = $(':scope > .lead', md), more = lead?.nextElementSibling;
  if (lead) {
    $('#rv-answer', el).innerHTML = '<div class="md readable"></div>';
    $('#rv-answer .md', el).append(lead, ...(more?.matches('p') ? [more] : []));
  }
  if (!md.children.length) $('#rv-sum', el).remove();
}
// The questions: a board each for the ones with versions to look at, above the files; the others in a list further down.
function paintQuestions(el, r, answers) {
  const top = $('#rv-pick', el), qs = $('#qs', el), h = handinOf(r), done = r.status !== 'pending', boards = boardsOf(r);
  if (!qs) return;
  top.innerHTML = [...boards.values()].map((b) => boardHtml(r, b, done, answers?.[b.q.id])).join('');
  const rest = r.questions.filter((q) => !boards.has(q.id));
  qs.innerHTML = rest.map((q) => questionHtml(q, done, answers?.[q.id], h ? optionThumbs(r, h, q) : undefined)).join('');
  $('#rv-dec', el).hidden = !rest.length;
  syncBoards(el, r);
}

// ---- the decision (1 Jan 2027): every button says what it will do before it is pressed
// Approve: one sentence over the box names the picks and the notes that go along. Request changes opens the box into a small
// form: what should change, the notes written on versions and files, and for each pick whether it is built in the same go
// ("Do it now") or stays open ("Decide later"). A suggestion the owner never touched stays open unless they say so: before
// this it was sent as their answer and built.
const answerLabel = (q, a) => (q.kind === 'open' || !q.options?.length ? String(a) : [].concat(a).map((id) => q.options.find((o) => o.id === id)?.label || id).join(', '));
const heldOf = (r, q, a) => a === undefined || (draftOf(r).held?.[q.id] ?? !isTouched(r, q.id));
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
function paintDecision(el, r) {
  const bar = $('.rv-bar', el);
  if (!bar || r.status !== 'pending') return;
  const qs = r.questions || [], answers = collectAnswers(el, qs), missing = qs.filter((q) => answers[q.id] === undefined), notes = notesOf(r);
  $('.rv-toc [data-to="rv-dec"]', el)?.classList.toggle('open', missing.some((q) => !$(`.vb[data-vq="${CSS.escape(q.id)}"]`, el)));
  const ans = $('.rv-ans', bar);
  if (ans) { ans.hidden = !missing.length; ans.textContent = missing.length === 1 ? '1 question has no answer' : `${missing.length} questions have no answer`; }
  if (r.type !== 'review') return;
  const say = $('.rv-say', bar), who = esc(r.nakamaName || 'The aura'), typed = !!$('#rv-feedback', bar).value.trim(), extra = notes.length + (typed ? 1 : 0);
  const picks = qs.filter((q) => answers[q.id] !== undefined).map((q) => `<b>${esc(clip(answerLabel(q, answers[q.id]), 60))}</b>${isTouched(r, q.id) ? '' : ' (suggested)'}`);
  const on = [...(picks.length > 3 ? [`<b>${picks.length} answers</b>`] : picks), ...(extra ? [extra > 1 ? `your ${extra} notes` : 'your note'] : [])];
  say.innerHTML = on.length ? `Approve: ${who} goes on with ${on.length > 1 ? `${on.slice(0, -1).join(', ')} and ${on.at(-1)}` : on[0]}, then hands in again.` : 'Approve: this is done, nothing more is built.';
  if (!bar.classList.contains('cr')) return;
  $('.cr-notes', bar).innerHTML = notes.map((n) => `<li><span><b>${esc(n.on)}</b>${esc(n.text)}</span><button type="button" class="btn icon quiet" data-unnote="${esc(n.key)}" title="Remove this note" aria-label="Remove the note on ${esc(n.on)}">${ico('x')}</button></li>`).join('');
  const rows = qs.map((q) => {
    const a = answers[q.id], held = heldOf(r, q, a), none = a === undefined;
    const b = (v, label) => `<button type="button" data-hold="${esc(q.id)}" data-v="${v}" aria-pressed="${held === (v === 'later')}"${none ? ' disabled' : ''}>${label}</button>`;
    return `<li><span><small>${esc(q.text)}</small><b>${none ? 'No answer yet' : esc(clip(answerLabel(q, a), 120))}</b>${none || isTouched(r, q.id) ? '' : `<em>${who}'s suggestion, you did not pick it</em>`}</span><span class="cr-seg" role="group" aria-label="${esc(q.text)}">${b('now', 'Do it now')}${b('later', 'Decide later')}</span></li>`;
  }).join('');
  const box = $('.cr-picks', bar), had = document.activeElement?.dataset?.hold && box.contains(document.activeElement) ? [document.activeElement.dataset.hold, document.activeElement.dataset.v] : null;
  box.innerHTML = rows; if (had) $(`[data-hold="${CSS.escape(had[0])}"][data-v="${had[1]}"]`, box)?.focus();
  $('.cr-picks-h', bar).hidden = !rows;
}
function setAsking(el, r, on) {
  const bar = $('.rv-bar', el);
  patchDraft(r, { asking: on });
  bar.classList.toggle('cr', on); $('.cr-err', bar).textContent = '';
  paintDecision(el, r);
  const t = $('#rv-feedback', bar); t.placeholder = on ? 'For example: make the header smaller, keep the rest' : 'Feedback';
  if (on) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } else $('[data-ask]', bar)?.focus();
}

// Which round this is: the hand-ins right before it, of this session or the one it goes on from, that came back with changes
function lastRound(r) {
  const ids = new Set(); for (let s = S.sessions.find((x) => x.id === r.sessionId), n = 0; s && n < 10; n++) { ids.add(s.id); s = s.continuedFrom && S.sessions.find((x) => x.id === s.continuedFrom); }
  ids.add(r.sessionId);
  const before = S.reviews.filter((x) => x.type === 'review' && ids.has(x.sessionId) && x.id !== r.id && (x.createdAt || 0) < (r.createdAt || 0)).sort((a, b) => b.createdAt - a.createdAt);
  let n = 0; while (before[n]?.outcome?.decision === 'changes_requested') n++;
  return n ? { prev: before[0], round: n + 1 } : null;
}

// The contents beside the page: every section that is there, by its heading. Drawn again when the images and files are known.
function tocItems(el, r) {
  const out = [{ id: 'rv-answer', name: { permission: 'What it asks', question: 'Context' }[r.type] || 'Answer' }], imgs = shownImages(r).length, boards = [...boardsOf(r).values()], mains = handinOf(r) ? mainsOf(r).length : 0;
  if ($('#rv-fb', el)) out.push({ id: 'rv-fb', name: 'What you said' });
  if (boards.length) out.push({ id: 'rv-pick', name: boards.length > 1 ? 'Choices' : 'Versions', n: boards.length > 1 ? boards.length : boards[0].list.length });
  if (mains) out.push({ id: 'rv-main', name: mains > 1 ? 'Files for you' : 'File for you', n: mains > 1 ? mains : 0 });
  if (imgs) out.push({ id: 'hi-visuals', name: imgs > 1 ? 'Images' : 'Image', n: imgs });
  const bad = $$('.rv-br', el), todo = bad.filter((x) => x.dataset.todo), risk = bad.length - todo.length;
  if (risk) out.push({ id: 'rv-band', name: risk > 1 ? 'Risks' : 'Risk', n: risk, warn: true });
  if (todo.length) { if (risk) todo[0].id = 'rv-todo'; out.push({ id: risk ? 'rv-todo' : 'rv-band', name: 'Not done', n: todo.length }); }
  $$('#rv-sum .md > :is(h1, h2, h3, h4)', el).forEach((x, i) => { x.id = `rv-h${i}`; out.push({ id: x.id, name: x.textContent }); });
  const rest = (r.questions?.length || 0) - boards.length;
  if (rest) out.push({ id: 'rv-dec', name: rest > 1 ? 'Questions' : 'Question', n: rest });
  if ($('#rv-req', el)) out.push({ id: 'rv-req', name: 'Request' });
  if ($('#rv-ver', el)) out.push({ id: 'rv-ver', name: 'Checked' });
  if (filesOf(r)) out.push({ id: 'rv-files', name: 'Changed files', n: filesOf(r) });
  return out;
}
function paintParts(r) {
  const el = $('#review-detail'), files = $('#rv-files', el), toc = $('.rv-toc', el);
  if (files) { files.hidden = !filesOf(r); $('summary', files).innerHTML = filesLineHtml(r); }
  if (!toc) return;
  const items = tocItems(el, r);
  toc.hidden = items.length < 3;
  toc.innerHTML = items.map((x) => `<button type="button" data-to="${x.id}"${x.warn ? ' class="warn"' : ''}><span>${esc(x.name)}</span>${x.n ? `<i>${x.n}</i>` : ''}</button>`).join('');
  tocSpy(el);
  paintDecision(el, r);
}
// The section being read: the last one whose top has passed the upper part of the page. A click holds its own until the next scroll by hand.
function tocSpy(el) {
  const page = $('.rv-page', el), all = $$('.rv-toc [data-to]', el);
  if (!page || !all.length) return;
  const line = page.getBoundingClientRect().top + 120, end = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
  const at = all.find((b) => b.dataset.to === page._to) || (end ? all.at(-1) : all.filter((b) => ($(`#${b.dataset.to}`, el)?.getBoundingClientRect().top ?? Infinity) <= line).at(-1)) || all[0];
  all.forEach((b) => (b === at ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
}
function goSection(el, id) {
  const page = $('.rv-page', el), to = $(`#${id}`, el);
  if (!to) return;
  if (to.tagName === 'DETAILS') to.open = true;
  page._to = id; tocSpy(el);
  to.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}

// What is typed and picked on an item that still waits stays with it: another item, another view or a restart does not
// lose it. Kept in this browser only, until the decision is sent.
const RV_DRAFTS = 'ac-review-drafts';
S.rvDraft = (() => { try { return new Map(Object.entries(JSON.parse(localStorage.getItem(RV_DRAFTS)) || {})); } catch { return new Map(); } })();
function storeDrafts() {
  for (const id of S.rvDraft.keys()) if (S.reviews.find((r) => r.id === id)?.status !== 'pending') S.rvDraft.delete(id);
  try { localStorage.setItem(RV_DRAFTS, JSON.stringify(Object.fromEntries(S.rvDraft))); } catch {}
}
function keepDraft(el, r, target) {
  if (r.status !== 'pending') return;
  const d = { ...S.rvDraft.get(r.id), feedback: $('#rv-feedback', el)?.value || '', answers: {} };
  for (const q of r.questions || []) {
    const text = $(`textarea[data-q="${CSS.escape(q.id)}"]`, el);
    d.answers[q.id] = text ? text.value : $$(`input[data-q="${CSS.escape(q.id)}"]:checked`, el).map((i) => i.value);
  }
  if (target.id === 'rv-new') d.newSession = target.checked;
  if (target.dataset.q) d.touched = { ...d.touched, [target.dataset.q]: true };
  S.rvDraft.set(r.id, d);
  storeDrafts();
}

// A decided item: what you wrote with it, and what you left open
function saidHtml(r) {
  const o = r.outcome || {}, open = (r.questions || []).filter((q) => o.held?.includes(q.id));
  if (!o.feedback && !open.length) return '';
  return `<div id="rv-fb"><h3 class="rv-h">${o.decision === 'changes_requested' ? 'You asked for' : 'What you said'}</h3>${o.feedback ? `<p class="rv-ask">${esc(o.feedback)}</p>` : ''}${open.length ? `<p class="rv-open">Left open: ${esc(open.map((q) => q.text).join(' · '))}</p>` : ''}</div>`;
}
// A hand-in that came back: what you asked for last time, to hold it against
function roundHtml({ prev, round }) {
  const text = String(prev.outcome.feedback || '').trim();
  return `<details class="rv-last" id="rv-last"><summary>${ico('undo')}<b>Round ${round}</b><span>You asked for: ${esc(clip(text.replace(/\s+/g, ' '), 180))}</span>${ico('chevron')}</summary><p class="rv-ask">${esc(text)}</p><a href="#" data-round="${esc(prev.id)}">Open the hand-in before this one</a></details>`;
}
const DECISION_TONE = { approved: 'ok', allowed: 'ok', answered: 'ok', changes_requested: 'warn', rejected: 'err', denied: 'err', cancelled: 'err' };
function renderReviewDetail() {
  const el = $('#review-detail');
  if (S.view === 'inbox') syncHash();
  const r = S.reviews.find((x) => x.id === S.sel.review);
  if (!r) {
    const today = S.reviews.filter((x) => x.status !== 'pending' && new Date(x.resolvedAt || 0).toDateString() === new Date().toDateString()).length;
    el.innerHTML = `<div class="ib-none"><h2>Nothing waits for you</h2><p>${today ? `${today} decided today` : 'Hand-ins, questions and permissions land here.'}</p></div>`;
    delete el.dataset.key;
    return;
  }
  const s = S.sessions.find((x) => x.id === r.sessionId);
  const done = r.status !== 'pending';
  const outcome = r.outcome || {};
  const draft = done ? null : S.rvDraft.get(r.id);
  const key = el.dataset.key; el.dataset.key = r.id;
  const again = key === r.id, was = $('.rv-page', el), top = again && was ? was.scrollTop : 0, open = again ? $$('details[open]', el).map((d) => d.id) : [];
  const st = reviewState(r), next = outcome.continuedIn && S.sessions.find((x) => x.id === outcome.continuedIn);
  const state = `<div class="rv-state ${st.tone}">${ico(st.icon)}<b>${done ? (outcome.decision === 'changes_requested' ? 'Changes requested' : st.word) : 'Waiting for you'}</b>${done ? `<span>${ago(r.resolvedAt || r.createdAt)}</span>` : ''}</div>${next ? `<p class="rv-next">Goes on in <a href="#" data-goto="${next.id}">S-${next.code}</a></p>` : ''}`;

  const who = `<div class="rv-who">${r.nakamaName ? avatar(r.nakamaName, whoColor(r), 'sm', whoIcon(r)) : ''}<b>${esc(whoName(r))}</b><a href="#" id="rv-session" title="Open the session: ${esc(r.sessionTitle)}">${esc(r.sessionTitle)}</a><span>${ago(r.createdAt)}</span></div>
      <h2 class="rv-title">${esc(r.title)}</h2>`;
  if (r.cold) { // its text is on the way: the head at once, lines for the rest
    el.innerHTML = `<div class="scroll rv-page"><div class="rv-grid"><aside class="rv-side">${state}</aside><div class="rv-col"><div class="rv-text">${who}<div class="rv-cold bs-talk" role="status" aria-label="Loading"><p>${bk('94%', 12)}${bk('70%', 12)}</p><p>${bk('88%', 12)}${bk('96%', 12)}${bk('54%', 12)}</p></div></div></div></div></div>`;
    $('#rv-session').onclick = (ev) => { ev.preventDefault(); selectSession(r.sessionId); };
    const here = () => S.view === 'inbox' && S.sel.review === r.id;
    reviewWarm(r).then(() => { if (here()) renderReviewDetail(); }, (e) => { const box = here() && $('.rv-cold', el); if (box) box.outerHTML = `<div class="d-note">${ico('alert')}This item could not be loaded: ${esc(e.message)}</div>`; });
    return;
  }
  const rcwd = s?.cwd || '';
  const round = r.type === 'review' ? lastRound(r) : null;
  const hd = r.type === 'review' ? (loadHandin(r), S.handins[r.id]) : null;
  // The answer line goes above the images, the rest of the summary under them (splitAnswer).
  let story = r.type === 'permission' ? `<div id="rv-answer"><p class="rv-ask">${esc(r.summary)}</p></div>` : `<div class="sum" id="rv-answer"></div>${saidHtml(r)}<div id="rv-pick"></div>${r.type === 'review' ? '<div id="rv-main"></div>' : ''}<div id="hi-visuals"></div><div class="sum" id="rv-sum">${readable(r.summary, rcwd)}</div>`;
  if (r.questions?.length) story += `<div class="rv-dec" id="rv-dec"><div id="qs"></div></div>`;
  if (r.type === 'permission') story += `<div id="rv-req"><h3 class="rv-h">Request</h3><div class="kv">${esc(JSON.stringify(r.input, null, 2))}</div></div>`;
  let foot = '';
  if (r.type === 'review' && r.verification) {
    const c = checkCounts(r.verification);
    const plain = r.verification.replace(/[`*_#>|]/g, '').replace(/\s+/g, ' ').trim();
    const meta = c.pass || c.fail || c.skip
      ? [c.pass ? `<span class="ok">${c.pass} passed</span>` : '', c.fail ? `<span class="err">${c.fail} failed</span>` : '', c.skip ? `${c.skip} skipped` : ''].filter(Boolean).join(', ')
      : esc(plain.slice(0, 160));
    foot += `<details class="rv-more" id="rv-ver"><summary class="rv-line">${ico('clipboard')}<b>Checked</b><span>${meta}</span>${ico('chevron')}</summary>${readable(r.verification, rcwd, { lead: false })}</details>`;
  }
  if (r.changes?.length) foot += `<details class="rv-more" id="rv-files"><summary class="rv-line"></summary><div id="hi-changes">${changesHtml(r, hd)}</div></details>`;
  if (foot) story += `<div class="rv-foot">${foot}</div>`;

  // The bar stays at the foot of the page: the feedback box holds the decision buttons, what is answered and the New session
  // switch sit on a small line under it.
  let bar = '';
  if (!done) {
    const ans = r.questions?.length ? '<button type="button" class="rv-ans" data-missing title="Go to it" hidden></button>' : '';
    const box = (label, hint, btns, meta) => `<div class="rv-box"><textarea id="rv-feedback" rows="1" aria-label="${label}" placeholder="${hint}"></textarea><div class="rv-btns">${btns}</div></div>${meta ? `<div class="rv-meta">${meta}</div>` : ''}`;
    const dbtn = (d, tone, icon, name) => `<button type="button" class="btn${tone ? ` ${tone}` : ''}" data-d="${d}" title="${name}" aria-label="${name}">${ico(icon)}<span class="l">${name}</span></button>`;
    if (r.type === 'review') {
      // Changes requested can go on in a new session of the same aura: ticked by itself when this one is long (16 Dec 2026).
      const nm = s ? whoName(s) : 'the same aura';
      const newBox = s ? `<label class="ses-new rv-new" title="With Request changes: a new session of ${esc(nm)} starts with a short handover (the brief, this hand-in, your feedback and answers) instead of reading this whole conversation again. This session stops."><span class="switch sm"><input type="checkbox" id="rv-new" ${draft?.newSession ?? isLong(s) ? 'checked' : ''}><span></span></span>New session${s.steps ? `<span class="rv-new-n">${stepsHtml(s)}</span>` : ''}</label>` : '';
      bar = `<div class="rv-meta"><p class="rv-say" aria-live="polite"></p>${ans}</div><div class="rv-box">
        <div class="cr-top"><b>Ask for changes</b><p>${esc(r.nakamaName || 'The aura')} works on this and hands it in again. Nothing is approved yet.</p></div>
        <textarea id="rv-feedback" rows="1" aria-label="Feedback: what should change" placeholder="Feedback"></textarea>
        <ul class="cr-notes"></ul><h4 class="cr-picks-h">And your picks?</h4><ul class="cr-picks"></ul>
        <div class="rv-btns">${dbtn('rejected', 'danger', 'x', 'Reject')}<button type="button" class="btn" data-ask title="Request changes" aria-label="Request changes">${ico('undo')}<span class="l">Request changes</span></button>${dbtn('approved', 'yes', 'check', 'Approve')}</div>
        <div class="cr-foot">${newBox}<span class="cr-err" role="alert"></span><button type="button" class="btn" data-unask>Back</button><button type="button" class="btn yes" data-d="changes_requested">${ico('send')}Send changes</button></div></div>`;
    } else if (r.type === 'question') {
      bar = box('Extra guidance, optional', 'Anything the options do not cover', dbtn('answered', 'yes', 'send', 'Send answer'), ans);
    } else {
      bar = box('Note, optional, shown to the agent if you deny', 'Note, if you deny', dbtn('denied', 'danger', 'x', 'Deny') + dbtn('allowed', 'yes', 'check', 'Allow'), '');
    }
  }
  el.innerHTML = `<div class="scroll rv-page"><div class="rv-grid">
    <aside class="rv-side">${state}${restartHtml(r)}<nav class="rv-toc" aria-label="On this page"></nav></aside>
    <div class="rv-col"><div class="rv-text${again ? '' : ' enter'}">
      ${who}
      ${round ? roundHtml(round) : ''}
      ${story}
    </div>${bar ? `<div class="rv-bar${draft?.asking ? ' cr' : ''}">${bar}</div>` : ''}</div>
  </div></div>`;
  if (draft?.feedback) $('#rv-feedback', el).value = draft.feedback;
  $('#rv-session').onclick = (ev) => { ev.preventDefault(); selectSession(r.sessionId); };
  $$('[data-round]', el).forEach((a) => a.onclick = (ev) => { ev.preventDefault(); openReview(a.dataset.round); });
  $$('[data-goto]', el).forEach((a) => a.onclick = (ev) => { ev.preventDefault(); selectSession(a.dataset.goto); });
  if (r.questions?.length) paintQuestions(el, r, draft ? draft.answers : outcome.answers);
  if (r.type === 'review') paintMains(r);
  if (r.type !== 'permission') { shapeSummary($('#rv-sum', el), !done); splitAnswer(el); }
  open.forEach((id) => { const d = $(`#${id}`, el); if (d) d.open = true; });
  paintViewer(r);
  paintParts(r);
  const page = $('.rv-page', el);
  page.scrollTop = top;
  page.onscroll = () => tocSpy(el);
  page.onwheel = page.onpointerdown = page.onkeydown = () => { page._to = null; };
  $$('[data-to]', el).forEach((b) => { if (!b.closest('.rv-toc')) b.onclick = () => goSection(el, b.dataset.to); });
  $('.rv-toc', el).onclick = (ev) => { const b = ev.target.closest('[data-to]'); if (b) goSection(el, b.dataset.to); };
  // A click on the answer that was ticked as a suggestion changes nothing in the radio, but it is the owner's pick from then on.
  const picked = (t) => { keepDraft(el, r, t); syncBoards(el, r); paintDecision(el, r); };
  el.onchange = (ev) => { if (ev.target.matches('input[data-q]')) { picked(ev.target); paintViewer(r); } else keepDraft(el, r, ev.target); };
  el.oninput = (ev) => { if (!ev.target.matches('#rv-feedback, textarea[data-q]')) return; keepDraft(el, r, ev.target); paintDecision(el, r); const er = $('.cr-err', el); if (er) er.textContent = ''; };
  el.onclick = (ev) => {
    if (r.status !== 'pending') return;
    if (ev.target.matches('input[data-q]')) { if (!isTouched(r, ev.target.dataset.q)) picked(ev.target); return; }
    const b = ev.target.closest('button'); if (!b) return;
    if ('ask' in b.dataset) setAsking(el, r, true);
    else if ('unask' in b.dataset) setAsking(el, r, false);
    else if ('missing' in b.dataset) { const q = r.questions.find((x) => collectAnswers(el, r.questions)[x.id] === undefined), at = q && ($(`[data-q="${CSS.escape(q.id)}"]`, el)?.closest('.q')); at?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); }
    else if (b.dataset.hold) { patchDraft(r, { held: { ...draftOf(r).held, [b.dataset.hold]: b.dataset.v === 'later' } }); paintDecision(el, r); }
    else if (b.dataset.unnote) { const n = draftOf(r).notes?.[b.dataset.unnote]; setNote(r, b.dataset.unnote, n?.on, ''); syncBoards(el, r); $('#rv-main', el)._html = null; paintMains(r); paintDecision(el, r); }
  };
  if (r.type === 'review') wireHandin(r);
  const rb = $('#rv-restart', el); if (rb) rb.onclick = () => restartDeck(r, rb);
  $$('[data-d]', el).forEach((b) => b.onclick = async () => {
    const decision = b.dataset.d;
    const said = feedbackText(el, r), answers = collectAnswers(el, r.questions), asking = decision === 'changes_requested';
    const held = asking ? (r.questions || []).filter((q) => heldOf(r, q, answers[q.id])).map((q) => q.id) : [];
    held.forEach((id) => delete answers[id]);
    const missing = (r.questions || []).filter((q) => answers[q.id] === undefined);
    if (asking && !said) { $('.cr-err', el).textContent = 'Write what should change first.'; $('#rv-feedback').focus(); return; }
    if (decision === 'answered' && missing.length && !said) return toast(`Answer every question or add guidance: ${missing.map((q) => q.id).join(', ')}`, true);
    $$('[data-d]', el).forEach((x) => x.disabled = true); busy(b, true);
    const newSession = decision === 'changes_requested' && !!$('#rv-new', el)?.checked;
    try {
      const res = await api('POST', `/api/reviews/${r.id}/decide`, { decision, feedback: said, answers, ...(held.length ? { held } : {}), ...(newSession ? { newSession: true } : {}) });
      S.rvDraft.delete(r.id); storeDrafts();
      // The server's review event usually lands before this reply; only fade a row that is still pending here.
      if (S.reviews.find((x) => x.id === r.id)?.status === 'pending') S.leaving.add(r.id);
      S.sel.review = onPhone() ? null : pendingReviews().find((x) => x.id !== r.id)?.id || null; // a phone goes back to the list
      renderReviewList(); renderReviewDetail();
      toast(asking ? `Changes sent. ${whoName(r) || 'The aura'} hands it in again${res?.code ? ` from S-${res.code}` : ''}` : `Sent: ${decision.replace('_', ' ')}`);
    } catch (e) { toast(e.message, true); $$('[data-d]', el).forEach((x) => x.disabled = false); busy(b, false); }
  });
}

