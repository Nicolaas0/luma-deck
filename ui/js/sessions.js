// ---- sessions --------------------------------------------------------------------------------
// Sessions form a tree: spawned sessions sit under the session that spawned them.
function sessionTree() {
  const ids = new Set(S.sessions.map((s) => s.id));
  const kids = {}, roots = [];
  for (const s of S.sessions) { if (s.parentId && ids.has(s.parentId)) (kids[s.parentId] ||= []).push(s); else roots.push(s); }
  return { roots, kids };
}
function descendants(id, kids, out = []) { for (const k of kids[id] || []) { out.push(k); descendants(k.id, kids, out); } return out; }
// What a closed branch still tells you: who needs you, who is working, what failed.
function tallyHtml(list) {
  const n = { wait: 0, live: 0, err: 0, ok: 0 };
  for (const s of list) { const t = STATUS_TONE[s.status]; if (t in n) n[t]++; }
  const bits = [];
  if (n.wait) bits.push(`<span class="tally wait">${n.wait} ${n.wait > 1 ? 'need' : 'needs'} you</span>`);
  if (n.live) bits.push(`<span class="tally live">${n.live} working</span>`);
  if (n.err) bits.push(`<span class="tally err">${n.err} failed</span>`);
  return bits.join('');
}
function statusPill(st) {
  const tone = STATUS_TONE[st] || 'off';
  const dot = tone !== 'off' ? '<span class="dot"></span>' : '';
  return `<span class="pill ${tone}">${dot}${esc(STATUS_LABEL[st] || st)}</span>`;
}
// ---- long sessions (16 Dec 2026): every step reads the whole conversation again, so a long one costs more per step -----
// steps and ctx come from the Claude Code transcript (server/external.js transcriptSteps); ctx is the latest step's context.
const LONG_STEPS = 50, LONG_CTX = 200_000;
const isLong = (s) => (s.steps || 0) >= LONG_STEPS || (s.ctx || 0) >= LONG_CTX;
function stepsTitle(s) {
  return `${s.steps} step${s.steps === 1 ? '' : 's'}; the last step read ${Math.round(s.ctx || 0).toLocaleString()} tokens of context${isLong(s) ? `. Long session (${LONG_STEPS}+ steps or ${fmtTok(LONG_CTX, false)}+ context): every step reads all of it again. A follow-up or change request can go on in a new session.` : ''}`;
}
// "207 steps · 579K" on a list card or the session head; nothing before the transcript was read.
function stepsHtml(s, word = 'steps') {
  if (!s.steps) return '';
  return `<span class="stp${isLong(s) ? ' long' : ''}" title="${esc(stepsTitle(s))}">${isLong(s) ? ico('alert') : ''}${s.steps} ${word} · ${fmtTok(s.ctx, false)}</span>`;
}
// The crew on a top-level card: the nakama who started it, then each nakama as they join through a
// sub-session, in the order they joined. Older sessions (before Nakama) count by role.
function crewOf(s, kids) {
  const all = [s, ...descendants(s.id, kids).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))];
  const by = new Map();
  for (const x of all) {
    const key = x.nakamaId || 'role:' + (x.roleId || x.roleName || '?');
    const m = by.get(key) || by.set(key, { key, x, n: 0, live: 0, wait: 0 }).get(key);
    m.n++; const t = STATUS_TONE[x.status]; if (t === 'live') m.live++; if (t === 'wait') m.wait++;
  }
  return [...by.values()];
}
// tail: what sits right after the names (cost, and the time when there is no sub-session bar).
function crewHtml(s, crew, tail = '') {
  const known = S.seen.has('s:' + s.id); // a crew member who joins after the card is on screen slides in
  const MAX = 5;
  const faces = crew.slice(0, MAX).map((m) => {
    const k = `cm:${s.id}:${m.key}`, isNew = known && !S.seen.has(k); S.seen.add(k);
    const state = m.wait ? ', needs you' : m.live ? `, ${m.live} working` : '';
    const tip = `${whoName(m.x)}${whoClass(m.x) ? ' · ' + whoClass(m.x) : ''} · ${m.n} session${m.n > 1 ? 's' : ''}${state}`;
    return `<span class="face ${isNew ? 'fresh' : ''}" title="${esc(tip)}">${avatar(whoName(m.x), whoColor(m.x), 'sm', whoIcon(m.x))}</span>`;
  }).join('') + (crew.length > MAX ? `<span class="more">+${crew.length - MAX}</span>` : '');
  const named = crew.map((m) => listName(m.x)).filter(Boolean);
  const names = named.length ? `<span class="names"><b>${esc(named[0])}</b>${named.slice(1).map((n) => ', ' + esc(n)).join('')}</span>` : '';
  const team = s.teamName ? `<span class="tmk" style="--tm:${esc(s.teamColor || 'var(--st-draft)')}">${ico('flag')}${esc(s.teamName)}</span><span class="sep"></span>` : '';
  return `<div class="crew">${projMarkHtml(s)}${team}<span class="faces">${faces}</span>${names}<span class="crew-end">${names ? '<span class="sep"></span>' : ''}${tail}</span></div>`;
}
// The faces in the head of a team session: everyone on it who has worked in this run, lead first, each with its
// name and class as a tooltip. Faces of nakama still working pulse. The team's own link sits in the crumb.
function teamFacesHtml(s) {
  const { kids } = sessionTree();
  return `<span class="sd-faces">${crewOf(s, kids).map((m, i) => {
    const cls = whoClass(m.x), state = m.wait ? ' · needs you' : m.live ? ' · working' : '';
    return `<span class="sd-face${m.live ? ' live' : ''}" title="${esc(`${whoName(m.x)}${cls ? ' · ' + cls : ''}${i === 0 ? ' · lead' : ''}${state}`)}">${avatar(whoName(m.x), whoColor(m.x), 'sm', whoIcon(m.x))}</span>`;
  }).join('')}</span>`;
}
// A session row without its own crew line (a sub-session) shows its nakama's face and name.
function rowWho(s) {
  const ic = whoIcon(s), nm = listName(s);
  const face = ic ? `<img class="nkic" src="${iconUrl(ic)}" alt="" title="${esc(whoName(s))}">` : `<i class="nkdot" style="--av:${esc(whoColor(s) || 'var(--st-draft)')}"></i>`;
  return `${face}${nm ? `<b>${esc(nm)}</b><span class="sep"></span>` : ''}`;
}
// ---- compact list (design/compact-list-2026-12-08, design 5): the code on the left in its status colour, the title, one small line --------
// Always on: the roomy/compact switch was taken out (12-20), the chat list below is the only form.
S.dense = true;
// The colour of a top-level code: anything working in its tree, else anything waiting for you, else its own status.
function treeTone(s, kids) {
  const tones = [s, ...descendants(s.id, kids)].map((x) => STATUS_TONE[x.status]);
  return tones.includes('live') ? 'live' : tones.includes('wait') ? 'wait' : STATUS_TONE[s.status] || 'off';
}
// ---- chat list (design/chat-list-2026-12-16, "Pin + Logo hidup"): one line per session, like a chat list. The project logo carries
// the state (a spinning ring = working, "!" = needs you, "×" = failed), the model shows as its provider's logo, the right end says what
// it is doing or when it last moved. What needs you rides above the days (renderSessions, pins).
const DAY_SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const HM = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });
function whenShort(t) {
  const d = new Date(t); if (!t || isNaN(d)) return '';
  return d.toDateString() === new Date().toDateString() ? HM.format(d) : DAY_SHORT.format(d);
}
// Finished and not opened yet: a small thin check beside the time, a grey dot when it failed (owner, 26 Dec 2026: no bold title, no purple dot).
const newMark = (tone) => (tone === 'err' ? '<i class="udot" title="Not opened since it stopped"></i>' : `<i class="unew" title="Finished, not opened yet">${ico('check')}</i>`);
// look (a phase in a plan group, ui/js/plan-groups.js): { title, tip, node, cls }, node = the status icon that stands in for the logo
function compactRowHtml(s, tone, unseen = false, look = null) {
  const own = STATUS_TONE[s.status] || 'off';
  const p = S.projectsOff ? null : projOf(s);
  const logo = p ? projLogo(p, 16) : '<span class="plogo s16 none" aria-hidden="true"></span>';
  const badge = tone === 'wait' ? '<i class="lb">!</i>' : tone === 'err' ? '<i class="lb">×</i>' : '';
  const model = s.modelResolved || s.model || '', pv = s.provider === 'gemini' ? 'gemini' : providerOf(model);
  const mark = PROVIDER_MARKS[pv] ? `<img class="pvm" src="/logos/providers/${PROVIDER_MARKS[pv]}" alt="" title="${esc(modelName(model) || pv)}">` : '';
  // the words at the right end: what the tree is doing, or when it last moved
  const chat = isChat(s); // Mode Tanya: a chat bubble before the title, "answering" while Luma writes
  const say = tone === 'live' ? (chat ? 'answering' : `working ${ago(bornAt(s) || Date.now()).replace(' ago', '')}`)
    : tone === 'wait' ? (own === 'wait' ? STATUS_LABEL[s.status] : 'needs you')
    : tone === 'err' ? STATUS_LABEL[s.status] || s.status : '';
  const tip = (look?.tip || '') + [s.far ? 'On the VPS' : '', s.code ? `S-${s.code}` : '', chat ? 'Tanya with Luma' : '', s.far && s.status === 'unknown' ? '' : STATUS_LABEL[s.status] || s.status, p?.name || s.projectName, modelName(model), chat ? '' : whoName(s), s.activity].filter(Boolean).join(' · ');
  return `<button class="row crow t-${tone}${chat ? ' chat' : ''} ${fresh('s:' + s.id)} ${S.sel.session === s.id ? 'sel' : ''}${unseen ? ' unseen' : ''}${look?.cls ? ' ' + look.cls : ''}" data-id="${s.id}" title="${esc(tip)}">
        ${look ? look.node : `<span class="lw"><i class="ring"></i>${logo}${badge}</span>`}
        <span class="ct">${chat ? `<i class="tq" aria-label="Tanya">${ico('message')}</i>` : ''}${esc(look?.title || s.title)}</span>
        <span class="cm">${unseen ? newMark(tone) : ''}${s.far ? '<span class="fv">VPS</span>' : ''}${mark}${say ? `<span class="cst">${esc(say)}</span>` : `<span class="tm">${whenShort(s.updatedAt)}</span>`}</span>
      </button>`;
}
// The sub-session chevron on a compact branch: a sibling of the row (a button cannot hold a button), with a dot for who needs you or works.
// The count is in the tooltip only (owner, 22 Dec 2026).
function compactSubsHtml(s, ch, all, open) {
  const tones = all.map((x) => STATUS_TONE[x.status]);
  const dot = tones.includes('wait') ? 'wait' : tones.includes('live') ? 'live' : tones.includes('err') ? 'err' : '';
  const label = `${ch.length} sub-session${ch.length > 1 ? 's' : ''}${all.length > ch.length ? ` · ${all.length} in all` : ''}`;
  return `<button class="subs-c" type="button" data-toggle="${s.id}" aria-expanded="${open}" title="${open ? 'Hide' : 'Show'} ${esc(label)}" aria-label="${esc(label)}">${ico('chevron')}${dot ? `<i class="tally ${dot}"></i>` : ''}</button>`;
}
// timeBelow: the card has a sub-session bar, and its time sits at the bar's right end.
function sessionRowHtml(s, crew, timeBelow = false, unseen = false) {
  const when = timeBelow ? '' : `<span class="sep"></span><span>${ago(s.updatedAt)}</span>`;
  const steps = s.steps ? `${stepsHtml(s)}<span class="sep"></span>` : '';
  const crewPart = crew ? crewHtml(s, crew, `${steps}<span>${spent(s)}</span>${when}`) : ''; // before fresh(), which marks the card as seen
  return `<button class="row ${fresh('s:' + s.id)} ${S.sel.session === s.id ? 'sel' : ''}${unseen ? ' unseen' : ''}" data-id="${s.id}">
        <div class="head"><span class="title">${unseen ? '<i class="udot" title="Not opened since it finished"></i>' : ''}${s.code ? `<span class="scode-t">S-${s.code}</span>` : ''}${esc(s.title)}</span>${statusPill(s.status)}</div>
        ${crewPart}
        ${crew ? '' : `<div class="sub">${rowWho(s)}${steps}<span>${spent(s)}</span>${when}</div>`}
        <div class="act">${esc(s.activity || '')}</div>
      </button>`;
}
function sessionNodeHtml(s, kids, top = false, unseen = false, look = null) {
  if (s.planGroup) return planGroupHtml(s, kids, unseen);
  const ch = kids[s.id];
  if (S.dense) {
    const row = compactRowHtml(s, top ? treeTone(s, kids) : STATUS_TONE[s.status] || 'off', unseen, look && ch?.length ? { ...look, node: '' } : look);
    if (!ch?.length) return row;
    const open = S.open.has(s.id);
    return `<div class="branch dense ${open ? 'open' : ''}" data-branch="${s.id}">${look?.node || ''}
      <div class="node ${S.sel.session === s.id ? 'sel' : ''}">${row}${compactSubsHtml(s, ch, descendants(s.id, kids), open)}</div>
      <div class="kids" ${open ? '' : 'inert'}><div class="kids-in">${ch.map((k) => sessionNodeHtml(k, kids)).join('')}</div></div>
    </div>`;
  }
  const crew = top ? crewOf(s, kids) : null;
  if (!ch?.length) return sessionRowHtml(s, crew, false, unseen);
  const open = S.open.has(s.id);
  const all = descendants(s.id, kids);
  const label = `${ch.length} sub-session${ch.length > 1 ? 's' : ''}${all.length > ch.length ? ` · ${all.length} in all` : ''}`;
  return `<div class="branch ${open ? 'open' : ''}" data-branch="${s.id}">
      <div class="node ${S.sel.session === s.id ? 'sel' : ''}">${sessionRowHtml(s, crew, true, unseen)}<button class="subs" type="button" data-toggle="${s.id}" aria-expanded="${open}" title="${open ? 'Hide' : 'Show'} sub-sessions">${ico('chevron')}<span class="n">${label}</span><span class="tallies">${tallyHtml(all)}</span><span class="when">${ago(s.updatedAt)}</span></button></div>
      <div class="kids" ${open ? '' : 'inert'}><div class="kids-in">${ch.map((k) => sessionNodeHtml(k, kids)).join('')}</div></div>
    </div>`;
}
function toggleBranch(id, force) {
  const open = force ?? !S.open.has(id);
  if (open) S.open.add(id); else S.open.delete(id);
  PREF.open = [...S.open]; savePref();
  // Flip the class on the live element so the height animates; the next full render reads S.open.
  const b = $(`#session-list .branch[data-branch="${CSS.escape(id)}"]`);
  if (!b) return;
  b.classList.toggle('open', open);
  b.querySelector(':scope > .kids').inert = !open;
  const t = b.querySelector(':scope > .node [data-toggle]');
  t.setAttribute('aria-expanded', String(open)); t.title = t.title.replace(/^(Hide|Show)/, open ? 'Hide' : 'Show');
}
// ---- history: grouped by day, narrowed to what is working when asked -------------------
// "Checked" is per browser: a session counts as checked once it was open on screen after its last
// change. Sessions from before this existed count as checked (seenBase), so the list starts clean.
if (!PREF.seenBase) { PREF.seenBase = Date.now(); savePref(); }
PREF.seenAt ||= {};
S.sessionFilter = PREF.sessionFilter === 'live' ? 'live' : 'all'; // the To check tab went on 26 Dec 2026: the check marks in the list say it
const seenAt = (id) => Math.max(PREF.seenBase || 0, PREF.seenAt[id] || 0);
// The open session is being looked at, so whatever it did so far is checked.
function markSeen() {
  const id = S.sel.session;
  if (!id || document.visibilityState !== 'visible') return;
  const s = S.sessions.find((x) => x.id === id);
  if (!s || (PREF.seenAt[id] || 0) >= (s.updatedAt || 0)) return;
  PREF.seenAt[id] = Date.now();
  for (const k of Object.keys(PREF.seenAt)) if (!S.sessions.some((x) => x.id === k)) delete PREF.seenAt[k]; // forget deleted ones
  savePref();
}
// A top-level session with everything under it: working if any of it works; to check when nothing
// works and it waits for you, or it settled after you last had it open.
function treeState(root, kids) {
  if (root.planGroup) return planState(root, kids);
  const all = [root, ...descendants(root.id, kids)];
  const tones = all.map((x) => STATUS_TONE[x.status]);
  const live = tones.includes('live');
  const unseen = !live && !root.far && SETTLED.includes(root.status) && // one on the server is opened, and so checked, there
    (root.updatedAt || 0) > seenAt(root.id);
  const check = !live && (tones.includes('wait') || unseen);
  // needs you (the chat list's top pin): waits for your answer, review or permission. A failed session is not a task (20 Dec 2026), it stays in its day.
  // A chat (Mode Tanya) never needs you: it has no inbox, it just waits for your next message.
  const need = !live && !isChat(root) && tones.includes('wait');
  return { live, check, need, unseen, born: bornAt(root) };
}
// The list runs newest created first (S-308, S-307, S-306...), grouped by the day each was created, so a session that is
// still working does not jump above newer ones. Not by the code alone: the counter was reset once (23 Nov 2026) and the
// codes S-1..S-308 exist twice, so the creation time decides and the code only breaks a tie.
const bornAt = (s) => Number(s.createdAt) || Date.parse(s.createdAt) || s.updatedAt || 0;
const byBorn = (a, b) => b.st.born - a.st.born || (b.r.code || 0) - (a.r.code || 0);
const DAY_CAP = 5, DAY_CAP_DENSE = 15; // a compact day shows more before its "Show N more"
S.dayMore = new Set(); // day labels whose full list is open, for this visit
// History window: the session list and the resolved inbox draw only the last HIST_DAYS days; "Show older" opens the next
// HIST_DAYS days that hold anything (so a click never shows nothing). For this visit only. Rows that need you and the open
// one are never cut, whatever their age.
const HIST_DAYS = 5;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysBack = (t, n) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() - (n - 1)); return d.getTime(); };
S.histFrom = { sessions: daysBack(Date.now(), HIST_DAYS), reviews: daysBack(Date.now(), HIST_DAYS) };
function olderHtml(key, hiddenTimes) {
  if (!hiddenTimes.length) return '';
  return `<button class="dg-more hist-more" type="button" data-older="${key}" data-newest="${Math.max(...hiddenTimes)}">Show ${HIST_DAYS} more days<span class="n">${hiddenTimes.length} older</span></button>`;
}
function wireOlder(list, paint) {
  $$('.hist-more', list).forEach((b) => b.onclick = () => { S.histFrom[b.dataset.older] = daysBack(Number(b.dataset.newest), HIST_DAYS); paint(); });
}
// made once: toLocaleDateString with options builds a formatter per call, and the list asks for every card's day on each redraw
const DAY_THIS_YEAR = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const DAY_OTHER_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function dayLabel(t) {
  const d = new Date(t), day = new Date(t), today = new Date();
  day.setHours(0, 0, 0, 0); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (isNaN(d)) return 'Invalid Date';
  return (d.getFullYear() === today.getFullYear() ? DAY_THIS_YEAR : DAY_OTHER_YEAR).format(d);
}
// The line under the search: Working (a switch, there only while something works or it is on) and check all.
function paintSessionBar(live, unseen) {
  const on = S.sessionFilter === 'live', b = $('#session-live'), c = $('#session-check-all');
  b.hidden = !live && !on;
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Show every session again' : 'Show only the sessions with an aura at work';
  $('.cnt', b).textContent = live || '';
  S.unseenIds = unseen;
  c.disabled = !unseen.length;
  c.title = unseen.length ? `Mark ${unseen.length === 1 ? '1 finished session' : `all ${unseen.length} finished sessions`} as checked` : 'Everything is checked';
  c.setAttribute('aria-label', c.title);
}
// ---- search: by code (S-12, s12, 12), id (the start of it, 4 characters or more) or title words --------------------
// While something is typed the list turns flat: every matching session, sub-sessions too, best first then newest,
// whatever the tab, the history window or the day caps. The project picker still applies. For this visit only.
S.sessionQ = '';
const SEARCH_CAP = 100;
function sessionMatches(q, pool) {
  const t = q.trim().toLowerCase();
  if (!t) return [];
  const num = (t.match(/^(?:s-?|#)?(\d+)$/) || [])[1];
  const words = t.split(/\s+/);
  const out = [];
  for (const s of pool) {
    const title = String(s.title || '').toLowerCase(), id = String(s.id || '').toLowerCase(), code = s.code ? String(s.code) : '';
    const hay = `${code ? 's-' + code + ' ' : ''}${title} ${id}`;
    const sc = num && code === num ? 100 : id === t || (t.length >= 4 && id.startsWith(t)) ? 90 : num && code.startsWith(num) ? 70
      : title.startsWith(t) ? 50 : title.includes(t) ? 40 : words.every((w) => hay.includes(w)) ? 20 : 0;
    if (sc) out.push({ s, sc, born: bornAt(s) });
  }
  return out.sort((a, b) => b.sc - a.sc || b.born - a.born);
}
// The flat result list; drawn again only when its HTML changed, so a session update that touches no match costs nothing.
function renderSearch(list, pool, pf, kids) {
  const hits = sessionMatches(S.sessionQ, pool), q = S.sessionQ.trim();
  let html;
  if (!hits.length) {
    const elsewhere = pf ? sessionMatches(S.sessionQ, [...S.sessions, ...S.far.list]).length : 0;
    html = `<div class="empty">${ico('search')}<div class="t-title">No session matches "${esc(q)}"</div><p>${elsewhere ? `${elsewhere} in other projects.` : 'Try the code (S-12), the start of the id, or a word from the title.'}</p>${elsewhere ? '<button class="btn sm quiet" type="button" id="sl-all-projects">Search all projects</button>' : ''}</div>`;
  } else {
    const shown = hits.slice(0, SEARCH_CAP);
    const rows = shown.map(({ s }) => S.dense ? compactRowHtml(s, kids[s.id]?.length ? treeTone(s, kids) : STATUS_TONE[s.status] || 'off') : sessionRowHtml(s, s.parentId && pool.some((x) => x.id === s.parentId) ? null : crewOf(s, kids))).join('');
    const more = hits.length > shown.length ? `<p class="hist-none">${hits.length - shown.length} more. Type more of the code or title.</p>` : '';
    html = `<section class="dgroup" aria-label="Search results"><h3 class="dg-h">${hits.length === 1 ? '1 match' : `${hits.length} matches`}</h3>${rows}</section>${more}`;
  }
  list._drawn = null;
  if (list._search === html) return;
  list._search = html;
  list.innerHTML = html;
  wireSessionCards(list);
  const all = $('#sl-all-projects', list);
  if (all) all.onclick = () => { S.sessionProject = PREF.sessionProject = 'all'; savePref(); renderSessions(); };
}
function renderSessions() {
  const list = $('#session-list');
  markSeen();
  paintSessionProject(); // the project picker in the head (ui/projects.js); never repainted while open
  const { roots: allRoots, kids } = withFar(S.sessionQ.trim() ? sessionTree() : planTree(sessionTree())); // a search is flat: no groups
  // One project picked: only its trees; the open session's tree always stays. The nav badges and the home stay global.
  const pf = !S.projectsOff && S.sessionProject !== 'all' ? projById(S.sessionProject) : null;
  let openRoot = S.sessions.find((x) => x.id === S.sel.session);
  for (let i = 0; i < 50 && openRoot?.parentId; i++) { const up = S.sessions.find((x) => x.id === openRoot.parentId); if (!up) break; openRoot = up; }
  for (let s = S.sessions.find((x) => x.id === S.sel.session); s; s = S.sessions.find((x) => x.id === s.parentId)) { const g = S.planGroupOf.get(s.id); if (g) { openRoot = allRoots.find((r) => r.id === g) || openRoot; break; } }
  const isOpen = (r) => r.id === S.sel.session || (!!r.planGroup && r === openRoot);
  const roots = pf ? allRoots.filter((r) => r.projectId === pf.id || r === openRoot) : allRoots;
  const rows = roots.map((r) => ({ r, st: treeState(r, kids) }));
  // the counts are the picked project's own; the open session from another project is listed but not counted
  const counted = pf ? rows.filter((x) => x.r.projectId === pf.id) : rows;
  const count = (k) => counted.reduce((n, x) => n + (x.st.n ? x.st.n[k] : x.st[k] ? 1 : 0), 0); // sessions, not plan groups
  // finished and not opened: the ids behind the check marks, in a plan group those of its own sessions (as planState counts them)
  const unseen = counted.filter((x) => x.st.unseen).flatMap((x) => (x.r.planGroup ? kids[x.r.id].filter((s) => x.r.tops.has(s.id) && treeState(s, kids).unseen) : [x.r])).map((s) => s.id);
  paintSessionBar(count('live'), unseen);
  if (S.sessionQ.trim()) {
    const pool = pf ? allRoots.filter((r) => r.projectId === pf.id).flatMap((r) => [r, ...descendants(r.id, kids)]) : [...S.sessions, ...S.far.list];
    renderSearch(list, pool, pf, kids);
    renderSessionDetail();
    return;
  }
  list._search = null;
  const f = S.sessionFilter;
  // the open session stays in the list only if it was opened from this filter's list, so it does not vanish on opening
  const shown = rows.filter((x) => f === 'all' || (isOpen(x.r) && S.sel.session === S.keepOpen) || x.st.live).sort(byBorn);
  if (!roots.length && pf) {
    list.innerHTML = `<div class="empty">${ico('briefcase')}<div class="t-title">No sessions in ${esc(pf.name)} yet</div><p>Start one on the home with this project picked.</p><button class="btn sm quiet" type="button" id="sl-all-projects">Show all projects</button></div>`;
    $('#sl-all-projects').onclick = () => { S.sessionProject = PREF.sessionProject = 'all'; savePref(); renderSessions(); };
  } else if (!roots.length) {
    list.innerHTML = `<div class="empty">${ico('layers')}<div class="t-title">No sessions yet</div><p>Start one with a role, a working directory and a brief. It will show up here with its live status.</p></div>`;
  } else if (!shown.length) {
    list.innerHTML = `<div class="empty">${ico('activity')}<div class="t-title">Nothing is working</div><p>Sessions with an aura at work show here while they run.</p><button class="btn sm quiet" type="button" id="sl-all">Show all sessions</button></div>`;
    $('#sl-all').onclick = () => $('#session-live').click();
  } else {
    const must = (x) => isOpen(x.r) || x.st.live || x.st.check;
    const inWin = shown.filter((x) => x.st.born >= S.histFrom.sessions || must(x));
    const older = olderHtml('sessions', shown.filter((x) => !inWin.includes(x)).map((x) => x.st.born));
    const nodes = []; // each top-level card or branch: { id, h }
    const place = (x) => { const h = sessionNodeHtml(x.r, kids, true, x.st.unseen); nodes.push({ id: x.r.id, h }); return `\u0000${nodes.length - 1}\u0000`; };
    // The chat list on All: what needs you rides above the days in its own box (pinned like a chat) and leaves its day. Working
    // sessions stay in their day (20 Dec 2026): the spinning logo already says they work, a second box only crowded the top.
    const pins = S.dense && f === 'all' ? [
      { label: 'Needs you', tone: 'wait', items: inWin.filter((x) => x.st.need) },
    ].filter((p) => p.items.length) : [];
    const pinned = new Set(pins.flatMap((p) => p.items));
    const pinHtml = pins.map((p) => `<section class="dgroup pin t-${p.tone}" aria-label="${p.label}"><h3 class="dg-h">${p.label}<span class="n">${p.items.length}</span></h3><div class="pg">${p.items.map(place).join('')}</div></section>`).join('');
    const groups = [];
    for (const x of inWin) {
      if (pinned.has(x)) continue;
      const label = dayLabel(x.st.born);
      if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
      groups.at(-1).items.push(x);
    }
    // A day shows its first DAY_CAP sessions; "Show N more" opens the rest. The open session, and
    // anything working or waiting for you, is never hidden behind it.
    const quiet = inWin.length ? '' : `<p class="hist-none">Nothing in the last ${HIST_DAYS} days.</p>`;
    const frame = farNote() + quiet + pinHtml + groups.map((g) => {
      const open = S.dayMore.has(g.label);
      const keep = g.items.filter((x, i) => i < (S.dense ? DAY_CAP_DENSE : DAY_CAP) || must(x));
      const hidden = g.items.length - keep.length;
      const vis = open || hidden < 2 ? g.items : keep; // one hidden row is not worth a button
      const rest = g.items.length - vis.length;
      const more = rest > 0 ? `<button class="dg-more" type="button" data-more="${esc(g.label)}" aria-expanded="false">Show ${rest} more</button>`
        : open && hidden >= 2 ? `<button class="dg-more" type="button" data-more="${esc(g.label)}" aria-expanded="true">Show less</button>` : '';
      return `<section class="dgroup" aria-label="${esc(g.label)}"><h3 class="dg-h">${esc(g.label)}<span class="n">${g.items.length}</span></h3>${vis.map(place).join('')}${more}</section>`;
    }).join('') + older;
    // A session update changes a card or two (its activity, cost, time), not the list: when the days, the cards in them and the
    // buttons are the same as last time, only the cards whose HTML changed are swapped, so the rest of the list is not laid out again.
    const was = list._drawn;
    if (was && was.frame === frame && list.isConnected) {
      nodes.forEach((n, i) => {
        if (was.nodes[i].h === n.h) return;
        const el = was.els[i], tpl = document.createElement('template');
        tpl.innerHTML = n.h;
        const card = tpl.content.firstElementChild;
        el.replaceWith(card); was.els[i] = card;
        wireSessionCards(card);
      });
      was.nodes = nodes;
    } else {
      list.innerHTML = frame.replace(/\u0000(\d+)\u0000/g, (m, i) => nodes[i].h);
      const els = $$('.dgroup > .row, .dgroup > .branch, .pg > .row, .pg > .branch', list);
      list._drawn = els.length === nodes.length ? { frame, nodes, els } : null;
      wireOlder(list, renderSessions);
      wireSessionCards(list);
      $$('.dg-more:not(.hist-more)', list).forEach((b) => b.onclick = () => {
        const k = b.dataset.more;
        if (S.dayMore.has(k)) S.dayMore.delete(k); else S.dayMore.add(k);
        renderSessions();
        if (!S.dayMore.has(k)) $(`#session-list .dgroup[aria-label="${CSS.escape(k)}"]`)?.scrollIntoView({ block: 'nearest' });
      });
    }
  }
  if (!shown.length || !roots.length) list._drawn = null; // an empty state replaced the cards
  renderSessionDetail();
}
// The clicks on the cards (and a branch's sub-session toggle) inside root; root may be a card itself
function wireSessionCards(root) {
  const all = (sel) => [...(root.matches(sel) ? [root] : []), ...$$(sel, root)];
  all('.row[data-id]').forEach((c) => c.onclick = () => { if (c.dataset.id.startsWith(FAR_ID)) return farOpen(c.dataset.id); S.keepOpen = c.dataset.id; selectSession(c.dataset.id); });
  all('[data-toggle]').forEach((t) => t.onclick = () => toggleBranch(t.dataset.toggle));
}
$('#session-live').onclick = () => {
  S.keepOpen = null;
  S.sessionFilter = PREF.sessionFilter = S.sessionFilter === 'live' ? 'all' : 'live'; savePref(); renderSessions();
};
// Check all: every finished, unopened session of the picked project counts as opened; what waits for your answer stays in Needs you.
$('#session-check-all').onclick = () => {
  const ids = S.unseenIds, was = ids.map((id) => PREF.seenAt[id]), now = Date.now();
  if (!ids.length) return;
  const redraw = () => { savePref(); renderSessions(); if (typeof renderOfficeDock === 'function') renderOfficeDock(); };
  for (const id of ids) PREF.seenAt[id] = now;
  redraw();
  toast(ids.length === 1 ? '1 session checked' : `${ids.length} sessions checked`, false, { label: 'Undo', run: () => {
    ids.forEach((id, i) => { if (was[i]) PREF.seenAt[id] = was[i]; else delete PREF.seenAt[id]; });
    redraw();
  } });
};
// Search: each key redraws the result list; Esc clears the box first, then lets Esc do its usual job.
$('#session-q').oninput = (ev) => { S.sessionQ = ev.target.value; $('#session-list').scrollTop = 0; renderSessions(); };
$('#session-q').onkeydown = (ev) => {
  if (ev.key === 'Escape' && ev.target.value) { ev.preventDefault(); ev.stopPropagation(); ev.target.value = ''; S.sessionQ = ''; renderSessions(); }
  else if (ev.key === 'Enter' && !ev.isComposing) { const r = $('#session-list .row'); if (r) r.click(); } // the best match opens
};
// "/" on the Sessions view jumps to the search, unless something else is being typed in (the composer, a field, a picker).
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || S.view !== 'sessions' || picker.el || setupShowing()) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  e.preventDefault(); const q = $('#session-q'); q.focus(); q.select();
});
// The project picker in the list head (ui/projects.js paintSessionProject): one project's trees, or all. An unknown id falls back to all.
S.sessionProject = PREF.sessionProject || 'all';
$('#session-project').onchange = (ev) => { S.keepOpen = null; S.sessionProject = PREF.sessionProject = ev.target.value; savePref(); renderSessions(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.sel.session) renderSessions(); });

// ---- list columns: drag the right edge to make them narrower or wider ----------------------------
// One width for every list column (sessions, inbox, teams, crew), kept per browser. Double-click resets.
const LIST_MIN = 240;
const listMax = () => Math.max(LIST_MIN, Math.min(720, innerWidth - 480));
function setListW(w) {
  w = Math.round(Math.min(listMax(), Math.max(LIST_MIN, w)));
  document.documentElement.style.setProperty('--list-w', w + 'px');
  return w;
}
function resegs() { for (const id of ['#crew-tab', '#mx-filter']) segThumb($(id)); }
function initListResize() {
  if (PREF.listW) setListW(PREF.listW);
  for (const col of $$('.col.list')) {
    const h = document.createElement('div');
    h.className = 'col-resize';
    h.tabIndex = 0;
    h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical'); h.setAttribute('aria-label', 'List width');
    h.title = 'Drag to resize. Double-click to reset.';
    const save = () => { PREF.listW = Math.round(col.getBoundingClientRect().width); savePref(); resegs(); };
    h.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); try { h.setPointerCapture(e.pointerId); } catch {}
      const x0 = e.clientX, w0 = col.getBoundingClientRect().width;
      document.body.classList.add('resizing');
      h.onpointermove = (m) => { setListW(w0 + m.clientX - x0); resegs(); };
      h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; document.body.classList.remove('resizing'); save(); };
    };
    h.ondblclick = () => { document.documentElement.style.removeProperty('--list-w'); delete PREF.listW; savePref(); resegs(); };
    h.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); setListW(col.getBoundingClientRect().width + (e.key === 'ArrowRight' ? 24 : -24)); save();
    };
    col.appendChild(h);
  }
  addEventListener('resize', () => { if (PREF.listW) setListW(PREF.listW); });
}
initListResize();
// The office panel (#office-dock, ui/office.js renderOfficeDock): the chevron folds it to one line, the arrow unfolds it at its tallest, the grip sets
// the map's height (180 to 480 px, kept in PREF.officePanel). Dragging or arrow keys on the grip; the engine refits by itself.
function initOfficeDock() {
  const dock = $('#office-dock'); if (!dock) return;
  // The map never grows past the column height minus 200 px, so the session list below keeps some room (odMax, shared with renderOfficeDock).
  const P = PREF.officePanel, grip0 = $('#od-grip');
  const paint = () => { const h = Math.min(P.h, odMax()); dock.style.setProperty('--od-h', `${h}px`); grip0.setAttribute('aria-valuenow', String(h)); grip0.setAttribute('aria-valuemax', String(odMax())); };
  const setH = (h) => { P.h = Math.max(OD_MIN, Math.min(odMax(), Math.round(h))); paint(); };
  // The map button that opened it is gone (12-20): the panel stays put away, even for a browser that had it open.
  if (P.open) { P.open = false; savePref(); }
  $('#od-toggle').onclick = () => { P.open = false; savePref(); renderOfficeDock(); };
  // The office lives only in this panel now: the arrow unfolds it at its tallest (the deck it used to open is gone).
  $('#od-open').onclick =() => { P.open = true; setH(odMax()); savePref(); renderOfficeDock(); };
  const grip = $('#od-grip');
  grip.setAttribute('aria-valuemin', String(OD_MIN)); setH(P.h);
  addEventListener('resize', paint);
  grip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); try { grip.setPointerCapture(e.pointerId); } catch {}
    const y0 = e.clientY, h0 = Math.min(P.h, odMax());
    document.body.classList.add('resizing-v');
    grip.onpointermove = (m) => setH(h0 + m.clientY - y0);
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = grip.onpointerup = grip.onpointercancel = null; document.body.classList.remove('resizing-v'); savePref(); };
  };
  grip.onkeydown = (e) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault(); setH(e.key === 'Home' ? OD_MIN : e.key === 'End' ? odMax() : Math.min(P.h, odMax()) + (e.key === 'ArrowDown' ? 24 : -24)); savePref();
  };
  grip.ondblclick = () => { setH(280); savePref(); };
}
// Opening a sub-session from a link or the hash unfolds the branches above it.
function revealSession(id) {
  let s = S.sessions.find((x) => x.id === id), changed = false;
  while (s?.parentId) { if (!S.open.has(s.parentId)) { S.open.add(s.parentId); changed = true; } s = S.sessions.find((x) => x.id === s.parentId); }
  // and the plan group it, or a session above it, sits in (ui/js/plan-groups.js)
  for (s = S.sessions.find((x) => x.id === id); s; s = S.sessions.find((x) => x.id === s.parentId)) { const g = S.planGroupOf.get(s.id); if (g) { if (!S.open.has(g)) { S.open.add(g); changed = true; } break; } }
  if (changed) { PREF.open = [...S.open]; savePref(); }
}
async function selectSession(id) {
  if (id !== S.keepOpen) S.keepOpen = null;
  MB.drawer = false; // a phone: picked from the drawer (ui/js/mobile.js)
  S.sel.session = id; revealSession(id); // the home (and its brief) is shelved, not dropped: renderSessionDetail
  if (S.view !== 'sessions') showView('sessions');
  if (!S.logs[id] && !S.loading[id]) {
    S.loading[id] = true; renderSessions();
    // its decided hand-ins come light with the page; Files in the log lists what they delivered (transcript.js sessionFiles)
    const cold = S.reviews.some((r) => r.cold && r.sessionId === id) ? api('GET', `/api/sessions/${id}/reviews`).then((all) => all.forEach(reviewFill)).catch((e) => toast(e.message, true)) : null;
    try { S.logs[id] = await api('GET', `/api/sessions/${id}/log`); await cold; } catch (e) { S.logs[id] = []; toast(e.message, true); }
    S.loading[id] = false;
  }
  renderSessions();
  $(`#session-list .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}
