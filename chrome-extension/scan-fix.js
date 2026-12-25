// The hierarchy scan, part 2: what is wrong and what to change. Every problem comes with its fix worked out: which element, which
// CSS property, the value now and the value it should get. No AI: contrast colours are searched for, sizes and gaps are taken from
// what the page itself uses most. Tone 'fix' is a WCAG 2.2 A or AA floor; 'look' is a rule of thumb, for the owner to judge.
// try_() puts the ticked fixes on the page as inline styles for one shot and takes them off again; a page's code never changes here.
(() => {
  if (window.__lumaScanFix) return;
  const { blur, rank, bodySize, words, hex, ratio, reach, chroma, over, hue, hueName, inside } = window.__lumaScan;

  const px = (n) => +n.toFixed(1), many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const quote = (list, n = 3) => { const all = [...new Set(list.map((u) => `"${words(u.label, 32)}"`))]; return all.slice(0, n).join(', ') + (all.length > n ? ` and ${all.length - n} more` : ''); };
  const pairName = (u) => `${hex(u.ink)} on ${hex(u.bg)}`;
  const need = (u) => (u.font >= 24 || (u.font >= 18.66 && u.fw >= 700) ? 3 : 4.5);
  const faint = (u) => u.ratio && u.ratio < need(u) - 0.005 && !u.disabled && !u.onPicture && !(u.field && !u.typed);

  // ---- the changes
  const set = (u, el, prop, from, to) => ({ el, prop, from, to, label: u.label, id: u.id });
  // A colour drawn through opacity: what to write so that it ends up as `want`. Null when opacity makes that impossible.
  function written(want, bg, op) {
    if (op > 0.98) return hex(want);
    const c = want.map((v, i) => bg[i] + (v - bg[i]) / op);
    return c.every((v) => v >= -0.5 && v <= 255.5) ? hex(c) : null;
  }
  function readable(u) {
    const min = need(u) + 0.05;
    // white words on a coloured button: the button gets darker, the words stay
    if (u.fillEl && chroma(u.ink) < 0.04 && chroma(u.bg) > 0.06) {
      const c = reach(u.bg, u.ink, min), to = c && written(c, u.behind || u.bg, u.op);
      if (to) return [set(u, u.fillEl, 'background-color', hex(u.bg), to)];
    }
    const c = reach(u.ink, u.bg, min), to = c && written(c, u.bg, u.op);
    return to ? [set(u, u.inkEl, 'color', hex(u.ink), to)] : [];
  }
  function grow(u) {
    if (!u.font) return [];
    return [set(u, u.inkEl, 'font-size', `${px(u.font)}px`, `${Math.round(u.font * 1.25)}px`), ...(u.fw < 600 ? [set(u, u.inkEl, 'font-weight', String(u.fw), '600')] : [])];
  }
  function quiet(u) { // a filled button to an outlined one
    if (!u.fillEl) return [];
    const ground = u.behind || [255, 255, 255], ink = ratio(u.bg, ground) >= 4.5 ? u.bg : reach(u.bg, ground, 4.55) || u.bg;
    return [set(u, u.fillEl, 'background-color', hex(u.bg), 'transparent'), set(u, u.inkEl, 'color', hex(u.ink), hex(ink)), set(u, u.fillEl, 'box-shadow', 'none', `inset 0 0 0 1px ${hex(over(ground, ink, 0.35))}`)];
  }
  const choose = (units, start, make) => { const f = { options: units.map((u) => ({ id: u.id, label: words(u.label, 40) })), choose(id) { f.pick = id; f.changes = make(units.find((u) => u.id === id)); } }; f.choose(start.id); return f; };

  // ---- the problems
  function problems(cap) {
    const out = [], notes = [], seen = new Map(), all = [];
    for (const s of cap.screens) for (const u of s.units) { if (!seen.has(u.el)) { seen.set(u.el, []); all.push(u); } seen.get(u.el).push(u.id); }
    const body = cap.body, where = cap.screens.length > 1 ? (s) => ` on screen ${s.n + 1}` : () => '';
    const add = (kind, tone, title, text, why, units, fix, screen = null) => out.push({ key: `${kind}|${out.length}`, kind, tone, title, text, why, screen, els: new Set(units.map((u) => u.el)), ids: [...new Set(units.flatMap((u) => (screen === null ? seen.get(u.el) || [] : [u.id])))], fix: Object.assign(fix, { changes: fix.changes || [] }), on: tone === 'fix' });

    // what each screen says first
    const sets = new Set(), fresh = (kind, units) => { const k = kind + units.map((u) => seen.get(u.el)[0]).sort().join(); return !sets.has(k) && Boolean(sets.add(k)); };
    for (const s of cap.screens) {
      const [a, b] = s.levels;
      if (a && b && a.score - b.score < a.score * 0.04 && fresh('lead', [a.units[0], b.units[0]])) {
        const two = [a.units[0], b.units[0]], first = two.find((u) => u.title) || two.find((u) => u.kind === 'text') || two[0];
        const fix = choose(two, first, (u) => { const o = two.find((x) => x !== u); return u.kind === 'text' ? grow(u) : o.kind === 'text' ? [set(o, o.inkEl, 'font-size', `${px(o.font)}px`, `${Math.max(body, Math.round(o.font * 0.8))}px`)] : quiet(o); });
        add('lead', 'look', `Nothing clearly leads${where(s)}`, `${quote(two)} weigh about the same (${a.score.toFixed(2)} and ${b.score.toFixed(2)}), so the eye has no first stop.`, 'One thing should win at first sight; the runner-up needs to be a clear step behind.', two, Object.assign(fix, { say: 'Pick which one leads. It gets one step bigger, or the other one step quieter.', ask: 'Should lead' }), s.n);
      }
      if (a && a.units.length > 4 && a.why.length && fresh('crowd', a.units)) {
        const fix = Object.assign(choose(a.units.slice(0, 8), a.units[0], grow), { say: 'Pick the one that matters most. It gets one step bigger than the rest.', ask: 'Should lead' });
        add('crowd', 'look', `${a.units.length} things share the first level${where(s)}`, `${quote(a.units)} are drawn the same way, so none of them comes first.`, 'Equal weight says equal importance. If one matters more, it has to look it.', a.units, fix, s.n);
      }
      const loud = s.units.filter((u) => u.kind === 'control' && !u.field && !u.disabled && u.fill > 0.25 && u.rect.h >= 20 && u.rect.w >= 40 && u.words && !u.nav);
      if (loud.length > 1 && fresh('loud', loud)) {
        const best = loud.reduce((x, y) => (y.score > x.score ? y : x));
        const fix = Object.assign(choose(loud, best, (u) => loud.filter((o) => o !== u).flatMap(quiet)), { say: 'Pick the main action. The others become outlined buttons.', ask: 'Stays filled' });
        add('loud', 'look', `${loud.length} filled buttons compete${where(s)}`, `${quote(loud, 5)}. One main action per view is easier to find.`, 'A filled button says "this is the next step". Two of them say nothing.', loud, fix, s.n);
      }
      // fields and buttons side by side at different heights
      const row = s.units.filter((u) => u.kind === 'control' && !u.nav && !u.choice && (u.edge || u.fill > 0.02)).sort((x, y) => x.full.x - y.full.x), used = new Set();
      for (const u of row) {
        if (used.has(u)) continue;
        const line = [u];
        for (const o of row) { const l = line[line.length - 1]; if (o !== l && !used.has(o) && Math.abs(o.full.y + o.full.h / 2 - l.full.y - l.full.h / 2) <= 3 && o.full.x >= l.full.x + l.full.w - 1 && o.full.x - l.full.x - l.full.w <= 24) line.push(o); }
        line.forEach((x) => used.add(x));
        const tall = Math.max(...line.map((x) => x.full.h)), low = line.filter((x) => tall - x.full.h >= 1.5 && tall - x.full.h <= 14);
        if (!low.length || !fresh('row', line)) continue;
        add('row', 'look', `Controls in one row differ in height${where(s)}`, `${line.map((x) => `"${words(x.label, 24)}" ${px(x.full.h)} px`).slice(0, 5).join(', ')}.`, 'Fields and buttons in a row read as one set only when their heights match.', line,
          { say: `Give them all the height of the tallest, ${px(tall)} px.`, changes: low.map((x) => set(x, x.el, 'min-height', `${px(x.full.h)}px`, `${px(tall - extra(x.el))}px`)) }, s.n);
      }
    }

    // contrast, each colour pair once
    const pairs = new Map();
    for (const u of all.filter(faint)) { const k = `${pairName(u)}|${need(u)}`; pairs.set(k, [...(pairs.get(k) || []), u]); }
    for (const m of [...pairs.values()].sort((x, y) => x[0].ratio - y[0].ratio)) {
      const changes = m.flatMap(readable), to = [...new Set(changes.map((c) => c.to))];
      add('contrast', 'fix', `Contrast ${(Math.floor(m[0].ratio * 100) / 100).toFixed(2)}:1, needs ${need(m[0])}:1`, `${pairName(m[0])}, ${many(m.length, 'place')}: ${quote(m)}.`, `WCAG 2.2, 1.4.3: ${need(m[0]) === 3 ? 'large text (24 px, or 18.7 px bold) needs 3:1' : 'text needs 4.5:1'}. Below it, the words go missing on a poor screen or in daylight.`, m,
        { changes, say: changes.length ? `The nearest ${changes[0].prop === 'color' ? 'text' : 'fill'} colour of the same hue that passes: ${to.join(', ')}.` : 'It is faded by opacity; raise the opacity, a colour alone does not get there.' });
    }

    // targets too small to hit, with WCAG's own way out: enough room around them
    const small = [];
    for (const s of cap.screens) {
      const hits = s.units.filter((u) => u.kind === 'control' && !u.choice && !u.disabled), mid = (u) => [u.full.x + u.full.w / 2, u.full.y + u.full.h / 2];
      for (const u of hits) {
        if (u.full.w >= 23.5 && u.full.h >= 23.5) continue;
        const [x, y] = mid(u);
        const near = hits.some((o) => { if (o === u || inside(o.el, u.el) || inside(u.el, o.el)) return false; const dx = Math.max(o.full.x - x, 0, x - o.full.x - o.full.w), dy = Math.max(o.full.y - y, 0, y - o.full.y - o.full.h), [ox, oy] = mid(o); return Math.hypot(dx, dy) < 12 || ((o.full.w < 23.5 || o.full.h < 23.5) && Math.hypot(ox - x, oy - y) < 24); });
        if (near && !small.some((o) => o.el === u.el)) small.push(u);
      }
    }
    if (small.length) add('target', 'fix', `${many(small.length, 'button')} too small to hit`, `${small.slice(0, 4).map((u) => `"${words(u.label, 24)}" ${px(u.full.w)}×${px(u.full.h)} px`).join(', ')}${small.length > 4 ? ` and ${small.length - 4} more` : ''}, close to another one.`, 'WCAG 2.2, 2.5.8: a target is at least 24×24 px, or has that much room to itself.', small,
      { say: 'At least 24×24 px. The icon or the words inside can stay as they are.', changes: small.flatMap((u) => [...(u.full.w < 23.5 ? [set(u, u.el, 'min-width', `${px(u.full.w)}px`, '24px')] : []), ...(u.full.h < 23.5 ? [set(u, u.el, 'min-height', `${px(u.full.h)}px`, '24px')] : [])]) });

    // type
    const text = all.filter((u) => u.font && u.words !== false && u.label && u.letters !== 0), sizes = new Map();
    for (const u of text) sizes.set(px(u.font), [...(sizes.get(px(u.font)) || []), u]);
    const tiny = text.filter((u) => u.font < 11.95 && (u.letters || u.label.length) > 1);
    if (tiny.length) add('tiny', 'look', `${many(tiny.length, 'text')} under 12 px`, `${[...new Set(tiny.map((u) => `${px(u.font)} px`))].join(', ')}: ${quote(tiny)}.`, 'No standard sets a floor, but under 12 px reading gets slow, on Windows screens first.', tiny,
      { say: 'Raise it to 12 px. If it must stay behind, use a quieter colour, not a smaller size.', changes: tiny.map((u) => set(u, u.inkEl, 'font-size', `${px(u.font)}px`, '12px')) });
    const order = [...sizes.keys()].sort((x, y) => x - y), snap = new Map();
    const count = (s) => sizes.get(s).length;
    order.slice(1).forEach((s, i) => { const o = order[i]; if (s - o < 0.8) snap.set(...(count(o) < count(s) ? [o, s] : [s, o])); });
    if (order.length > 6) for (const s of order.slice(0, -1)) {
      if (snap.has(s) || count(s) > 2) continue;
      const to = order.filter((o) => o !== s && !snap.has(o) && o >= 12 && Math.abs(o - s) <= 2 && count(o) > count(s)).sort((x, y) => Math.abs(x - s) - Math.abs(y - s))[0];
      if (to) snap.set(s, to);
    }
    if (order.length > 6 || snap.size) {
      const odd = [...snap.keys()].flatMap((s) => sizes.get(s));
      add('sizes', 'look', `${order.length} text sizes`, `${order.map((s) => `${s} px ×${count(s)}`).join(', ')}.`, 'Five or six clear steps read as levels. Sizes a pixel apart read as a mistake.', odd.length ? odd : [...sizes.values()].filter((m) => m.length === 1).flat(),
        { say: snap.size ? `Merge the odd ones into their neighbour: ${[...snap].map(([x, y]) => `${x} to ${y} px`).join(', ')}.` : 'Choose five or six sizes and bring the rest to the nearest one.', changes: odd.map((u) => set(u, u.inkEl, 'font-size', `${px(u.font)}px`, `${snap.get(px(u.font))}px`)) });
    }
    const plain = text.filter((u) => u.kind === 'text' && !u.title && u.font <= body * 1.1), bold = plain.filter((u) => u.fw >= 600);
    if (bold.length >= 6 && bold.length > plain.length * 0.35) add('bold', 'look', `Bold on ${Math.round(bold.length / plain.length * 100)}% of the small text`, `${bold.length} of ${plain.length}: ${quote(bold)}.`, 'Bold works by being rare. When a third of the page has it, it no longer points at anything.', bold,
      { say: 'Set it to 500 and keep bold for titles and key numbers.', changes: bold.map((u) => set(u, u.inkEl, 'font-weight', String(u.fw), '500')) });
    const linesOf = (u) => (u.lh ? Math.round(u.full.h / u.lh) : u.lines), prose = text.filter((u) => u.kind === 'text' && !(u.fill > 0.02) && linesOf(u) > 1);
    const wide = prose.filter((u) => u.letters / linesOf(u) > 95);
    if (wide.length) add('measure', 'look', `${many(wide.length, 'paragraph')} with very long lines`, `About ${Math.round(wide[0].letters / linesOf(wide[0]))} letters a line: ${quote(wide, 2)}.`, 'Past about 80 letters the eye loses the start of the next line (WCAG 1.4.8, AAA).', wide, { say: 'Cap the width at 75ch.', changes: wide.map((u) => set(u, u.inkEl, 'max-width', `${Math.round(u.full.w)}px`, '75ch')) });
    const tight = prose.filter((u) => u.lh && u.font < 20 && u.lh / u.font < 1.28);
    if (tight.length) add('leading', 'look', `${many(tight.length, 'text')} with tight lines`, `Line height ${(tight[0].lh / tight[0].font).toFixed(2)}: ${quote(tight)}.`, 'Running text needs about 1.4 to 1.5 to keep its lines apart.', tight, { say: 'Line height 1.45.', changes: tight.map((u) => set(u, u.inkEl, 'line-height', `${px(u.lh)}px`, '1.45')) });

    // spacing: equal things with one gap, or one left edge, that is a few pixels off
    for (const edge of [false, true]) {
      const off = [...new Map(cap.screens.flatMap((s) => s.gaps.filter((g) => Boolean(g.edge) === edge).map((g) => [g.el, g]))).values()];
      if (!off.length) continue;
      const side = (g) => `"${words(g.label, 24)}" sits ${px(Math.abs(g.gap - g.usual))} px too far ${g.gap > g.usual ? 'right' : 'left'}`, gap = (g) => `${px(g.gap)} px before "${words(g.label, 24)}", the others ${px(g.usual)} px`;
      add(edge ? 'edge' : 'gap', 'look', edge ? `${many(off.length, 'left edge')} out of line` : `${many(off.length, 'uneven gap')} between equal things`, `${off.slice(0, 3).map(edge ? side : gap).join('; ')}${off.length > 3 ? ` and ${off.length - 3} more` : ''}.`, edge ? 'A shared left edge is what makes a column. A few pixels off looks like a slip, not a choice.' : 'Equal gaps say "one list". A gap a few pixels off looks like a slip.', [],
        { say: edge ? 'Bring each back to the edge its neighbours share.' : 'Bring each to the gap its neighbours have.', changes: off.map((g) => ({ el: g.el, prop: g.prop, from: `${px(g.margin)}px`, to: `${px(g.margin + g.usual - g.gap)}px`, label: g.label, id: null })) });
      const it = out[out.length - 1];
      it.els = new Set(off.map((g) => g.el)); it.ids = all.filter((u) => off.some((g) => inside(g.el, u.el))).flatMap((u) => seen.get(u.el));
    }

    // colour families
    const hues = new Map();
    for (const u of all) if (u.kind !== 'picture' && u.chroma > 0.08) { const h = hueName(hue(u.tone)); hues.set(h, [...(hues.get(h) || []), u]); }
    if (hues.size > 5) { const by = [...hues].sort((x, y) => x[1].length - y[1].length); add('hues', 'look', `${hues.size} colour families`, `${[...by].reverse().map(([h, m]) => `${h} ×${m.length}`).join(', ')}.`, 'Colour points only while it is scarce: one accent, plus the status colours.', by.slice(0, hues.size - 5).flatMap(([, m]) => m), { say: `Check the rarest first: ${by.slice(0, hues.size - 5).map(([h, m]) => `${h} (${quote(m, 2)})`).join(', ')}. Make them neutral, or use a colour already there.` }); }

    // headings: the whole page, whatever was captured; one area says nothing about them
    const heads = cap.what === 'area' ? null : cap.screens[0].heads;
    const at = (hs) => all.filter((u) => hs.some((x) => inside(x.h, u.el))), tag = (x, n) => ({ el: x.h, prop: 'tag', from: `h${x.n}`, to: `h${n}`, label: x.t, id: null });
    const why = 'Screen readers and search read the structure from the tags, not from the size. WCAG advises an unbroken order, it does not demand one.';
    const keep = 'Change the tag, keep the look: move the size to a class if the CSS hangs on the tag.';
    if (heads && !heads.length) { const big = text.reduce((x, y) => (y.font > (x?.font || 0) ? y : x), null); add('head-none', 'fix', 'No headings on the page', 'Titles are only drawn as titles; a screen reader sees no structure.', 'WCAG 2.2, 1.3.1: what looks like a heading has to be one in the code too.', big ? [big] : [], { say: 'Give the page title an h1 and each section title an h2.', changes: big ? [{ el: big.inkEl, prop: 'tag', from: big.inkEl.tagName.toLowerCase(), to: 'h1', label: big.label, id: big.id }] : [] }); }
    else if (heads) {
      const ones = heads.filter((x) => x.n === 1);
      if (!ones.length) add('head-h1', 'look', 'No h1 on the page', `The headings start at h${Math.min(...heads.map((x) => x.n))}: "${heads[0].t}".`, why, at([heads[0]]), { say: keep, changes: [tag(heads[0], 1)] });
      if (ones.length > 1) add('head-h1s', 'look', `${ones.length} h1 headings`, `${ones.slice(0, 4).map((x) => `"${x.t}"`).join(', ')}.`, 'One page title is clearer. More than one is allowed, but rarely meant.', at(ones), { say: `Keep "${ones[0].t}" as h1. ${keep}`, changes: ones.slice(1).map((x) => tag(x, 2)) });
      const jumps = heads.slice(1).map((x, i) => [heads[i], x]).filter(([x, y]) => y.n > x.n + 1);
      if (jumps.length) add('head-skip', 'look', 'Heading levels are skipped', `${jumps.slice(0, 3).map(([x, y]) => `h${x.n} "${x.t}" goes straight to h${y.n} "${y.t}"`).join('; ')}${jumps.length > 3 ? ` and ${jumps.length - 3} more` : ''}.`, why, at(jumps.map(([, y]) => y)), { say: `${keep} Headings of the same rank move along with it.`, changes: jumps.map(([x, y]) => tag(y, x.n + 1)) });
      const up = heads.find((x) => heads.some((y) => y.n < x.n && y.size < x.size - 0.5));
      if (up) { const y = heads.find((o) => o.n < up.n && o.size < up.size - 0.5); add('head-size', 'look', 'A lower heading is drawn bigger', `h${up.n} "${up.t}" is ${px(up.size)} px, h${y.n} "${y.t}" only ${px(y.size)} px.`, 'Size and structure tell two different stories about what matters.', at([up, y]), { say: `Either "${y.t}" goes to ${px(up.size)} px or more, or "${up.t}" below ${px(y.size)} px. Fine to leave when the content matters more than the page title.` }); }
    }

    const blind = all.filter((u) => u.ratio && u.onPicture).length, frames = Math.max(...cap.screens.map((s) => s.frames));
    if (blind) notes.push(`${many(blind, 'text')} on a picture or gradient: contrast not measured.`);
    if (frames) notes.push(`${many(frames, 'embedded page')}: counted as one box, not read inside.`);
    if (cap.screens.some((s) => s.cut)) notes.push('A very large page: only the first part of it was measured.');
    if (cap.pages > cap.screens.length) notes.push(`The page is ${cap.pages} screens long; the first ${cap.screens.length} were scanned.`);
    return { issues: out.sort((x, y) => (x.tone === 'fix' ? 0 : 1) - (y.tone === 'fix' ? 0 : 1)), notes };
  }
  // min-height counts the padding and border only with border-box
  const extra = (el) => { const cs = getComputedStyle(el); return cs.boxSizing === 'border-box' ? 0 : ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((s, k) => s + (parseFloat(cs[k]) || 0), 0); };

  // ---- the scan, step by step: each step does its work and says what it found, so the view can show it as it goes
  function steps(cap) {
    const all = () => cap.screens.flatMap((s) => s.units), n = (k) => all().filter(k).length, { view } = cap.screens[0];
    return [
      ['capture', 'Capture', () => `${cap.screens.length > 1 ? `${cap.screens.length} screens, ` : ''}${Math.round(view.w)}×${Math.round(view.h)} px${cap.screens.length > 1 ? ' each' : ''}`],
      ['things', 'Texts, buttons and pictures', () => { cap.units = all(); cap.body = bodySize(cap.units); return [many(n((u) => u.kind === 'text'), 'text'), many(n((u) => u.kind === 'control'), 'control'), many(n((u) => !/^(text|control)$/.test(u.kind)), 'other shape')].join(', '); }],
      ['colour', 'Colour and contrast', () => { for (const u of all()) u.ratio = u.kind === 'text' || (u.kind === 'control' && u.words) ? ratio(u.ink, u.bg) : 0; const read = all().filter((u) => u.ratio); return `${many(new Set(read.map(pairName)).size, 'colour pair')}, ${many(new Set(read.filter(faint).map(pairName)).size, 'pair')} too faint`; }],
      ['blur', 'Blur test', () => { for (const s of cap.screens) blur(s); return `${many(n((u) => u.blur > 0.12), 'thing')} still clear when blurred`; }],
      ['order', 'Viewing order', () => { for (const s of cap.screens) rank(s, cap.body); const a = cap.screens[0].levels[0]; return a ? `"${words(a.units[0].label, 34)}" comes first` : 'Nothing to put in order'; }],
      ['rhythm', 'Type, spacing and headings', () => { Object.assign(cap, problems(cap)); return `${many(new Set(all().filter((u) => u.font).map((u) => px(u.font))).size, 'text size')}, ${many(cap.issues.length, 'problem')} found`; }],
      ['fixes', 'Fixes', () => { const live = cap.issues.filter(shown).length; return cap.issues.length ? `${many(cap.issues.filter((x) => x.fix.changes.length).length, 'fix', 'fixes')} worked out, ${live} can be previewed` : 'Nothing to fix'; }],
    ];
  }
  const measure = (cap) => { for (const [, , run] of steps(cap)) run(); return cap; };

  // ---- the preview
  const live = (c) => c.prop !== 'tag';
  const shown = (x) => x.fix.changes.some(live);
  function apply(changes) {
    const was = new Map();
    for (const c of changes.filter(live)) {
      if (!c.el.isConnected) continue;
      if (!was.has(c.el)) { was.set(c.el, c.el.getAttribute('style')); c.el.style.setProperty('transition', 'none', 'important'); }
      c.el.style.setProperty(c.prop, c.to, 'important');
    }
    return () => {
      for (const [el, s] of was) {
        el.setAttribute('style', s || ''); // written out first: Chrome leaves an empty style="" when a style set from script is removed unread
        if (s === null) el.removeAttribute('style');
      }
    };
  }
  // The same screens once more with the ticked fixes on, measured again. shoot as in capture().
  async function try_(cap, shoot) {
    const undo = apply(cap.issues.filter((x) => x.on).flatMap((x) => x.fix.changes));
    let after;
    try { after = await window.__lumaScan.capture(cap.what, cap.screens[0].view, shoot, cap.stops); } finally { undo(); }
    measure(after);
    const same = (x, y) => x.kind === y.kind && (x.screen === null ? [...x.els].some((e) => y.els.has(e)) : x.screen === y.screen);
    return { screens: after.screens, issues: after.issues,
      left: cap.issues.filter((x) => x.on && shown(x) && after.issues.some((y) => same(x, y))),
      fresh: after.issues.filter((y) => !cap.issues.some((x) => same(x, y))) };
  }

  // ---- where in the code: a short selector that finds the element, without class names a build made up
  const named = (n) => [...n.classList].filter((c) => /^[a-z][\w-]*$/i.test(c) && !/\d{3,}|__\w{5,}$|^(css|sc|jsx|svelte)-|^(is-|active$|open$|on$|selected$|hover|focus)/i.test(c)).slice(0, 2);
  const short = (n) => n.tagName.toLowerCase() + named(n).map((c) => `.${CSS.escape(c)}`).join('');
  function path(el) {
    const root = el.getRootNode(), one = (s) => { try { return root.querySelectorAll(s).length === 1; } catch { return false; } }, parts = [];
    for (let n = el; n?.nodeType === 1 && parts.length < 6; n = n.parentElement) {
      const id = n.id && !/\d{3,}|:/.test(n.id) ? `#${CSS.escape(n.id)}` : n.dataset?.testid ? `[data-testid="${CSS.escape(n.dataset.testid)}"]` : '';
      parts.unshift(id || short(n));
      if (one(parts.join(' > '))) break;
      const kin = n.parentElement ? [...n.parentElement.children].filter((k) => k.tagName === n.tagName) : [];
      if (!id && kin.length > 1) { parts[0] += `:nth-of-type(${kin.indexOf(n) + 1})`; if (one(parts.join(' > '))) break; }
    }
    return parts.join(' > ');
  }
  // The changes of one fix, equal ones together: [{ prop, from, to, labels, where: ['.muted ×14', '#title'] }]
  function grouped(changes) {
    const by = new Map();
    for (const c of changes) { const k = `${c.prop}|${c.from}|${c.to}`; if (!by.has(k)) by.set(k, { prop: c.prop, from: c.from, to: c.to, list: [] }); by.get(k).list.push(c); }
    return [...by.values()].map((g) => {
      const kin = new Map();
      for (const c of g.list) { const k = named(c.el).length ? short(c.el) : path(c.el); kin.set(k, [...(kin.get(k) || []), c]); }
      return { ...g, labels: [...new Set(g.list.map((c) => c.label))], where: [...kin].map(([k, m]) => (m.length > 1 ? `${k} ×${m.length}` : path(m[0].el))) };
    });
  }

  window.__lumaScanFix = { steps, measure, try_, shown, grouped, faint, need, many };
})();
