// ---- session map: the agent's steps on one time axis (chat-content-2026-12-16, design 6 "Peta sesi") ---------------------
// Since 2026-12-20 the first section of the session's right sidebar, slimmed down at the owner's ask (design/sidebar-map-
// 2026-12-20, round 2 design 1 "Garis"): only the agent's lane over the last turns, steps coloured by kind, and a legend
// with how its working time splits. The phase and You lanes and the numbers line are gone; do not bring them back unasked.
// Quiet stretches longer than MAP_GAP are drawn as a short break, so a session resumed the next day still fits.
// Costs are estimates from token use (entry.c, server/runner.js takeCost); logs from before that field show no cost.
// Activity colours: dataviz reference palette, validated for both themes (validate_palette.js, light and dark: PASS, light aqua
// under 3:1 so every mark has a tooltip and a legend label).

const MAP_GAP = 120e3, MAP_BREAK = 14, MAP_TURNS = 6;
const MAP_KIND = { think: 'Thinking & writing', read: 'Reading & search', edit: 'File edits', run: 'Commands & tools', sub: 'Subagents & sessions', wait: 'Waiting for you', err: 'Failed' };
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'ToolSearch', 'mcp__console__list_sessions', 'mcp__console__list_nakama']);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SUB_TOOLS = new Set(['Agent', 'Task', 'mcp__console__wait_for_sessions']);
const toolKind = (tool) => (READ_TOOLS.has(tool) ? 'read' : EDIT_TOOLS.has(tool) ? 'edit' : SUB_TOOLS.has(tool) ? 'sub' : 'run');
// a step of the transcript (buildBlocks) as a kind: the same colour in the map and on the step's own row
const stepKind = (st) => (st.err ? 'err' : st.tool ? toolKind(st.tool) : st.reviewId || st.label === 'Asked you' || st.label === 'Asked permission' ? 'wait' : st.childId || st.sub ? 'sub' : 'think');
const fmtDur = (ms) => { const s = Math.max(0, ms) / 1000; return s < 1 ? `${s.toFixed(1)}s` : s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s` : `${Math.floor(s / 3600)}h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`; };
const fmtCost = (c) => (c >= 0.005 ? '$' + c.toFixed(2) : c > 0 ? '<$0.01' : '');
const HM_FMT = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });

// The log read as turns: each with its phases, steps, subagents, your messages and the waits for you.
function mapModel(s, entries) {
  const now = Date.now(), live = LIVE.includes(s.status);
  const turns = [], open = {};
  let turn = null, phase = null, review = null, phaseN = 0;
  const closePhase = () => { if (phase) phase.t1 = phase.last; phase = null; };
  const startTurn = (t) => { closePhase(); turn = { t0: t, t1: null, last: t, steps: [], subs: [], you: [], waits: [], phases: [], cost: 0, times: [t] }; turns.push(turn); };
  for (const e of entries) {
    const t = e.t;
    if (!t) continue;
    if (e.kind === 'user') { if (!turn || turn.t1 != null || turn.steps.length || turn.phases.length) startTurn(t); else closePhase(); turn.you.push({ t, text: e.text }); continue; }
    if (!turn || turn.t1 != null) startTurn(t);
    turn.last = t; turn.times.push(t);
    if (phase) phase.last = t;
    if (e.c) { turn.cost += e.c; if (phase) phase.cost += e.c; }
    switch (e.kind) {
      case 'status': closePhase(); phase = { t0: t, t1: null, last: t, title: e.text, cost: 0, n: ++phaseN }; turn.phases.push(phase); break;
      case 'tool': {
        if (TOOL_HIDDEN.has(e.tool)) break;
        const st = { t0: t, t1: null, tool: e.tool, kind: toolKind(e.tool), text: e.text, c: e.c || 0, sub: !!e.sub };
        open[e.toolUseId] = st;
        (st.sub || st.kind === 'sub' ? turn.subs : turn.steps).push(st);
        break;
      }
      case 'tool_result': { const st = open[e.toolUseId]; if (st) { st.t1 = t; st.err = !!e.error; } break; }
      case 'review': review = { t0: t, t1: null, text: e.text }; turn.waits.push(review); break;
      case 'decision': if (review && review.t1 == null) { review.t1 = t; review.out = e.text; } break;
      case 'spawn': turn.subs.push({ t0: t, t1: null, spawn: true, childId: e.childId, text: e.text, kind: 'sub' }); break;
      case 'result': turn.t1 = t; turn.ok = e.ok !== false; turn.ctx = e.ctx; closePhase(); break;
    }
  }
  if (phase && !(live && turn?.t1 == null)) phase.t1 = phase.last;
  const pending = S.reviews.find((r) => r.id === s.pendingReviewId && r.status === 'pending');
  turns.forEach((tn, i) => {
    const isLast = i === turns.length - 1;
    if (tn.t1 == null) tn.t1 = isLast && live ? now : tn.last;
    tn.phases.forEach((p) => { if (p.t1 == null) p.t1 = tn.t1; });
    [...tn.steps, ...tn.subs].forEach((st) => {
      if (st.t1 != null) return;
      if (st.spawn) { const kid = S.sessions.find((x) => x.id === st.childId); st.kidLive = !!kid && LIVE.includes(kid.status); st.t1 = st.kidLive && isLast && live ? now : st.t0; st.name = kid ? whoName(kid) : ''; return; }
      st.t1 = isLast && live ? now : st.t0; st.run = isLast && live;
    });
    tn.waits.forEach((w) => { if (w.t1 == null) { w.t1 = isLast && pending ? now : w.t0; w.open = isLast && !!pending; } });
    if (isLast && live) tn.times.push(now);
  });
  return { turns: turns.slice(-MAP_TURNS), all: turns.length, live, now };
}

// Time to x: the times the shown turns touch, linear between them, a gap longer than MAP_GAP squeezed to MAP_BREAK pixels.
function mapScale(turns, x0, x1) {
  const ts = [...new Set(turns.flatMap((tn) => [...tn.times, tn.t1]))].sort((a, b) => a - b);
  const segs = [];
  let lin = 0, brk = 0;
  for (let i = 1; i < ts.length; i++) { const d = ts[i] - ts[i - 1], gap = d > MAP_GAP; segs.push({ a: ts[i - 1], b: ts[i], gap }); if (gap) brk++; else lin += d; }
  const k = lin > 0 ? Math.max(0, x1 - x0 - brk * MAP_BREAK) / lin : 0;
  let x = x0;
  segs.forEach((g) => { g.x = x; g.w = g.gap ? MAP_BREAK : (g.b - g.a) * k; x += g.w; });
  const at = (t) => {
    if (!segs.length) return x0;
    if (t <= segs[0].a) return x0;
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (segs[m].b < t) lo = m + 1; else hi = m; }
    const g = segs[lo];
    if (t >= g.b) return g.x + g.w;
    return g.x + ((t - g.a) / (g.b - g.a || 1)) * g.w;
  };
  return { at, breaks: segs.filter((g) => g.gap), active: lin };
}

// How the agent's working time splits by kind, in seconds: its steps on its own lane (subagent steps left out) and the
// rest of the turn as thinking & writing. Time it waited for you is not working time. Parallel steps can add up to more
// than the turn; then the steps are scaled down so the parts still make up the whole.
const MAP_ORDER = ['read', 'edit', 'run', 'sub', 'err', 'think'];
const MAP_SHORT = { think: 'Thinking', read: 'Reading', edit: 'Edits', run: 'Commands', sub: 'Subagents', err: 'Failed' };
function mapSplit(m) {
  const sec = { read: 0, edit: 0, run: 0, sub: 0, err: 0, think: 0 };
  let work = 0;
  m.turns.forEach((tn) => {
    const waited = tn.waits.reduce((a, w) => a + Math.max(0, Math.min(w.t1, tn.t1) - Math.max(w.t0, tn.t0)), 0);
    const tw = Math.max(0, tn.t1 - tn.t0 - waited);
    const steps = [...tn.steps, ...tn.subs.filter((x) => !x.sub)];
    const part = {}; let sum = 0;
    steps.forEach((st) => { const k = st.err ? 'err' : st.kind, d = Math.max(0, st.t1 - st.t0); part[k] = (part[k] || 0) + d; sum += d; });
    const f = sum > tw && sum > 0 ? tw / sum : 1;
    Object.entries(part).forEach(([k, d]) => { sec[k] += d * f; });
    sec.think += Math.max(0, tw - sum * f);
    work += tw;
  });
  // whole percents that add up to 100: thinking takes what rounding leaves
  const pc = {}; let acc = 0;
  MAP_ORDER.forEach((k) => { if (k !== 'think') { pc[k] = work ? Math.round((sec[k] / work) * 100) : 0; acc += pc[k]; } });
  pc.think = Math.max(0, 100 - acc);
  return { sec, pc, work };
}

// The agent's lane (design/sidebar-map-2026-12-20, round 2 design 1 "Garis"): a thin bar while a turn works, each step on it
// in its kind's colour, quiet stretches squeezed to a hatched break; the first start and the end (or now) under it.
function mapSvg(m, s, W) {
  const sc = mapScale(m.turns, 0, W), x = sc.at, name = whoName(s) || 'Agent', h = 18, H = h + 16;
  const tip = (t) => ` data-tip="${esc(t)}"`;
  const rect = (a, b, yy, hh, cls, t, min = 2.5) => { const xa = x(a), w = Math.max(min, x(b) - xa); return `<rect x="${xa.toFixed(1)}" y="${yy}" width="${w.toFixed(1)}" height="${hh}" rx="${Math.min(3, hh / 2)}" class="${cls}"${t ? tip(t) : ''}/>`; };
  const hm = (t) => HM_FMT.format(new Date(t));
  let g = `<rect x="0" y="0" width="${W}" height="${h}" rx="4" class="lane"/>`;
  sc.breaks.forEach((b) => { g += `<rect x="${b.x.toFixed(1)}" y="0" width="${MAP_BREAK}" height="${h}" class="brk"${tip(`Quiet for ${fmtDur(b.b - b.a)}`)}/>`; });
  m.turns.forEach((tn) => {
    g += rect(tn.t0, tn.t1, (h - 6) / 2, 6, 'k-think', `${name} working · ${hm(tn.t0)}–${hm(tn.t1)}${tn.cost ? ` · ≈${fmtCost(tn.cost)}` : ''}`, 2);
    tn.steps.forEach((st) => { g += rect(st.t0, st.t1, 0, h, `k-${st.err ? 'err' : st.kind}${st.run ? ' run' : ''}`, `${hm(st.t0)} · ${TOOL_VERB[st.tool] || st.tool} ${st.text || ''} · ${st.run ? 'running' : fmtDur(st.t1 - st.t0)}${st.c ? ` · ≈${fmtCost(st.c)}` : ''}${st.err ? ' · failed' : ''}`); });
    // the subagents and sessions it started sit on the same lane, in violet
    tn.subs.filter((st) => !st.sub).forEach((st) => {
      const what = st.spawn ? `Started ${st.name || 'a session'} · ${st.text || ''}${st.kidLive ? ' · still working' : ''}` : `${TOOL_VERB[st.tool] || st.tool} ${st.text || ''} · ${st.run ? 'running' : fmtDur(st.t1 - st.t0)}`;
      g += rect(st.t0, st.t1, 0, h, `k-${st.err ? 'err' : 'sub'}${st.run ? ' run' : ''}`, `${hm(st.t0)} · ${what}`);
    });
  });
  if (m.live) g += `<line x1="${x(m.now).toFixed(1)}" x2="${x(m.now).toFixed(1)}" y1="-2" y2="${h + 2}" class="nowl"/>`;
  const tEnd = m.live ? m.now : m.turns[m.turns.length - 1].t1;
  g += `<text x="0" y="${h + 13}">${hm(m.turns[0].t0)}</text><text x="${W}" y="${h + 13}" text-anchor="end"${m.live ? ' class="now"' : ''}>${m.live ? 'now' : hm(tEnd)}</text>`;
  return `<svg class="smap-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(name)}'s steps over time">
    <defs><pattern id="smap-brk" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1" height="5" class="hb"/></pattern></defs>${g}</svg>`;
}

// The sidebar's first section: the nakama's name, a status dot and the working time; folded, only that line shows.
function mapHtml(s, entries, W) {
  const m = mapModel(s, entries);
  if (!m.turns.some((tn) => tn.steps.length || tn.subs.length)) return '';
  const sp = mapSplit(m);
  const working = ['starting', 'running'].includes(s.status), pending = S.reviews.find((r) => r.id === s.pendingReviewId && r.status === 'pending');
  const fold = !!PREF.mapFold;
  const tone = working ? 'live' : pending ? 'wait' : s.status === 'error' ? 'err' : 'ok';
  const what = working ? s.activity || 'Working' : pending ? `Waiting for you: ${pending.title}` : s.activity || STATUS_LABEL[s.status] || s.status;
  const more = m.all > m.turns.length ? ` · last ${m.turns.length} of ${m.all} turns` : '';
  const legend = MAP_ORDER.filter((k) => k === 'think' || sp.sec[k] > 0).map((k) => `<span title="${esc(`${MAP_KIND[k]} · ${fmtDur(sp.sec[k])}`)}"><i class="sw k-${k}"></i>${MAP_SHORT[k]}<b class="num">${!sp.pc[k] && sp.sec[k] > 0 ? '<1' : sp.pc[k]}%</b></span>`).join('');
  return `<div class="smap${fold ? ' fold' : ''}">
    <button class="side-sh smap-head" type="button" aria-expanded="${!fold}" title="${esc(`${what}${more}\n${fold ? 'Show' : 'Hide'} the session map`)}">
      <span class="side-cv">${ico('chevron')}</span><b class="side-name">${esc(whoName(s) || 'Agent')}</b><span class="side-sp"></span>
      <span class="smap-st ${tone}">${working ? '<span class="smap-spin"></span>' : '<i></i>'}</span><span class="side-sum num" title="Working time in the turns shown; waits for you left out">${fmtDur(sp.work)}</span>
    </button>
    ${fold ? '' : `<div class="smap-body">${mapSvg(m, s, W)}<div class="smap-lg4">${legend}</div></div>`}
  </div>`;
}

// Drawn with the transcript (renderLog) and when the sidebar opens or changes width; written only when its HTML changed.
function renderMap(s) {
  const el = $('#smap');
  if (!el) return;
  const entries = S.loading[s.id] ? [] : S.logs[s.id] || [];
  // as wide as the sidebar less its section padding; a shut sidebar has no width, so it is drawn at its usual width
  const side = $('#sd-side')?.clientWidth || 320;
  const W = Math.max(220, side - 30);
  const h = entries.length ? mapHtml(s, entries, W) : '';
  if (el._h === h) return;
  el._h = h; el.innerHTML = h; el.hidden = !h;
  sideSync();
}
function onMapClick(ev) {
  if (!ev.target.closest('.smap-head')) return;
  PREF.mapFold = !PREF.mapFold; savePref();
  const s = S.sessions.find((x) => x.id === S.sel.session);
  if (s) renderMap(s);
}
// the marks' tooltips: one floating box, like the mock (title= would wait a second and cannot be styled)
function onMapHover(ev) {
  const box = $('#smap-tip');
  if (!box) return;
  const t = ev.target.closest?.('[data-tip]');
  if (!t) { box.hidden = true; return; }
  box.textContent = t.getAttribute('data-tip'); box.hidden = false;
  const r = box.getBoundingClientRect();
  box.style.left = Math.min(ev.clientX + 12, innerWidth - r.width - 8) + 'px';
  box.style.top = (ev.clientY + 16) + 'px';
}
let mapResize = 0;
window.addEventListener('resize', () => { clearTimeout(mapResize); mapResize = setTimeout(() => { const s = S.view === 'sessions' && S.sessions.find((x) => x.id === S.sel.session); if (s) renderMap(s); }, 150); });
