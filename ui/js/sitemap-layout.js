/* Map layout (design/peta-website-2026-12-18 direction A "Papan lajur", made simpler in design/map-simple-2026-12-20): each
   menu section is a lane, its pages are small cards in flow order (from the way in, left to right) that wrap to the width
   the canvas has, so the whole board reads at 100% without sideways panning. Lanes named "Group · Lane" sit under one group
   heading. No graph library: the order comes from a breadth-first walk over the links. Since 2026-12-20 the page lens has
   three modes: "Detailed" (smLayoutWide, the board as it was before it was made simpler), "Pages only" (smLayout) and
   "Mind map" (smMindBranches + smMindLayout, one page with what belongs to it around it). Pure functions, no DOM;
   ui/js/sitemap.js draws with them and tools/sitemap-check.cjs loads this file in Node. */

const SM_GEO = {
  x0: 24,         // left margin of the world
  cardW: 176, cardH: 44,
  gapX: 14, gapY: 12,
  laneHead: 32,   // the lane's name line above its cards
  laneGap: 14,    // under the last row of a lane
  groupHead: 30,  // a group heading above its first lane
  y0: 8,
};

// The "Detailed" board (2026-12-20, the board before it was made simpler, kept as a mode): every lane one row of big cards
// (title, route, counts, shot), a column per step from the way in, so the board runs sideways.
const SM_GEO_WIDE = {
  x0: 24,        // left margin of the world
  pitch: 200,    // one column
  cardW: 160, cardH: 76, pillH: 28,
  laneHead: 34,  // the lane's name line above its cards
  laneGap: 48,   // under the cards: room for the links that run back along the lane
  laneFold: 74,  // a folded lane: one row of small pills
  y0: 6,
};

// Steps from the way in for every page: walk from the pages marked entry (or with no link into them), menu links included,
// so a page comes after what leads to it. Pages nothing reaches start their own walk. { ids, depth: id -> step, order }.
function smDepth(map) {
  const ids = map.pages.map((p) => p.id), out = new Map(), into = new Map(), depth = new Map();
  for (const id of ids) { out.set(id, []); into.set(id, 0); }
  for (const l of map.links) { if (!out.has(l.from) || !out.has(l.to)) continue; out.get(l.from).push(l.to); into.set(l.to, into.get(l.to) + 1); }
  const walk = (starts) => {
    const q = [];
    for (const s of starts) if (!depth.has(s)) { depth.set(s, 0); q.push(s); }
    while (q.length) { const a = q.shift(); for (const b of out.get(a)) if (!depth.has(b)) { depth.set(b, depth.get(a) + 1); q.push(b); } }
  };
  const entries = map.pages.filter((p) => p.entry).map((p) => p.id);
  walk(entries.length ? entries : ids.filter((id) => !into.get(id)));
  // pages before the way in (an invite page that redirects to Sign in) sit one step before what they lead to
  for (const id of ids) if (!depth.has(id)) {
    const next = out.get(id).filter((b) => depth.has(b)).map((b) => depth.get(b));
    if (next.length) depth.set(id, Math.max(0, Math.min(...next) - 1));
  }
  for (const id of ids) if (!depth.has(id)) walk([id]);
  return { ids, depth, order: new Map(ids.map((id, i) => [id, i])) };
}

// Order of every page in the flow: id -> rank (lower = earlier).
function smColumns(map) {
  const { ids, depth, order } = smDepth(map), rank = new Map();
  [...ids].sort((a, b) => depth.get(a) - depth.get(b) || order.get(a) - order.get(b)).forEach((id, i) => rank.set(id, i));
  return rank;
}

// Column of every page on the Detailed board: right of every page that leads here from an earlier step, and right of the
// card before it in its lane, so a card pushed right by its lane pushes what follows it too. Two cards never share a spot.
function smWideColumns(map) {
  const { ids, depth, order } = smDepth(map);
  const col = new Map(), last = new Map(), lane = new Map(map.pages.map((p) => [p.id, p.lane])), from = new Map(ids.map((id) => [id, []]));
  for (const l of map.links) if (from.has(l.to) && depth.has(l.from) && depth.get(l.from) < depth.get(l.to)) from.get(l.to).push(l.from);
  for (const id of [...ids].sort((a, b) => depth.get(a) - depth.get(b) || order.get(a) - order.get(b))) {
    let c = 0;
    for (const f of from.get(id)) if (col.has(f)) c = Math.max(c, col.get(f) + 1);
    if (last.has(lane.get(id))) c = Math.max(c, last.get(lane.get(id)) + 1);
    col.set(id, c); last.set(lane.get(id), c);
  }
  return col;
}

// The Detailed board: { pos: { id: {x,y,w,h,fold,col,lane} }, lanes: [{id,name,short,top,h,count,fold}], groups: [], W, H,
// wide: true }. A folded lane keeps its pages as a row of small pills.
function smLayoutWide(map, fold = new Set()) {
  const g = SM_GEO_WIDE, col = smWideColumns(map), pos = {}, lanes = [];
  let y = g.y0, maxCol = 0;
  for (const l of map.lanes) {
    const pages = map.pages.filter((p) => p.lane === l.id);
    if (!pages.length) continue;
    const f = fold.has(l.id), top = y, h = f ? g.laneFold : g.laneHead + g.cardH + g.laneGap;
    for (const p of pages) {
      const c = col.get(p.id); maxCol = Math.max(maxCol, c);
      pos[p.id] = { x: g.x0 + c * g.pitch, y: top + g.laneHead, w: g.cardW, h: f ? g.pillH : g.cardH, fold: f, col: c, lane: l.id };
    }
    lanes.push({ id: l.id, name: l.name, short: l.name, group: '', top, h, count: pages.filter((p) => p.kind !== 'missing').length, fold: f });
    y += h;
  }
  return { pos, lanes, groups: [], W: g.x0 * 2 + maxCol * g.pitch + g.cardW, H: y + g.y0, wide: true };
}

// "Operasi · Daftar" -> ['Operasi', 'Daftar']; a name without " · " has no group.
function smLaneName(name) {
  const i = String(name).indexOf(' · ');
  return i > 0 ? [name.slice(0, i), name.slice(i + 3)] : ['', name];
}

// Where everything goes, for a board `maxW` wide:
// { pos: { id: {x,y,w,h,col,row,lane} }, lanes: [{id,name,short,top,h,count,fold}], groups: [{name,top}], W, H, perRow }.
// A folded lane keeps only its name line; its pages get no position.
function smLayout(map, fold = new Set(), maxW = 1100) {
  const g = SM_GEO, rank = smColumns(map), pos = {}, lanes = [], groups = [];
  const pitch = g.cardW + g.gapX, perRow = Math.max(2, Math.floor((maxW - g.x0 * 2 + g.gapX) / pitch));
  // a group heading only when two lanes or more share the name before " · "
  const gcount = new Map();
  for (const l of map.lanes) { const [gn] = smLaneName(l.name); if (gn && map.pages.some((p) => p.lane === l.id)) gcount.set(gn, (gcount.get(gn) || 0) + 1); }
  let y = g.y0, used = 1, lastGroup = null;
  for (const l of map.lanes) {
    const pages = map.pages.filter((p) => p.lane === l.id).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    if (!pages.length) continue;
    let [gn, short] = smLaneName(l.name);
    if (!(gcount.get(gn) > 1)) { gn = ''; short = l.name; }
    if (gn && gn !== lastGroup) { if (lanes.length) y += 10; groups.push({ name: gn, top: y }); y += g.groupHead; }
    else if (!gn && lastGroup) y += 10;
    lastGroup = gn;
    const f = fold.has(l.id), top = y, rows = f ? 0 : Math.ceil(pages.length / perRow);
    const h = f ? g.laneHead : g.laneHead + rows * g.cardH + (rows - 1) * g.gapY + g.laneGap;
    if (!f) pages.forEach((p, i) => {
      const c = i % perRow, r = Math.floor(i / perRow);
      used = Math.max(used, c + 1);
      pos[p.id] = { x: g.x0 + c * pitch, y: top + g.laneHead + r * (g.cardH + g.gapY), w: g.cardW, h: g.cardH, col: i, row: r, lane: l.id };
    });
    lanes.push({ id: l.id, name: l.name, short, group: gn, top, h, count: pages.filter((p) => p.kind !== 'missing').length, fold: f });
    y += h;
  }
  return { pos, lanes, groups, perRow, W: g.x0 * 2 + used * pitch - g.gapX, H: y + g.y0 };
}

const smBez = (p0, c0, c1, p1, t) => { const u = 1 - t; return u * u * u * p0 + 3 * u * u * t * c0 + 3 * u * t * t * c1 + t * t * t * p1; };
// One link as an SVG path, and its middle (for the label). Back along a row: under the cards; skipping cards in a row: over
// them; to another row going right: side to side; to another row going left or straight down: bottom to top. `wide`: the
// Detailed board, with its roomier curves.
function smEdge(A, B, wide = false) {
  const g = SM_GEO, same = Math.abs(A.y - B.y) < 1, step = wide ? SM_GEO_WIDE.pitch : g.cardW + g.gapX, k0 = wide ? 30 : 24, off = wide ? 10 : 8;
  let p;
  if (same && B.x < A.x) { const y = A.y + A.h, d = wide ? Math.min(34, SM_GEO_WIDE.laneGap - 8) : 20; p = [[A.x + A.w / 2, y], [A.x + A.w / 2, y + d], [B.x + B.w / 2, y + d], [B.x + B.w / 2, y]]; }
  else if (same && B.x - A.x > step + 1) { const y = A.y, d = wide ? 26 : 22; p = [[A.x + A.w / 2 + 20, y], [A.x + A.w / 2 + 20, y - d], [B.x + B.w / 2 - 20, y - d], [B.x + B.w / 2 - 20, y]]; }
  else if (!same && B.x < A.x + A.w + 20) {
    const down = B.y > A.y, y1 = down ? A.y + A.h : A.y, y2 = down ? B.y : B.y + B.h, k = Math.max(k0, Math.abs(y2 - y1) * 0.45) * (down ? 1 : -1);
    p = [[A.x + A.w / 2 + 12, y1], [A.x + A.w / 2 + 12, y1 + k], [B.x + B.w / 2 - 12, y2 - k], [B.x + B.w / 2 - 12, y2]];
  } else {
    const x1 = A.x + A.w, y1 = A.y + A.h / 2 + (same ? 0 : off), x2 = B.x, y2 = B.y + B.h / 2 - (same ? 0 : off), k = Math.max(k0, (x2 - x1) * 0.5);
    p = [[x1, y1], [x1 + k, y1], [x2 - k, y2], [x2, y2]];
  }
  const d = `M${p[0][0]},${p[0][1]} C${p[1][0]},${p[1][1]} ${p[2][0]},${p[2][1]} ${p[3][0]},${p[3][1]}`;
  return { d, mid: [smBez(p[0][0], p[1][0], p[2][0], p[3][0], 0.5), smBez(p[0][1], p[1][1], p[2][1], p[3][1], 0.5)] };
}

// The card the arrow keys move to: left and right through the lane in flow order, up and down to the nearest card in the
// row above or below (a lane that wraps has several rows).
// On the Detailed board: left and right along the lane, up and down to the nearest card in the next lane.
function smNeighbour(lay, id, key) {
  const a = lay.pos[id]; if (!a) return null;
  const all = Object.entries(lay.pos);
  if (lay.wide) {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const row = all.filter(([, b]) => b.lane === a.lane && (key === 'ArrowRight' ? b.x > a.x : b.x < a.x));
      row.sort((p, q) => (key === 'ArrowRight' ? p[1].x - q[1].x : q[1].x - p[1].x));
      return row[0]?.[0] || null;
    }
    const li = lay.lanes.findIndex((l) => l.id === a.lane), step = key === 'ArrowDown' ? 1 : -1;
    for (let i = li + step; i >= 0 && i < lay.lanes.length; i += step) {
      const row = all.filter(([, b]) => b.lane === lay.lanes[i].id);
      if (row.length) { row.sort((p, q) => Math.abs(p[1].x - a.x) - Math.abs(q[1].x - a.x)); return row[0][0]; }
    }
    return null;
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const want = a.col + (key === 'ArrowRight' ? 1 : -1);
    return all.find(([, b]) => b.lane === a.lane && b.col === want)?.[0] || null;
  }
  const ys = [...new Set(all.map(([, b]) => b.y))].sort((p, q) => p - q), i = ys.indexOf(a.y), ny = ys[i + (key === 'ArrowDown' ? 1 : -1)];
  if (ny == null) return null;
  const row = all.filter(([, b]) => b.y === ny).sort((p, q) => Math.abs(p[1].x - a.x) - Math.abs(q[1].x - a.x));
  return row[0]?.[0] || null;
}

// What a map says about one entity: who writes it, who reads it.
function smEntityUse(map, name) {
  const write = [], read = [];
  for (const p of map.pages) for (const d of p.data) if (d.entity === name) (d.mode === 'write' ? write : read).push({ page: p, use: d });
  return { write, read };
}

// The pages a search hits: title, route, field label or name, form name, entity name.
function smSearch(map, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return new Set();
  const hit = (v) => String(v || '').toLowerCase().includes(s);
  return new Set(map.pages.filter((p) => hit(p.title) || hit(p.route) || p.data.some((d) => hit(d.entity))
    || p.forms.some((f) => hit(f.name) || f.fields.some((x) => hit(x.label) || hit(x.name)))).map((p) => p.id));
}

// ---- the mind map: one page in the middle, what belongs to it on branches around it ----------------------------------------
// Left: where it comes from, the data it touches, notes, findings. Right: where it goes, its fields, its buttons. A branch
// with nothing on it is left out. Items: { t: 'page'|'field'|'button'|'data'|'api'|'note'|'finding', ... }.
const SM_MIND = {
  cW: 220, cH: 72,     // the page in the middle
  bW: 126, bH: 30,     // a branch
  lW: 190, lH: 30,     // a leaf
  lGap: 6,             // between leaves
  bGap: 22,            // between two branches on one side
  gap1: 44, gap2: 30,  // middle to branch, branch to leaves
  pad: 16,
  max: 8,              // leaves shown on a branch before "+n more"
};
function smMindBranches(map, id) {
  const p = map.pages.find((x) => x.id === id); if (!p) return [];
  const known = new Set(map.pages.map((x) => x.id));
  const pages = (end, links) => { const seen = new Set(); return links.filter((l) => known.has(l[end]) && !seen.has(l[end]) && seen.add(l[end])).map((l) => ({ t: 'page', id: l[end], kind: l.kind, src: l.src, via: l.label || '' })); };
  const all = [
    { id: 'in', name: 'Comes from', side: 'left', items: pages('from', map.links.filter((l) => l.to === id)) },
    { id: 'data', name: 'Data', side: 'left', items: [...p.data.map((d) => ({ t: 'data', entity: d.entity, mode: d.mode, cols: d.cols, src: d.src })), ...p.api.map((a) => ({ t: 'api', text: a.text, src: a.src }))] },
    { id: 'notes', name: 'Notes', side: 'left', items: p.notes.map((n) => ({ t: 'note', text: n.text, src: n.src })) },
    { id: 'findings', name: 'Findings', side: 'left', items: p.findings.map((f) => ({ t: 'finding', title: f.title, text: f.text, src: f.src })) },
    { id: 'out', name: 'Goes to', side: 'right', items: pages('to', map.links.filter((l) => l.from === id)) },
    { id: 'fields', name: 'Fields', side: 'right', items: p.forms.flatMap((f) => f.fields.map((x) => ({ t: 'field', label: x.label, type: x.type, required: x.required, rule: x.rule, to: x.to, form: f.name, src: x.src }))) },
    { id: 'buttons', name: 'Buttons', side: 'right', items: p.actions.map((a) => ({ t: 'button', label: a.label, to: a.to, effect: a.effect, src: a.src })) },
  ];
  return all.filter((b) => b.items.length);
}

// Where the mind map goes: { W, H, center: {x,y,w,h}, branches: [{id,name,side,n,x,y,w,h, leaves: [{x,y,w,h,item} | {x,y,w,h,more,open}]}],
// edges: [{d, branch}] }. `open`: the branches that show every leaf.
function smMindLayout(branches, open = new Set()) {
  const g = SM_MIND, out = [];
  const lx = 0, lbx = g.lW + g.gap2, cx = lbx + g.bW + g.gap1, rbx = cx + g.cW + g.gap1, rx = rbx + g.bW + g.gap2;
  const W = rx + g.lW;
  const sides = { left: [], right: [] };
  for (const b of branches) {
    const all = open.has(b.id), many = b.items.length > g.max;
    const shown = all || !many ? b.items : b.items.slice(0, g.max);
    const n = shown.length + (many ? 1 : 0);
    sides[b.side].push({ b, shown, many, all, h: Math.max(g.bH, n * g.lH + (n - 1) * g.lGap) });
  }
  const tall = (s) => s.reduce((t, x, i) => t + x.h + (i ? g.bGap : 0), 0);
  const H = Math.max(tall(sides.left), tall(sides.right), g.cH) + g.pad * 2, mid = H / 2;
  const center = { x: cx, y: mid - g.cH / 2, w: g.cW, h: g.cH };
  const curve = (x1, y1, x2, y2) => { const k = (x2 - x1) / 2; return `M${x1},${y1} C${x1 + k},${y1} ${x2 - k},${y2} ${x2},${y2}`; };
  const edges = [];
  for (const side of ['left', 'right']) {
    const list = sides[side], right = side === 'right';
    let y = mid - tall(list) / 2;
    for (const s of list) {
      const bx = right ? rbx : lbx, by = y + (s.h - g.bH) / 2, bm = by + g.bH / 2;
      const leaves = [];
      let ly = y + (s.h - (s.shown.length + (s.many ? 1 : 0)) * (g.lH + g.lGap) + g.lGap) / 2;
      const leafX = right ? rx : lx;
      for (const item of s.shown) { leaves.push({ x: leafX, y: ly, w: g.lW, h: g.lH, item }); ly += g.lH + g.lGap; }
      if (s.many) leaves.push({ x: leafX, y: ly, w: g.lW, h: g.lH, more: s.b.items.length - g.max, open: s.all });
      edges.push({ branch: s.b.id, trunk: true, d: right ? curve(cx + g.cW, mid, bx, bm) : curve(cx, mid, bx + g.bW, bm) });
      for (const l of leaves) edges.push({ branch: s.b.id, d: right ? curve(bx + g.bW, bm, l.x, l.y + g.lH / 2) : curve(bx, bm, l.x + g.lW, l.y + g.lH / 2) });
      out.push({ id: s.b.id, name: s.b.name, side, n: s.b.items.length, x: bx, y: by, w: g.bW, h: g.bH, leaves });
      y += s.h + g.bGap;
    }
  }
  return { W, H, center, branches: out, edges };
}

if (typeof module !== 'undefined') module.exports = { SM_GEO, SM_GEO_WIDE, SM_MIND, smColumns, smWideColumns, smLaneName, smLayout, smLayoutWide, smEdge, smNeighbour, smEntityUse, smSearch, smMindBranches, smMindLayout };
