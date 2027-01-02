// Which session changed a file since the last sync (server/sync.js). The same for both sides: this computer's own sessions, and the
// ones of the Luma on the server. What proves it, strongest first: the hand-in that lists the file (with its note), the copy Luma
// made before the session's first edit (server/handin.js), or else that it was the only session at work there when the file was
// saved; that last one is only likely (`sure: false`).
const WORKING = ['starting', 'running'], HALF = [...WORKING, 'waiting_answer', 'waiting_permission'], OPEN = [...HALF, 'waiting_review'];
// For a sync by itself (server/sync-auto.js). busy: it is at work now. half: that, or it waits for an answer halfway, so what it touched
// may not be finished. over: it has handed in or stopped. A session in line has touched nothing yet, and a chat only reads.
const does = (s) => s.kind !== 'chat' && !s.queued;
export const busy = (s) => does(s) && WORKING.includes(s.status), half = (s) => does(s) && HALF.includes(s.status), over = (s) => does(s) && !HALF.includes(s.status);

const normal = (win) => (p) => { const s = String(p || '').replace(/\\/g, '/').replace(/\/\.\//g, '/').replace(/\/+$/, ''); return win ? s.toLowerCase() : s; };
const within = (norm, root) => (p, cwd) => { const n = norm(p), abs = /^([a-z]:)?\//i.test(n) ? n : `${norm(cwd)}/${n.replace(/^\.\//, '')}`; return abs.startsWith(root) ? abs.slice(root.length) : ''; };

export const inFolder = (cwd, dir, win) => !!cwd && (normal(win)(cwd) + '/').startsWith(normal(win)(dir) + '/');
// The files and folders in dir that a session halfway its work edited or listed, whenever that was. -> { ids: of those sessions, has(name) }
export function inHand({ sessions, reviews, before, dir, win }) {
  const norm = normal(win), rel = within(norm, norm(dir) + '/'), names = new Set(), ids = [];
  for (const s of sessions) if (half(s)) {
    const own = [...(before.get(s.id) || []), ...reviews.filter((r) => r.sessionId === s.id).flatMap((r) => r.changes || [])].map((e) => rel(e.path, s.cwd)).filter(Boolean);
    if (own.length) ids.push(s.id); for (const n of own) names.add(n);
  }
  return { ids, has: (name) => names.size > 0 && norm(name).split('/').some((_, i, a) => names.has(a.slice(0, i + 1).join('/'))) };
}

// sessions, reviews: as Luma keeps them. before: Map session id -> its before copies [{ path, at }]. dir: the project there.
// files: [{ name, time }], time in seconds. -> { of: Map name -> [{ key, sure, note }], sessions: Map key -> what the page shows, working }
export function whoChanged({ sessions, reviews, before, dir, since, files, win }) {
  const norm = normal(win);
  const root = norm(dir) + '/', mine = sessions.filter((s) => inFolder(s.cwd, dir, win) && (s.updatedAt || 0) >= since).sort((a, b) => b.updatedAt - a.updatedAt);
  const rel = within(norm, root);
  const known = mine.map((s) => {
    const listed = new Map(), titles = [];
    for (const r of reviews) { // the newest first
      if (r.sessionId !== s.id || !r.changes?.length || r.createdAt < since) continue;
      let hit = false;
      for (const c of r.changes) { const n = c.action === 'deleted' ? '' : rel(c.path, s.cwd); if (n) { hit = true; if (!listed.has(n)) listed.set(n, c.note || ''); } }
      if (hit && r.title) titles.push(r.title);
    }
    return { s, listed, titles, copied: new Set((before.get(s.id) || []).filter((e) => e.at >= since).map((e) => rel(e.path, s.cwd))) };
  });
  const of = new Map(), seen = new Map();
  for (const f of files) {
    const n = norm(f.name), hits = [], up = n.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/')).reverse();
    for (const k of known) {
      const folder = up.find((d) => k.listed.has(d)), note = k.listed.get(n) ?? (folder !== undefined ? k.listed.get(folder) : undefined);
      if (note !== undefined || k.copied.has(n)) hits.push({ k, sure: true, note: note || '' });
    }
    if (!hits.length) {
      const t = f.time * 1000, at = known.filter(({ s }) => s.createdAt <= t && t <= s.updatedAt + 2000);
      if (at.length === 1) hits.push({ k: at[0], sure: false, note: '' });
    }
    of.set(f.name, hits.map(({ k, sure, note }) => { seen.set(k.s.id, k); return { key: k.s.id, sure, note }; }));
  }
  const show = ({ s, titles }) => ({ id: s.id, code: s.code || 0, title: s.title || '', aura: s.nakamaName || '', open: OPEN.includes(s.status), at: s.updatedAt || 0, half: half(s), did: titles.slice(0, 4) });
  return { of, sessions: new Map([...seen].map(([id, k]) => [id, show(k)])), working: mine.filter((s) => WORKING.includes(s.status)).map((s) => ({ id: s.id, code: s.code || 0, title: s.title || '' })) };
}
