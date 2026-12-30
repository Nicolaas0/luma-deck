// Merging two versions of one file (server/sync.js): "here" is this computer, "there" the owner's server, "base" the version both
// had at the last sync. A line that only one side changed is taken from that side. Where both changed the same lines there is a
// spot: the owner picks here, there, or both under each other. Without a base every difference is a spot, because nothing tells
// which side changed it.
import { createHash } from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { listOps } from './handin.js';

export const MAX_TEXT = 1.5 * 1024 * 1024;
const MAX_LINES = 30000, SHOW = 5000, NEAR = 3; // lines of a file sent to the page, and lines that are the same around a change
const LINE = 2000, AROUND = 120, WORDS = 12000;   // letters of one line, letters around a changed word in a long one, words compared

// The text of a file, or null when it is not one (then it is kept or replaced as a whole).
export function textOf(buf) {
  if (!buf || buf.length > MAX_TEXT || buf.includes(0)) return null;
  const s = buf.toString('utf8');
  return Buffer.from(s, 'utf8').equals(buf) ? s : null;
}
const lines = (s) => s.replace(/\r\n/g, '\n').split('\n');
const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const idOf = (...parts) => createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

// Where each line of the base still is in the other version.
function places(base, other) {
  const at = new Int32Array(base.length).fill(-1);
  for (const o of listOps(base, other).ops) if (o[0] === ' ') at[o[1]] = o[2];
  return at;
}
// Lines both sides have at the start and the end of a spot are not part of the question.
function trim(out, here, there) {
  let h = 0; while (h < here.length && h < there.length && here[h] === there[h]) h++;
  let t = 0; while (t < here.length - h && t < there.length - h && here[here.length - 1 - t] === there[there.length - 1 - t]) t++;
  if (h) out.push({ keep: here.slice(0, h) });
  const a = here.slice(h, here.length - t), b = there.slice(h, there.length - t);
  out.push({ id: idOf(a, b), here: a, there: b });
  if (t) out.push({ keep: here.slice(here.length - t) });
}
// { keep }: the same on both sides. { keep, from, here, there }: only `from` changed it. { id, here, there }: a spot.
function parts(base, here, there) {
  const out = [];
  if (!base) {
    let a = [], b = [];
    const flush = () => { if (a.length || b.length) out.push({ id: idOf(a, b), here: a, there: b }); a = []; b = []; };
    for (const o of listOps(here, there).ops) {
      if (o[0] === ' ') { flush(); out.push({ keep: [here[o[1]]] }); } else if (o[0] === '-') a.push(here[o[1]]); else b.push(there[o[1]]);
    }
    flush();
    return out;
  }
  const inHere = places(base, here), inThere = places(base, there);
  let i = 0, h = 0, t = 0;
  while (i < base.length || h < here.length || t < there.length) {
    if (i < base.length && inHere[i] === h && inThere[i] === t) { out.push({ keep: [base[i]] }); i++; h++; t++; continue; }
    let j = i; while (j < base.length && (inHere[j] < 0 || inThere[j] < 0)) j++;
    const h2 = j < base.length ? inHere[j] : here.length, t2 = j < base.length ? inThere[j] : there.length;
    const o = base.slice(i, j), a = here.slice(h, h2), b = there.slice(t, t2);
    if (equal(a, b)) out.push({ keep: b }); else if (equal(a, o)) out.push({ keep: b, from: 'there', here: a, there: b }); else if (equal(b, o)) out.push({ keep: a, from: 'here', here: a, there: b }); else trim(out, a, b);
    i = j; h = h2; t = t2;
  }
  return out;
}

// Does it still read as what it is? Two good halves can make a broken whole.
function reads(name, text) {
  const ext = path.extname(name).toLowerCase();
  try { if (ext === '.json') JSON.parse(text); else if (ext === '.js' || ext === '.cjs') new vm.Script(text); return true; } catch { return false; } // Script only reads it, nothing runs
}

// base, here, there: Buffers (base may be missing). -> { list, spots, make(picks) }; make gives the Buffer once every spot has a pick.
// null: not text, or its halves do not fit together, also not with one side picked everywhere; then one side is taken as a whole.
export function merge(name, base, here, there) {
  const a = textOf(here), b = textOf(there), o = base ? textOf(base) : null;
  if (a === null || b === null) return null;
  const la = lines(a), lb = lines(b);
  if (la.length > MAX_LINES || lb.length > MAX_LINES) return null;
  const list = parts(o === null ? null : lines(o), la, lb), spots = list.filter((p) => p.id);
  const eol = b.includes('\r\n') ? '\r\n' : '\n';
  const build = (picks) => list.flatMap((p) => p.keep || (picks[p.id] === 'here' ? p.here : picks[p.id] === 'there' ? p.there : [...p.here, ...p.there])).join(eol);
  const sound = reads(name, a) && reads(name, b);
  if (sound && (spots.length ? ['here', 'there'] : ['']).some((v) => !reads(name, build(Object.fromEntries(spots.map((s) => [s.id, v])))))) return null;
  return {
    list, spots,
    make: (picks) => { const s = build(picks); if (sound && !reads(name, s)) throw new Error('These choices together break the file. Pick the same side for all of it'); return Buffer.from(s, 'utf8'); },
  };
}

// Two versions of a file of which one replaces the other (`from`), or of which one is picked as a whole (no `from`, its id is given).
export function sides(here, there, from, id = '') {
  const a = here ? textOf(here) : '', b = there ? textOf(there) : ''; if (a === null || b === null) return null;
  const la = here ? lines(a) : [], lb = there ? lines(b) : []; if (la.length > MAX_LINES || lb.length > MAX_LINES) return null;
  return parts(null, la, lb).map((p) => (p.keep ? p : from ? { keep: from === 'here' ? p.here : p.there, from, here: p.here, there: p.there } : { ...p, id }));
}

// The lines of both sides with the words that differ marked: per line a list of [text, 1 when only this side has it].
function marked(here, there) {
  const short = (s) => (s.length > LINE ? s.slice(0, LINE) + '…' : s), plain = [here, there].map((l) => l.map((s) => [[short(s), 0]]));
  if (!here.length || !there.length) return plain;
  const words = (l) => l.join('\n').match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [], a = words(here), b = words(there);
  if (a.length + b.length > WORDS) return plain;
  const { ops, rewritten } = listOps(a, b), kept = ops.filter((o) => o[0] === ' ' && a[o[1]].trim()).length;
  if (rewritten || kept * 4 < Math.min(a.length, b.length) / 2) return plain; // hardly a word in common: the marks would only be noise
  const l = [], r = [], add = (list, text, own) => { const last = list.at(-1); if (last && last[1] === own) last[0] += text; else list.push([text, own]); };
  // the side that has nothing there gets an empty mark, so both are cut around the same place
  for (const o of ops) { if (o[0] === ' ') { add(l, a[o[1]], 0); add(r, a[o[1]], 0); } else if (o[0] === '-') { add(l, a[o[1]], 1); add(r, '', 1); } else { add(r, b[o[1]], 1); add(l, '', 1); } }
  // the space between two words that differ belongs to them
  const close = (list) => list.reduce((out, x, i) => { const own = !x[1] && !x[0].trim() && out.at(-1)?.[1] && list[i + 1]?.[1] ? 1 : x[1], last = out.at(-1); if (last && last[1] === own) last[0] += x[0]; else out.push([x[0], own]); return out; }, []);
  const byLine = (list) => { const out = [[]]; for (const [text, own] of list) text.split('\n').forEach((t, i) => { if (i) out.push([]); out.at(-1).push([t, own]); }); return out; };
  const cut = (line) => line.map(([t, own], i) => {
    if (own || line.length < 2 || t.length <= AROUND * 2) return [short(t), own];
    return [!i ? '…' + t.slice(-AROUND) : i === line.length - 1 ? t.slice(0, AROUND) + '…' : `${t.slice(0, AROUND)} … ${t.slice(-AROUND)}`, 0];
  }).filter((x) => x[0]);
  return [l, r].map((x) => byLine(close(x)).map(cut));
}

// What the page shows of a file, from top to bottom. h and t: the number of the first line, here and there.
// { k: 'same', h, t, lines }, { k: 'skip', n } lines that are the same and left out, or a change { k: 'here' | 'there' | 'pick', id, h, t, here, there };
// `cut`: lines of it that did not fit.
export function view(list) {
  const out = [], run = []; let h = 1, t = 1, room = SHOW;
  const same = (l) => { if (l.length) out.push({ k: 'same', h, t, lines: l.map((s) => (s.length > LINE ? s.slice(0, LINE) + '…' : s)) }); h += l.length; t += l.length; };
  const flush = (end) => {
    const head = out.length ? NEAR : 0, tail = end ? 0 : NEAR;
    if (run.length <= head + tail + 1) same(run);
    else { same(run.slice(0, head)); const n = run.length - head - tail; out.push({ k: 'skip', n }); h += n; t += n; same(tail ? run.slice(-tail) : []); }
    run.length = 0;
  };
  for (const p of list) {
    if (!p.here) { for (const s of p.keep) run.push(s); continue; }
    flush(false);
    const fit = Math.max(0, room), a = p.here.slice(0, fit), b = p.there.slice(0, fit), [here, there] = marked(a, b); room -= Math.max(a.length, b.length);
    out.push({ k: p.from || 'pick', id: p.id || '', h, t, here, there, cut: Math.max(p.here.length - a.length, p.there.length - b.length) });
    h += p.here.length; t += p.there.length;
  }
  flush(true);
  return out;
}
