/* Luma: the pixel office on the empty Sessions screen. Plain JS, no build step. */

// ---- office facts (pure) -------------------------------------------------------------------------
// officeFacts(input) decides what the office shows: one clone of its nakama per live session (it comes out of the portal,
// works at a desk in its habitat, waits for you at the wishing well in the plaza (it throws its paper into the well), stands after a finished turn, and walks back into
// the portal when the session ends), and one original per nakama that never leaves its habitat (asleep on its bed, or
// strolling while it has a session), with its status, glyph, hover card and words, plus the crew line above the map. It reads only its
// arguments: no globals, no DOM, no clock (input.now), so tools/office-check.cjs runs it in node against
// tools/office-fixtures.cjs. The map, paths and camera below it are pure too; the engine and the view are the DOM half.
// Rules: design/virtual-office-live-2026-11-12/spec.md (the live map) and design/virtual-office-2026-11-11/sketch/sketch.md.
// Every top-level name here starts with "office" or "OFFICE_".

// How urgent a session is for the office; an aura stands where its highest one puts it.
const OFFICE_RANK = { wait: 5, error: 4, detached: 3, work: 2, idle: 1 };
const OFFICE_WAIT_TYPE = { waiting_review: 'review', waiting_answer: 'question', waiting_permission: 'permission' };
// A lead's child counts as live while it works or waits on you.
const OFFICE_KID_LIVE = ['starting', 'running', 'waiting_review', 'waiting_answer', 'waiting_permission'];
// Faces for an aura whose icon has no pixel creature, first one nobody else wears.
const OFFICE_SPARE = ['ruma', 'moku', 'ember', 'maestro'];
// The auras that replaced the creature stickers (server/classes.js OLD_ICONS), back to the creature each one was, so the office
// keeps drawing the same creature. A face not listed here gets a spare.
const OFFICE_FACE = { 'aura-dusk': 'zib', 'aura-ember': 'bolt', 'aura-orchid': 'shello', 'aura-onyx': 'kip', 'aura-lagoon': 'lotl', 'aura-iris': 'nyx', 'aura-midnight': 'maestro', 'aura-moss': 'ruma', 'aura-saffron': 'moku', 'aura-pearl': 'ember' };
const OFFICE_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
// Log kinds that can open or close the current tool, for a server that does not send session.tool.
const OFFICE_LOG_KINDS = new Set(['tool', 'tool_result', 'result']);

function officeCut(text, n) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
function officeNumberWord(n) { return OFFICE_WORDS[n] || String(n); }
function officeCountText(n, one, many) { return `${n} ${n === 1 ? one : many}`; }
function officeJoinNames(list) { return list.length < 2 ? list[0] || '' : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`; }

// 'just now', 'N min', 'N h', 'N d'.
function officeDuration(ms) {
  const m = Math.floor(Math.max(0, Number(ms) || 0) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
}

// wait, error, detached, work, idle, or null when the office ignores the session (done, rejected, stopped,
// and an error, idle or detached you already opened after it changed).
function officeRelevance(s, seenAt) {
  if (!s) return null;
  if (OFFICE_WAIT_TYPE[s.status]) return 'wait';
  if (s.status === 'starting' || s.status === 'running') return 'work';
  if (s.status !== 'error' && s.status !== 'detached' && s.status !== 'idle') return null;
  return (s.updatedAt || 0) > (Number(seenAt(s.id)) || 0) ? s.status : null;
}

function officePendingReview(s, reviews) {
  return reviews.find((r) => r && r.status === 'pending' && (r.id === s.pendingReviewId || r.sessionId === s.id)) || null;
}

// The tool a working session has open: session.tool from the server, or (older server) the last top-level
// tool in the log that no tool_result or result has closed yet.
function officeOpenTool(s, logs) {
  if (!s || (s.status !== 'starting' && s.status !== 'running')) return null;
  if ('tool' in s) return s.tool && s.tool.name ? s.tool : null;
  const list = (logs && logs[s.id]) || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (!e || e.kind !== 'tool' || e.sub) continue;
    for (let j = i + 1; j < list.length; j++) {
      const x = list[j];
      if (x && (x.kind === 'result' || (x.kind === 'tool_result' && x.toolUseId === e.toolUseId))) return null;
    }
    return { name: e.tool, text: e.text || '' };
  }
  return null;
}

// The file a tool works on: the last segment of its summary, which for Read, Write and Edit is the whole
// path (runner.js toolSummary), spaces and all.
function officeFileName(text) {
  return String(text ?? '').trim().split(/[\\/]/).filter(Boolean).pop()?.trim() || '';
}

// A tool in words for the status bubble. null for console tools: their words are in session.activity.
function officeToolPhrase(tool) {
  const name = tool && tool.name;
  if (!name) return null;
  const file = officeFileName(tool.text);
  const onFile = (verb) => `${verb} ${file || 'a file'}`;
  switch (name) {
    case 'Read': return onFile('Reading');
    case 'Write': return onFile('Writing');
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return onFile('Editing');
    case 'Glob': case 'Grep': return 'Searching files';
    case 'Bash': case 'PowerShell': return 'Running a command';
    case 'WebSearch': return 'Searching the web';
    case 'WebFetch': return 'Reading a web page';
    case 'Agent': case 'Task': return 'Delegating';
    case 'TodoWrite': return 'Planning';
    case 'Skill': return 'Using a skill';
  }
  const mcp = /^mcp__(.+?)__/.exec(name);
  if (!mcp) return name;
  const server = mcp[1];
  if (server === 'console') return null;
  if (server === 'figcraft') return 'Drawing in FigCraft';
  if (server === 'vectorcraft') return 'Drawing in VectorCraft';
  const words = server.replace(/[_-]+/g, ' ').trim();
  return `Using ${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

// One creature per nakama, in crew order: the icon's own creature; a spare face when the icon has none;
// the pale variant for the second wearer of a creature that has one (Noel and Zai both wear lotl).
function officeCreatures(nakama, art) {
  const C = (art && art.creatures) || {}, V = (art && art.variants) || {};
  const iconBase = (n) => { const b = String((n && n.icon) || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, ''); return OFFICE_FACE[b] || b; };
  const crew = new Set(nakama.map(iconBase).filter((b) => C[b]));
  const worn = new Set(), spares = new Set();
  return nakama.map((n) => {
    let base = iconBase(n);
    if (!C[base]) {
      base = OFFICE_SPARE.find((x) => C[x] && !crew.has(x) && !spares.has(x)) || OFFICE_SPARE.find((x) => C[x]) || Object.keys(C)[0] || '';
      spares.add(base);
    }
    const look = worn.has(base) && V[base] && C[V[base]] ? V[base] : base;
    worn.add(base);
    return look;
  });
}

// Pose, glyph, hover card and screen-reader words for one character.
function officeLookFor(p, now) {
  const s = p.top && p.top.s, name = p.name;
  const title = (s && s.title) || 'Untitled session';
  const out = { frame: 'sleep', glyph: null, typing: false, grey: false, line: '', detail: '', tone: '', aria: '', bubbleAria: null };
  switch (p.state) {
    case 'wait': {
      const ask = (p.top.review && p.top.review.title) || title;
      const age = officeDuration(now - p.top.since);
      out.tone = 'wait';
      if (p.top.type === 'review') {
        Object.assign(out, { frame: 'counter-paper', glyph: 'paper', line: `Has a hand-in for you · ${age}`, detail: `Hand-in: ${ask}`,
          aria: `${name}, has a hand-in for you: ${ask}`, bubbleAria: `Open ${name}'s hand-in: ${ask}` });
      } else if (p.top.type === 'question') {
        Object.assign(out, { frame: 'counter-hand', glyph: 'question', line: `Waiting for your answer · ${age}`, detail: `Asks: ${ask}`,
          aria: `${name}, waiting for your answer: ${ask}`, bubbleAria: `Open ${name}'s question: ${ask}` });
      } else {
        Object.assign(out, { frame: 'counter-hand', glyph: 'key', line: `Wants your permission · ${age}`, detail: ask,
          aria: `${name}, wants your permission: ${ask}`, bubbleAria: `Open ${name}'s permission request: ${ask}` });
      }
      break;
    }
    case 'error': {
      const detail = s.error ? officeCut(s.error, 90) : title;
      Object.assign(out, { frame: 'error', glyph: 'error', line: 'Stopped with an error', detail, tone: 'err', aria: `${name}, stopped with an error: ${detail}` });
      break;
    }
    case 'detached':
      Object.assign(out, { frame: 'desk-1', grey: true, glyph: 'plug', line: 'Server restarted · resume to continue', detail: title, tone: 'off',
        aria: `${name}, server restarted, resume to continue: ${title}` });
      break;
    case 'lead': {
      const waits = p.kids ? `waiting for ${officeCountText(p.kids, 'session', 'sessions')}` : '';
      Object.assign(out, { frame: 'desk-1', line: waits ? `Leading a team · ${waits}` : 'Leading a team', detail: title, tone: 'live',
        aria: `${name}, leading a team${waits ? ', ' + waits : ''}: ${title}` });
      break;
    }
    case 'work': {
      const detail = officeCut(p.text, 90) || title;
      Object.assign(out, { frame: 'desk-1', typing: true, line: `Working · ${officeDuration(now - (s.createdAt || now))}`, detail, tone: 'live',
        aria: `${name}, working: ${detail}` });
      break;
    }
    case 'idle': {
      const age = officeDuration(now - (s.updatedAt || now)), when = age === 'just now' ? age : `${age} ago`;
      Object.assign(out, { line: `Turn finished · ${when}`, detail: title, tone: 'off', aria: `${name}, turn finished ${when}: ${title}` });
      break;
    }
    default:
      Object.assign(out, { line: 'Resting', detail: 'No session right now', aria: `${name}, resting. Start a session with ${name}` });
  }
  if (p.rel.length >= 2) out.aria += `, ${p.rel.length} sessions`;
  return out;
}

// The crew line, at most two sentences: who failed, who waits on you, who works; else what finished.
function officeCrewLine(people, waiters, toCheck) {
  const said = [];
  const errs = people.filter((p) => p.state === 'error').map((p) => p.name);
  if (errs.length) said.push(errs.length === 1 ? `${errs[0]} stopped with an error.` : `${officeJoinNames(errs)} stopped with errors.`);
  if (waiters.length) {
    const items = waiters.flatMap((p) => p.rel.filter((r) => r.kind === 'wait'));
    const n = { review: 0, question: 0, permission: 0 };
    for (const r of items) n[r.type] = (n[r.type] || 0) + 1;
    if (waiters.length === people.length && people.length >= 2) {
      const parts = [];
      if (n.review) parts.push(officeCountText(n.review, 'hand-in', 'hand-ins'));
      if (n.question) parts.push(officeCountText(n.question, 'question', 'questions'));
      if (n.permission) parts.push(officeCountText(n.permission, 'permission request', 'permission requests'));
      said.push(`${people.length === 2 ? 'Both' : 'All ' + officeNumberWord(people.length)} need you: ${parts.join(', ')}.`);
    } else if (waiters.length === 1) {
      const who = waiters[0].name, k = items.length, one = items.every((r) => r.type === items[0].type) ? items[0].type : null;
      if (k === 1) said.push(one === 'review' ? `${who} has a hand-in for you.` : one === 'question' ? `${who} has a question for you.` : `${who} needs your permission.`);
      else said.push(one === 'review' ? `${who} has ${k} hand-ins for you.` : one === 'question' ? `${who} has ${k} questions for you.` : `${who} needs you.`);
    } else if (waiters.length <= 3) {
      said.push(`${officeJoinNames(waiters.map((p) => p.name))} need you.`);
    } else {
      const word = officeNumberWord(waiters.length);
      said.push(`${word.charAt(0).toUpperCase()}${word.slice(1)} of the crew need you.`);
    }
  }
  if (said.length < 2) {
    const teams = people.filter((p) => p.state === 'lead' && p.kids > 0).map((p) => p.name);
    const busy = people.filter((p) => p.state === 'work' || p.state === 'lead').map((p) => p.name);
    if (teams.length === 1) said.push(`${teams[0]}'s team is at work.`);
    else if (teams.length > 1) said.push(`${officeJoinNames(teams.map((t) => `${t}'s`))} teams are at work.`);
    else if (busy.length) said.push(`${officeJoinNames(busy)} ${busy.length === 1 ? 'is' : 'are'} at work.`);
  }
  if (!said.length) said.push(toCheck > 0 ? `${toCheck} session${toCheck > 1 ? 's' : ''} finished while you were away.` : 'Everyone is resting.');
  return said.slice(0, 2).join(' ');
}

// input = { nakama, sessions, reviews, logs, seenAt: (id) => ms, art: OFFICE_ART, now, toCheck }. Returns
// { nobody, line, waiting, crew, clones, originals, over }. Each aura with a habitat (the habitat of its creature, one nakama
// each) is in crew; every relevant session is one clone of it (kind 'clone'); each crew member also has one original (kind
// 'original', status 'sleep' or 'awake', the number of its clones in n). A clone's status is working, review, question, permission, error or idle (a finished turn, or a
// server restart); num counts an aura's clones by age, so a clone keeps its number and its desk. A nakama with no
// habitat is not drawn: its waiting sessions are counted in over.counter, its other live ones in over.out.
// clones and originals come in crew order, then by num. Every clone carries its card, words, hint and the glyph for its status.
function officeFacts(input) {
  const inp = input || {};
  const art = inp.art || {}, habs = art.habitats || [], rooms = new Set((art.rooms || []).map((r) => r.id));
  const nakama = inp.nakama || [], sessions = (inp.sessions || []).filter(Boolean), reviews = inp.reviews || [], logs = inp.logs || {};
  const seenAt = typeof inp.seenAt === 'function' ? inp.seenAt : () => 0;
  const now = Number(inp.now) || 0;
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const looks = officeCreatures(nakama, art);
  const taken = new Set();

  // Each aura: its relevant sessions, most urgent first, and the state the top one gives it.
  const people = nakama.map((n, i) => {
    const rel = [];
    for (const s of sessions) {
      if (s.nakamaId !== n.id) continue;
      const kind = officeRelevance(s, seenAt);
      if (!kind) continue;
      const review = kind === 'wait' ? officePendingReview(s, reviews) : null;
      const type = kind !== 'wait' ? null : review && Object.values(OFFICE_WAIT_TYPE).includes(review.type) ? review.type : OFFICE_WAIT_TYPE[s.status];
      rel.push({ s, kind, review, type, since: kind === 'wait' ? (review && review.createdAt) || s.updatedAt || 0 : 0 });
    }
    rel.sort((a, b) => OFFICE_RANK[b.kind] - OFFICE_RANK[a.kind] || (a.kind === 'wait' ? a.since - b.since : (b.s.updatedAt || 0) - (a.s.updatedAt || 0)));
    // the word for each relevant session: lead or work from its open tool and its live children
    for (const r of rel) {
      r.state = r.kind; r.kids = 0; r.text = '';
      if (r.kind === 'work') {
        const tool = officeOpenTool(r.s, logs);
        r.kids = (r.s.childIds || []).filter((id) => OFFICE_KID_LIVE.includes(byId.get(id)?.status)).length;
        if (tool ? /wait_for_sessions$/.test(tool.name || '') : r.kids > 0) r.state = 'lead';
        else r.text = officeToolPhrase(tool) || r.s.activity || '';
      }
    }
    const top = rel[0] || null, creature = looks[i];
    const hab = !taken.has(creature) && habs.find((h) => h.creature === creature && rooms.has(h.id)) || null;
    if (hab) taken.add(creature);
    return { n, name: n.name || 'Aura', rel, top, creature, hab, state: top ? top.state : 'rest', kids: top ? top.kids : 0 };
  });
  const waiters = people.filter((p) => p.state === 'wait').sort((a, b) => a.top.since - b.top.since);

  const crew = [], clones = [], originals = [], over = { counter: { n: 0, names: [] }, out: { n: 0, names: [] } };
  let talker = null;
  people.forEach((p) => {
    if (!p.hab) {
      for (const r of p.rel) { const o = r.kind === 'wait' ? over.counter : over.out; o.n++; o.names.push(p.name); }
      return;
    }
    crew.push({ id: p.n.id, name: p.name, creature: p.creature, hab: p.hab.id, rim: p.hab.rim });
    const mine = p.rel.slice().sort((a, b) => (a.s.createdAt || 0) - (b.s.createdAt || 0) || String(a.s.id).localeCompare(String(b.s.id)));
    // the original: not a session, so it has no status words of its own, only who is at work
    originals.push({ key: `orig:${p.n.id}`, kind: 'original', nk: p.n.id, name: p.name, creature: p.creature, hab: p.hab.id, n: mine.length, status: mine.length ? 'awake' : 'sleep',
      card: { title: p.name, line: mine.length ? `${officeCountText(mine.length, 'clone', 'clones')} at work` : 'Asleep', detail: '', tone: '' },
      aria: `${p.name}, the original, ${mine.length ? `${officeCountText(mine.length, 'clone', 'clones')} at work` : 'asleep'}`, hint: ['', ''] });
    mine.forEach((r, i) => {
      const name = mine.length > 1 ? `${p.name} #${i + 1}` : p.name;
      const look = officeLookFor({ name, state: r.state, rel: [r], top: r, kids: r.kids, text: r.text }, now);
      const status = r.kind === 'wait' ? r.type : r.kind === 'error' ? 'error' : r.kind === 'work' ? 'working' : 'idle';
      const reviewId = r.kind === 'wait' && r.review ? r.review.id : null;
      const c = { key: r.s.id, kind: 'clone', nk: p.n.id, name, creature: p.creature, hab: p.hab.id, num: i + 1, status, sid: r.s.id, reviewId,
        since: r.kind === 'wait' ? r.since : r.s.updatedAt || r.s.createdAt || 0, title: r.s.title || 'Untitled session', glyph: look.glyph, say: null,
        card: { title: name, line: look.line, detail: look.detail, tone: look.tone }, aria: look.aria,
        hint: reviewId ? ['Click to open it in your inbox', 'Enter opens it in your inbox'] : ['Click to open the session', 'Enter opens the session'] };
      if (!talker && r.state === 'work' && r.text) talker = c;
      clones.push(c);
    });
  });
  // One status bubble at a time: the first worker in crew order that has words to show.
  if (talker) talker.say = officeCut(people.flatMap((p) => p.rel).find((r) => r.s.id === talker.sid).text, 28);

  return { nobody: people.every((p) => !p.top), line: officeCrewLine(people, waiters, Number(inp.toCheck) || 0), waiting: waiters.map((p) => p.n.id), crew, clones, originals, over };
}
// ---- end of office facts ----------------------------------------------------------------------------

// ---- office map: geometry and paths (pure) -----------------------------------------------------------------
// Art px: 1 art px = zoom css px. Habitats are 208 x 100 rooms (design/virtual-office-live-2026-11-12/spec.md).
const OFFICE_CELL = 2;            // walk grid cell, art px
const OFFICE_MAX_DESKS = 8;       // desks in a habitat (2 rows of 4); the 9th clone and later are only counted
const OFFICE_WALK = 36, OFFICE_STROLL = 22, OFFICE_ORIGINAL = 14; // art px a second (an original strolls slower than a clone)
const OFFICE_FLARE = 600;         // ms the portal flares when a clone comes out or goes in
const OFFICE_LIVE = 6;            // index of the first live frame (stand) in a creature sheet; frames 0-5 are the old office's
const OFFICE_FR = { desk1: 0, desk2: 1, paper: 2, hand: 3, sleep: 4, error: 5 };
const OFFICE_LV = { stand: 0, walkA: 1, walkB: 2, blink: 3, blinkSeat: 4, wave: 5 };
const officeWaiting = (s) => s === 'review' || s === 'question' || s === 'permission';

// One entry per room of the map: its block, desks, bed, door.
function officeWorld(A) {
  const M = A.map, BW = A.block.w, BH = A.block.h;
  return A.rooms.map((r) => {
    const right = r.side === 'R', y = M.margin + r.row * (BH + 14);
    const base = { x: right ? M.colX[1] : M.colX[0], y }, bd = A.bed[r.side];
    return { id: r.id, right, base, desks: A.desks[r.side].map(([dx, dy]) => ({ x: base.x + dx, y: base.y + dy })),
      bed: { x: base.x + bd.x, y: base.y + bd.y }, bedPoint: { x: base.x + bd.x + 16, y: base.y + bd.y - 10 }, crew: null };
  });
}
// The walk grid and A*: 2 art px cells; blocked are the map edge, walls (door gap, arch), back wall faces, desks, beds and the
// well, all grown by one cell; 8 directions without corner cutting, then string pulling by line of sight.
function officeNav(A, W) {
  const M = A.map, BW = A.block.w, BH = A.block.h, CELL = OFFICE_CELL, GW = Math.ceil(M.W / CELL), GH = Math.ceil(M.H / CELL);
  let blocked = new Uint8Array(GW * GH);
  function build() {
    const b = new Uint8Array(GW * GH);
    const rect = (x, y, w, h) => { for (let cy = Math.floor(y / CELL); cy < Math.ceil((y + h) / CELL); cy++) for (let cx = Math.floor(x / CELL); cx < Math.ceil((x + w) / CELL); cx++) if (cx >= 0 && cy >= 0 && cx < GW && cy < GH) b[cy * GW + cx] = 1; };
    rect(0, 0, M.W, 4); rect(0, M.H - 4, M.W, 4); rect(0, 0, 4, M.H); rect(M.W - 4, 0, 4, M.H);
    for (const h of W) {
      const o = h.base; // the door is in the wall that faces the plaza
      rect(o.x, o.y, BW, 17); rect(o.x, o.y + BH - 3, BW, 3);
      for (const side of ['l', 'r']) {
        const x = side === 'l' ? o.x : o.x + BW - 2, door = (side === 'l') === h.right;
        const y0 = o.y + 17;
        if (door) { rect(x, y0, 2, o.y + A.doorGap.a - y0); rect(x, o.y + A.doorGap.b, 2, o.y + BH - o.y - A.doorGap.b); } else rect(x, y0, 2, o.y + BH - y0);
      }
      for (const d of h.desks) rect(d.x, d.y + 10, 32, 22);
      rect(h.bed.x, h.bed.y - 2, 32, 19);
    }
    const pn = A.portal.nav; rect(pn.x, pn.y, pn.w, pn.h); // the portal arch: clones use its mouth in front of it
    for (const r of A.well.nav) rect(r[0], r[1], r[2], r[3]); // the wishing well
    const d = new Uint8Array(b); // grow by one cell so paths keep off the walls
    for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) if (b[y * GW + x]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) d[(y + dy) * GW + x + dx] = 1;
    blocked = d;
  }
  const cellOf = (p) => ({ x: Math.max(0, Math.min(GW - 1, Math.floor(p.x / CELL))), y: Math.max(0, Math.min(GH - 1, Math.floor(p.y / CELL))) });
  const isFree = (p) => { const c = cellOf(p); return !blocked[c.y * GW + c.x]; };
  function nearestFree(p) {
    const c = cellOf(p); if (!blocked[c.y * GW + c.x]) return c;
    for (let r = 1; r < 30; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = c.x + dx, y = c.y + dy;
      if (x >= 0 && y >= 0 && x < GW && y < GH && !blocked[y * GW + x]) return { x, y };
    }
    return c;
  }
  function los(a, b) { // cells; one sample every half art px, so a diagonal cannot clip a corner
    const ax = a.x * CELL + CELL / 2, ay = a.y * CELL + CELL / 2, bx = b.x * CELL + CELL / 2, by = b.y * CELL + CELL / 2;
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) || 1;
    for (let i = 0; i <= n; i++) if (!isFree({ x: ax + (bx - ax) * i / n, y: ay + (by - ay) * i / n })) return false;
    return true;
  }
  function findPath(from, to) { // art px in, art px points out (smoothed); [to] when there is no way
    const s = nearestFree(from), t = nearestFree(to), key = (x, y) => y * GW + x;
    const gS = new Float32Array(GW * GH).fill(1e9), prev = new Int32Array(GW * GH).fill(-1), closed = new Uint8Array(GW * GH), heap = [];
    const push = (n, f) => { heap.push([f, n]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top[1]; };
    const h = (x, y) => Math.hypot(x - t.x, y - t.y);
    gS[key(s.x, s.y)] = 0; push(key(s.x, s.y), h(s.x, s.y));
    let found = false;
    while (heap.length) {
      const n = pop(); if (closed[n]) continue; closed[n] = 1; const x = n % GW, y = (n / GW) | 0;
      if (x === t.x && y === t.y) { found = true; break; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue; const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
        const k = key(nx, ny); if (blocked[k] || closed[k]) continue;
        if (dx && dy && (blocked[key(x + dx, y)] || blocked[key(x, y + dy)])) continue;
        const g2 = gS[n] + (dx && dy ? 1.414 : 1); if (g2 < gS[k]) { gS[k] = g2; prev[k] = n; push(k, g2 + h(nx, ny)); }
      }
    }
    if (!found) return [to];
    const cells = []; for (let n = key(t.x, t.y); n !== -1; n = prev[n]) cells.push({ x: n % GW, y: (n / GW) | 0 });
    cells.reverse();
    const out = [cells[0]]; let anchor = 0; // string pulling
    for (let i = 2; i < cells.length; i++) if (!los(cells[anchor], cells[i])) { out.push(cells[i - 1]); anchor = i - 1; }
    out.push(cells[cells.length - 1]);
    const pts = out.slice(1).map((c) => ({ x: c.x * CELL + CELL / 2, y: c.y * CELL + CELL / 2 }));
    pts.push({ x: to.x, y: to.y });
    return pts;
  }
  build();
  return { build, isFree, findPath, get blocked() { return blocked; }, GW, GH, CELL };
}
// A desk for each clone of one nakama (sids, oldest first): a clone keeps the desk it holds, even while it waits at the
// counter; a new one takes the lowest free desk; past OFFICE_MAX_DESKS there is none (-1) and the clone is only counted.
function officeAssignDesks(sids, held) {
  const out = new Map(), used = new Set();
  for (const sid of sids) if (held.has(sid) && held.get(sid) >= 0) { out.set(sid, held.get(sid)); used.add(held.get(sid)); }
  for (const sid of sids) {
    if (out.has(sid)) continue;
    let d = 0; while (used.has(d)) d++;
    if (d >= OFFICE_MAX_DESKS) d = -1; else used.add(d);
    out.set(sid, d);
  }
  return out;
}
// The map is kept on screen (60 px slack), and centred when it is smaller than the panel.
function officeClamp(cam, M, Wp, Hp) {
  const mw = M.W * cam.z, mh = M.H * cam.z, pad = 60;
  cam.tx = mw + 2 * pad <= Wp ? (Wp - mw) / 2 : Math.max(Wp - mw - pad, Math.min(pad, cam.tx));
  cam.ty = mh + 2 * pad <= Hp ? (Hp - mh) / 2 : Math.max(Hp - mh - pad, Math.min(pad, cam.ty));
}

// ---- office engine (DOM) ---------------------------------------------------------------------------------------
// One Canvas2D layer, one rAF loop, and a light DOM layer for what needs focus, hover and text: one button per clone,
// the habitat tags, the well's plaque, the card. officeEngine(root, { onOpen(clone), onInbox() }) mounts into root and
// returns { update(facts), setTheme, setPaused, setReduced, fit, zoomBy, destroy, debug }. It stops when the tab is hidden
// or the office is scrolled out of view, and destroys itself when root leaves the page.
function officeEngine(root, opts = {}) {
  const A = OFFICE_ART, M = A.map, BW = A.block.w, BH = A.block.h, DIR = '/office-art/', rnd = (a, b) => a + Math.random() * (b - a);
  const W = officeWorld(A), byHab = Object.fromEntries(W.map((h) => [h.id, h])), nav = officeNav(A, W);
  const st = { set: 'light', paused: false, reduced: !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches), t: 0, ents: [], hover: null,
    waitDirty: true, seq: 0, first: true, crew: new Map(), over: 0, instant: false };
  const cam = { z: 1, tx: 0, ty: 0, fit: 1, max: 5 };
  let onImg = () => {};
  const img = (src) => { const i = new Image(); i.onload = () => onImg(); i.src = DIR + src; return i; };
  const sheets = {}, bubbles = {}, puffImg = img(A.puff.file), imgs = { ground: {}, hab: {}, portal: {} };
  for (const [k, c] of Object.entries(A.creatures)) if (c.live) sheets[k] = img(c.file);
  for (const [k, f] of Object.entries(A.bubbles)) bubbles[k] = img(f);
  for (const s of ['light', 'dark']) {
    imgs.ground[s] = img(`rooms/ground-${s}.png`); imgs.portal[s] = img(A.portal.file.replace('{set}', s));
    for (const h of W) imgs.hab[`${h.id}-${s}`] = { L: img(`rooms/${h.id}-${s}-L.png`), R: img(`rooms/${h.id}-${s}-R.png`) };
  }

  root.classList.add('olive');
  root.innerHTML = '<div class="ol-stage" tabindex="0" aria-label="Virtual office map. Arrow keys pan, plus and minus zoom, 0 fits the map."><canvas class="ol-canvas"></canvas><div class="ol-dom"></div></div>'
    + '<div class="ol-tools" role="group" aria-label="Map zoom"><button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">&minus;</button><button type="button" data-z="fit">Fit</button></div>'
    + '<div class="ol-hint">Ctrl + scroll or pinch to zoom, drag to pan</div>'
    + '<div class="otip htip" aria-hidden="true"><b></b><span class="ol"></span><span class="od"></span><span class="oh"></span></div>';
  const stage = root.querySelector('.ol-stage'), canvas = root.querySelector('.ol-canvas'), dom = root.querySelector('.ol-dom'), card = root.querySelector('.otip');
  const ctx = canvas.getContext('2d');
  let Wp = 600, Hp = 560, dpr = 1, ground = '#b9b2a2', focus = '#0a1217';
  const tags = W.map(() => { const el = document.createElement('div'); el.className = 'ol-tag'; el.innerHTML = '<b></b><i></i>'; el.hidden = true; dom.appendChild(el); return el; });
  const waitPill = document.createElement('button'); waitPill.type = 'button'; waitPill.className = 'opill ol-pill'; waitPill.hidden = true; dom.appendChild(waitPill);
  waitPill.addEventListener('click', () => opts.onInbox && opts.onInbox());
  // The talking clone's bubble: three dots, no words (what it works on is in its hover card).
  const say = document.createElement('span'); say.className = 'ol-say'; say.hidden = true; say.setAttribute('aria-hidden', 'true'); say.innerHTML = '<i></i><i></i><i></i>'; dom.appendChild(say);

  // static layer: ground and habitats, drawn once and again only when the theme or the crew changes
  const PX = M.padX || 0, PY = M.padY || 0; // the ground picture reaches PX / PY art px past the map on every side (scenery)
  const stat = document.createElement('canvas'); stat.width = M.W + 2 * PX; stat.height = M.H + 2 * PY;
  const sctx = stat.getContext('2d'); sctx.imageSmoothingEnabled = false;
  let staticDirty = true;
  onImg = () => { staticDirty = true; requestRender(); };
  function drawStatic() {
    const set = st.set; sctx.clearRect(0, 0, stat.width, stat.height);
    if (imgs.ground[set].complete) sctx.drawImage(imgs.ground[set], 0, 0);
    for (const h of W) {
      if (!h.crew) continue;
      const I = imgs.hab[`${h.id}-${set}`], pic = h.right ? I.R : I.L; if (!pic.complete) continue;
      sctx.drawImage(pic, h.base.x + PX, h.base.y + PY);
    }
    staticDirty = false;
  }

  // ---- entities ------------------------------------------------------------------------------------------
  const cw = (e) => A.creatures[e.crew.creature].w;
  const isHidden = (e) => e.noDesk && !officeWaiting(e.status); // past the 8th desk: only counted, unless it waits at the counter
  function newEnt(kind, nk, extra) {
    const crew = st.crew.get(nk), h = byHab[crew.hab];
    return Object.assign({ id: 'e' + (++st.seq), kind, nk, crew, hab: h, x: h.bedPoint.x, y: h.bedPoint.y, state: 'standing', path: [], slide: null, end: null, face: 1, walked: 0,
      blinkAt: st.t + rnd(1500, 6000), blinkUntil: 0, wanderAt: st.t + rnd(2000, 6000), phase: Math.random() * 6000, fade: 1, leaving: false, desk: -1, slot: null, info: null }, extra);
  }
  const puffs = [];
  const puff = (x, y) => { if (!st.reduced && !st.instant) puffs.push({ x, y, t0: st.t }); };
  // The wishing well's papers. A clone that reaches its place at the well throws its paper into the pool, where it floats while the clone waits.
  // When the wait ends because you answered (the clone goes back to work, a change request among them) the wind throws the paper up out of
  // the well; when the session is over it sinks. Reduced motion: the paper simply lies on the water, and goes without a gust.
  const papers = [], WELL = A.well;
  const livePaper = (p) => p.state === 'arc' || p.state === 'float';
  function throwPaper(e) {
    if (papers.some((p) => livePaper(p) && p.sid === e.sid)) return;
    const used = new Set(papers.filter(livePaper).map((p) => p.spot)); let spot = 0; while (used.has(spot)) spot++;
    if (spot >= WELL.spots.length) return; // all the spots are taken: the clone waits without a paper
    const p = { sid: e.sid, spot, state: 'float', t0: st.t, to: WELL.spots[spot], from: null, dur: 0, seed: Math.random() * 6283, landed: -1e9 };
    if (!st.reduced && !st.instant) { p.state = 'arc'; p.from = { x: e.x, y: e.slot.y + 18 }; p.dur = 520; }
    papers.push(p);
  }
  function paperAt(p) { // the centre of the paper now
    const k = p.dur ? Math.min(1, (st.t - p.t0) / p.dur) : 1;
    if (p.state === 'arc') return { x: p.from.x + (p.to.x - p.from.x) * k, y: p.from.y + (p.to.y - p.from.y) * k - Math.sin(k * Math.PI) * 16, k };
    if (p.state === 'gust') return { x: p.from.x + Math.sin(k * Math.PI * 3) * 7 * k, y: p.from.y - k * 56, k };
    if (p.state === 'sink') return { x: p.from.x, y: p.from.y + k * 2, k };
    return { x: p.to.x, y: p.to.y + (st.reduced ? 0 : Math.round(Math.sin((st.t + p.seed * 1000) / 800))), k: 1 };
  }
  function stepPapers() {
    for (let i = papers.length - 1; i >= 0; i--) {
      const p = papers[i];
      if (livePaper(p)) {
        const e = st.ents.find((x) => x.kind === 'clone' && x.sid === p.sid && !x.leaving);
        if (!e || !officeWaiting(e.status)) { // the wait is over: no clone any more (sink) or it went back to work (gust)
          if (st.reduced || st.instant) papers.splice(i, 1);
          else { const o = paperAt(p); Object.assign(p, { from: { x: o.x, y: o.y }, state: e ? 'gust' : 'sink', t0: st.t, dur: e ? 900 : 480 }); }
        } else if (p.state === 'arc' && (st.reduced || st.t - p.t0 >= p.dur)) Object.assign(p, { state: 'float', t0: st.t, dur: 0, landed: st.t });
      } else if (st.reduced || st.t - p.t0 >= p.dur) papers.splice(i, 1);
    }
  }
  const deskGround = (h, i) => ({ x: h.desks[i].x + 22, y: h.desks[i].y + 18 });
  const deskApproach = (h, i) => ({ x: h.desks[i].x + 36, y: h.desks[i].y + 18 });
  function goTo(e, target, end) { // path to target; end = { state, slide: { to, dur } }
    if (st.reduced || st.instant) {
      const to = end && end.slide ? end.slide.to : target; e.x = to.x; e.y = to.y; e.path = []; e.slide = null;
      if (st.reduced && !st.instant) { e.fade = 0; e.fadeFrom = st.t; } else e.fade = 1;
      finish(e, end); return;
    }
    let from = { x: e.x, y: e.y }, out = null; // a clone leaves its chair or the counter the way it came in
    if (e.state === 'typing' || e.state === 'error') { const i = e.hab.desks.findIndex((d) => Math.abs(d.x + 22 - e.x) < 1 && Math.abs(d.y + 18 - e.y) < 1); if (i >= 0) out = deskApproach(e.hab, i); }
    else if (e.state === 'counter' && e.slot && e.slot.counter) out = { x: e.x, y: e.slot.y + 16 };
    if (out) from = out;
    e.path = (out ? [out] : []).concat(nav.findPath(from, target)); e.end = end || { state: 'standing' }; e.state = 'walking'; e.slide = null;
  }
  function finish(e, end) {
    e.path = []; e.slide = null; e.state = end ? end.state : 'standing'; e.end = null;
    if (e.state === 'counter' && e.slot && e.slot.counter) throwPaper(e);
    if (e.leaving && e.state === 'gone') { puff(e.x, e.y - 10); e.dead = true; }
  }
  function startPlan(e) { // where this clone should be, from its status
    const h = e.hab, s = e.status;
    if (e.kind !== 'clone') return;
    if (s === 'working' || s === 'error') { e.place = 'desk'; goTo(e, deskApproach(h, e.desk), { state: s === 'error' ? 'error' : 'typing', slide: { to: deskGround(h, e.desk), dur: 380 } }); }
    else if (officeWaiting(s)) { e.place = 'counter'; e.slotKey = null; st.waitDirty = true; }
    else { e.place = 'stand'; goTo(e, wanderPoint(e), { state: 'standing' }); e.wanderAt = st.t + rnd(4000, 9000); }
  }
  function wanderPoint(e) { // a free floor spot in the clone's own room
    const h = e.hab;
    for (let i = 0; i < 40; i++) {
      const o = h.base, p = { x: o.x + rnd(8, BW - 8), y: o.y + rnd(26, BH - 8) };
      if (nav.isFree(p) && Math.hypot(p.x - e.x, p.y - e.y) > 14) return p;
    }
    return { x: e.x, y: e.y };
  }
  const atPortal = () => ({ x: A.portal.inside.x, y: A.portal.inside.y });
  const flare = () => { if (!st.reduced && !st.instant) st.flareAt = st.t; };
  const bedSpot = (h) => ({ x: h.bed.x + 16, y: h.bed.y + 14 });
  // The original of each nakama: one entity, never a desk, the counter or the portal. Asleep on its bed with no session; with one
  // or more it wakes and strolls inside its own habitat. awake = the nakama has a session.
  function tendOriginal(nk, awake) {
    let o = st.ents.find((e) => e.nk === nk && e.kind === 'original');
    if (!o) { o = newEnt('original', nk, { state: 'sleep', place: 'bed' }); Object.assign(o, bedSpot(o.hab)); st.ents.push(o); }
    if (awake && o.place === 'bed') {
      o.place = 'stand'; o.state = 'standing'; o.wanderAt = st.t + rnd(1500, 4500);
      if (st.instant || st.reduced) { const p = wanderPoint(o); o.x = p.x; o.y = p.y; } else goTo(o, wanderPoint(o), { state: 'standing' });
    } else if (!awake && o.place === 'stand') {
      o.place = 'bed'; goTo(o, o.hab.bedPoint, { state: 'sleep', slide: { to: bedSpot(o.hab), dur: 400 } });
    }
  }
  const alive = (nk) => st.ents.filter((x) => x.nk === nk && x.kind === 'clone' && !x.leaving);
  function freeDesk(nk, sid) { // the desk a clone of nk would get now; -1 when all eight are taken
    const held = new Map(alive(nk).map((x) => [x.sid, x.desk]));
    return officeAssignDesks([...held.keys(), sid], held).get(sid);
  }
  function setSessions(list) {
    const ids = new Set(list.map((s) => s.sid));
    for (const e of st.ents) if (e.kind === 'clone' && !ids.has(e.sid) && !e.leaving) { // the session ended: walk back to the portal and step in
      e.leaving = true; e.place = 'home'; e.desk = -1; e.slot = null; st.waitDirty = true;
      if (isHidden(e)) e.dead = true; // past the 8th desk it was never drawn
      else goTo(e, A.portal.mouth, { state: 'gone', slide: { to: atPortal(), dur: 420 }, portal: true });
    }
    for (const s of list) {
      let e = st.ents.find((x) => x.kind === 'clone' && x.sid === s.sid && !x.leaving);
      const h = byHab[s.hab]; if (!h || !st.crew.has(s.nk)) continue;
      if (!e) {
        const di = freeDesk(s.nk, s.sid);
        e = newEnt('clone', s.nk, { sid: s.sid, status: '', desk: di, noDesk: di < 0 });
        Object.assign(e, atPortal()); // a clone starts in the portal's mouth (a page that just opened places it straight at its desk)
        st.ents.push(e); e.fade = st.reduced && !st.instant ? 0 : 1; e.fadeFrom = st.t;
      } else if (e.noDesk && (e.desk = freeDesk(s.nk, s.sid)) >= 0) { e.noDesk = false; e.status = ''; }
      e.info = s; e.num = s.num; e.since = s.since;
      if (e.status !== s.status) { const first = !e.status; e.status = s.status; if (!isHidden(e)) { if (first) { flare(); puff(e.x, e.y - 10); if (!st.reduced && !st.instant) { e.fade = 0; e.fadeDur = 320; } } else puff(e.x, e.y - 12); startPlan(e); } else st.waitDirty = true; }
    }
    st.waitDirty = true;
  }
  function assignCounter() { // oldest wait first; a 32 wide creature takes two slots; past 8 a queue row, past that "+N waiting"
    const waiters = st.ents.filter((e) => e.kind === 'clone' && !e.leaving && officeWaiting(e.status)).sort((a, b) => (a.since || 0) - (b.since || 0));
    const slots = A.counterSlots, n = slots.length;
    let cur = 0, queue = 0, over = 0;
    for (const e of waiters) {
      const w = cw(e) === 32 ? 2 : 1; let slot;
      if (cur + w <= n) { slot = { x: slots[cur].x + (w === 2 ? 8 : 0), y: Math.max(...slots.slice(cur, cur + w).map((q) => q.y)), counter: true }; cur += w; } // a block's top is flat: a wide clone is cut at the lower of its two
      else if (queue < 8) { slot = { x: A.well.cx - 56 + queue * 16, y: A.well.queueY, counter: false }; queue++; }
      else { over++; e.over = true; continue; }
      e.over = false;
      const key = `${slot.x},${slot.y}`;
      if (e.slotKey !== key) {
        e.slotKey = key; e.slot = slot;
        const ground = { x: slot.x + cw(e) / 2, y: slot.y + (slot.counter ? 24 : 30) };
        goTo(e, slot.counter ? { x: ground.x, y: slot.y + 16 } : ground, { state: 'counter', slide: slot.counter ? { to: ground, dur: 300 } : null });
      }
    }
    st.over = over; st.waitDirty = false; syncPill();
  }
  function syncPill() {
    const n = st.over + (st.extraWaiting || 0);
    waitPill.hidden = n === 0; waitPill.textContent = `+${n} waiting`;
  }

  // ---- simulation ----------------------------------------------------------------------------------------
  function step(dt) {
    st.t += dt;
    if (st.waitDirty) assignCounter();
    for (const e of st.ents) {
      if (e.dead) continue;
      if (e.state === 'walking' && e.path.length) {
        const speed = e.kind === 'original' ? OFFICE_ORIGINAL : e.place === 'stand' ? OFFICE_STROLL : OFFICE_WALK; let left = speed * dt / 1000;
        while (left > 0 && e.path.length) {
          const p = e.path[0], dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy);
          if (d <= left) { e.x = p.x; e.y = p.y; e.path.shift(); left -= d; } else { e.x += dx / d * left; e.y += dy / d * left; left = 0; }
          if (d > 0.01 && Math.abs(dx) > 0.2) e.face = dx > 0 ? 1 : -1;
          e.walked += Math.min(d, speed * dt / 1000);
        }
        if (!e.path.length) { const end = e.end; if (end && end.slide) { e.slide = { from: { x: e.x, y: e.y }, to: end.slide.to, t: 0, dur: end.slide.dur }; e.state = 'sliding'; if (end.portal) flare(); } else finish(e, end); }
      } else if (e.state === 'sliding') {
        const s = e.slide; s.t += dt; const k = Math.min(1, s.t / s.dur); e.x = s.from.x + (s.to.x - s.from.x) * k; e.y = s.from.y + (s.to.y - s.from.y) * k;
        if (Math.abs(s.to.x - s.from.x) > 0.2) e.face = s.to.x > s.from.x ? 1 : -1;
        e.walked += dt * 0.02; if (k >= 1) finish(e, e.end);
      } else if (e.state === 'standing' && e.place === 'stand' && !st.reduced && st.t > e.wanderAt) { // an idle clone strolls once its turn has finished
        e.wanderAt = st.t + (e.kind === 'original' ? rnd(2500, 7000) : rnd(6000, 14000)); goTo(e, wanderPoint(e), { state: 'standing' });
      }
      if (st.t > e.blinkAt) { e.blinkUntil = st.t + 130; e.blinkAt = st.t + rnd(3000, 7000); }
      e.waveT = e.hover ? (e.waveT || 0) + dt : 0;
    }
    for (let i = puffs.length - 1; i >= 0; i--) if (st.t - puffs[i].t0 > 330) puffs.splice(i, 1);
    stepPapers();
    const died = st.ents.some((e) => e.dead);
    st.ents = st.ents.filter((e) => !e.dead);
    if (died) syncDom(); // a clone that finished leaving: its button goes
  }

  // ---- drawing -------------------------------------------------------------------------------------------
  function spriteOf(e) { // { sheet, sx, w, x, y, clipRow, flip, sort, top, alpha }
    const w = cw(e), th = st.t + e.phase, sheet = sheets[e.crew.creature], L = (i) => (OFFICE_LIVE + i) * w;
    const bob = st.reduced ? 0 : (Math.sin(th / 1600 * Math.PI * 2) > 0 ? 1 : 0);
    const waving = e.hover && !st.reduced && Math.floor(e.waveT / 250) % 2 === 0;
    let o;
    switch (e.state) {
      case 'sleep': {
        const b = st.reduced ? 0 : (Math.sin(th / 2400 * Math.PI * 2) > 0 ? 1 : 0);
        o = { sheet, sx: OFFICE_FR.sleep * w, w, x: e.hab.bed.x + 16 - w / 2, y: e.hab.bed.y - 15 - b, sort: e.hab.bed.y + 14 }; break;
      }
      case 'typing': case 'error': {
        const err = e.state === 'error', d = e.hab.desks[e.desk] || e.hab.desks[0];
        const typing = !err && !st.reduced && Math.floor((st.t + e.phase) / 300) % 2 === 1;
        const x = d.x + A.desk.seatX - (w === 32 ? 8 : 0), y = d.y + A.desk.seatY;
        o = !err && st.t < e.blinkUntil ? { sheet, sx: L(OFFICE_LV.blinkSeat), w, x, y, clipRow: 24 } : { sheet, sx: (err ? OFFICE_FR.error : typing ? OFFICE_FR.desk2 : OFFICE_FR.desk1) * w, w, x, y };
        if (waving) o = { sheet, sx: L(OFFICE_LV.wave), w, x, y, clipRow: 24 };
        o.sort = d.y + 20; break;
      }
      case 'counter': {
        const sl = e.slot;
        if (sl && sl.counter) {
          const x = sl.x - (w === 32 ? 8 : 0);
          o = { sheet, sx: (waving || e.status !== 'review' ? OFFICE_FR.hand : OFFICE_FR.paper) * w, w, x, y: sl.y, sort: sl.y + 26 };
        } else o = { sheet, sx: L(waving ? OFFICE_LV.wave : OFFICE_LV.stand), w, x: e.x - w / 2, y: e.y - 30 - bob, sort: e.y };
        break;
      }
      case 'walking': case 'sliding': {
        const k = Math.floor(e.walked / 4) % 2 === 0 ? OFFICE_LV.walkA : OFFICE_LV.walkB;
        o = { sheet, sx: L(k), w, x: e.x - w / 2, y: e.y - 30 - (k === OFFICE_LV.walkB ? 1 : 0), flip: e.face < 0, sort: e.y }; break;
      }
      default: { // standing, idle
        const k = waving ? OFFICE_LV.wave : st.t < e.blinkUntil ? OFFICE_LV.blink : OFFICE_LV.stand;
        o = { sheet, sx: L(k), w, x: e.x - w / 2, y: e.y - 30 - bob, sort: e.y };
      }
    }
    o.top = (e.state === 'typing' || e.state === 'error') ? 4 : 2;
    o.alpha = e.leaving && e.state === 'sliding' && e.slide ? Math.max(0, 1 - e.slide.t / e.slide.dur) : e.fade === 1 ? 1 : Math.min(1, (st.t - (e.fadeFrom || 0)) / (e.fadeDur || 150));
    return o;
  }
  function bubbleOf(e, o) {
    let k = null;
    if (officeWaiting(e.status) && e.state === 'counter') k = { review: 'paper', question: 'question', permission: 'key' }[e.status]; else if (e.state === 'error') k = 'error'; else if (e.info && e.info.glyph === 'plug') k = 'plug';
    if (!k || !bubbles[k].complete) return null;
    return { img: bubbles[k], x: Math.round(o.x + o.w / 2 - 3), y: Math.round(o.y + 2 - 8 - (e.state === 'counter' ? 2 : 0)) };
  }
  function drawZzz(e, o) {
    const bx = Math.round(o.x + o.w / 2 + 6), by = Math.round(o.y + 8);
    ctx.fillStyle = st.set === 'dark' ? '#cfd8ff' : '#4a5a86';
    if (st.reduced) { ctx.fillRect(bx, by, 4, 1); ctx.fillRect(bx, by + 2, 4, 1); return; }
    const ph = Math.floor((st.t + e.phase) / 600) % 3;
    const z = (x, y, s) => { ctx.fillRect(x, y, s, 1); for (let i = 1; i < s - 1; i++) ctx.fillRect(x + s - 1 - i, y + i, 1, 1); ctx.fillRect(x, y + s - 1, s, 1); };
    z(bx, by, 3); if (ph >= 1) z(bx + 3, by - 5, 4); if (ph >= 2) z(bx + 7, by - 11, 5);
  }
  // Dark floors: a 1 px light rim round the creatures whose body is as dark as the floor (art.creatures[k].rim: Nyx, Maestro, Ember).
  // The sprite art stays rimless: a silhouette copy of the sheet is drawn one px to each side under the sprite, clipped to the frame
  // (and, for a clipped pose at a desk or the counter, not below the cut).
  const RIM = '#e4e8f4', rimSheets = {};
  function rimOf(key) {
    const sh = sheets[key]; if (st.set !== 'dark' || !A.creatures[key].rim || !sh || !sh.complete || !sh.naturalWidth) return null;
    if (!rimSheets[key]) {
      const c = document.createElement('canvas'); c.width = sh.naturalWidth; c.height = sh.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(sh, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = RIM; x.fillRect(0, 0, c.width, c.height);
      rimSheets[key] = c;
    }
    return rimSheets[key];
  }
  function paintSprite(o, x, y, sh, rim) { // at (x, y) in the current transform
    if (rim) {
      ctx.save(); ctx.beginPath(); ctx.rect(x - 1, y - 1, o.w + 2, o.clipRow ? sh + 1 : sh + 2); ctx.clip();
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) ctx.drawImage(rim, o.sx, 0, o.w, sh, x + dx, y + dy, o.w, sh);
      ctx.restore();
    }
    ctx.drawImage(o.sheet, o.sx, 0, o.w, sh, x, y, o.w, sh);
  }
  function drawPortal() { // the arch: a slow swirl, brighter for a moment when a clone comes out or goes in (still frame in reduced motion)
    const P = A.portal, pic = imgs.portal[st.set]; if (!pic.complete || !pic.naturalWidth) return;
    const since = st.t - (st.flareAt ?? -1e9);
    const f = st.reduced ? 0 : since < OFFICE_FLARE ? P.frames + Math.floor(since / 150) % P.flare : Math.floor(st.t / 300) % P.frames;
    ctx.drawImage(pic, f * P.w, 0, P.w, P.h, P.x, P.y, P.w, P.h);
  }
  const PAPER = { edge: '#6b5f4a', fill: '#f1e8d4', fold: '#c9bda2' };
  const dot = (x, y, w, h) => ctx.fillRect(Math.round(x), Math.round(y), w, h);
  function drawPaper(x, y, flat, th) { // centre x, y; in the air it turns over and over
    const turn = Math.floor(th / 140) % 2 === 0, w = flat ? 6 : turn ? 5 : 6, h = flat ? 4 : turn ? 6 : 5, x0 = Math.round(x) - (w >> 1), y0 = Math.round(y) - (h >> 1);
    ctx.fillStyle = PAPER.edge; ctx.fillRect(x0, y0, w, h); ctx.fillStyle = PAPER.fill; ctx.fillRect(x0 + 1, y0 + 1, w - 2, h - 2);
    ctx.fillStyle = PAPER.fold; ctx.fillRect(x0 + 1, y0 + (h >> 1), w - 2, 1);
  }
  function ripple(x, y, k) { // a pixel ring spreading over the water
    ctx.fillStyle = '#c8f2ee'; ctx.globalAlpha = (1 - k) * 0.85;
    for (let a = 0; a < 6.283; a += 0.3) dot(x + Math.cos(a) * (3 + k * 9), y + 1 + Math.sin(a) * (1.5 + k * 4), 1, 1);
    ctx.globalAlpha = 1;
  }
  function drawWellMotes() { // a few lights rising off the water (none in reduced motion)
    if (st.reduced) return;
    ctx.fillStyle = st.set === 'dark' ? '#c8f2ee' : '#effffc';
    for (let i = 0; i < 7; i++) {
      const ph = (st.t / (2800 + i * 370) + i * 0.29) % 1, big = i % 3 === 0 ? 2 : 1;
      ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.9; dot(WELL.cx + Math.sin(i * 12.9) * 38 + Math.sin(ph * 6 + i) * 2, WELL.ty - 3 - ph * 24, big, big);
    }
    ctx.globalAlpha = 1;
  }
  function drawPapers() {
    for (const p of papers) {
      const o = paperAt(p), th = st.t + p.seed * 1000;
      if (p.state === 'float') { if (!st.reduced && st.t - p.landed < 700) ripple(o.x, o.y, (st.t - p.landed) / 700); drawPaper(o.x, o.y, true, th); }
      else if (p.state === 'arc') drawPaper(o.x, o.y, false, th);
      else if (p.state === 'sink') { ctx.globalAlpha = 1 - o.k; drawPaper(o.x, o.y, true, th); ctx.globalAlpha = 1; if (o.k < 0.7) ripple(o.x, o.y, o.k / 0.7); }
      else { // gust: the paper climbs in a spiral, pale wind streaks circle it
        const k = o.k; if (k < 0.3) ripple(p.from.x, p.from.y + 3, k / 0.3);
        ctx.globalAlpha = k < 0.75 ? 1 : (1 - k) / 0.25; drawPaper(o.x, o.y, false, th);
        ctx.fillStyle = st.set === 'dark' ? '#dff7ff' : '#6fb9b9';
        for (let j = 0; j < 4; j++) { const a = k * 9 + j * 1.57; ctx.globalAlpha = Math.max(0, 0.9 - k); dot(o.x + Math.cos(a) * (9 + k * 4) - 1, o.y + 4 + Math.sin(a) * 4 - j * 2, 3, 1); }
        ctx.globalAlpha = 1;
      }
    }
  }
  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = ground; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (staticDirty) drawStatic();
    ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, Math.round(cam.tx * dpr), Math.round(cam.ty * dpr)); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(stat, -PX, -PY);
    drawPortal(); drawWellMotes();
    const list = st.ents.filter((e) => !isHidden(e) && sheets[e.crew.creature]).map((e) => ({ e, o: spriteOf(e) })).sort((a, b) => a.o.sort - b.o.sort);
    for (const { e, o } of list) {
      if (!o.sheet.complete) continue;
      const x = Math.round(o.x), y = Math.round(o.y), sh = o.clipRow || 32; ctx.globalAlpha = o.alpha;
      const rim = rimOf(e.crew.creature);
      if (o.flip) { ctx.save(); ctx.translate(x + o.w, y); ctx.scale(-1, 1); paintSprite(o, 0, 0, sh, rim); ctx.restore(); }
      else paintSprite(o, x, y, sh, rim);
      ctx.globalAlpha = 1;
      if (e.hover || e.focus) { ctx.strokeStyle = focus; ctx.lineWidth = 0.7; ctx.strokeRect(x - 0.5, y + o.top - 0.5, o.w + 1, 32 - o.top + 1); }
      if (e.state === 'sleep') drawZzz(e, { x, y, w: o.w });
      const b = bubbleOf(e, { x, y, w: o.w }); if (b) ctx.drawImage(b.img, b.x, b.y);
      e._box = { x, y: y + o.top, w: o.w, h: 32 - o.top }; e._sort = o.sort;
    }
    drawPapers();
    for (const p of puffs) { const f = Math.min(3, Math.floor((st.t - p.t0) / 80)); if (puffImg.complete) ctx.drawImage(puffImg, f * 16, 0, 16, 16, Math.round(p.x - 8), Math.round(p.y - 8), 16, 16); }
  }

  // ---- DOM layer -----------------------------------------------------------------------------------------
  const btns = new Map();
  const crewIdx = (e) => [...st.crew.keys()].indexOf(e.nk);
  function syncDom() {
    const live = st.ents.filter((e) => !e.dead && !isHidden(e));
    for (const [id, b] of btns) if (!live.find((e) => e.id === id)) { b.remove(); btns.delete(id); }
    for (const e of live) {
      if (btns.has(e.id)) continue;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ol-who'; b.dataset.id = e.id; b.innerHTML = '<span class="ol-nm"></span>';
      b.addEventListener('click', () => { if (!drag.moved && e.kind === 'clone' && e.info && opts.onOpen) opts.onOpen(e.info); }); // an original has no session: nothing to open
      b.addEventListener('pointerenter', () => hover(e, true)); b.addEventListener('pointerleave', () => hover(e, false));
      b.addEventListener('focus', () => { e.focus = true; showCard(e, 1); requestRender(); }); b.addEventListener('blur', () => { e.focus = false; hideCard(); requestRender(); });
      dom.appendChild(b); btns.set(e.id, b);
    }
    // tab order = DOM order = crew order, then clone number
    const order = [...live].sort((a, b) => crewIdx(a) - crewIdx(b) || (a.num || 0) - (b.num || 0));
    if (order.map((e) => e.id).join() !== btns._order) { btns._order = order.map((e) => e.id).join(); for (const e of order) dom.appendChild(btns.get(e.id)); }
    lastDom = '';
  }
  function hover(e, on) { e.hover = on; if (on) showCard(e, 0); else hideCard(); requestRender(); }
  function showCard(e, mode) {
    const i = e.info; if (!i) return;
    card.dataset.id = e.id; card._e = e; card._mode = mode;
    card.querySelector('b').textContent = i.card.title; const ol = card.querySelector('.ol'); ol.textContent = i.card.line; ol.classList.toggle('err', i.card.tone === 'err');
    card.querySelector('.od').textContent = i.card.detail || ''; card.querySelector('.oh').textContent = i.hint[mode];
    placeCard(e);
  }
  function placeCard(e) {
    const b = e._box; if (!b) return;
    const w = card.offsetWidth, h = card.offsetHeight, cx = (b.x + b.w / 2) * cam.z + cam.tx, above = b.y * cam.z + cam.ty - 4, down = above - h - 14 < 0;
    const x = Math.max(w / 2 + 2, Math.min(Wp - w / 2 - 2, cx));
    card.classList.toggle('below', down); card.style.left = `${x}px`; card.style.top = `${down ? (b.y + b.h) * cam.z + cam.ty + 4 : above}px`;
    card.style.setProperty('--ax', `${cx - x}px`); card.classList.add('on');
  }
  function hideCard() { card.classList.remove('on'); card._e = null; }
  let lastDom = '';
  function layoutDom() {
    stage.classList.toggle('ol-ztags', cam.z >= 2.2); stage.classList.toggle('ol-tiny', cam.z < 0.5);
    const talker = st.ents.find((e) => e.info && e.info.say && e._box && !isHidden(e) && (e.state === 'typing'));
    const key = [cam.z.toFixed(3), cam.tx.toFixed(1), cam.ty.toFixed(1), st.over, st.extraWaiting || 0, talker ? talker.info.say : '', st.ents.map((e) => e._box ? `${e._box.x},${e._box.y}` : '').join('|')].join('/');
    if (key === lastDom) return; lastDom = key;
    for (const e of st.ents) {
      const b = btns.get(e.id), bx = e._box; if (!b || !bx) continue;
      b.style.transform = `translate(${Math.round(bx.x * cam.z + cam.tx)}px,${Math.round(bx.y * cam.z + cam.ty)}px)`; b.style.width = `${Math.round(bx.w * cam.z)}px`; b.style.height = `${Math.round(bx.h * cam.z)}px`;
      b.setAttribute('aria-label', e.info ? e.info.aria : ''); b.dataset.tone = e.status === 'error' ? 'err' : officeWaiting(e.status) ? 'wait' : '';
      b.firstChild.textContent = e.kind === 'original' ? e.crew.name : alive(e.nk).length > 1 ? `${e.crew.name} ${e.num}` : e.crew.name;
      if (card._e === e) placeCard(e);
    }
    W.forEach((h, i) => {
      const el = tags[i]; el.hidden = !h.crew; if (!h.crew) return;
      const n = alive(h.crew.id).length, over = Math.max(0, n - OFFICE_MAX_DESKS);
      el.firstChild.textContent = cam.z < 0.5 ? h.crew.name[0] : h.crew.name; el.lastChild.textContent = n ? ` ${n}${over ? ` (+${over})` : ''}` : ' zz';
      el.style.transform = `translate(${Math.round((h.base.x + (h.right ? 4 : BW - 4)) * cam.z + cam.tx)}px,${Math.round((h.base.y - 6) * cam.z + cam.ty)}px) translateX(${h.right ? '0' : '-100%'})`;
    });
    const L = A.well.label, lx = Math.round(L.x * cam.z + cam.tx), ly = Math.round(L.y * cam.z + cam.ty); // the "+N waiting" pill, centred on the well's wall
    waitPill.style.transform = `translate(${lx}px,${ly}px) translate(-50%,-50%)`;
    say.hidden = !talker;
    if (talker) placeSay(talker);
  }

  // The dots bubble sits over its clone, but never over a habitat tag, the "+N waiting" pill or the portal: it slides to the side of the tag
  // (the nearer free side), or drops under the clone when there is no room. Its tail points at the clone (--ax, below flips it).
  function placeSay(t) {
    const rects = [];
    W.forEach((h, i) => { const el = tags[i]; if (el.hidden) return; const w = el.offsetWidth, hh = el.offsetHeight, l = Math.round((h.base.x + (h.right ? 4 : BW - 4)) * cam.z + cam.tx) - (h.right ? 0 : w), tp = Math.round((h.base.y - 6) * cam.z + cam.ty); rects.push({ l, t: tp, r: l + w, b: tp + hh }); });
    { const P = A.portal, l = Math.round(P.x * cam.z + cam.tx), tp = Math.round(P.y * cam.z + cam.ty); rects.push({ l, t: tp, r: l + Math.round(P.w * cam.z), b: tp + Math.round(P.h * cam.z) }); } // the portal arch
    if (!waitPill.hidden) { const L = A.well.label, w = waitPill.offsetWidth, hh = waitPill.offsetHeight, l = Math.round(L.x * cam.z + cam.tx - w / 2), tp = Math.round(L.y * cam.z + cam.ty - hh / 2); rects.push({ l, t: tp, r: l + w, b: tp + hh }); }
    const bw = say.offsetWidth, bh = say.offsetHeight, b = t._box, cx = (b.x + b.w / 2) * cam.z + cam.tx;
    const above = b.y * cam.z + cam.ty - 8 - bh, below = (b.y + b.h) * cam.z + cam.ty + 8, gap = 4; // 8: room for the pixel tail (6) + 2; gap clears the 2 px outline
    const free = (l, tp) => l >= 2 && l + bw <= Wp - 2 && tp >= 2 && tp + bh <= Hp - 2 && !rects.some((r) => l < r.r + gap && l + bw > r.l - gap && tp < r.b + gap && tp + bh > r.t - gap);
    const home = Math.max(2, Math.min(Wp - bw - 2, cx - bw / 2));
    let at = [home, above];
    if (!free(at[0], at[1])) {
      const hits = rects.filter((r) => home < r.r + gap && home + bw > r.l - gap && above < r.b + gap && above + bh > r.t - gap);
      const cands = hits.flatMap((r) => [[r.r + gap + 1, above], [r.l - gap - 1 - bw, above]]).sort((p, q) => Math.abs(p[0] + bw / 2 - cx) - Math.abs(q[0] + bw / 2 - cx));
      cands.push([home, below]); for (const r of hits) cands.push([r.r + gap + 1, below], [r.l - gap - 1 - bw, below]);
      at = cands.find((p) => free(p[0], p[1])) || at;
    }
    say.style.transform = `translate(${Math.round(at[0])}px,${Math.round(at[1])}px)`;
    say.classList.toggle('below', at[1] > above + 1);
    say.style.setProperty('--ax', `${Math.round(Math.max(8, Math.min(bw - 8, cx - at[0])))}px`); // a bubble slid aside keeps its tail at its edge
  }

  // ---- camera --------------------------------------------------------------------------------------------
  const clamp = () => officeClamp(cam, M, Wp, Hp);
  function zoomAt(z, px, py) { z = Math.max(cam.fit, Math.min(cam.max, z)); const wx = (px - cam.tx) / cam.z, wy = (py - cam.ty) / cam.z; cam.z = z; cam.tx = px - wx * z; cam.ty = py - wy * z; clamp(); lastDom = ''; requestRender(); }
  function fit() { cam.z = cam.fit; cam.tx = 0; cam.ty = 0; clamp(); lastDom = ''; requestRender(); }
  function resize() {
    const r = stage.getBoundingClientRect(); Wp = Math.max(160, r.width); Hp = Math.max(160, r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(Wp * dpr); canvas.height = Math.round(Hp * dpr);
    const wasFit = Math.abs(cam.z - cam.fit) < 1e-6;
    cam.fit = Math.min(Wp / M.W, Hp / M.H) * 0.98; cam.max = Math.max(cam.fit * 2, 5);
    if (wasFit || cam.z < cam.fit) fit(); else { cam.z = Math.min(cam.z, cam.max); clamp(); }
    lastDom = ''; requestRender();
  }
  const drag = { on: false, moved: false, x: 0, y: 0 }, ptrs = new Map(); let pinch0 = 0;
  const onWheel = (ev) => { if (!ev.ctrlKey) return; ev.preventDefault(); const r = stage.getBoundingClientRect(); zoomAt(cam.z * Math.exp(-ev.deltaY * 0.0025), ev.clientX - r.left, ev.clientY - r.top); };
  const onDown = (ev) => {
    ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); drag.on = ptrs.size === 1; drag.moved = false; drag.x = ev.clientX; drag.y = ev.clientY;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); drag.on = false; }
  };
  const onMove = (ev) => {
    if (!ptrs.has(ev.pointerId)) return; const p = ptrs.get(ev.pointerId), px = p.x, py = p.y; p.x = ev.clientX; p.y = ev.clientY;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = stage.getBoundingClientRect(); if (pinch0) zoomAt(cam.z * d / pinch0, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); pinch0 = d; drag.moved = true; return; }
    if (!drag.on || (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 4)) return; // 4 px dead zone, so a click on a clone still opens it
    drag.moved = true; stage.classList.add('ol-drag'); cam.tx += ev.clientX - px; cam.ty += ev.clientY - py; clamp(); lastDom = ''; requestRender();
  };
  const onUp = (ev) => { ptrs.delete(ev.pointerId); if (!ptrs.size) { drag.on = false; stage.classList.remove('ol-drag'); setTimeout(() => { drag.moved = false; }, 0); } pinch0 = 0; };
  // A habitat's name tag shows only while the pointer is over that habitat (its block, plus the strip the tag sits in); touch: while pressed.
  let hotHab = -1;
  const setHab = (i) => { if (i === hotHab) return; hotHab = i; tags.forEach((el, k) => el.classList.toggle('on', k === i)); };
  const pickHab = (ev) => {
    const r = stage.getBoundingClientRect(), wx = (ev.clientX - r.left - cam.tx) / cam.z, wy = (ev.clientY - r.top - cam.ty) / cam.z;
    setHab(W.findIndex((h) => h.crew && wx >= h.base.x && wx <= h.base.x + BW && wy >= h.base.y - 6 && wy <= h.base.y + BH));
  };
  stage.addEventListener('pointermove', pickHab); stage.addEventListener('pointerleave', () => setHab(-1));
  stage.addEventListener('wheel', onWheel, { passive: false });
  stage.addEventListener('pointerdown', (ev) => { pickHab(ev); onDown(ev); });
  window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp);
  root.querySelector('.ol-tools').addEventListener('click', (ev) => { const z = ev.target.dataset.z; if (!z) return; if (z === 'fit') fit(); else zoomAt(cam.z * (z === 'in' ? 1.4 : 1 / 1.4), Wp / 2, Hp / 2); });
  stage.addEventListener('keydown', (ev) => {
    if (ev.target !== stage) return; const k = ev.key;
    if (k === '+' || k === '=') zoomAt(cam.z * 1.25, Wp / 2, Hp / 2); else if (k === '-') zoomAt(cam.z / 1.25, Wp / 2, Hp / 2); else if (k === '0') fit();
    else if (k === 'ArrowLeft') cam.tx += 40; else if (k === 'ArrowRight') cam.tx -= 40; else if (k === 'ArrowUp') cam.ty += 40; else if (k === 'ArrowDown') cam.ty -= 40; else return;
    ev.preventDefault(); clamp(); lastDom = ''; requestRender();
  });
  const ro = new ResizeObserver(resize); ro.observe(stage);

  // ---- loop ----------------------------------------------------------------------------------------------
  let raf = 0, last = 0, visible = true, frames = 0, gone = false;
  const io = new IntersectionObserver((en) => { if (!root.isConnected) return destroy(); visible = en[0].isIntersecting; if (visible) kick(); }, { threshold: 0 }); io.observe(root);
  const onVis = () => { if (!document.hidden) kick(); };
  document.addEventListener('visibilitychange', onVis);
  function tick(now) {
    raf = 0; if (gone) return; if (!root.isConnected) return destroy(); if (document.hidden || !visible) return;
    const dt = last ? Math.min(100, now - last) : 16; last = now;
    if (!st.paused) step(dt);
    render(); layoutDom(); frames++;
    if (!st.paused) raf = requestAnimationFrame(tick); else last = 0;
  }
  function kick() { if (!raf && !gone && !document.hidden && visible) { last = 0; raf = requestAnimationFrame(tick); } }
  function requestRender() { kick(); }
  function destroy() {
    if (gone) return; gone = true; cancelAnimationFrame(raf); raf = 0; io.disconnect(); ro.disconnect(); themeObs.disconnect();
    document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
  }

  // ---- theme and the facts coming in -----------------------------------------------------------------------
  function setTheme(mode) {
    const set = mode === 'dark' ? 'dark' : 'light', cs = getComputedStyle(root);
    ground = cs.getPropertyValue('--o-ground').trim() || ground; focus = cs.getPropertyValue('--focus').trim() || focus;
    if (set !== st.set) st.set = set;
    staticDirty = true; requestRender();
  }
  const themeObs = new MutationObserver(() => setTheme(document.documentElement.dataset.theme)); themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function update(f) {
    // who is on the map: a habitat for each crew member; one that left takes its clones with it
    const sig = f.crew.map((c) => `${c.id}:${c.hab}`).join();
    if (sig !== st._crewSig) {
      st._crewSig = sig; st.crew = new Map(f.crew.map((c) => [c.id, c]));
      for (const h of W) { h.crew = f.crew.find((c) => c.hab === h.id) || null; }
      st.ents = st.ents.filter((e) => st.crew.has(e.nk)); for (const e of st.ents) e.crew = st.crew.get(e.nk);
      nav.build(); staticDirty = true;
    }
    st.instant = st.first || st.paused; st.extraWaiting = f.over.counter.n;
    setSessions(f.clones.filter((c) => c.kind === 'clone'));
    for (const nk of st.crew.keys()) tendOriginal(nk, f.clones.some((c) => c.nk === nk));
    for (const e of st.ents) if (e.kind === 'original') e.info = f.originals.find((c) => c.nk === e.nk) || e.info;
    if (st.instant) assignCounter();
    st.instant = false; st.first = false; syncPill(); syncDom();
    if (card._e && card._e.info) showCard(card._e, card._mode); // the card follows the clone it describes
    requestRender();
  }

  setTheme(document.documentElement.dataset.theme); resize(); kick();
  return {
    update, fit, destroy, zoomBy: (f) => zoomAt(cam.z * f, Wp / 2, Hp / 2), setTheme,
    zoomTo(z, wx, wy) { z = Math.max(cam.fit, Math.min(cam.max, z)); cam.z = z; cam.tx = Wp / 2 - wx * z; cam.ty = Hp / 2 - wy * z; clamp(); lastDom = ''; requestRender(); },
    setPaused(p) { st.paused = !!p; root.classList.toggle('ol-paused', st.paused); if (!st.paused) kick(); },
    setReduced(r) {
      if (!!r === st.reduced) return; st.reduced = !!r;
      if (r) for (const e of st.ents) if (e.state === 'walking' || e.state === 'sliding') { const end = e.end, t = end && end.slide ? end.slide.to : e.path[e.path.length - 1] || { x: e.x, y: e.y }; e.x = t.x; e.y = t.y; finish(e, end); }
      puffs.length = 0; kick();
    },
    debug: { st, cam, W, nav, papers, frames: () => frames, running: () => !!raf, step, render, ents: () => st.ents, destroyed: () => gone,
      hitTest(sx, sy) { const wx = (sx - cam.tx) / cam.z, wy = (sy - cam.ty) / cam.z; return st.ents.filter((e) => e._box && wx >= e._box.x && wx <= e._box.x + e._box.w && wy >= e._box.y && wy <= e._box.y + e._box.h).sort((a, b) => b._sort - a._sort)[0] || null; } },
  };
}

// ---- office view (DOM) ----------------------------------------------------------------------------------
// Mounts the engine in the list panel (#od-body, see officeToDock) and feeds it officeFacts() on every render (session events arrive many
// times a turn; the engine diffs them). Uses the ui/js/ helpers at call time: S, PREF, savePref, $, ico, reduced, seenAt,
// selectSession, openReview, showView, $$.
function officeNow(el, toCheck = 0) {
  return officeFacts({ nakama: S.nakama, sessions: S.sessions, reviews: S.reviews, logs: S.logs, seenAt, art: OFFICE_ART, now: Date.now(), toCheck });
}
// The office is on screen in the Sessions view, in the panel at the top of the list column, while that panel is unfolded (the home and
// an open session alike). A folded panel stops feeding it; the loop stops by itself.
const officeShowing = () => S.view === 'sessions' && !!PREF.officePanel?.open;

// One engine, never two: the same .office element (it carries ._eng) lives in the panel's body (#od-body); nothing may innerHTML a
// host that holds it. Not destroyed on a move: the engine's ResizeObserver refits it to the new size.
function officeToDock() {
  const body = $('#od-body'); if (!body) return null;
  let el = $('.office', body) || $('#session-detail .office');
  if (!el) { el = document.createElement('section'); el.className = 'office'; el.setAttribute('aria-label', 'The office'); }
  if (el.parentNode !== body) body.appendChild(el);
  return el;
}
// The panel: shown whenever the Sessions view shows (the home has no office of its own any more).
// Repaints its head (the crew line, the orange dot when someone waits, the fold state, the height), and keeps the office in it fed.
function renderOfficeDock() {
  const dock = $('#office-dock'); if (!dock) return;
  const show = S.view === 'sessions';
  const open = !!PREF.officePanel.open;
  const toCheck = officeToCheck(), f = officeNow(null, toCheck);
  dock.hidden = !show || !open; // put away: gone, not a folded strip
  if (dock.hidden) return;
  dock.classList.remove('folded');
  odHeightSoon(dock);
  const t = $('#od-toggle'), label = 'Put the office away';
  t.setAttribute('aria-expanded', 'true'); t.title = label; t.setAttribute('aria-label', label);
  $('#od-line').textContent = f.line;
  $('#od-dot').hidden = !f.waiting.length;
  const el = officeToDock();
  if (open) renderOffice(el, toCheck);
}
// The map's height needs the column measured (odMax). Measured in the next frame, after the list and the transcript are drawn, so a
// session update lays the page out once instead of once here and again after the list changes under it.
let odFrame = 0;
function odHeightSoon(dock) {
  if (odFrame) return;
  odFrame = requestAnimationFrame(() => { odFrame = 0; dock.style.setProperty('--od-h', `${Math.min(PREF.officePanel.h, odMax())}px`); });
}
function renderOffice(el, toCheck = 0) {
  if (!el || !officeShowing() || typeof OFFICE_ART === 'undefined') return;
  const f = officeNow(el, toCheck);
  if (!el._eng) officeBuild(el);
  el.classList.toggle('paused', !!PREF.officePaused);
  const pause = $('.opause', el);
  pause.setAttribute('aria-pressed', PREF.officePaused ? 'true' : 'false');
  pause.setAttribute('aria-label', PREF.officePaused ? 'Animation paused. Play the animation' : 'Pause the animation');
  pause.firstElementChild.outerHTML = ico(PREF.officePaused ? 'play' : 'pause');
  el._eng.setReduced(reduced()); el._eng.setPaused(!!PREF.officePaused);
  el._eng.update(f);
  officeAnnounce(el, f);
  el._facts = f;
}
function officeBuild(el) {
  el.innerHTML = `<div class="olive-host"></div>
    <button type="button" class="opause"><i></i><span>Animation paused</span></button>
    <span class="vh" role="status" aria-live="polite"></span>`;
  el._eng = officeEngine($('.olive-host', el), {
    onOpen: async (c) => {
      if (c.reviewId) openReview(c.reviewId);
      else selectSession(c.sid);
    },
    onInbox: () => {
      S.inboxFilter = 'pending'; S.sel.review = null;
      $$('#inbox-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === 'pending'));
      showView('inbox');
    },
  });
  $('.opause', el).onclick = () => { PREF.officePaused = !PREF.officePaused; savePref(); renderOffice(el); };
}
// Said once, politely, when someone newly comes to your counter; not on the first paint.
function officeAnnounce(el, f) {
  const now = new Set(f.waiting);
  if (el._waiting) {
    const fresh = f.waiting.filter((id) => !el._waiting.has(id)).map((id) => S.nakama.find((n) => n.id === id)?.name).filter(Boolean);
    if (fresh.length) $('.vh', el).textContent = fresh.map((n) => `${n} is waiting for you.`).join(' ');
  }
  el._waiting = now;
}
