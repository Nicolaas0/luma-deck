/* Plans (20 Dec 2026, server/plans.js): big work written as a checklist in <folder>/plans/<topic>.md, one phase per session.
   Read only here: the nakama writes and ticks the file. Shown three ways:
   - a chip in the session head ("Phase 3 · 2/5"), which opens and closes the plan sidebar;
   - the plan sidebar on the right of the session (owner's ask 2026-12-20, was a card above the map) and the button that
     starts the next phase, or several at once, each in a new session (POST /api/plans/next). Docked when the column is wide (open or shut is
     remembered, PREF.planFold); below SIDE_DOCK it slides over the log and opens only on a click;
   - the Plans node of a project in the Projects tree, every plan of its folder as a card.
   Both cards look the same, design 2 "Cincin" (design/plan-compact-2026-12-20, owner's pick): first the phases as rows,
   each with a progress ring; a click on a phase shows its checklist, with Back and arrows to the phase before and after.
   Data: GET /api/sessions/:id/plans and /api/projects/:id/plans give { dir, plans } (dir is the server's key of the folder);
   the `plans` event names a folder whose files changed, and every view that shows it reads it again. */

const PLAN_FRESH = 60000;   // a folder read this recently is not read again when a session opens
const PLANS = {};           // dir key -> { plans, at, url }
const PLAN_OF = {};         // 'session:<id>' | 'project:<id>' -> dir key
const PLAN_PICK = {};       // plan file -> the phase whose checklist is open (this page only); absent: the list of phases
const PLAN_SIZE = { small: 'small', medium: 'medium', big: 'big' };
const planBusy = new Map(); // url -> the read in flight

async function plansLoad(kind, id, { force = false } = {}) {
  const key = PLAN_OF[`${kind}:${id}`], had = key && PLANS[key];
  if (!force && had && Date.now() - had.at < PLAN_FRESH) return had.plans;
  const url = `/api/${kind === 'project' ? 'projects' : 'sessions'}/${encodeURIComponent(id)}/plans`;
  // one read at a time per folder: a second caller (the tree and the pane together) waits for the same answer
  if (planBusy.has(url)) return planBusy.get(url);
  const read = (async () => {
    try {
      const out = await api('GET', url);
      PLAN_OF[`${kind}:${id}`] = out.dir;
      PLANS[out.dir] = { plans: out.plans || [], at: Date.now(), url };
      return PLANS[out.dir].plans;
    } catch { return had?.plans || null; } finally { planBusy.delete(url); }
  })();
  planBusy.set(url, read);
  return read;
}
const plansCached = (kind, id) => PLANS[PLAN_OF[`${kind}:${id}`]]?.plans || null;

// The `plans` event: a folder's plans changed. Read it again through whoever asked for it, then redraw what shows it.
async function plansArrived(d) {
  planIndexSoon(); // ui/js/plan-groups.js: the session list groups by plan
  const hit = d?.dir && PLANS[d.dir];
  if (!hit) return;
  try { const out = await api('GET', hit.url); PLANS[d.dir] = { plans: out.plans || [], at: Date.now(), url: hit.url }; } catch { return; }
  planRedraw();
}
function planRedraw() {
  if (S.view === 'sessions') { const s = S.sessions.find((x) => x.id === S.sel.session); if (s) { renderPlan(s); planChipSync(s); } }
  if (S.view === 'projects') { projectTree(); const el = $('#project-detail'); if (el?._pj?.plansArrived) el._pj.plansArrived(); }
}

const sameFile = (a, b) => String(a || '').toLowerCase().replace(/\//g, '\\') === String(b || '').toLowerCase().replace(/\//g, '\\');
// A phase belongs to session `s` when the file names its code there, or when the button started `s` for it.
// The same test as worksPhase in server/plans.js; twin: two phases with one number (6 A, 6 B) are told apart by name.
const phaseHas = (plan, ph, s) => ph.sessions.includes(s.code) || (!!s.plan && sameFile(s.plan.file, plan.file) && s.plan.phase === ph.n && (!ph.twin || !s.plan.name || s.plan.name === ph.name));
// The plan a session works on: the one it was started for, one that names its code in a phase, or one it wrote ("Made by:").
function planOfSession(s) {
  const list = (plansCached('session', s.id) || []).filter((p) => !p.error);
  return list.find((p) => s.plan && sameFile(p.file, s.plan.file)) || list.find((p) => p.phases?.some((ph) => ph.sessions.includes(s.code)))
    || list.find((p) => p.by?.includes(s.code)) || null;
}
// The phase of `s` in `plan`: the open one when the session named itself in several, else its last.
function phaseOfSession(plan, s) {
  const idx = plan.phases.map((ph, i) => (phaseHas(plan, ph, s) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return plan.current >= 0 ? plan.current : plan.phases.length - 1;
  return idx.find((i) => plan.phases[i].status !== 'done') ?? idx[idx.length - 1];
}
// A session of this phase that is still working or waits for you, if any (stillOn in server/plans.js).
function phaseRunner(plan, ph) {
  return S.sessions.find((x) => (LIVE.includes(x.status) || (x.status === 'detached' && x.pendingReviewId)) && phaseHas(plan, ph, x));
}
// The phases that can start now, all of them at once: the same rule as phasesToStart in server/plans.js, which has the last word.
// A phase from a server before it (no `needs`) comes after every phase before it and runs alone.
function planGo(plan, live = new Set(plan.phases.flatMap((ph, i) => (phaseRunner(plan, ph) ? [i] : [])))) {
  const picks = [];
  plan.phases.forEach((ph, i) => {
    if (ph.status === 'done' || live.has(i) || !(ph.needs || [...Array(i).keys()]).every((j) => plan.phases[j].status === 'done' && !live.has(j))) return;
    if ([...live, ...picks].every((j) => ph.apart?.includes(j))) picks.push(i);
  });
  return { live: [...live], go: picks.length || live.size || plan.current < 0 ? picks : [plan.current] };
}
const planAnd = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : String(list[0] ?? ''));

// ---- drawing --------------------------------------------------------------------------------------------------------------
const planPct = (d, t) => (t ? Math.round((d / t) * 100) : 0);
const planWord = (ph) => ({ done: 'Done', active: 'In progress', todo: 'Not started' }[ph.status] || '');
// A progress ring `size` px wide: green as it fills, blue for the phase in progress. Inside: a check when it is all done,
// a spinner while a session works the phase, or `label`.
function planRing(done, total, size, { act = false, run = false, label = '' } = {}) {
  const r = (size - 3) / 2, c = 2 * Math.PI * r, full = total > 0 && done === total;
  const mid = full ? ico('check') : run ? '<span class="pl-spin"></span>' : label ? `<span class="pl-rl">${label}</span>` : '';
  return `<span class="pl-ring${full ? ' full' : act || run ? ' act' : ''}" style="--rs:${size}px" role="img" aria-label="${done} of ${total} done">`
    + `<svg class="pl-rg" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle class="tr" cx="${size / 2}" cy="${size / 2}" r="${r}"/>`
    + `<circle class="fl" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - (total ? done / total : 0))).toFixed(2)}"/></svg>${mid}</span>`;
}
// The phases as rows; a click opens one. `mine`: the phase of the session the sidebar sits in (-1 in Projects).
function planPhases(plan, mine) {
  return `<ul class="pl-phs" aria-label="Phases">${plan.phases.map((ph, i) => {
    const run = phaseRunner(plan, ph);
    const tip = `Phase ${ph.n}: ${ph.name}${ph.size ? ` (${ph.size})` : ''}\n${planWord(ph)} · ${ph.done}/${ph.total}${ph.sessions.length ? `\n${ph.sessions.map((c) => 'S-' + c).join(', ')}` : ''}${run ? `\nRunning in S-${run.code}` : ''}`;
    return `<li><button type="button" class="pl-row ${ph.status}" data-pl-phase="${i}" title="${esc(tip)}">${planRing(ph.done, ph.total, 20, { act: ph.status === 'active', run: !!run })}<span class="pl-rn">${esc(ph.name)}</span>${i === mine ? '<span class="pl-me">here</span>' : ''}<span class="pl-rc">${ph.done}/${ph.total}</span>${ico('chevron')}</button></li>`;
  }).join('')}</ul>`;
}
// One phase opened: its ring, size, sessions, then the checklist.
function planPhaseView(plan, i, o) {
  const ph = plan.phases[i], run = phaseRunner(plan, ph);
  const ses = ph.sessions.map((c) => { const x = S.sessions.find((y) => y.code === c); return x ? `<a href="#" class="scode" data-pl-goto="${esc(x.id)}" title="${esc(x.title)}">S-${c}</a>` : `<span class="scode gone" title="Session not found">S-${c}</span>`; }).join('');
  return `<div class="pl-meta">${planRing(ph.done, ph.total, 16, { act: ph.status === 'active', run: !!run })}<span class="pl-rc">${ph.done}/${ph.total}</span>
    ${ph.size ? `<span class="pl-size ${PLAN_SIZE[ph.size] || ''}">${esc(ph.size)}</span>` : ''}${i === o.mine && o.sid ? '<span class="pl-me">this session</span>' : ''}${ses}</div>${planTouches(plan, ph)}
    ${planItems(ph, o.cwd)}`;
}
// What a phase waits for and changes, in one quiet line; the full list in the tooltip. Nothing when the plan does not say.
function planTouches(plan, ph) {
  const after = ph.after?.length && ph.needs ? `After phase ${planAnd(ph.needs.map((j) => plan.phases[j].n))}` : '';
  const files = ph.files?.length ? `Changes ${ph.files.map((f) => f || 'the whole folder').join(', ')}` : '';
  const t = [after, files].filter(Boolean).join(' · ');
  return t ? `<p class="pl-touch" title="${esc([after, ph.files?.length ? `Changes:\n${ph.files.map((f) => f || 'the whole folder').join('\n')}` : ''].filter(Boolean).join('\n'))}">${esc(t)}</p>` : '';
}
function planItems(ph, cwd) {
  if (!ph.items.length) return `<p class="pl-none">No checklist items in this phase yet.</p>`;
  return `<ul class="pl-list">${ph.items.map((it) => `<li class="pl-it ${it.state}" style="--d:${it.depth}"><span class="pl-box" role="img" aria-label="${it.state === 'done' ? 'Done' : it.state === 'skip' ? 'Skipped' : 'Not done'}">${it.state === 'done' ? ico('check') : it.state === 'skip' ? ico('minus') : ''}</span><span class="pl-tx">${mdInline(it.text, cwd)}</span>${it.state === 'skip' ? '<span class="pl-skip">skipped</span>' : ''}</li>`).join('')}</ul>`;
}
// What runs, and under it the button for what can start, or why nothing can. o.canStart: the session the card sits in has settled, or
// works a phase itself (then the phases decide); no session: Projects. Over the list of phases the button starts every phase
// that can go; over one opened phase that can go, only that one.
function planNext(plan, o) {
  if (plan.current < 0) return `<span class="pl-fin">${ico('checkcircle')}Every phase is done</span>`;
  const { live, go } = planGo(plan), pn = (i) => plan.phases[i].n;
  const runs = live.map((i) => { const x = phaseRunner(plan, plan.phases[i]); return `<a href="#" class="pl-run" data-pl-goto="${esc(x.id)}"><span class="pl-spin"></span>Phase ${pn(i)} is running in S-${x.code}</a>`; }).join('');
  if (!go.length) return runs || `<span class="pl-wait">No phase can start yet</span>`;
  if (!o.canStart) return `${runs}<span class="pl-wait">Phase ${planAnd(go.map(pn))} can start once this session has finished</span>`;
  const at = go.includes(o.pick) ? [o.pick] : go, ph = plan.phases[at[0]];
  const label = at.length > 1 ? `Start ${at.length} phases together` : `${ph.sessions.length || ph.done ? 'Continue' : 'Start'} phase ${ph.n} ${live.length ? 'beside it' : 'in a new session'}`;
  const tip = at.length > 1 ? `Phases ${planAnd(at.map(pn))} at the same time, each in its own session. They change different files, and Luma keeps them out of each other's.\nTo start only one, open that phase first.`
    : 'A new session of the aura who worked the plan last, with a short brief that points at this plan. It does not read the earlier conversations.';
  return `${runs}<button type="button" class="btn primary pl-btn" data-pl-next="${at.join(',')}" title="${esc(tip)}">${ico('play')}${label}</button>`;
}
// The phase a card shows open: PLAN_PICK when it still names a phase of the plan, else -1 (the list of phases).
const planPick = (plan) => { const i = PLAN_PICK[plan.file]; return Number.isInteger(i) && i >= 0 && i < (plan.phases?.length || 0) ? i : -1; };
// One plan as a card. opts: { pick, mine, cwd, canStart, head: 'side' | 'static', sid }
// pick -1: the head is the plan (ring, title) over the phases; pick >= 0: the head is the phase's bar (Back, name, arrows)
// over its checklist. 'side': the session's sidebar, with a close button; 'static': a card in the Projects pane.
function planCardHtml(plan, o) {
  if (plan.error) return `<div class="pl-card err"><div class="pl-head static"><span class="pl-ic">${ico('alert')}</span><span class="pl-title"><b>${esc(plan.name)}</b><span class="pl-goal">${esc(plan.error)}</span></span></div></div>`;
  const side = o.head === 'side', n = plan.phases.length, i = o.pick;
  const ph = i >= 0 ? plan.phases[i] : null;
  const arrow = (to, dir) => `<button type="button" class="pl-x" data-pl-phase="${to}" data-pl-dir="${dir}" ${to >= 0 && to < n ? '' : 'disabled'} title="${dir === 'prev' ? 'Previous' : 'Next'} phase" aria-label="${dir === 'prev' ? 'Previous' : 'Next'} phase">${ico(dir === 'prev' ? 'chevleft' : 'chevron')}</button>`;
  // the plan's Goal line is not drawn (owner, 2026-12-20: the card is the checklist); it stays in the title's tooltip
  const titleTip = esc(plan.goal ? `${plan.title}\n${plan.goal}` : plan.title);
  // In the sidebar the plan is a section under the session map (design/sidebar-map-2026-12-20 "Seksi"): its head is one
  // line that folds it (PREF.planSecFold), and the sidebar itself is shut from the session head, so no close button here.
  const fold = side && !!PREF.planSecFold;
  const sec = side ? `<button type="button" class="side-sh pl-sh" data-pl-secfold aria-expanded="${!fold}" title="${titleTip}\n${fold ? 'Show' : 'Hide'} the plan">
        <span class="side-cv">${ico('chevron')}</span><b class="side-name">Plan</b><span class="pl-shtitle">${esc(plan.title)}</span>${planRing(plan.done, plan.total, 16, { act: plan.status !== 'done' })}<span class="side-sum num">${plan.done}/${plan.total}</span></button>` : '';
  if (fold) return `<div class="pl-card side fold${plan.status === 'done' ? ' done' : ''}" data-file="${esc(plan.file)}">${sec}</div>`;
  const head = ph
    ? `${sec}<div class="pl-head nav"><button type="button" class="pl-x pl-back" data-pl-back title="All phases" aria-label="Back to all phases">${ico('back')}</button>
        <span class="pl-title"><small>Phase ${ph.n} of ${n}</small><b title="${esc(ph.name)}">${esc(ph.name)}</b></span>${arrow(i - 1, 'prev')}${arrow(i + 1, 'next')}</div>`
    : side ? sec
    : `<div class="pl-head">${planRing(plan.done, plan.total, 30, { label: `${planPct(plan.done, plan.total)}%` })}
        <span class="pl-title"><small>Plan · ${plan.done}/${plan.total} done</small><b title="${titleTip}">${esc(plan.title)}</b></span></div>`;
  const body = !n ? `<p class="pl-none">This plan has no phases yet. Each <span class="mono">## Phase</span> heading in the file is one.</p>`
    : ph ? planPhaseView(plan, i, o) : planPhases(plan, o.mine);
  return `<div class="pl-card${side ? ' side' : ''}${plan.status === 'done' ? ' done' : ''}" data-file="${esc(plan.file)}">${head}
    <div class="pl-body">${body}</div>
    <div class="pl-foot"><button type="button" class="btn quiet pl-btn" data-pl-open title="${esc(plan.file)}">${ico('file')}<span class="mono">plans/${esc(plan.name)}</span></button><span class="pl-sp"></span><div class="pl-go">${plan.phases.length ? planNext(plan, o) : ''}</div></div>
  </div>`;
}

// Clicks inside a plan card. `get()` gives { plan, sid?, pid? } of the card the click is in; `redraw()` draws it again.
async function planClick(ev, get, redraw) {
  const t = ev.target.closest('[data-pl-phase],[data-pl-back],[data-pl-fold],[data-pl-secfold],[data-pl-open],[data-pl-next],[data-pl-goto]');
  if (!t) return false;
  const ctx = get(t); if (!ctx?.plan) return false;
  ev.preventDefault();
  if (t.hasAttribute('data-pl-secfold')) { PREF.planSecFold = !PREF.planSecFold; savePref(); redraw(); $('[data-pl-secfold]', ev.currentTarget)?.focus({ preventScroll: true }); return true; }
  if (t.dataset.plGoto) { selectSession(t.dataset.plGoto); return true; }
  if (t.dataset.plPhase != null || t.hasAttribute('data-pl-back')) {
    // into a phase's checklist, to the phase before or after, or Back to the phases; focus follows into the new view
    const file = ctx.plan.file, from = planPick(ctx.plan), back = t.hasAttribute('data-pl-back'), dir = t.dataset.plDir;
    const root = ev.currentTarget;
    if (back) delete PLAN_PICK[file]; else PLAN_PICK[file] = Number(t.dataset.plPhase);
    redraw();
    const card = root && [...root.querySelectorAll('.pl-card')].find((c) => c.dataset.file === file);
    if (!card) return true;
    const body = $('.pl-body', card);
    if (body) { body.scrollTop = 0; body.classList.add(back ? 'pl-out' : 'pl-in'); }
    const to = back ? $(`.pl-row[data-pl-phase="${from}"]`, card) : (dir && $(`[data-pl-dir="${dir}"]:not(:disabled)`, card)) || $('[data-pl-back]', card);
    to?.focus({ preventScroll: true });
    return true;
  }
  if (t.hasAttribute('data-pl-fold')) { planToggle(); return true; }
  if (t.hasAttribute('data-pl-open')) { openFile(ctx.plan.file, ''); return true; }
  if (t.hasAttribute('data-pl-next')) {
    busy(t, true);
    try {
      const r = await api('POST', '/api/plans/next', { file: ctx.plan.file, phases: t.dataset.plNext.split(',').map(Number), ...(ctx.sid ? { sessionId: ctx.sid } : { projectId: ctx.pid }) });
      const on = r.started || [r], left = r.skipped || [];
      toast(`${on.length > 1 ? `Phases ${planAnd(on.map((x) => x.n))} started in ${planAnd(on.map((x) => `S-${x.code}`))}` : `Phase started in S-${r.code}`}${left.length ? `. Not started: ${left.map((x) => x.why).join('; ')}` : ''}`, left.length > 0);
      if (r.sessionId) { if (S.view !== 'sessions') showView('sessions'); selectSession(r.sessionId); }
    } catch (e) { toast(e.message, true); busy(t, false); }
    return true;
  }
  return false;
}

// ---- in a session -----------------------------------------------------------------------------------------------------------
// The session column is split: .sd-main (head, log, composer) and the sidebar #sd-side, which holds the session map (#smap,
// ui/js/session-map.js) and under it the plan (#splan) when the session has one. Classes on #sd-split: pl-on (the sidebar
// has something to show), pl-fold (docked sidebar shut, PREF.planFold), pl-peek (narrow: the sidebar slid open).
const SIDE_DOCK = 880; // the split's width from which the sidebar docks beside the log; keep in step with @container sdsplit
const planNarrow = () => { const sp = $('#sd-split'); return !!sp && sp.clientWidth < SIDE_DOCK; };
const planSideOpen = () => (planNarrow() ? !!$('#sd-split')?.classList.contains('pl-peek') : !PREF.planFold);
// The head's sidebar button, like Claude Desktop's panel button; hidden by CSS while the sidebar has nothing to show.
function sideBtnHtml() {
  const open = planSideOpen(), tip = open ? 'Hide the sidebar' : 'Show the sidebar';
  return `<button type="button" class="btn icon quiet sd-sidebtn${open ? ' on' : ''}" id="btn-side" aria-expanded="${open}" aria-controls="sd-side" title="${tip}" aria-label="${tip}">${ico('panelright')}</button>`;
}
// The sidebar shows when the map or the plan has something; the head's button and chip follow its open state.
function sideSync() {
  const sp = $('#sd-split'); if (!sp) return;
  const has = !$('#smap')?.hidden || !!$('#splan')?._h;
  sp.classList.toggle('pl-on', has);
  sp.classList.toggle('pl-fold', !!PREF.planFold);
  if (!has) sp.classList.remove('pl-peek');
  const b = $('#btn-side');
  if (b) { const open = planSideOpen(), tip = open ? 'Hide the sidebar' : 'Show the sidebar'; b.classList.toggle('on', open); b.setAttribute('aria-expanded', open); b.title = tip; b.setAttribute('aria-label', tip); }
}
// The chip and the head's sidebar button: docked, shut or open it for good; narrow, slide it over the log for now.
function planToggle() {
  const sp = $('#sd-split'); if (!sp) return;
  if (planNarrow()) sp.classList.toggle('pl-peek');
  else { PREF.planFold = !PREF.planFold; savePref(); sp.classList.toggle('pl-fold', PREF.planFold); }
  const s = S.sessions.find((x) => x.id === S.sel.session); if (s) { planChipSync(s); renderMap(s); }
  sideSync();
  // focus follows: into the slid-open sidebar (it covers the log), back to the button when the sidebar goes
  if (sp.classList.contains('pl-peek')) $('#sd-side button')?.focus({ preventScroll: true });
  else if (!planSideOpen()) $('#btn-side')?.focus({ preventScroll: true });
}
// The head's chip: "Phase 3 · 2/5". Empty when the session has no plan (yet).
function planChipHtml(s) {
  const plan = planOfSession(s);
  if (!plan || !plan.phases?.length) return '';
  const ph = plan.phases[phaseOfSession(plan, s)];
  const open = planSideOpen();
  const tip = `Plan: ${plan.title}\nPhase ${ph.n} of ${plan.phases.length}: ${ph.name}\n${ph.done} of ${ph.total} items done here, ${plan.done} of ${plan.total} in the whole plan\n${open ? 'Click to hide the plan' : 'Click to show the plan'}`;
  return `<button type="button" class="sd-chip pl${ph.status === 'done' ? ' done' : ''}${open ? ' on' : ''}" id="btn-plan" aria-expanded="${open}" aria-controls="splan" title="${esc(tip)}" aria-label="${esc(tip)}">${ico('listcheck')}<span>Phase ${ph.n}</span><b class="num">${ph.done}/${ph.total}</b></button>`;
}
// The chip is drawn with the head; this puts it in when the plan arrives after the head was drawn.
function planChipSync(s) {
  const at = $('#sd-plchip'); if (!at) return;
  const h = planChipHtml(s);
  if (at._h === h) return;
  at._h = h; at.innerHTML = h;
  $('#btn-plan', at) && ($('#btn-plan', at).onclick = planToggle);
}
function renderPlan(s) {
  const el = $('#splan'), sp = $('#sd-split'); if (!el || !sp) return;
  const plan = planOfSession(s);
  let h = '';
  if (plan) {
    h = planCardHtml(plan, { pick: planPick(plan), mine: phaseOfSession(plan, s), cwd: s.cwd, canStart: !LIVE.includes(s.status) || plan.phases.some((ph) => phaseHas(plan, ph, s)), head: 'side', sid: s.id });
  }
  el._plan = plan;
  if (el._h === h) { sideSync(); return; }
  // keep the sidebar's scroll and focus through a redraw (a tick in the file redraws it while you read); a new view starts at the top
  const view = plan ? planPick(plan) : null;
  const scr = el._view === view ? $('.pl-body', el)?.scrollTop || 0 : 0, foc = el.contains(document.activeElement) && document.activeElement.dataset?.plPhase;
  el._h = h; el._view = view; el.innerHTML = h;
  el.classList.toggle('open', !!h && !PREF.planSecFold);
  sideSync();
  const body = $('.pl-body', el); if (body) body.scrollTop = scr;
  if (typeof foc === 'string') $(`[data-pl-phase="${foc}"]`, el)?.focus({ preventScroll: true });
}
// When a session opens: read its folder's plans (cached a minute), then draw.
function planOpen(s) {
  renderPlan(s);
  plansLoad('session', s.id).then(() => { const cur = S.sessions.find((x) => x.id === s.id); if (cur && S.sel.session === s.id) { renderPlan(cur); planChipSync(cur); } });
}
function wirePlan(el) {
  el.onclick = (ev) => planClick(ev, () => ({ plan: el._plan, sid: S.sel.session }), () => { const s = S.sessions.find((x) => x.id === S.sel.session); if (s) renderPlan(s); });
  // Escape puts the slid-open sidebar away again
  const side = $('#sd-side');
  if (side) side.onkeydown = (ev) => { if (ev.key === 'Escape' && $('#sd-split')?.classList.contains('pl-peek')) { ev.stopPropagation(); planToggle(); } };
  // and so does a click on the session beside it (not on the chip or the sidebar button, which toggle it themselves)
  const main = $('#sd-split .sd-main');
  if (main) main.addEventListener('pointerdown', (ev) => {
    const sp = $('#sd-split');
    if (!sp?.classList.contains('pl-peek') || ev.target.closest('#btn-plan, #btn-side')) return;
    sp.classList.remove('pl-peek');
    const s = S.sessions.find((x) => x.id === S.sel.session); if (s) planChipSync(s);
    sideSync();
  });
}
// Crossing SIDE_DOCK flips the chip's open state (a narrow sidebar is shut until clicked); redraw the chip when it does.
let planWasNarrow = null;
window.addEventListener('resize', () => {
  const n = planNarrow(); if (n === planWasNarrow) return; planWasNarrow = n;
  const sp = $('#sd-split'); if (sp && !n) sp.classList.remove('pl-peek');
  const s = S.view === 'sessions' && S.sessions.find((x) => x.id === S.sel.session); if (s) planChipSync(s);
  sideSync();
});

// ---- the Plans node of a project ----------------------------------------------------------------------------------------------
function plansPane(el, p) {
  el.innerHTML = `<div class="pj-in" data-pane="plans"><div class="pj-hwrap"></div><div class="pl-pane"></div></div>`;
  const root = $('.pj-in', el), body = $('.pl-pane', root);
  const me = () => projById(p.id) || p;
  let loading = true;
  const head = () => {
    const pj = me(), list = plansCached('project', p.id) || [];
    const open = list.filter((x) => !x.error && x.status !== 'done').length;
    const sub = !pj.cwd ? 'No working folder; set one in Settings' : `<span class="mono">${esc(cwdLabel(pj.cwd))}/plans</span>${list.length ? ` · ${list.length} plan${list.length === 1 ? '' : 's'}${open ? `, ${open} open` : ''}` : ''}`;
    pjSet($('.pj-hwrap', root), pjHeadHtml(projLogo(pj, 40), pj.name, 'plans', sub, ''));
  };
  const paint = () => {
    head();
    const pj = me(), list = plansCached('project', p.id);
    let h;
    if (!pj.cwd) h = `<p class="pl-empty">This project has no working folder, so it has no plans folder. Pick one in Settings.</p>`;
    else if (!list) h = `<p class="pl-empty">${loading ? 'Reading plans…' : 'Could not read the plans folder.'}</p>`;
    else if (!list.length) h = `<div class="pl-empty big">${ico('listcheck')}<b>No plans yet</b><p>When an aura takes on big work in this project, it writes a checklist to <span class="mono">plans/&lt;topic&gt;.md</span> and works it one phase per session. The plans show up here.</p></div>`;
    else h = list.map((plan) => `<section class="pl-item" data-file="${esc(plan.file)}">${planCardHtml(plan, { pick: planPick(plan), mine: -1, cwd: pj.cwd, canStart: true, head: 'static', pid: p.id })}</section>`).join('');
    if (body._h !== h) { body._h = h; body.innerHTML = h; }
  };
  body.addEventListener('click', (ev) => planClick(ev, (t) => {
    const file = t.closest('.pl-item')?.dataset.file;
    return { plan: (plansCached('project', p.id) || []).find((x) => x.file === file), pid: p.id };
  }, paint));
  pjWirePane(root, p);
  paint();
  plansLoad('project', p.id, { force: true }).then(() => { loading = false; if (root.isConnected) { paint(); projectTree(); } });
  return { keep: () => true, refresh: paint, plansArrived: paint };
}
