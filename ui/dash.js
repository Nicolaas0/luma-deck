/* The home: what the Sessions view shows when no session is open (design/home-2026-11-15, design/home-stats-2026-12-17). In the
   middle an ASCII moon or sun, the greeting and the crew line, then loose numbers (waiting, tokens today, done, running) beside each
   active plan's limits as a small bar chart (used, 0 to 100, as Claude shows them; design/home-aesthetic-2026-12-18 "Langit"),
   and a bar per week for the last six months. The composer (the New session brief, built in
   ui/js/composer.js homeComposer) sits at the bottom. The office lives in the list panel.
   The plan limits also live as a percent in the footer, on every view.
   Loaded before the ui/js/ files; it uses their helpers (S, esc, ico, avatar, who*, money …) only when called. */

const DAY = 86400000;

// ---- plan limits -------------------------------------------------------------------------------------
async function loadUsage(force = false) {
  try { S.usage = await api(force ? 'POST' : 'GET', force ? '/api/usage/refresh' : '/api/usage'); }
  catch (e) { S.usage = { available: false, error: /not found/i.test(e.message) ? 'restart' : 'read' }; } // a server from before the deck has no /api/usage
  paintUsage();
}
// Antigravity's own limits (server/gemini.js usage): the Gemini group's 5-hour and weekly windows, same shape as S.usage.
async function loadAgUsage(force = false) {
  try { S.agUsage = await api(force ? 'POST' : 'GET', force ? '/api/gemini/usage/refresh' : '/api/gemini/usage'); }
  catch (e) { S.agUsage = { available: false, error: /not found/i.test(e.message) ? 'restart' : 'read' }; }
  paintUsage();
}
function paintUsage() {
  renderUsagePill();
  if (homeShowing()) paintHome(); // the Plan usage card; the composer is never touched
}
// used: 0-100. Calm until 80, a warning to 95, then red.
const usedTone = (used) => (used == null ? 'off' : used >= 95 ? 'err' : used >= 80 ? 'warn' : 'ok');
function untilText(iso, short = false) {
  if (!iso) return '';
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return 'resetting now';
  const mins = Math.round(ms / 60000), h = Math.floor(mins / 60), m = mins % 60; // never '1h 60m'
  if (h < 24) return `${short ? '' : 'resets in '}${h ? `${h}h ` : ''}${m}m`;
  return `${short ? '' : 'resets '}${new Date(Math.round(new Date(iso) / 60000) * 60000).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
}
// The footer's plan usage: [logo] 42% per active provider (Claude and/or Antigravity), the short window (session or 5-hour).
// The week joins in only when it runs high (80 and up) or is all that is known; both, with their reset times, are in the hover popover.
function renderUsagePill() {
  const el = $('#tb-usage');
  if (!el) return;
  const items = [];
  if (S.usage?.available) {
    const plan = S.usage.plan ? `${S.usage.plan[0].toUpperCase() + S.usage.plan.slice(1)} plan` : '';
    items.push({ id: 'claude', name: 'Claude', mark: 'claude', sub: plan, u: S.usage, hLabel: 'Current session', wLabel: 'Current week', emptyReset: '' });
  }
  if (S.gemini?.connected && S.agUsage?.available) {
    items.push({ id: 'gemini', name: 'Antigravity', mark: 'gemini', sub: S.agUsage.stale ? 'Stale' : '', u: S.agUsage, hLabel: '5-hour limit', wLabel: 'Weekly limit', emptyReset: 'Not started' });
  }
  const hide = !items.length || PREF.hideUsagePill; // Settings can turn it off
  el.hidden = hide;
  if (hide) return;
  const num = (pct, label = '') => `<span class="tb-ug-n t-${usedTone(pct)}">${label}${pct == null ? '–' : Math.round(pct)}%</span>`;
  const popRow = (label, win, empty) => {
    const pct = win?.percent ?? null, tone = usedTone(pct), fill = pct == null ? 0 : Math.max(0, Math.min(100, Math.round(pct)));
    const reset = win?.resetsAt ? untilText(win.resetsAt).replace(/^r/, 'R') : empty;
    return `<div class="tb-ug-r"><div class="tb-ug-rl"><span>${esc(label)}</span><b class="t-${tone}">${pct == null ? '–' : Math.round(pct)}%</b></div><span class="tb-ug-bar"><i class="t-${tone}" style="width:${fill}%"></i></span>${reset ? `<small>${esc(reset)}</small>` : ''}</div>`;
  };
  const html = items.map((p) => {
    const h = p.u.fiveHour?.percent ?? null, w = p.u.week?.percent ?? null;
    const hReset = untilText(p.u.fiveHour?.resetsAt) || p.emptyReset;
    const wReset = untilText(p.u.week?.resetsAt) || p.emptyReset;
    const nums = (h == null && w != null ? '' : num(h)) + (w != null && (h == null || w >= 80) ? num(w, 'week ') : '');
    const aria = `${p.name} used: ${h ?? '–'}% of the ${p.hLabel.toLowerCase()}${hReset ? ` (${hReset})` : ''}, ${w ?? '–'}% of the ${p.wLabel.toLowerCase()}${wReset ? ` (${wReset})` : ''}. Click for the home.`;
    return `<button type="button" class="tb-ug" data-prov="${p.id}" aria-label="${esc(aria)}">${providerMark(p.mark)}${nums}<div class="tb-ug-pop" role="tooltip"><div class="tb-ug-ph">${providerMark(p.mark)}<b>${esc(p.name)}</b>${p.sub ? `<span>${esc(p.sub)}</span>` : ''}</div>${popRow(p.hLabel, p.u.fiveHour, p.emptyReset)}${popRow(p.wLabel, p.u.week, p.emptyReset)}</div></button>`;
  }).join('');
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
}
const homeShowing = () => S.view === 'sessions' && !S.sel.session;
// Finished top-level sessions you have not opened: the crew line says "N sessions finished while you were away" when nothing else does.
function officeToCheck() { const { roots, kids } = sessionTree(); return roots.filter((r) => treeState(r, kids).check).length; }

// ---- what the home already knows ---------------------------------------------------------------------
const inRange = (t, a, b) => (t || 0) >= a && (t || 0) < b;
// Tokens, API-priced work and who worked, day by day over the last 26 weeks, laid out like a
// contribution graph: a column per week (Monday at the top), the current week last.
const HEAT_WEEKS = 26;
function spendFacts() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dow = (today.getDay() + 6) % 7; // 0 = Monday
  const t0 = today.getTime() - dow * DAY - (HEAT_WEEKS - 1) * 7 * DAY; // the Monday that starts the first column
  const byDay = new Map();
  for (const s of S.sessions) {
    const t = s.createdAt || 0; if (t < t0) continue;
    const k = Math.floor((t - t0) / DAY);
    const d = byDay.get(k) || byDay.set(k, { tokens: 0, cost: 0, n: 0, crew: new Map() }).get(k);
    d.tokens += s.tokens || 0; d.cost += s.cost || 0; d.n++;
    if (s.nakamaId && !d.crew.has(s.nakamaId)) d.crew.set(s.nakamaId, s);
  }
  const weeks = Array.from({ length: HEAT_WEEKS }, (_, w) => Array.from({ length: 7 }, (_, r) => {
    const start = t0 + (w * 7 + r) * DAY, d = byDay.get(w * 7 + r);
    return { start, future: start > today.getTime(), isToday: start === today.getTime(), tokens: d?.tokens || 0, cost: d?.cost || 0, n: d?.n || 0, crew: d ? [...d.crew.values()] : [] };
  }));
  const all = weeks.flat();
  const sum = (k) => all.reduce((a, d) => a + d[k], 0);
  const max = Math.max(...all.map((d) => d.tokens), 0) || 1;
  return { weeks, t0, tokens: sum('tokens'), cost: sum('cost'), max, today: all.find((d) => d.isToday) || { tokens: 0, cost: 0, n: 0 } };
}
// Per nakama: working now, waiting on you, or resting, and this week's sessions.
function crewFacts() {
  const wk = Date.now() - 7 * DAY;
  return S.nakama.map((n) => {
    const mine = S.sessions.filter((s) => s.nakamaId === n.id);
    return {
      n,
      live: mine.find((s) => STATUS_TONE[s.status] === 'live'),
      wait: mine.find((s) => STATUS_TONE[s.status] === 'wait'),
      last: Math.max(0, ...mine.map((s) => s.updatedAt || s.createdAt || 0)),
      week: mine.filter((s) => (s.createdAt || 0) >= wk).length,
    };
  });
}

// ---- the home ---------------------------------------------------------------------------------------
function greeting() {
  const h = new Date().getHours();
  return h < 4 ? 'Up late' : h < 6.5 ? 'Up early' : h < 11 ? 'Good morning' : h < 18 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Up late';
}
// "Good afternoon, Rani." with the saved name (Setup, settings.userName), "Good afternoon." without one.
const helloHtml = (name) => { const n = String(name || '').trim(); return `${esc(greeting())}${n ? `, <bdi>${esc(n)}</bdi>` : ''}.`; };
// the head of the home and of setup's preview of it
const homeHeadMarkup = (name, line) => `<header class="hm-head"><h2 class="hm-hi">${helloHtml(name)}</h2><p class="hm-live">${esc(line)}</p></header>`;
// The greeting and the crew line from the office (who needs you, who failed, who works).
const homeHeadHtml = (f) => homeHeadMarkup(S.settings?.userName, f.line);
// the card heads' icons: line icons from ICONS (the 8x8 pixel glyphs went with the T3 look, design/t3-theme-2026-12-16)
const GLYPH = { bell: 'inbox', today: 'clock', bars: 'gauge', grid: 'activity' };
const glyph = (k) => ico(GLYPH[k] || k).replace('<svg ', '<svg class="glyph" ');
const cardHead = (id, g, title, right = '') => `<div class="hm-ch">${glyph(g)}<span id="${id}">${title}</span><span class="r">${right}</span></div>`;

// The home is one narrow block (design/home-compact-2026-12-19, design 5 "Cakrawala" with sun 2 "Senja"): an ASCII picture of the
// sun (or the moon) behind a skyline of the six months, the greeting, one line of four facts (waiting, done today, running, tokens
// today), then a row per active plan with its limits as pips. The long story is in each title. Stars behind it at night.
// Waiting on you: how many are pending and the newest one's kind. One item opens it, more open the inbox on Pending.
function waitSeg() {
  const list = pendingReviews().slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)), r = list[0];
  const kind = r ? String(TYPE_LABEL[r.type] || r.type || 'item').toLowerCase() : '';
  const tip = r
    ? `${r.title || ''}${[whoName(r), r.sessionTitle].filter(Boolean).length ? ` · ${[whoName(r), r.sessionTitle].filter(Boolean).join(' · ')}` : ''} · ${ago(r.createdAt)}${list.length > 1 ? ` · ${list.length - 1} more waiting` : ''}`
    : 'Inbox zero. Agents post here when they hand in work, have a question or need a permission.';
  const value = r ? `<b class="t-warn">${list.length}</b><span>${esc(list.length > 1 ? 'waiting on you' : `${kind} waiting`)}</span>` : '<b class="off">0</b><span>waiting on you</span>';
  return `<button type="button" class="hm-fact hm-wait" id="hm-inbox"${r && list.length === 1 ? ` data-review="${esc(r.id)}"` : ''} title="${esc(tip)}">${value}</button>`;
}
// Today: running now and done today, both top-level sessions (one team run counts once), and the day's tokens and price.
// "Done" is approximate: there is no finishedAt, so it counts top-level sessions created today that are done now.
function todayFacts(f = spendFacts()) {
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  return {
    running: S.sessions.filter((s) => !s.parentId && LIVE.includes(s.status)).length,
    done: S.sessions.filter((s) => !s.parentId && (s.createdAt || 0) >= t0.getTime() && s.status === 'done').length,
    tokens: f.today.tokens, cost: f.today.cost, n: f.today.n,
  };
}
const factNum = (n) => `<b${n ? '' : ' class="off"'}>${n}</b>`;
function todaySegs(t) {
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return [
    `<div class="hm-fact hm-today" title="${esc(`${date}: ${t.done} done (top-level sessions)`)}">${factNum(t.done)}<span>done today</span></div>`,
    `<div class="hm-fact hm-run" title="${esc(`${t.running} running now (top-level sessions)`)}">${factNum(t.running)}<span>running</span></div>`,
  ];
}
function spendSeg(t) {
  const value = t.tokens ? `<b>${fmtTok(t.tokens, false)}</b><span>tokens · ${money(t.cost)}</span>` : '<b class="off">0</b><span>tokens today</span>';
  return `<div class="hm-fact hm-spend" title="${esc(t.tokens ? `${fmtTok(t.tokens)} today, ${money(t.cost)} at API prices` : 'No tokens yet today')}">${value}</div>`;
}
// Claude was known to be off and Antigravity is on. A check that failed is not "off".
const geminiOnlyNow = () => !!(S.claude?.checked && !S.claude.connected && !S.claude.error && S.gemini?.connected);
// Both providers active: a segment each. One provider: its segment alone.
const homeBento = () => !!(S.gemini?.connected && !geminiOnlyNow());
// A plan's limits the way Claude's own /usage shows them: how much is used, 0 to 100. The short window (session or 5-hour) first,
// the week after it; amber from 80, red from 95. Why a plan cannot be read takes the place of the pips, the long story is the title.
function limitSeg(u, prov) {
  const claude = prov === 'claude', name = claude ? 'Claude' : 'Antigravity', hLabel = claude ? 'Session' : '5-hour';
  const refresh = `<button type="button" class="hm-go" id="${claude ? 'dash-refresh' : 'ag-refresh'}" title="Read ${name}’s limits again" aria-label="Read ${name}’s limits again">${ico('restart')}</button>`;
  const pct = (w) => (w?.percent == null ? null : Math.max(0, Math.min(100, Math.round(w.percent))));
  // a window: its short name, ten pips (any use lights the first one), the number
  const pips = (p) => Array.from({ length: 10 }, (_, i) => `<i${p && i < Math.max(1, Math.round(p / 10)) ? ' class="on"' : ''}></i>`).join('');
  const col = (p, k) => `<span class="hm-win t-${usedTone(p)}"><span class="k">${k}</span><span class="hm-pips">${pips(p)}</span><b>${p == null ? '–' : `${p}%`}</b></span>`;
  let h = null, w = null, why = '', tip;
  if (!u) { why = '<i class="spark"></i>reading…'; tip = `Reading ${name}’s limits`; }
  else if (!u.available) {
    const [t, d, short] = u.error === 'restart'
      ? ['Restart Luma once to read these limits', 'The server running now is from before them. Quit from the tray icon and open Luma again.', 'restart once']
      : u.error && (!claude || u.plan == null) ? ['Could not read the limits just now', 'It tries again in a couple of minutes.', 'try again soon']
      // a plan login whose numbers Claude did not send (its usage service can answer "rate limited" for a few minutes)
      : claude && u.plan ? ['Claude did not send your plan limits just now', `Your ${u.plan[0].toUpperCase() + u.plan.slice(1)} plan is fine. Claude's usage service is busy; Luma tries again in 10 minutes.`, 'busy, retrying']
      : claude ? ['Plan limits are not available', 'They show for a claude.ai plan login. With an API key there is no plan to run out of.', 'no plan limits']
      : ['Limits are not available', 'The Antigravity CLI did not report limits for the Gemini models.', 'not reported'];
    why = esc(short); tip = `${t}. ${d}`;
  } else {
    h = pct(u.fiveHour); w = pct(u.week);
    const reset = (win, empty) => (win?.resetsAt ? untilText(win.resetsAt) : empty);
    tip = [claude && u.plan ? `${u.plan[0].toUpperCase() + u.plan.slice(1)} plan` : '', `${hLabel}: ${h ?? '–'}% used${reset(u.fiveHour, claude ? '' : 'not started') ? `, ${reset(u.fiveHour, 'not started')}` : ''}`, `Week: ${w ?? '–'}% used${reset(u.week, '') ? `, ${reset(u.week, '')}` : ''}`].filter(Boolean).join('\n');
  }
  return `<div class="hm-lim pv-${claude ? 'claude' : 'gem'}" title="${esc(tip)}"><span class="hm-ln">${providerMark(prov)}${name}${refresh}</span>${why ? `<span class="hm-why">${why}</span>` : `${col(h, claude ? 'ses' : '5h')}${col(w, 'wk')}`}</div>`;
}
// The picture over the greeting: by day a retro sun sitting on the horizon, cut by bands of '=' (yellow on top to pink at the
// bottom), by night the lit moon; on the right one building per week of the six months, as tall as its tokens, this week in front,
// on a ground line. Each building and its patch of ground carry data-w, so a hover names the week (wireWeeks), empty weeks too.
function horizonArt(tokens, day) {
  const W = 44, GROUND = 16, X0 = 14, TALL = 9, CX = 17, [CY, R] = day ? [15, 8.4] : [12, 6.6];
  const g = Array.from({ length: GROUND + 1 }, () => Array.from({ length: W }, () => [' ', '']));
  for (let r = 0; r < GROUND; r++) {
    for (let c = 0; c < W; c++) {
      const dx = (c - CX) * .6, dy = r - CY, d = Math.hypot(dx, dy); // a character is about 0.6 as wide as it is tall
      if (d >= R) continue;
      if (day) {
        const o = r - Math.ceil(CY - R); // rows down from the top of the disc: solid on top, bands lower down
        if ([1, 1, 1, 1, 0, 1, 1, 0, 1][o]) g[r][c] = ['=', `s${Math.min(5, Math.round(o * .68))}`];
      } else {
        // a sphere lit from behind on the right, so a crescent shows, with three craters
        const nx = dx / R, ny = dy / R, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        let l = nx * .9 - ny * .15 + nz * .25;
        for (const [kx, ky, kr] of [[3.2, -2, 1.3], [4.4, 2.2, .9], [2, 3.8, .8]]) if (Math.hypot(dx - kx, dy - ky) < kr) l -= .22;
        if (l > .05) g[r][c] = ['.:-=+*#%@'[Math.min(8, Math.floor(l * 9))], 'moon'];
      }
    }
  }
  const max = Math.max(...tokens, 0) || 1, last = tokens.length - 1;
  tokens.forEach((v, i) => {
    const h = v ? Math.max(1, Math.round((v / max) * TALL)) : 0, cls = `wb${i === last ? ' now' : ''}`;
    for (let k = 1; k <= h; k++) g[GROUND - k][X0 + i] = [k === h ? '=' : '#', cls, i];
  });
  for (let c = 0; c < W; c++) { const i = c - X0; g[GROUND][c] = i >= 0 && i <= last ? ['¯', 'wb g', i] : ['¯', 'g']; }
  while (g.length > 1 && g[0].every(([ch]) => ch === ' ')) g.shift();
  // a week's cell is its own element; the rest goes in runs of one colour
  return g.map((row) => {
    let s = '', cur = '';
    for (const [ch, cls, w] of row) {
      if (w != null) { if (cur) s += '</span>'; cur = ''; s += `<i class="${cls}" data-w="${w}">${ch}</i>`; continue; }
      if (cls !== cur) { if (cur) s += '</span>'; if (cls) s += `<span class="${cls}">`; cur = cls; }
      s += ch;
    }
    return s + (cur ? '</span>' : '');
  }).join('\n');
}
// The six months as the skyline (horizonArt) with the totals under it. Hover a building: the heatmap's old tooltip names the week,
// its tokens, price and crew.
function weeksLine(f, day) {
  const weeks = f.weeks.map((wk) => {
    const days = wk.filter((d) => !d.future), crew = new Map();
    for (const d of days) for (const s of d.crew) if (!crew.has(s.nakamaId)) crew.set(s.nakamaId, s);
    return { start: wk[0].start, tokens: days.reduce((a, d) => a + d.tokens, 0), cost: days.reduce((a, d) => a + d.cost, 0), n: days.reduce((a, d) => a + d.n, 0), crew: [...crew.values()] };
  });
  const last = weeks.length - 1;
  const tips = weeks.map((w, i) => ({
    t: i === last ? 'This week' : `Week of ${new Date(w.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
    v: w.n ? `${fmtTok(w.tokens)} · ${money(w.cost)}` : 'No sessions',
    n: w.n, faces: w.crew.slice(0, 5).map((s) => ({ name: whoName(s), color: whoColor(s), icon: whoIcon(s) })),
  }));
  const total = f.tokens ? `${fmtTok(f.tokens, false)} tokens · ${money(f.cost)}` : 'Nothing yet';
  return `<pre class="hm-hz wbars${day ? '' : ' night'}" role="img" aria-label="Tokens per week over the last six months: ${esc(total)}" data-tips='${JSON.stringify(tips).replace(/'/g, '&#39;')}'>${horizonArt(weeks.map((w) => w.tokens), day)}</pre><div class="hm-cap"><span class="hm-wl">6 months</span> · <span class="hm-wt" title="At API prices">${esc(total)}</span></div><div class="htip" role="tooltip"><b></b><span class="hv"></span><span class="hw"></span></div>`;
}
// Hover a week: the tooltip sits over the top of its building (kept inside the block), with the crew's faces.
function wireWeeks(el) {
  const bars = $('.wbars', el); if (!bars) return;
  const tips = JSON.parse(bars.dataset.tips || '[]'), tip = $('.htip', el);
  bars.onmouseover = (e) => {
    const hit = e.target.closest('.wb[data-w]'); if (!hit) return;
    const d = tips[Number(hit.dataset.w)]; if (!d) return;
    const cells = $$(`.wb[data-w="${hit.dataset.w}"]`, bars), c = cells[0]; // the first in the text is the top of the building
    $('b', tip).textContent = d.t;
    $('.hv', tip).textContent = d.v;
    $('.hw', tip).innerHTML = d.n ? `${d.faces.map((f) => avatar(f.name, f.color, 'sm', f.icon)).join('')}<span>${d.n} session${d.n > 1 ? 's' : ''}</span>` : '';
    tip.classList.add('on');
    const r = c.getBoundingClientRect(), hr = el.getBoundingClientRect(), w = tip.offsetWidth;
    const x = Math.max(w / 2 + 2, Math.min(hr.width - w / 2 - 2, r.left - hr.left + r.width / 2));
    tip.style.left = `${x}px`; tip.style.top = `${r.top - hr.top}px`;
    tip.style.setProperty('--ax', `${r.left - hr.left + r.width / 2 - x}px`); // the arrow stays on the bar when the box is clamped
    for (const x2 of $$('.wb.hot', bars)) x2.classList.remove('hot');
    for (const x2 of cells) x2.classList.add('hot');
  };
  bars.onmouseleave = () => { tip.classList.remove('on'); for (const x of $$('.wb.hot', bars)) x.classList.remove('hot'); };
}
function homeCards(f = spendFacts()) {
  const t = todayFacts(f);
  const lims = homeBento() ? [limitSeg(S.usage, 'claude'), limitSeg(S.agUsage, 'gemini')] : [geminiOnlyNow() ? limitSeg(S.agUsage, 'gemini') : limitSeg(S.usage, 'claude')];
  const [done, run] = todaySegs(t);
  return [waitSeg(), done, run, spendSeg(t), ...lims]; // the facts share one line, each plan gets a row (ui/style.css)
}
// Stars for the night sky: fixed places (a seeded random, so they never jump on a redraw), a slow twinkle in CSS only.
function starsHtml() {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 64 }, (_, i) => `<i style="left:${(rnd() * 100).toFixed(1)}%;top:${(rnd() * 100).toFixed(1)}%;animation-delay:-${(rnd() * 6).toFixed(1)}s">${'.·+*'[Math.floor(rnd() * 4)]}</i>`).join('');
}
const isDaytime = () => { const h = new Date().getHours(); return h >= 6 && h < 18; };
// The home is built once and kept: while a session is open it waits on a hidden shelf (ui/js/new-session.js homeToShelf) and comes back whole.
function renderHome(el) {
  if (setupShowing() && !setupIsRerun()) return; // a first run has no home yet: it is built from what setup saves
  let home = $('#home');
  if (!home) {
    home = document.createElement('div'); home.id = 'home'; home.className = 'scroll hm-scroll';
    // the picture, the greeting and the facts in the middle, the composer at the bottom (design/home-compact-2026-12-19)
    home.innerHTML = `<div class="hm-col"><div class="hm-stars" aria-hidden="true">${starsHtml()}</div><main class="home"><div class="hm-mid"><div class="hm-weeks heat"></div><header class="hm-head"></header><section class="hm-cards" aria-label="Today at a glance"></section></div><div class="hm-slot"></div></main></div>`;
    el.replaceChildren(home);
    homeComposer(home); home._prefill = S.composing; // ui/js/composer.js: the brief, the chip, the menu and the creatures
  }
  if (home.parentNode !== el) el.replaceChildren(home);
  el.dataset.key = '__home';
  if (S.composing && home._prefill !== S.composing) { home._prefill = S.composing; home._ns.prefill(S.composing); }
  paintHome();
}
// Redraw only what changed, as strings: the greeting and live line, then each segment of the strip on its own (a swap loses focus
// inside that segment only), then the picture (its sun or moon and its weeks). Never the composer, so the 30 s timer and every
// session, review, usage, office or settings event leave a typed brief alone.
function paintHome() {
  const home = $('#session-detail #home'); if (!home) return;
  const head = homeHeadHtml(officeNow(null, officeToCheck()));
  if (home._head !== head) { $('.hm-head', home).outerHTML = head; home._head = head; }
  const day = isDaytime();
  if (home._day !== day) { home._day = day; home.classList.toggle('night', !day); }
  const f = spendFacts(), cards = homeCards(f), box = $('.hm-cards', home), old = home._cards || [];
  box.style.setProperty('--n', cards.length);
  while (box.children.length > cards.length) box.lastElementChild.remove();
  cards.forEach((c, i) => { if (old[i] === c) return; const cur = box.children[i]; if (cur) cur.outerHTML = c; else box.insertAdjacentHTML('beforeend', c); });
  home._cards = cards;
  const weeks = weeksLine(f, day), wl = $('.hm-weeks', home);
  if (home._weeks !== weeks) { wl.innerHTML = weeks; home._weeks = weeks; wireWeeks(wl); }
  $('#dash-refresh', home) && ($('#dash-refresh', home).onclick = (ev) => { const b = ev.currentTarget; b.classList.add('spin'); loadUsage(true).finally(() => b.classList.remove('spin')); }); // unchanged numbers keep the segment, so stop the spin here
  $('#ag-refresh', home) && ($('#ag-refresh', home).onclick = (ev) => { const b = ev.currentTarget; b.classList.add('spin'); loadAgUsage(true).finally(() => b.classList.remove('spin')); });
  // one item waiting opens it; none or more open the inbox on Pending
  $('#hm-inbox', home).onclick = (ev) => {
    const id = ev.currentTarget.dataset.review;
    if (id) return openReview(id);
    S.inboxFilter = 'pending'; S.sel.review = null;
    $$('#inbox-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === 'pending'));
    showView('inbox');
  };
  home._ns?.sync(); // the crew or the teams changed: the chip, the creatures
}
