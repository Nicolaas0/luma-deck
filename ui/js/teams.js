// ---- teams: a lead and a lineup, each seat with its own model for this team ---------------------------------------
// Settings stack Class → Nakama → Team seat. A seat left on "Own" keeps the aura's setting.
const SEAT_FIELDS = ['model', 'subagentModel', 'deepSubagentModel', 'effort'];
const SEAT_OPEN = new Set(); // which seats have "Workers, Thinker, Effort" unfolded; survives redraws
const TIERS = ['fable', 'opus', 'sonnet', 'haiku', 'gemini'];
const tierOf = (m) => (/^gemini|fable|opus|sonnet|haiku/.exec(String(m || '').toLowerCase()) || ['sonnet'])[0];
const priceOf = (m) => S.meta.prices?.[tierOf(m)] || { tier: 'sonnet', label: 'Sonnet', in: 2, out: 10, level: 2 };
const tierDots = (m) => { const l = priceOf(m).level; return `<span class="dots" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i class="${i <= l ? 'on' : ''}"></i>`).join('')}</span>`; };
const priceText = (p) => (p?.quota ? "uses the Google account's quota" : `$${p?.in} in / $${p?.out} out per million tokens`);
const tierChip = (m) => `<span class="tier t-${tierOf(m)}" title="${esc(m)} · ${priceText(priceOf(m))}">${tierDots(m)}${esc(priceOf(m).label)}</span>`;

// The settings a seat runs with: the aura's own (class + overrides), then the seat.
function seatResolved(seat) {
  const n = S.nakama.find((x) => x.id === seat.nakamaId);
  const r = n ? resolved(n) : {};
  for (const k of SEAT_FIELDS) if (seat[k]) r[k] = seat[k];
  return r;
}
function teamSeats(t) {
  return (t.seats || []).map((seat) => ({ seat, n: S.nakama.find((x) => x.id === seat.nakamaId), lead: seat.nakamaId === t.leadId })).filter((x) => x.n)
    .sort((a, b) => b.lead - a.lead);
}
// Price per output token of each seat, as a share of the lineup: where the money goes if every seat did the same work.
function costShape(t) {
  const seats = teamSeats(t).map((x) => ({ ...x, model: seatResolved(x.seat).model, out: priceOf(seatResolved(x.seat).model).out }));
  const total = seats.reduce((a, x) => a + x.out, 0) || 1;
  // Gemini seats cost no money, so the comparison with all-Fable is over the Claude seats alone.
  const paid = seats.filter((x) => providerOf(x.model) === 'claude').length;
  const fable = (S.meta.prices?.fable?.out || 40) * (paid || 1);
  return { seats: seats.map((x) => ({ ...x, share: x.out / total })), index: Math.round((total / fable) * 100), paid, quota: seats.length - paid };
}
function costText(t) {
  const sh = costShape(t);
  if (!sh.quota) return `${sh.index}% of all-Fable`;
  return sh.paid ? `Claude seats ${sh.index}% of all-Fable + Antigravity quota` : 'Antigravity quota';
}
function shapeBar(t, size = '') {
  const sh = costShape(t);
  if (!sh.seats.length) return '';
  return `<div class="shape ${size}" role="img" aria-label="Cost by seat: ${esc(sh.seats.map((x) => `${x.n.name} ${priceOf(x.model).label} ${Math.round(x.share * 100)}%`).join(', '))}">${sh.seats.map((x) => `<i class="t-${tierOf(x.model)}" style="flex-grow:${Math.max(x.share, 0.004)}" title="${esc(x.n.name)} · ${esc(priceOf(x.model).label)} · ${Math.round(x.share * 100)}% of the lineup's price"></i>`).join('')}</div>`;
}
// ---- run budget: in tokens or in money, switchable, each shown with its counterpart ----
// Tokens = every token the lead and its sessions read or write, cached reads included.
// Only the chosen unit is enforced; the other is an estimate at the team's rate.
const fmtTok = (n, word = true) => { n = Number(n) || 0; const v = n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)); return word ? `${v} tokens` : v; };
const budgetUnit = (t) => t?.budgetUnit || (Number(t?.budgetUsd) ? 'usd' : 'tokens');
const budgetCap = (t) => (budgetUnit(t) === 'tokens' ? Number(t.budgetTokens) || 0 : Number(t.budgetUsd) || 0);
const fmtBudget = (unit, v) => (unit === 'tokens' ? fmtTok(v) : money(v));
const budgetLabel = (t) => (budgetCap(t) ? `${fmtBudget(budgetUnit(t), budgetCap(t))} a run` : 'no cap');
// What a million tokens costs for one model, for the usual split of an agent session.
function usdPerM(model) {
  const p = priceOf(model), x = S.meta.tokenMix || { cacheRead: 0.85, cacheWrite: 0.08, input: 0.04, output: 0.03 };
  return p.in * (x.cacheRead * 0.1 + x.cacheWrite * 1.25 + x.input) + p.out * x.output;
}
// The team's rate in dollars per million tokens: from its own finished runs once it has some,
// otherwise estimated from the lineup's models.
function teamRate(t) {
  const done = S.sessions.filter((s) => s.teamId === t.id && s.provider !== 'gemini' && !LIVE.includes(s.status) && s.tokens > 0 && s.cost > 0);
  const tok = done.reduce((a, s) => a + s.tokens, 0), usd = done.reduce((a, s) => a + s.cost, 0);
  if (tok >= 200000) { const runs = new Set(done.map((s) => s.runId)).size; return { perM: (usd / tok) * 1e6, from: `this team's rate from ${runs} past run${runs === 1 ? '' : 's'}` }; }
  const seats = teamSeats(t);
  const paid = seats.filter((x) => providerOf(seatResolved(x.seat).model) === 'claude');
  const perM = paid.length ? paid.reduce((a, x) => a + usdPerM(seatResolved(x.seat).model), 0) / paid.length : usdPerM('sonnet');
  return { perM, from: "an estimate from the lineup's models" };
}
const toUsd = (tokens, rate) => (tokens / 1e6) * rate.perM;
const toTokens = (usd, rate) => (rate.perM ? (usd / rate.perM) * 1e6 : 0);
const runUse = (runId) => { const r = S.sessions.filter((s) => s.runId === runId); return { usd: r.reduce((a, s) => a + (s.cost || 0) + (s.liveCost || 0), 0), tokens: r.reduce((a, s) => a + (s.tokens || 0), 0) }; };

function teamStats(t) {
  const ss = S.sessions.filter((s) => s.teamId === t.id);
  const roots = ss.filter((s) => s.runId === s.id).sort((a, b) => b.createdAt - a.createdAt);
  const spent = ss.reduce((a, s) => a + (s.cost || 0) + (s.liveCost || 0), 0);
  const tokens = ss.reduce((a, s) => a + (s.tokens || 0), 0);
  const last = roots[0];
  return { runs: roots.length, live: new Set(ss.filter((s) => LIVE.includes(s.status)).map((s) => s.runId)).size, spent, tokens, avg: roots.length ? spent / roots.length : 0, last, lastUse: last ? runUse(last.runId) : null };
}
// The team run in a session head, short (owner's ask 2026-12-16): with a budget, a small meter and the share used;
// without one, the run's money. The full numbers are the tooltip.
function runChipHtml(s) {
  const use = runUse(s.runId);
  const unit = budgetUnit(s), cap = budgetCap(s);
  const tip = `Team run, the lead and every session it spawned: ${money(use.usd)} · ${fmtTok(use.tokens)}`;
  if (!cap) return `<span class="sd-chip run" title="${esc(tip)}">${ico('flag')}${money(use.usd)}</span>`;
  const spent = unit === 'tokens' ? use.tokens : use.usd;
  const pct = Math.min(100, Math.round((spent / cap) * 100));
  const tone = spent >= cap ? 'err' : pct >= 75 ? 'warn' : 'ok';
  const how = unit === 'tokens' ? 'Every token read or written, cached reads included.' : 'Turns still running are estimated from tokens.';
  return `<span class="sd-chip run runbud ${tone}" title="${esc(`${tip}. ${fmtBudget(unit, spent)} of the ${fmtBudget(unit, cap)} budget. ${how}`)}"><span class="m"><i style="width:${pct}%"></i></span><b>${pct}%</b></span>`;
}
function crest(t, size = '') {
  const lead = S.nakama.find((n) => n.id === t.leadId);
  return `<span class="crest ${size}" style="--tm:${esc(t.color || 'var(--st-draft)')}" aria-hidden="true">${lead?.icon ? `<img src="${iconUrl(lead.icon)}" alt="">` : `<b>${esc(initials(t.name || '?'))}</b>`}</span>`;
}
// What a team run may spend, in words: the New session stage shows it as the price line's tooltip.
function teamBudgetText(t) {
  const sh = costShape(t);
  return `${budgetCap(t) ? (() => { const r = teamRate(t), u = budgetUnit(t), c = budgetCap(t); return `Run budget ${fmtBudget(u, c)} (about ${u === 'tokens' ? money(toUsd(c, r)) : fmtTok(toTokens(c, r))}). Once the run has used it, the lead can start no more sessions.`; })() : 'No run budget set.'} Price level ${sh.quota ? costText(t) : `${sh.index}% of an all-Fable lineup`}.`;
}

// ---- tags: what a team is for (Research or Tasks) and how hard it goes. A label only. ----
const TEAM_TAGS_FALLBACK = [{ id: 'research', label: 'Research', levels: ['normal', 'high'] }, { id: 'tasks', label: 'Tasks', levels: ['low', 'normal', 'high'] }];
const teamTags = () => S.meta.teamTags || TEAM_TAGS_FALLBACK;
const LEVEL_RANK = { low: 1, normal: 2, high: 3 };
const tagLevelLabel = (l) => (l ? l[0].toUpperCase() + l.slice(1) : '');
const tagKindLabel = (k) => teamTags().find((x) => x.id === k)?.label || k;
const levelBars = (l) => `<span class="dots" aria-hidden="true">${[1, 2, 3].map((i) => `<i class="${i <= (LEVEL_RANK[l] || 0) ? 'on' : ''}"></i>`).join('')}</span>`;
function tagChip(tag) {
  if (!tag) return '';
  return `<span class="ttag k-${esc(tag.kind)}" title="Tag: ${esc(tagKindLabel(tag.kind))}, ${esc(tag.level)} level">${levelBars(tag.level)}${esc(tagKindLabel(tag.kind))}<b>${esc(tagLevelLabel(tag.level))}</b></span>`;
}
// Teams by tag kind, levels low to high inside each; untagged teams last.
function teamGroups() {
  const byLevel = (a, b) => (LEVEL_RANK[a.tag?.level] || 0) - (LEVEL_RANK[b.tag?.level] || 0) || a.name.localeCompare(b.name);
  const groups = teamTags().map((k) => ({ id: k.id, label: k.label, teams: S.teams.filter((t) => t.tag?.kind === k.id).sort(byLevel) }));
  const rest = S.teams.filter((t) => !groups.some((g) => g.id === t.tag?.kind));
  if (rest.length) groups.push({ id: '', label: 'No tag', teams: rest });
  return groups.filter((g) => g.teams.length);
}

function renderTeams(listOnly) {
  teamList();
  if (!listOnly) teamEditor();
}
function teamList() {
  const list = $('#team-list');
  if (!S.teams.length) {
    list.innerHTML = `<div class="empty">${ico('flag')}<div class="t-title">No teams yet</div><p>A team is a lead plus the auras it may hand work to, each on the model you pick for this team.</p></div>`;
    return;
  }
  const row = (t) => {
    const st = teamStats(t), sh = costShape(t), lead = S.nakama.find((n) => n.id === t.leadId);
    return `<button class="row tm ${fresh('tm:' + t.id)} ${S.sel.team === t.id ? 'sel' : ''}" data-id="${t.id}">
      ${crest(t)}
      <span class="tm-b">
        <span class="head"><span class="title">${esc(t.name)}</span>${st.live ? `<span class="pill live"><span class="dot"></span>${st.live} running</span>` : `<span class="lvl" title="Price per token against the same lineup all on Fable">${sh.quota ? `${sh.paid ? `${sh.index}% + ` : ''}Antigravity` : `${sh.index}% of Fable`}</span>`}</span>
        ${t.tag ? `<span class="tm-tag">${tagChip(t.tag)}</span>` : ''}
        ${t.motto ? `<span class="act">${esc(t.motto)}</span>` : ''}
        ${shapeBar(t, 'thin')}
        <span class="sub">${lead ? `<span>${ico('crown')}<b>${esc(lead.name)}</b></span><span class="sep"></span>` : ''}<span>${sh.seats.length} seat${sh.seats.length === 1 ? '' : 's'}</span><span class="sep"></span><span>${budgetLabel(t)}</span>${st.runs ? `<span class="sep"></span><span>${st.runs} run${st.runs === 1 ? '' : 's'}</span>` : ''}</span>
      </span>
    </button>`;
  };
  const groups = teamGroups();
  // Group headers only once a tag is in use; a list of untagged teams stays a plain list.
  list.innerHTML = groups.some((g) => g.id)
    ? groups.map((g) => `<div class="grp"><span class="g-n">${esc(g.label)}</span><span class="n">${g.teams.length}</span></div>${g.teams.map(row).join('')}`).join('')
    : S.teams.map(row).join('');
  $$('.row', list).forEach((r) => r.onclick = async () => { if (S.sel.team === r.dataset.id || !(await leaveEditor('team'))) return; S.teamDirty = false; S.sel.team = r.dataset.id; renderTeams(); });
}

function teamEditor() {
  const el = $('#team-detail');
  if (S.view === 'teams') syncHash();
  const saved = S.teams.find((x) => x.id === S.sel.team);
  S.teamDirty = false; EDITING.team = null; // a fresh render shows what is saved
  if (!saved && S.sel.team !== 'new') {
    el.dataset.key = '';
    el.innerHTML = `<div class="detail-fill"><div class="empty">${ico('flag')}<div class="t-title">Pick a team, or make one</div><p>Put a lead on a strong model and the rest on cheaper ones. Start a session with the team and the lead hands work only to its lineup, within the run budget.</p></div></div>`;
    return;
  }
  const colors = S.meta.colors || ['#24476b'];
  const lead0 = S.nakama.find((n) => n.classId === 'orchestrator') || S.nakama[0];
  // A working copy: clicks change it, Save sends it.
  const t = saved ? JSON.parse(JSON.stringify(saved)) : { name: '', motto: '', color: colors[(S.teams.length + 2) % colors.length], budgetUnit: 'tokens', budgetTokens: 5_000_000, budgetUsd: 0, leadId: lead0?.id || '', seats: lead0 ? [{ nakamaId: lead0.id }] : [] };
  const key = el.dataset.key; el.dataset.key = saved?.id || 'new';
  const st = saved ? teamStats(saved) : null;
  el.innerHTML = `
    <div class="scroll"><form class="form wide ${key !== (saved?.id || 'new') ? 'enter' : ''}" id="tm" data-kind="team">
      <div class="dhead ed">
        <div class="idn"><span id="tm-crest">${crest(t, 'lg')}</span><div><h2 class="t-head">${saved ? esc(saved.name) : 'New team'}</h2><div class="who" id="tm-who"></div></div></div>
        ${headActions({ del: saved && { id: 'tm-delete', title: 'Delete team' }, go: saved && { id: 'tm-start', icon: 'play', label: 'Start a run' }, saveId: 'tm-save', isNew: !saved, noun: 'team' })}
      </div>
      ${st ? `<div class="stats four">
        <div class="stat${st.runs ? '' : ' zero'}"><div class="l">${ico('flag')}Runs</div><div class="v">${st.runs}</div><div class="s">${st.runs === 1 ? 'run started' : 'runs started'}</div></div>
        <div class="stat${st.live ? ' live' : ' zero'}"><div class="l">${ico('activity')}Running now</div><div class="v">${st.live}${st.live ? '<i class="pulse" aria-hidden="true"></i>' : ''}</div><div class="s">${st.live ? 'in progress' : 'idle'}</div></div>
        <div class="stat${st.spent ? '' : ' zero'}"><div class="l">${ico('wallet')}Spent</div><div class="v">${money(st.spent)}</div><div class="s">${st.runs ? `${fmtTok(st.tokens)} · ${money(st.avg)} a run` : 'all runs'}</div></div>
        ${(() => {
          if (!st.last) return `<div class="stat zero"><div class="l">${ico('gauge')}Last run</div><div class="v">—</div><div class="s">none yet</div></div>`;
          const u = budgetUnit(st.last), cap = budgetCap(st.last), used = u === 'tokens' ? st.lastUse.tokens : st.lastUse.usd;
          const v = u === 'tokens' ? fmtTok(used, false) : money(used);
          if (!cap) return `<div class="stat"><div class="l">${ico('gauge')}Last run</div><div class="v">${money(st.lastUse.usd)}</div><div class="s">${fmtTok(st.lastUse.tokens)} · no budget</div></div>`;
          return `<div class="stat"><div class="l">${ico('gauge')}Last run</div><div class="v">${v}</div><div class="meter ${used >= cap ? 'over' : ''}" role="img" aria-label="${fmtBudget(u, used)} of ${fmtBudget(u, cap)}"><i style="width:${Math.min(100, Math.round((used / cap) * 100))}%"></i></div><div class="s">of ${fmtBudget(u, cap)}</div></div>`;
        })()}
      </div>` : ''}
      <div class="box">
        <h3>Team</h3>
        <div class="grid2">
          <div><label for="tm-name">Name</label><input type="text" id="tm-name" value="${esc(t.name)}" maxlength="40" required placeholder="e.g. Low budget"></div>
          <div><label for="tm-motto">Motto <span class="hint-in">one line, shown to the lead</span></label><input type="text" id="tm-motto" value="${esc(t.motto || '')}" maxlength="120" placeholder="e.g. Opus thinks, Sonnet builds, Haiku reads."></div>
        </div>
        <label id="tm-tag-l">Tag <span class="hint-in">what the team is for and how hard it goes; a label only, models and budget stay as set</span></label>
        <div class="tagpick" id="tm-tag" role="radiogroup" aria-labelledby="tm-tag-l"></div>
        <label id="tm-color-l">Colour</label>
        <div class="swatches" role="radiogroup" aria-labelledby="tm-color-l">${colors.map((col) => `<button type="button" class="sw" role="radio" aria-checked="${col === t.color}" aria-label="${col}" data-c="${col}" style="--av:${col}"></button>`).join('')}</div>
      </div>
      <div class="box lineup">
        <div class="lu-head"><h3>Lineup</h3><div class="tune"><span>${ico('sliders')}Tune every seat</span>${(S.meta.presets || []).map((p) => `<button type="button" class="btn sm" data-preset="${p.id}" title="${esc(p.note)}">${esc(p.name)}</button>`).join('')}</div></div>
        <div id="tm-shape"></div>
        <div id="tm-formation"></div>
      </div>
      <div class="box budget"><h3>Budget per run</h3><div id="tm-budget-box"></div></div>
      <div class="box bench"><h3>Bench</h3><div class="help top">Auras not on this team. Add one to give the lead another hand.</div><div id="tm-bench" class="bench-list"></div></div>
    </form></div>`;

  const dirty = () => setDirty('team');
  const seatCard = ({ seat, n, lead }) => {
    const c = S.classes.find((x) => x.id === n.classId);
    const own = resolved(n);
    const cur = seatResolved(seat);
    const chips = `<button type="button" class="mchip own${seat.model ? '' : ' on'}" data-m="" title="Use ${esc(n.name)}'s own model, ${esc(own.model)}"><span class="o">Own</span><span class="lb">${esc(priceOf(own.model).label)}</span></button>` +
      TIERS.filter((tr) => tr !== 'gemini' || S.gemini).map((tr) => `<button type="button" class="mchip t-${tr}${seat.model && tierOf(seat.model) === tr ? ' on' : ''}" data-m="${tr}" ${tr === 'gemini' && !geminiModels().length ? 'disabled title="Connect Antigravity in Settings first"' : `title="${esc(S.meta.prices?.[tr]?.label || tr)}: ${esc(priceText(S.meta.prices?.[tr]))}"`}>${tierDots(tr)}<span class="lb">${esc(S.meta.prices?.[tr]?.label || tr)}</span></button>`).join('');
    const sel = (k, list, inherit) => `<select data-k="${k}"><option value="">${esc(inherit)}</option>${list.map((v) => `<option value="${v}" ${seat[k] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
    const aliases = ['fable', 'opus', 'sonnet', 'haiku'];
    const onGemini = providerOf(cur.model) === 'gemini';
    // the chip picks Gemini; this picks which of the account's models
    const variant = providerOf(seat.model) === 'gemini'
      ? `<select class="seat-model" data-k="model" aria-label="Antigravity model for ${esc(n.name)}">${geminiOptions(seat.model)}${modelKnown(seat.model) ? '' : `<option value="${esc(seat.model)}" selected>${esc(seat.model)}</option>`}</select>` : '';
    const openKey = `${t.id || 'new'}:${n.id}`;
    return `<div class="seat${lead ? ' lead' : ''}" data-n="${n.id}">
      <div class="seat-top">
        ${avatar(n.name, n.color, lead ? 'lg' : '', n.icon)}
        <div class="seat-who"><div class="seat-name">${esc(n.name)}${lead ? `<span class="lead-tag">${ico('crown')}Lead</span>` : ''}</div><div class="seat-cls">${esc(c?.name || 'No class')}${n.focus ? ` · ${esc(n.focus)}` : ''}</div></div>
        <div class="seat-act">${lead ? '' : `<button type="button" class="btn icon quiet sm" data-lead title="Make ${esc(n.name)} the lead" aria-label="Make ${esc(n.name)} the lead">${ico('crown')}</button><button type="button" class="btn icon quiet sm" data-out title="Move ${esc(n.name)} to the bench" aria-label="Move ${esc(n.name)} to the bench">${ico('x')}</button>`}</div>
      </div>
      <div class="mchips${S.gemini ? ' six' : ''}" role="group" aria-label="Model for ${esc(n.name)} on this team">${chips}</div>
      ${variant}${onGemini ? '<p class="help seat-note">Antigravity works without subagents. Cap this team in tokens: a money budget cannot cap Antigravity.</p>' : `
      <details class="seat-more" data-open="${esc(openKey)}"${SEAT_OPEN.has(openKey) ? ' open' : ''}><summary>${ico('chevron')}<span class="sm-sum"><b>Workers</b> ${esc(priceOf(cur.subagentModel).label)}<i></i><b>Thinker</b> ${esc(priceOf(cur.deepSubagentModel).label)}<i></i><b>Effort</b> ${esc(cur.effort || 'default')}</span></summary>
        <div class="grid3">
          <div><label>Worker</label>${sel('subagentModel', aliases, `Own · ${own.subagentModel || 'sonnet'}`)}</div>
          <div><label>Thinker</label>${sel('deepSubagentModel', aliases, `Own · ${own.deepSubagentModel || 'opus'}`)}</div>
          <div><label>Effort</label>${sel('effort', S.meta.efforts.filter(Boolean), `Own · ${own.effort || 'default'}`)}</div>
        </div>
      </details>`}
    </div>`;
  };
  // Budget: pick the unit, type or pick an amount, and see it in the other unit right away.
  if (!t.budgetUnit) t.budgetUnit = budgetUnit(t);
  const PICKS = { tokens: [2e6, 5e6, 10e6, 20e6], usd: [1, 3, 5, 10] };
  const niceUsd = (v) => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10);
  const niceTok = (v) => Math.round(v / 1e5) * 1e5;
  const drawBudget = (full) => {
    const box = $('#tm-budget-box'); if (!box) return;
    const u = t.budgetUnit, cap = budgetCap(t), rate = teamRate(t);
    if (full) {
      box.innerHTML = `
        <div class="bud">
          <div class="seg" id="tm-unit" role="radiogroup" aria-label="Budget unit"><span class="thumb"></span><button type="button" role="radio" data-u="tokens" class="${u === 'tokens' ? 'on' : ''}" aria-checked="${u === 'tokens'}">Tokens</button><button type="button" role="radio" data-u="usd" class="${u === 'usd' ? 'on' : ''}" aria-checked="${u === 'usd'}">Money</button></div>
          <label class="bud-field" for="tm-budget">${u === 'usd' ? '<span class="pre">$</span>' : ''}<input type="number" id="tm-budget" min="0" step="any" value="${cap ? (u === 'tokens' ? +(cap / 1e6).toFixed(2) : cap) : ''}" placeholder="No cap" aria-label="Budget per run in ${u === 'tokens' ? 'million tokens' : 'US dollars'}"><span class="suf">${u === 'tokens' ? 'million tokens' : 'USD'}</span></label>
          <div class="bud-conv" id="tm-bud-conv" aria-live="polite"></div>
        </div>
        <div class="bud-picks">${PICKS[u].map((v) => `<button type="button" class="btn sm${cap === v ? ' on' : ''}" data-pick="${v}">${u === 'tokens' ? fmtTok(v, false) : money(v).replace('.00', '')}</button>`).join('')}<button type="button" class="btn sm quiet${cap ? '' : ' on'}" data-pick="0">No cap</button></div>
        <div class="help">${u === 'tokens'
          ? 'Counts every token the lead and every session it starts read or write, cached reads included. Agent sessions re-read their conversation at each step, so a run uses millions quickly.'
          : 'Counts what the lead and every session it starts cost at list prices. A turn still running is estimated from its tokens.'} When the run reaches it, the lead can start no more sessions and is told to hand in.</div>`;
      requestAnimationFrame(() => segThumb($('#tm-unit')));
    }
    $('#tm-bud-conv').innerHTML = cap
      ? `<span class="eq">≈ <b>${u === 'tokens' ? money(toUsd(cap, rate)) : fmtTok(toTokens(cap, rate))}</b></span><span class="rate">at ${money(rate.perM)} per million tokens, ${esc(rate.from)}</span>`
      : `<span class="rate">No cap: the run can use as much as it needs.</span>`;
    const w = $('#tm-who-bud'); if (w) w.textContent = budgetLabel(t);
    $$('.bud-picks .btn', box).forEach((b) => b.classList.toggle('on', Number(b.dataset.pick) === cap));
  };
  const setBudget = (v) => { if (t.budgetUnit === 'tokens') t.budgetTokens = Math.max(0, Math.round(v)); else t.budgetUsd = Math.max(0, Math.round(v * 100) / 100); };
  const draw = () => {
    const seats = teamSeats(t);
    const sh = costShape(t);
    const leadN = S.nakama.find((n) => n.id === t.leadId);
    $('#tm-who').innerHTML = leadN ? `${ico('crown')}<b>${esc(leadN.name)}</b><span>leads</span><span>·</span><span>${seats.length} seat${seats.length === 1 ? '' : 's'}</span><span>·</span><span id="tm-who-bud">${budgetLabel(t)}</span>${t.tag ? tagChip(t.tag) : ''}` : '<span>No lead yet</span>';
    $('#tm-crest').innerHTML = crest(t, 'lg');
    const on = (k, l) => t.tag?.kind === k && t.tag?.level === l;
    $('#tm-tag').innerHTML = teamTags().map((k) => `<div class="tg k-${esc(k.id)}"><span class="tg-k">${esc(k.label)}</span>${k.levels.map((l) => `<button type="button" role="radio" class="tg-l${on(k.id, l) ? ' on' : ''}" aria-checked="${on(k.id, l)}" data-tag="${esc(k.id)}" data-level="${esc(l)}" aria-label="${esc(k.label)}, ${esc(l)}">${levelBars(l)}${esc(tagLevelLabel(l))}</button>`).join('')}</div>`).join('')
      + `<button type="button" role="radio" class="tg-none${t.tag ? '' : ' on'}" aria-checked="${!t.tag}" data-tag="">No tag</button>`;
    drawBudget(false);
    const legend = TIERS.filter((tr) => sh.seats.some((x) => tierOf(x.model) === tr)).map((tr) => `<span><i class="t-${tr}"></i>${esc(S.meta.prices?.[tr]?.label || tr)}</span>`).join('');
    $('#tm-shape').innerHTML = sh.seats.length ? `<div class="shape-wrap">
      <div class="shape-top"><span class="shape-l">Where the money goes</span><span class="shape-idx">${sh.quota ? esc(costText(t)) : `<b>${sh.index}%</b> of an all-Fable lineup`}</span></div>
      ${shapeBar(t, 'big')}
      <div class="shape-legend">${legend}<span class="note">By price per token, as if every seat did the same amount of work.</span></div>
    </div>` : '';
    const lead = seats.find((x) => x.lead), rest = seats.filter((x) => !x.lead);
    $('#tm-formation').innerHTML = !seats.length
      ? `<div class="empty small"><p>Add an aura from the bench. The first one leads.</p></div>`
      : `<div class="formation">${lead ? `<div class="f-lead">${seatCard(lead)}</div>` : ''}${rest.length ? `<div class="f-link${rest.length === 1 ? ' one' : ''}" aria-hidden="true"></div><div class="f-rest">${rest.map(seatCard).join('')}</div>` : `<div class="help">Only the lead so far. Add members from the bench so it has someone to hand work to.</div>`}</div>`;
    const bench = S.nakama.filter((n) => !t.seats.some((s) => s.nakamaId === n.id));
    $('#tm-bench').innerHTML = bench.length ? bench.map((n) => { const c = S.classes.find((x) => x.id === n.classId); return `<button type="button" class="bench-n" data-add="${n.id}">${avatar(n.name, n.color, '', n.icon)}<span class="bn"><b>${esc(n.name)}</b><span><span class="bc">${esc(c?.name || '')}</span>${tierChip(resolved(n).model)}</span></span>${ico('plus')}</button>`; }).join('') : '<div class="help">Everyone is on the team.</div>';
  };
  drawBudget(true);
  draw();

  const form = $('#tm');
  form.addEventListener('toggle', (ev) => { const k = ev.target.dataset?.open; if (k) { if (ev.target.open) SEAT_OPEN.add(k); else SEAT_OPEN.delete(k); } }, true);
  form.addEventListener('input', (ev) => {
    dirty();
    if (ev.target.id === 'tm-budget') { const v = Number(ev.target.value) || 0; setBudget(t.budgetUnit === 'tokens' ? v * 1e6 : v); drawBudget(false); }
    if (ev.target.id === 'tm-name') t.name = ev.target.value;
  });
  form.addEventListener('change', (ev) => {
    const k = ev.target.dataset?.k; if (!k) return;
    const seat = t.seats.find((s) => s.nakamaId === ev.target.closest('.seat').dataset.n);
    if (ev.target.value) seat[k] = ev.target.value; else delete seat[k];
    dirty(); draw();
  });
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const card = b.closest('.seat'); const seat = card && t.seats.find((s) => s.nakamaId === card.dataset.n);
    if (b.dataset.u) {
      if (b.dataset.u === t.budgetUnit) return;
      // Switching carries the amount over, converted at the team's rate, so the cap means the same.
      // Switching straight back restores the exact amount instead of a twice-rounded one.
      const rate = teamRate(t), cap = budgetCap(t), pair = t._pair;
      if (b.dataset.u === 'usd') t.budgetUsd = pair && pair.tokens === cap ? pair.usd : cap ? niceUsd(toUsd(cap, rate)) : 0;
      else t.budgetTokens = pair && pair.usd === cap ? pair.tokens : cap ? niceTok(toTokens(cap, rate)) : 0;
      t._pair = { tokens: b.dataset.u === 'usd' ? cap : t.budgetTokens, usd: b.dataset.u === 'usd' ? t.budgetUsd : cap };
      t.budgetUnit = b.dataset.u; dirty(); drawBudget(true); $('#tm-budget').focus(); return;
    }
    if (b.dataset.pick !== undefined) { setBudget(Number(b.dataset.pick)); dirty(); drawBudget(true); return; }
    if (b.dataset.tag !== undefined) { t.tag = b.dataset.tag ? { kind: b.dataset.tag, level: b.dataset.level } : null; dirty(); draw(); return; }
    if (b.classList.contains('mchip')) { if (b.dataset.m === 'gemini') { if (providerOf(seat.model) !== 'gemini') seat.model = geminiDefault(); } else if (b.dataset.m) seat.model = b.dataset.m; else delete seat.model; dirty(); draw(); return; }
    if (b.hasAttribute('data-lead')) { t.leadId = seat.nakamaId; dirty(); draw(); return; }
    if (b.hasAttribute('data-out')) { t.seats = t.seats.filter((s) => s !== seat); dirty(); draw(); return; }
    if (b.dataset.add) { t.seats.push({ nakamaId: b.dataset.add }); if (!t.leadId || !t.seats.some((s) => s.nakamaId === t.leadId)) t.leadId = b.dataset.add; dirty(); draw(); return; }
    if (b.dataset.preset) {
      const p = (S.meta.presets || []).find((x) => x.id === b.dataset.preset);
      for (const s of t.seats) {
        const n = S.nakama.find((x) => x.id === s.nakamaId); const lead = s.nakamaId === t.leadId;
        const v = { ...(lead ? p.lead : p.member), ...((!lead && p.byClass?.[n?.classId]) || {}) };
        for (const k of SEAT_FIELDS) { if (v[k]) s[k] = v[k]; else delete s[k]; }
      }
      dirty(); draw(); toast(`${p.name}: ${p.note} Save to keep it.`);
      return;
    }
    if (b.classList.contains('sw')) { t.color = b.dataset.c; $$('.sw', el).forEach((x) => x.setAttribute('aria-checked', String(x === b))); dirty(); draw(); }
  });
  const save = async () => {
    if (!form.reportValidity()) return false;
    const body = { name: $('#tm-name').value, motto: $('#tm-motto').value, color: t.color, tag: t.tag || null, budgetUnit: t.budgetUnit, budgetUsd: t.budgetUsd || 0, budgetTokens: t.budgetTokens || 0, leadId: t.leadId, seats: t.seats };
    busy($('#tm-save'), true);
    try {
      const out = saved ? await api('PUT', `/api/teams/${saved.id}`, body) : await api('POST', '/api/teams', body);
      S.teamDirty = false; S.sel.team = out.id; upsert(S.teams, out); renderTeams(); toast(`${out.name} saved`);
      return true;
    } catch (e) { toast(e.message, true); busy($('#tm-save'), false); syncSaveBtn('team'); return false; }
  };
  form.onsubmit = (ev) => { ev.preventDefault(); save(); };
  EDITING.team = { noun: 'team', name: saved ? saved.name : '', save };
  syncSaveBtn('team');
  $('#tm-delete') && ($('#tm-delete').onclick = async () => { if (await confirmDelete(`Delete the team ${saved.name}?`, 'Its past runs stay in Sessions.')) api('DELETE', `/api/teams/${saved.id}`).then(() => { S.teamDirty = false; S.sel.team = null; renderTeams(); }).catch((e) => toast(e.message, true)); });
  $('#tm-start') && ($('#tm-start').onclick = () => startFromEditor('team', () => newSession({ teamId: saved.id })));
}

