/* Plan groups (22 Dec 2026, design/plan-group-2026-12-22, design 2 "Satu baris"): the sessions of one plan (server/plans.js) are one row
   in the session list, wherever and whenever they ran. The row carries the plain project logo like any other row (the progress ring went
   on 23 Dec 2026; the count is in the tooltip); it opens to its phases on a rail, each with a status icon (design/stepper-2026-12-26, design 2 "Ikon status"; the number is in
   the tooltip) and its own name instead of the plan title they all start with. A phase worked more than once shows its icon and name once.
   GET /api/plans gives every plan in the folders sessions ran in (no checklists); a server from before it gives none and the list stays flat.
   A group is a stand-in session ({ planGroup: plan, id: 'plan:<file>' }) that takes the place of its members in the tree the list draws
   (renderSessions). sessionTree() itself is not touched: the home, the office and the Projects pages still see plain sessions. */
S.planIndex = [];          // every known plan: { file, title, by, status, done, total, current, phases: [{ n, name, status, done, total, sessions }] }
S.planGroupOf = new Map(); // session id -> the id of the group it sits in, from the last draw
S.planAuto = new Set();    // groups opened by themselves this visit because one of their sessions was at work
let planIndexT = 0;
async function planIndexLoad() { try { S.planIndex = (await api('GET', '/api/plans')).plans || []; } catch { /* an older server, or offline: keep what is known */ } }
function planIndexSoon() { clearTimeout(planIndexT); planIndexT = setTimeout(async () => { await planIndexLoad(); if (S.view === 'sessions') renderSessions(); }, 400); }

// Which plan and phase each session belongs to: Map id -> { plan, i } (i -1: it wrote the plan and worked no phase).
function planMembers() {
  const at = new Map(), byCode = new Map(), key = (f) => String(f || '').toLowerCase().replace(/\//g, '\\');
  // the code counter was reset once, so old codes exist twice: a plan means the newest session with that code
  for (const s of S.sessions) if (s.code && !(bornAt(byCode.get(s.code) || {}) > bornAt(s))) byCode.set(s.code, s);
  const byFile = new Map(S.planIndex.map((p) => [key(p.file), p]));
  const put = (s, plan, i) => {
    const had = at.get(s.id);
    if (!had) at.set(s.id, { plan, idx: i < 0 ? [] : [i] });
    else if (had.plan === plan && i >= 0 && !had.idx.includes(i)) had.idx.push(i);
  };
  // the plan a session was started for wins, then a phase that names it, then the plan it wrote
  for (const s of S.sessions) { const p = s.plan && byFile.get(key(s.plan.file)); if (p) put(s, p, p.phases.findIndex((ph) => ph.n === s.plan.phase && (!ph.twin || !s.plan.name || s.plan.name === ph.name))); }
  for (const p of S.planIndex) p.phases.forEach((ph, i) => { for (const c of ph.sessions) if (byCode.has(c)) put(byCode.get(c), p, i); });
  for (const p of S.planIndex) for (const c of p.by) if (byCode.has(c)) put(byCode.get(c), p, -1);
  for (const m of at.values()) { m.idx.sort((a, b) => a - b); m.i = m.idx.find((i) => m.plan.phases[i].status !== 'done') ?? m.idx[0] ?? -1; }
  return at;
}
// The list's tree with every plan of two or more sessions folded into one top-level group. A member that was a sub-session of another
// session moves here with its own sub-sessions.
function planTree({ roots, kids }) {
  S.planGroupOf = new Map();
  if (!S.planIndex.length) return { roots, kids };
  const at = planMembers(), by = new Map();
  for (const s of S.sessions) { const m = at.get(s.id); if (m) (by.get(m.plan) || by.set(m.plan, []).get(m.plan)).push(s); }
  const top = new Set(roots.map((r) => r.id)), groups = [], k = { ...kids };
  for (const [plan, list] of by) {
    if (list.length < 2) continue;
    const phase = (s) => at.get(s.id).i;
    list.sort((a, b) => phase(b) - phase(a) || bornAt(b) - bornAt(a)); // newest phase on top, who wrote the plan last
    const last = list.reduce((a, b) => (bornAt(b) > bornAt(a) ? b : a)), id = `plan:${plan.file}`;
    for (const s of list) { S.planGroupOf.set(s.id, id); if (kids[s.parentId]) k[s.parentId] = k[s.parentId].filter((x) => x !== s); }
    k[id] = list;
    groups.push({ id, planGroup: plan, title: plan.title, status: '', last, phase, tops: new Set(list.filter((s) => top.has(s.id)).map((s) => s.id)),
      projectId: last.projectId, code: last.code, createdAt: bornAt(last), updatedAt: Math.max(...list.map((s) => s.updatedAt || 0)) });
  }
  if (!groups.length) return { roots, kids };
  return { roots: [...roots.filter((r) => !S.planGroupOf.has(r.id)), ...groups], kids: k };
}
// A group's state is its sessions' together: a phase that waits for you counts even while the next one runs. n: how many sessions
// are at work or to check, so the tabs keep counting sessions. A member that was a sub-session has no "to check" of its own.
function planState(g, kids) {
  const st = kids[g.id].map((s) => ({ top: g.tops.has(s.id), ...treeState(s, kids) }));
  const live = st.filter((x) => x.live).length, check = st.filter((x) => x.check && (x.top || x.need)).length;
  return { live: live > 0, check: check > 0, need: st.some((x) => x.need), unseen: st.some((x) => x.unseen && x.top), n: { live, check }, born: g.createdAt };
}
function planGroupTone(g, kids) { const t = treeTone(g, kids); return t === 'off' && STATUS_TONE[g.last.status] === 'err' ? 'err' : t; }

// The icon of a phase: a check, a turning ring, "!", "×", an open ring (stopped before it was done), a dashed ring (next), a list (wrote the plan).
const PHASE_RING = '<circle cx="12" cy="12" r="8.5"/>';
const PHASE_ICO = { ok: PHASE_RING + '<path d="m8.6 12.3 2.4 2.3 4.4-4.8"/>', live: '<circle cx="12" cy="12" r="8.5" opacity=".28"/><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5"/>',
  wait: PHASE_RING + '<path d="M12 8v4.6M12 15.9v.01"/>', err: PHASE_RING + '<path d="m9.3 9.3 5.4 5.4M14.7 9.3l-5.4 5.4"/>', off: PHASE_RING, next: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3.7"/>' };
const PHASE_SAY = { ok: 'done', live: 'working', wait: 'needs you', err: 'failed', off: 'stopped', next: 'next' };
const phaseNode = (ph, t) => `<i class="pgn t-${t}" role="img" aria-label="${ph ? `Phase ${esc(ph.n)}, ${PHASE_SAY[t]}` : 'Plan'}" data-n="${ph ? esc(ph.n) : ''}">${ph ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PHASE_ICO[t]}</svg>` : ico('list')}</i>`;

function planGroupHtml(g, kids, unseen) {
  const plan = g.planGroup, mem = kids[g.id], tone = planGroupTone(g, kids);
  // work in it opens it, once per visit; closing it again is the user's
  if ((tone === 'live' || tone === 'wait') && !S.planAuto.has(g.id)) { S.planAuto.add(g.id); S.open.add(g.id); }
  const open = S.open.has(g.id), holds = !open && S.planGroupOf.get(S.sel.session) === g.id;
  const at = tone === 'off' ? null : mem.find((s) => treeTone(s, kids) === tone);
  const say = tone === 'live' ? `working ${ago(bornAt(at) || Date.now()).replace(' ago', '')}` : tone === 'wait' ? (STATUS_TONE[at?.status] === 'wait' ? STATUS_LABEL[at.status] : 'needs you') : tone === 'err' ? STATUS_LABEL[g.last.status] : '';
  const p = S.projectsOff ? null : projOf(g), n = plan.phases.length, done = plan.phases.filter((h) => h.status === 'done').length;
  const tip = `Plan: ${plan.title}\n${done} of ${n} phase${n === 1 ? '' : 's'} done · ${mem.length} sessions${p ? ` · ${p.name}` : ''}`;
  const row = `<button class="row crow plan t-${tone}${holds ? ' sel' : ''}${unseen ? ' unseen' : ''}" type="button" data-toggle="${esc(g.id)}" aria-expanded="${open}" title="${esc(tip)}">
        <span class="lw"><i class="ring"></i>${p ? projLogo(p, 16) : '<span class="plogo s16 none" aria-hidden="true"></span>'}${tone === 'wait' ? '<i class="lb">!</i>' : ''}</span>
        <span class="ct">${esc(plan.title)}</span>
        <span class="cm">${unseen ? newMark(tone) : ''}${say ? `<span class="cst">${esc(say)}</span>` : `<span class="tm">${whenShort(g.updatedAt)}</span>`}<span class="chev">${ico('chevron')}</span></span>
      </button>`;
  const rows = mem.map((s, k) => {
    const i = g.phase(s), ph = plan.phases[i], own = treeTone(s, kids), t = own === 'off' && ph?.status === 'done' ? 'ok' : own;
    // an older session of the phase in the row above: no icon of its own, unless it is at work, waits for you or failed
    const again = i >= 0 && k > 0 && g.phase(mem[k - 1]) === i && (own === 'ok' || own === 'off');
    return { i, h: sessionNodeHtml(s, kids, true, g.tops.has(s.id) && treeState(s, kids).unseen, {
      title: again ? 'Earlier session' : ph ? ph.name : 'Plan written', cls: again ? 'again' : '', tip: `${ph ? `Phase ${ph.n}: ${ph.name}` : `Wrote the plan: ${s.title}`}\n`,
      node: again ? '' : phaseNode(ph, t) }) };
  });
  // the phase that comes next, when no session has it yet: shown, not a button (starting one costs a session; the plan sidebar does it)
  // several when they can start together (planGo, ui/js/plans.js)
  const todo = (i) => plan.phases[i].status === 'todo' && !rows.some((r) => r.i === i);
  const first = plan.phases.findIndex((ph, i) => todo(i)), go = first >= 0 ? planGo(plan).go.filter(todo) : [];
  for (const nx of go.length ? go : first >= 0 ? [first] : []) {
    const at = rows.findIndex((r) => r.i < nx), ph = plan.phases[nx];
    rows.splice(at < 0 ? rows.length : at, 0, { i: nx, h: `<div class="row crow next" title="Phase ${ph.n}: ${esc(ph.name)}\nNot started. Start it from the plan in a session's sidebar.">${phaseNode(ph, 'next')}<span class="ct">${esc(ph.name)}</span><span class="cm">next</span></div>` });
  }
  return `<div class="branch dense plan ${open ? 'open' : ''}" data-branch="${esc(g.id)}">
      <div class="node ${holds ? 'sel' : ''}">${row}</div>
      <div class="kids" ${open ? '' : 'inert'}><div class="kids-in">${rows.map((r) => r.h).join('')}</div></div>
    </div>`;
}
