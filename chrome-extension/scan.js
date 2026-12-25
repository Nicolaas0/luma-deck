// The hierarchy scan, part 1: capturing and measuring (part 2, problems and their fixes, is scan-fix.js; part 3, what it looks
// like, is scan-view.js). Nothing here draws or sends anything.
// capture() takes the view, an area of it, or the whole page screen by screen, and reads each screen in the moment it is shot:
// every text, control and picture, with its size, weight, colour, contrast and place. rank() adds how much of each survives a
// blur of the screenshot and gives it a weight; equal ones share a level: level 1 is what most likely gets looked at first.
// A screen is ranked on its own, because eyes see one screen at a time. An estimate from a formula, not a recording of eyes.
// Limits: an iframe, a canvas and an SVG count as one box; an input's typed value is never read.
(() => {
  if (window.__lumaScan) return;

  const MAX_UNITS = 1500, MAX_NODES = 30000, MAX_SCREENS = 8, OVERLAP = 96;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'LINK', 'META', 'BR', 'OPTION', 'DATALIST', 'PARAM', 'TRACK', 'SOURCE']);
  const MEDIA = new Set(['IMG', 'VIDEO', 'CANVAS', 'SVG', 'IFRAME', 'OBJECT', 'EMBED']);
  const CONTROL = 'button, input, select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="combobox"]';
  const clamp = (n, a = 0, b = 1) => Math.min(b, Math.max(a, n));
  const words = (s, n = 70) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

  // ---- colour: any CSS colour to [r, g, b, a], drawn once on a canvas (computed styles also come as oklch() or color())
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const known = new Map();
  function rgba(css) {
    if (known.has(css)) return known.get(css);
    pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = css; pen.fillRect(0, 0, 1, 1);
    const d = pen.getImageData(0, 0, 1, 1).data, c = [d[0], d[1], d[2], d[3] / 255];
    known.set(css, c);
    return c;
  }
  const over = (bg, c, a) => [0, 1, 2].map((i) => bg[i] + (c[i] - bg[i]) * a);
  const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function oklab(c) {
    const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const apart = (a, b) => dist(oklab(a), oklab(b)); // 0 the same, 1 black on white
  // The nearest colour of the same hue that reads on bg at the ratio asked for; null when even black or white does not.
  function rgbOf([L, a, b]) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const out = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    return out.map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  }
  function reach(ink, bg, need) {
    const [L, a, b] = oklab(ink);
    for (let t = 0.005; t <= 1; t += 0.005) {
      for (const to of [L - t, L + t]) {
        if (to < 0 || to > 1) continue;
        for (let k = 1; k >= 0; k -= 0.1) { // out of what a screen can show: less colour, the same lightness
          const c = rgbOf([to, a * k, b * k]);
          if (c.some((v) => !(v >= -0.5 && v <= 255.5))) continue;
          const out = c.map((v) => Math.round(clamp(v, 0, 255)));
          if (ratio(out, bg) >= need) return out;
          break;
        }
      }
    }
    return [[0, 0, 0], [255, 255, 255]].find((c) => ratio(c, bg) >= need) || null;
  }
  const chroma = (c) => { const o = oklab(c); return Math.hypot(o[1], o[2]); };
  const hue = (c) => { const o = oklab(c); return (Math.atan2(o[2], o[1]) * 180 / Math.PI + 360) % 360; };
  const hueName = (h) => (h < 12 || h >= 345 ? 'pink' : h < 45 ? 'red' : h < 78 ? 'orange' : h < 118 ? 'yellow' : h < 165 ? 'green' : h < 215 ? 'teal' : h < 280 ? 'blue' : h < 318 ? 'purple' : 'pink');
  const hex = (c) => `#${[0, 1, 2].map((i) => Math.round(c[i]).toString(16).padStart(2, '0')).join('')}`;

  // ---- boxes
  const box = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
  const meet = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }; };
  const join = (list) => { const x = Math.min(...list.map((r) => r.left)), y = Math.min(...list.map((r) => r.top)); return { x, y, w: Math.max(...list.map((r) => r.right)) - x, h: Math.max(...list.map((r) => r.bottom)) - y }; };
  const area = (r) => r.w * r.h;
  const holds = (a, b) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;

  // ---- 1. what is in view
  const kidsOf = (el) => (el.shadowRoot ? el.shadowRoot.childNodes : el.tagName === 'SLOT' && el.assignedNodes().length ? el.assignedNodes() : el.childNodes);
  const hasText = (n) => n.nodeType === 3 && /\S/.test(n.data);
  const drawnEdge = (cs) => ['Top', 'Right', 'Bottom', 'Left'].every((s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' && rgba(cs[`border${s}Color`])[3] > 0.05);

  function hitAt(x, y) {
    let n = document.elementFromPoint(x, y);
    for (let i = 0; n?.shadowRoot && i < 8; i++) { const m = n.shadowRoot.elementFromPoint(x, y); if (!m || m === n) break; n = m; }
    return n;
  }
  const inside = (outer, n) => { for (let p = n; p; p = p.parentNode || p.host) if (p === outer) return true; return false; };
  // On top somewhere, or under a dialog or another layer?
  function shows(el, r, cs) {
    if (cs.pointerEvents === 'none') return true;
    for (const [fx, fy] of [[0.5, 0.5], [0.12, 0.5], [0.88, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
      const n = hitAt(r.x + r.w * fx, r.y + r.h * fy);
      if (n && (inside(el, n) || inside(n, el))) return true;
    }
    return false;
  }
  function nameOf(el) {
    const said = el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title');
    if (said) return words(said);
    if (el.tagName === 'INPUT' && /^(submit|button|reset)$/.test(el.type)) return words(el.value) || 'Button';
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return words(el.labels?.[0]?.innerText || el.placeholder) || 'Field'; // never its value
    return '';
  }

  // More than a label: a card that is clickable as a whole, with a title or a number in a size of its own.
  function mixed(el) {
    if (el.querySelector('h1,h2,h3,h4,p,table')) return true;
    const sizes = [...el.querySelectorAll('*')].filter((n) => [...n.childNodes].some(hasText)).map((n) => parseFloat(getComputedStyle(n).fontSize));
    return sizes.length > 1 && Math.max(...sizes) >= Math.min(...sizes) * 1.3;
  }

  // port: the whole window. view: the part of it that is scanned (the same, or the area picked).
  function collect(port, view) {
    const units = [], parents = [], root = document.documentElement;
    const dark = /dark/.test(getComputedStyle(root).colorScheme) && !/light/.test(getComputedStyle(root).colorScheme);
    let nodes = 0, frames = 0;

    const add = (el, cs, ctx, u) => {
      const whole = u.rect, r = meet(whole, ctx.clip);
      if (r.w < 4 || r.h < 4 || area(r) < area(whole) * 0.3 || units.length >= MAX_UNITS) return;
      const nav = Boolean(el.closest?.('nav, [role="navigation"], [role="tablist"], [role="menu"]')) || /^(tab|menuitem|switch)$/.test(el.getAttribute?.('role') || '');
      const choice = el.tagName === 'INPUT' && /^(checkbox|radio|range|color|file)$/.test(el.type); // drawn by the browser
      units.push({ el, inkEl: el, cs, nav, choice, ...u, rect: r, full: whole, disabled: el.matches?.(':disabled, [aria-disabled="true"]') || false });
    };
    // How text looks: its size, weight, colour on what is behind it.
    const type = (cs, ctx) => {
      const c = rgba(cs.color);
      return { font: parseFloat(cs.fontSize) || 0, fw: Number(cs.fontWeight) || 400, lh: parseFloat(cs.lineHeight) || 0, ink: over(ctx.bg, c, c[3] * ctx.op), op: ctx.op, bg: ctx.bg, onPicture: ctx.pic };
    };

    function walk(el, ctx) {
      if (++nodes > MAX_NODES || SKIP.has(el.tagName)) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none') return;
      const op = ctx.op * Number(cs.opacity);
      if (op < 0.06) return;
      const tag = el.tagName.toUpperCase(), r = box(el.getBoundingClientRect());
      if (/^(TR|LI|P|DD|ARTICLE|FIGURE)$/.test(tag) && r.h > 0 && (r.y > port.h + 200 || r.y + r.h < -200)) return; // a long list or table: only the rows near the view
      const clip = cs.position === 'fixed' ? view : ctx.clip;
      const behind = ctx.bg, own = rgba(cs.backgroundColor), painted = own[3] * op > 0.02;
      const image = cs.backgroundImage !== 'none';
      const bg = painted ? over(behind, own, own[3] * op) : behind;
      const next = { clip, op, bg, pic: image || (ctx.pic && own[3] * op < 0.95), shell: ctx.shell };
      const seen = cs.visibility === 'visible';
      const fill = painted ? apart(bg, behind) : image && /gradient/.test(cs.backgroundImage) ? 0.4 : 0;
      const edge = drawnEdge(cs);

      if (MEDIA.has(tag)) {
        if (!seen) return;
        if (tag === 'IFRAME') frames++;
        const small = r.w <= 28 && r.h <= 28;
        const ink = tag === 'SVG' ? over(behind, rgba(cs.color), rgba(cs.color)[3] * op) : behind;
        add(el, cs, { ...ctx, clip }, { kind: small ? 'icon' : 'picture', tag, rect: r, label: nameOf(el) || (small ? 'Icon' : { SVG: 'Drawing or chart', CANVAS: 'Canvas or chart', VIDEO: 'Video', IFRAME: 'Embedded page' }[tag] || 'Picture'), ink, bg: behind, fill: 0, font: 0, fw: 400 });
        return;
      }
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { next.clip = meet(clip, r); if (el !== document.body && el !== root && (next.clip.w < 1 || next.clip.h < 1)) return; }

      // a control is one thing, with the words in it; a whole card that is clickable is not
      const link = tag === 'A' && (fill > 0.02 || edge) && r.h <= 72;
      if ((el.matches(CONTROL) || link) && el.type !== 'hidden' && r.h <= 96 && area(r) < area(port) * 0.12 && !mixed(el)) {
        if (!seen) return;
        let lead = el, best = 0; // the words' own style: the longest text inside
        for (const n of el.querySelectorAll('*')) { const own_ = [...n.childNodes].filter(hasText).reduce((a, t) => a + t.data.trim().length, 0); if (own_ > best) { best = own_; lead = n; } }
        const text = words(el.innerText);
        const field = /^(INPUT|SELECT|TEXTAREA)$/.test(tag) && !/^(submit|button|reset)$/.test(el.type);
        add(el, cs, { ...ctx, clip }, { kind: 'control', tag, rect: r, label: (field ? '' : text) || nameOf(el) || 'Button without a name', ...type(getComputedStyle(lead), next), inkEl: lead, fillEl: painted ? el : null, behind, fill, edge, field, typed: field && Boolean(el.value), words: Boolean(text) || field });
        return;
      }

      // a filled area that stands out: a banner, a coloured card
      const bare = seen && fill > 0.12 && !el.innerText?.trim(); // a bar or a block with nothing written in it counts from a smaller size
      if (seen && fill > 0.12 && area(meet(r, view)) > area(port) * (bare ? 0.001 : 0.015) && area(r) < area(port) * 0.25 && r.h < port.h * 0.7) add(el, cs, { ...ctx, clip }, { kind: 'area', tag, rect: r, label: words(nameOf(el) || el.innerText, 40) || (Math.min(r.w, r.h) < 24 ? 'Filled bar' : 'Filled area'), ink: bg, bg: behind, fill, font: 0, fw: 400 });
      // a tight coloured shell around one short text (a pill, a badge): the text takes its box
      if (r.h <= 64 && r.w <= 420 && (fill > 0.02 || edge)) next.shell = { el, rect: r, fill, edge, behind };

      if (el.childElementCount > 3 && el.childElementCount < 60 && !/^(TR|TBODY|TABLE|SELECT)$/.test(tag)) parents.push(el);
      const kids = [...kidsOf(el)], direct = kids.filter(hasText);
      let eaten = null;
      if (direct.length && seen) {
        eaten = new Set();
        const list = [];
        const range = document.createRange();
        for (const k of kids) {
          if (hasText(k)) { range.selectNodeContents(k); list.push(...range.getClientRects()); continue; }
          if (k.nodeType !== 1 || SKIP.has(k.tagName)) continue;
          const ks = getComputedStyle(k); // <b>, <span> in a sentence belong to it, unless they are clearly bigger or have a fill
          if (ks.display === 'inline' && k.tagName !== 'A' && !MEDIA.has(k.tagName.toUpperCase()) && !k.matches(CONTROL) && !k.querySelector(CONTROL + ', img, svg, a') && parseFloat(ks.fontSize) < parseFloat(cs.fontSize) * 1.25 && rgba(ks.backgroundColor)[3] < 0.05) { eaten.add(k); list.push(...k.getClientRects()); }
        }
        const rects = list.filter((x) => x.width > 0.5 && x.height > 0.5);
        if (rects.length) {
          const said = words([...direct.map((t) => t.data), ...[...eaten].map((k) => k.textContent)].length > 1 ? el.innerText : direct[0].data);
          const shell = next.shell && words(next.shell.el.innerText) === words(el.innerText) ? next.shell : null;
          add(el, cs, next, { kind: 'text', tag: el.closest('h1,h2,h3,h4,h5,h6')?.tagName || tag, rect: shell ? shell.rect : join(rects), label: said, ...type(cs, next), fill: shell?.fill || 0, fillEl: shell?.fill ? shell.el : null, edge: shell?.edge || false, behind: shell?.behind, long: rects.length > 3, lines: new Set(rects.map((x) => Math.round(x.top / 4))).size, letters: el.textContent.trim().length, title: Boolean(el.closest('h1,h2,h3,h4,h5,h6')) });
        }
      } else if (seen && /url\(/.test(cs.backgroundImage) && r.w >= 24 && r.h >= 24 && !el.innerText?.trim()) {
        add(el, cs, { ...ctx, clip }, { kind: 'picture', tag, rect: r, label: nameOf(el) || 'Background picture', ink: behind, bg: behind, fill: 0, font: 0, fw: 400 });
      }
      for (const k of kids) if (k.nodeType === 1 && !eaten?.has(k)) walk(k, next);
    }
    walk(document.body, { clip: view, op: 1, bg: over(dark ? [18, 18, 18] : [255, 255, 255], rgba(getComputedStyle(root).backgroundColor), rgba(getComputedStyle(root).backgroundColor)[3]), pic: false, shell: null });

    const top = units.filter((u) => shows(u.el, u.rect, u.cs));
    // a picture behind everything is the backdrop, not a thing to look at
    const out = (top.length ? top : units).filter((u) => !(u.kind === 'picture' && area(u.rect) > area(port) * 0.6 && units.some((o) => o !== u && holds(u.rect, o.rect))));
    return { units: out, gaps: parents.flatMap((p) => gapsIn(p, view)), frames, cut: nodes > MAX_NODES || units.length >= MAX_UNITS };
  }

  // The space between equal things in a row or a column (list items, cards, fields): most the same, one or two just off.
  function gapsIn(parent, view) {
    const kids = [...parent.children].map((el) => ({ el, r: box(el.getBoundingClientRect()) })).filter((k) => k.r.w > 3 && k.r.h > 3 && holds(view, k.r));
    if (kids.length < 4 || new Set(kids.map((k) => `${k.el.tagName}.${k.el.classList[0] || ''}`)).size > 1) return [];
    if (kids.some((k) => /absolute|fixed/.test(getComputedStyle(k.el).position))) return [];
    const stacked = kids.slice(1).every((k, i) => k.r.y >= kids[i].r.y + kids[i].r.h - 1);
    const down = stacked && kids.every((k) => Math.abs(k.r.x - kids[0].r.x) <= 4);
    const along = kids.slice(1).every((k, i) => k.r.x >= kids[i].r.x + kids[i].r.w - 1 && Math.abs(k.r.y - kids[0].r.y) < 1);
    if (!down && !along) return [];
    const gaps = kids.slice(1).map((k, i) => +(down ? k.r.y - kids[i].r.y - kids[i].r.h : k.r.x - kids[i].r.x - kids[i].r.w).toFixed(1));
    const most = (list) => list.find((g) => list.filter((x) => Math.abs(x - g) < 0.6).length > list.length * 0.6);
    const off = (list, usual, make) => (usual === undefined ? [] : list.map((gap, i) => ({ gap, usual, ...make(i) })).filter((x) => Math.abs(x.gap - usual) >= 1 && Math.abs(x.gap - usual) <= 4));
    const lefts = kids.map((k) => +k.r.x.toFixed(1)); // in a column, a left edge a few pixels off the others
    return [...off(gaps, most(gaps), (i) => ({ el: kids[i + 1].el, prop: down ? 'margin-top' : 'margin-left' })), ...(down ? off(lefts, most(lefts), (i) => ({ el: kids[i].el, prop: 'margin-left', edge: true })) : [])]
      .map((x) => ({ ...x, margin: parseFloat(getComputedStyle(x.el)[x.prop === 'margin-top' ? 'marginTop' : 'marginLeft']) || 0, label: words(x.el.innerText, 40) || x.el.tagName.toLowerCase() }));
  }

  // ---- the capture: one screen, or the page scrolled from top to bottom. shoot() hands back a screenshot as a data URL.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  // What scrolls the page: the document, or the biggest scrolling part of an app that keeps its frame still.
  function scroller() {
    const d = document.scrollingElement || document.documentElement;
    if (d.scrollHeight > innerHeight + 60 && ![d, document.body].some((n) => /hidden|clip/.test(getComputedStyle(n).overflowY))) return d;
    let best = null, most = 0;
    for (const n of [...document.querySelectorAll('body *')].slice(0, MAX_NODES)) {
      if (n.scrollHeight <= n.clientHeight + 60 || n.clientHeight < innerHeight * 0.4 || n.clientWidth < innerWidth * 0.35) continue;
      const size = n.clientHeight * n.clientWidth;
      if (size > most && /auto|scroll|overlay/.test(getComputedStyle(n).overflowY)) { best = n; most = size; }
    }
    return best;
  }
  const scrollTo_ = (n, top) => n.scrollTo({ top, behavior: 'instant' });

  // what: 'view' | 'area' | 'full'; area: { x, y, w, h } in the window. again: the stops of an earlier capture, to take the same ones.
  async function capture(what, area, shoot, again) {
    const port = { x: 0, y: 0, w: innerWidth, h: innerHeight }, el = again ? again.el : scroller(), was = el?.scrollTop || 0;
    let stops = again?.stops || [was], pages = 1;
    if (what === 'full' && el && !again) {
      const step = Math.max(200, el.clientHeight - OVERLAP), end = el.scrollHeight - el.clientHeight;
      stops = [0];
      while (stops[stops.length - 1] < end - 8) stops.push(Math.min(end, stops[stops.length - 1] + step));
      pages = stops.length; stops = stops.slice(0, MAX_SCREENS);
    }
    const screens = [];
    try {
      for (const [i, top] of stops.entries()) {
        if (el && Math.abs(el.scrollTop - top) > 0.5) { scrollTo_(el, top); await wait(200); } // what loads on scroll gets a moment
        await frame();
        const img = new Image(); img.src = await shoot(i, stops.length); await img.decode();
        const view = what === 'area' ? area : port, got = collect(port, view);
        for (const [j, u] of got.units.entries()) { u.id = `${i}.${j}`; u.screen = i; delete u.cs; }
        screens.push({ n: i, img, port, view, heads: i ? null : headings(), ...got });
      }
    } finally { if (el && Math.abs(el.scrollTop - was) > 0.5) scrollTo_(el, was); }
    return { what, screens, stops: { el, stops }, pages };
  }
  // All headings of the page, not only those in view.
  const headings = () => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.innerText?.trim() && (h.checkVisibility ? h.checkVisibility({ visibilityProperty: true }) : true)).map((h) => ({ n: Number(h.tagName[1]), t: words(h.innerText, 40), size: parseFloat(getComputedStyle(h).fontSize), h }));

  // ---- 2. the squint: the screenshot at 160 px wide, blurred; how far each thing still differs from what is around it
  function squint(img, view) {
    const w = 160, h = Math.max(1, Math.round(w * view.h / view.w)), k = w / view.w;
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    let lab = Array.from({ length: w * h }, (_, i) => oklab([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]));
    const kern = [1, 4, 6, 4, 1].map((v) => v / 16);
    const pass = (from, dx, dy) => from.map((_, i) => {
      const x = i % w, y = (i - x) / w, s = [0, 0, 0];
      for (let j = -2; j <= 2; j++) { const p = from[clamp(y + j * dy, 0, h - 1) * w + clamp(x + j * dx, 0, w - 1)]; for (let q = 0; q < 3; q++) s[q] += p[q] * kern[j + 2]; }
      return s;
    });
    for (let i = 0; i < 2; i++) lab = pass(pass(lab, 1, 0), 0, 1);
    return (r) => {
      const x0 = clamp(Math.floor(r.x * k), 0, w - 1), x1 = clamp(Math.ceil((r.x + r.w) * k), x0 + 1, w), y0 = clamp(Math.floor(r.y * k), 0, h - 1), y1 = clamp(Math.ceil((r.y + r.h) * k), y0 + 1, h);
      const ring = [0, 0, 0]; let n = 0;
      for (let y = Math.max(0, y0 - 4); y < Math.min(h, y1 + 4); y++) for (let x = Math.max(0, x0 - 4); x < Math.min(w, x1 + 4); x++) { if (x >= x0 && x < x1 && y >= y0 && y < y1) continue; const p = lab[y * w + x]; for (let q = 0; q < 3; q++) ring[q] += p[q]; n++; }
      if (!n) return 0;
      for (let q = 0; q < 3; q++) ring[q] /= n;
      const all = [];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) all.push(dist(lab[y * w + x], ring));
      all.sort((a, b) => b - a);
      const best = all.slice(0, Math.max(1, Math.ceil(all.length / 4)));
      return best.reduce((a, b) => a + b, 0) / best.length;
    };
  }

  // ---- 3. the weight of each thing, from eight parts, each 0 to 1
  const WEIGHTS = { size: 0.3, blur: 0.2, fill: 0.12, contrast: 0.1, weight: 0.1, colour: 0.1, place: 0.05, space: 0.03 };
  const PART_NAMES = { size: 'size', blur: 'visual mass', fill: 'solid fill', contrast: 'contrast', weight: 'bold type', colour: 'colour', place: 'position', space: 'space around it' };

  // the page's body size: what most of its letters are set in
  function bodySize(units) {
    const letters = new Map();
    for (const u of units) if (u.font && u.kind === 'text') letters.set(u.font, (letters.get(u.font) || 0) + Math.max(u.label.length, 1) * (u.long ? 4 : 1));
    return [...letters].sort((a, b) => b[1] - a[1])[0]?.[0] || 14;
  }

  function weigh(units, view, blurOf, body) {
    const strong = (u) => { const own = u.kind === 'control' && u.fill > 0.1 ? u.bg : u.fill > 0.1 && u.kind === 'text' && chroma(u.bg) > chroma(u.ink) ? u.bg : u.ink; return own; };
    for (const u of units) { u.tone = strong(u); u.chroma = u.kind === 'picture' ? 0 : chroma(u.tone); u.hue = hue(u.tone); }
    const vivid = units.filter((u) => u.chroma > 0.06);
    const share = (u) => vivid.filter((o) => { const d = Math.abs(o.hue - u.hue); return Math.min(d, 360 - d) < 25; }).length / units.length;

    for (const u of units) {
      const r = u.rect, big = Math.sqrt(area(r) / area(view));
      const solid = Math.min(1, Math.sqrt(area(r)) / 30); // a dot of colour pulls less than a button of it
      u.ratio = u.kind === 'text' || (u.kind === 'control' && u.words) ? ratio(u.ink, u.bg) : 0;
      u.blur = blurOf(r);
      const lead = u.kind === 'control' && u.fill > 0.1 ? ratio(u.bg, u.behind) : u.ratio;
      let gap = 64;
      for (const o of units) {
        if (o === u || holds(o.rect, r) || holds(r, o.rect)) continue;
        const dx = Math.max(0, o.rect.x - r.x - r.w, r.x - o.rect.x - o.rect.w), dy = Math.max(0, o.rect.y - r.y - r.h, r.y - o.rect.y - o.rect.h);
        gap = Math.min(gap, Math.hypot(dx, dy));
        if (gap < 1) break;
      }
      u.gap = gap; u.big = big;
      u.parts = {
        size: u.font ? Math.max(clamp(Math.log2(u.font / body) / 2), u.kind === 'control' ? clamp(big * 1.2) * clamp(u.fill / 0.3) : 0) : u.kind === 'icon' ? 0 : clamp(big * (u.kind === 'area' ? 1 : 1.5)),
        blur: clamp(u.blur / 0.3),
        fill: clamp(u.fill / 0.6) * (u.kind === 'area' ? 0.7 : 1) * solid,
        contrast: lead > 3 ? clamp(Math.log(lead / 3) / Math.log(7)) * (u.fill > 0.1 ? solid : 1) : 0,
        weight: u.font ? clamp((u.fw - 400) / 300) * clamp(u.font / body - 0.4, 0.3, 1) : 0,
        colour: u.chroma > 0.06 ? clamp(u.chroma / 0.18) * Math.max(0.15, 1 - share(u) * 3) : 0,
        place: 1 - 0.6 * clamp((r.y - view.y + Math.min(r.h, 80) / 2) / view.h) - 0.4 * clamp((r.x - view.x + Math.min(r.w, 200) / 2) / view.w),
        space: clamp(gap / 64),
      };
      u.score = Object.entries(WEIGHTS).reduce((s, [k, w]) => s + w * u.parts[k], 0);
      if (u.font && u.font < body) u.score *= 0.8;
      if (u.field && u.fill < 0.1) u.score *= 0.7;
      if (u.disabled) u.score *= 0.5;
    }
  }

  // Why it stands out: the parts in which it is furthest above the rest of the page.
  function reasons(u, mean, body, units, view) {
    const say = {
      size: () => (u.font && u.font > body * 1.05 ? `${+u.font.toFixed(1)} px, ${(u.font / body).toFixed(1)}× the body text` : `fills ${Math.max(1, Math.round(u.big * u.big * 100))}% of the view`),
      blur: () => 'still clear when blurred',
      fill: () => (u.chroma > 0.06 ? `solid ${hueName(u.hue)} fill` : 'solid fill'),
      contrast: () => `contrast ${(u.kind === 'control' && u.fill > 0.1 ? ratio(u.bg, u.behind) : u.ratio).toFixed(1)}:1`,
      weight: () => `weight ${u.fw}`,
      colour: () => { const n = units.filter((o) => o.chroma > 0.06 && Math.min(Math.abs(o.hue - u.hue), 360 - Math.abs(o.hue - u.hue)) < 25).length; return n === 1 ? `the only ${hueName(u.hue)}` : `${hueName(u.hue)}, used ${n} times`; },
      place: () => (u.rect.x - view.x + u.rect.w / 2 < view.w * 0.45 ? 'near the top left' : 'near the top'),
      space: () => 'empty space around it',
    };
    return Object.keys(WEIGHTS).map((k) => [k, WEIGHTS[k] * (u.parts[k] - mean[k])]).filter(([k, v]) => v > 0.012 && !(k === 'size' && !(u.font > body * 1.05) && u.big < 0.17)).sort((a, b) => b[1] - a[1])
      .filter(([k], _, all) => !(k === 'colour' && all.some(([o]) => o === 'fill'))).slice(0, 3).map(([k]) => say[k]());
  }

  // ---- 4. levels: things drawn the same way are the same step (four KPI numbers are one level, not four)
  function levels(units, mean, body, view) {
    const by = new Map();
    for (const u of units) {
      const key = u.kind === 'picture' ? `p|${u.tag}|${Math.round(u.rect.w / 12)}|${Math.round(u.rect.h / 12)}` : u.kind === 'area' ? `a|${hex(u.ink)}|${Math.round(u.rect.h / 12)}` : u.kind === 'icon' ? `i|${hex(u.ink)}|${Math.round(u.rect.w / 4)}`
        : `${u.kind}|${u.font}|${u.fw}|${hex(u.ink)}|${u.fill > 0.02 ? hex(u.bg) : ''}|${u.edge ? 1 : 0}|${u.disabled ? 1 : 0}`;
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(u);
    }
    const list = [...by.values()].map((m) => { // the strongest one gives the weight and the reasons; the list names them in reading order
      const best = m.reduce((a, b) => (b.score > a.score ? b : a));
      m.sort((a, b) => (Math.abs(a.rect.y - b.rect.y) > 8 ? a.rect.y - b.rect.y : a.rect.x - b.rect.x));
      return { units: m, score: best.score, best, why: reasons(best, mean, body, units, view) };
    }).sort((a, b) => b.score - a.score);
    list.forEach((l, i) => { l.level = i + 1; for (const u of l.units) u.level = i + 1; });
    return list;
  }

  // One screen: blur it, then weigh and order what is on it. The view may show the steps one by one.
  function blur(screen) { screen.blurOf = squint(screen.img, screen.port); for (const u of screen.units) u.blur = screen.blurOf(u.rect); }
  function rank(screen, body) {
    const { units, view } = screen;
    weigh(units, view, (r) => screen.blurOf(r), body);
    const mean = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, units.reduce((s, u) => s + u.parts[k], 0) / Math.max(1, units.length)]));
    screen.levels = levels(units, mean, body, view);
    screen.blurred = screen.levels.map((l) => ({ level: l.level, unit: l.units.reduce((x, y) => (y.blur > x.blur ? y : x)) })).sort((x, y) => y.unit.blur - x.unit.blur).filter((x) => x.unit.blur > 0.05).slice(0, 6);
  }

  // The owner's intent against one screen: for each pick, in order, which levels come before it that should not, and with what.
  function against(scan, ids) {
    const picks = ids.map((id) => scan.units.find((u) => u.id === id)).filter(Boolean);
    return picks.map((u, i) => {
      const before = new Set(picks.slice(0, i).map((p) => p.level));
      const ahead = scan.levels.filter((l) => l.level < u.level && !before.has(l.level)).map((l) => {
        const o = l.units[0];
        const by = Object.keys(WEIGHTS).map((k) => [k, WEIGHTS[k] * (o.parts[k] - u.parts[k])]).filter(([, v]) => v > 0.01).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k]) => PART_NAMES[k]);
        return { level: l.level, label: o.label, count: l.units.length, id: o.id, by };
      });
      const twins = scan.levels[u.level - 1].units.length - 1;
      return { id: u.id, label: u.label, want: i + 1, level: u.level, ahead, twins };
    });
  }

  window.__lumaScan = { capture, blur, rank, bodySize, against, WEIGHTS, PART_NAMES, frame, wait, words, hex, ratio, reach, chroma, hue, hueName, over, inside, meet, holds };
})();
