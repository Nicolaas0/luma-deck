/* The home's picture (design/home-hidup-2026-12-26, design 3 "Paus Kota"): a gentle whale of characters that swims with the last
   six months on its back, a tower per week as tall as its tokens, something small and green on a week without sessions. Sessions
   that run are fish with their aura's name and colour, a review that waits is a paper boat at its nose, a finished session makes it
   spout, one that stopped with an error makes it frown. The sun, the moon and the colours follow the clock.
   homeWhale(canvas) gives { set(data), week(c, r), top(i), hot(i), on }. ui/dash.js feeds it; nothing here reads the app.
   One canvas, a glyph cache, only the cells that changed are painted. 20 pictures a second, 8 when the window is not in front, none
   while the home is out of sight. With reduced motion it is one still picture, drawn again when its data changes. */
'use strict';
const homeWhale = (() => {
  // ---- small maths
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), lerp = (a, b, t) => a + (b - a) * t, hex = (s) => parseInt(s.slice(1), 16);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => { t = clamp(t); const f = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t) << s; return f(16) | f(8) | f(0); };
  const hash = (x, y = 0, z = 0) => { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const noise = (x, y = 0, z = 0) => { // smooth value noise, 0 to 1
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - xi), v = f(y - yi);
    const p = (k) => lerp(lerp(hash(xi, yi, zi + k), hash(xi + 1, yi, zi + k), u), lerp(hash(xi, yi + 1, zi + k), hash(xi + 1, yi + 1, zi + k), u), v);
    return lerp(p(0), p(1), f(z - zi));
  };

  const lift = (c) => mix(c, 0xffffff, clamp(.62 - (((c >> 16) & 255) * .3 + ((c >> 8) & 255) * .59 + (c & 255) * .11) / 255, 0, .5)); // a dark aura colour, light enough for a dark page

  // ---- the grid: a character and a colour per cell
  class Grid {
    constructor(cv, cols, rows, cw, ch, dpr) {
      Object.assign(this, { cv, cols, rows, dpr, dw: Math.round(cw * dpr), dh: Math.round(ch * dpr), n: cols * rows });
      cv.width = cols * this.dw; cv.height = rows * this.dh; cv.style.width = `${cv.width / dpr}px`; cv.style.aspectRatio = `${cv.width} / ${cv.height}`; // whole device pixels per cell, so the letters stay sharp
      this.cx = cv.getContext('2d'); this.chr = new Uint16Array(this.n); this.col = new Int32Array(this.n); this.pc = new Uint16Array(this.n); this.pk = new Int32Array(this.n);
      this.at = new OffscreenCanvas(this.dw * 64, this.dh * 64); this.ax = this.at.getContext('2d'); this.slots = new Map();
      this.ax.font = `500 ${Math.round(ch * dpr)}px "Geist Mono", Consolas, monospace`; this.ax.textAlign = 'center';
    }
    clear() { this.chr.fill(0); }
    put(c, r, ch, color, a = 1) { // the last one put in a cell wins; a (0 to 1) fades it towards the page
      c = Math.round(c); r = Math.round(r); if (c < 0 || r < 0 || c >= this.cols || r >= this.rows || a <= .03) return;
      const i = r * this.cols + c; if (ch === ' ' || !ch) { this.chr[i] = 0; return; }
      this.chr[i] = ch.charCodeAt(0); this.col[i] = (a < 1 ? mix(this.bg, color, a) : color) & 0xf8f8f8; // 5 bits a channel keep the glyph cache small
    }
    text(c, r, s, color, a = 1) { for (let i = 0; i < s.length; i++) if (s[i] !== ' ') this.put(c + i, r, s[i], color, a); }
    glyph(ch, co) {
      const { dw, dh, ax } = this, s = this.slots.size, x = (s % 64) * dw, y = ((s / 64) | 0) * dh; this.slots.set(ch * 16777216 + co, s);
      ax.save(); ax.beginPath(); ax.rect(x, y, dw, dh); ax.clip(); ax.fillStyle = `#${co.toString(16).padStart(6, '0')}`; ax.fillText(String.fromCharCode(ch), x + dw / 2, y + dh * .8); ax.restore();
    }
    flush() { // first the glyphs the cache lacks, then the changed cells, so the browser copies the cache once
      const { cx, dw, dh, cols, chr, col, pc, pk, slots } = this;
      if (slots.size > 3000) { slots.clear(); this.ax.clearRect(0, 0, this.at.width, this.at.height); }
      for (let i = 0; i < this.n; i++) { if (!chr[i]) col[i] = 0; else if ((chr[i] !== pc[i] || col[i] !== pk[i]) && slots.size < 4096 && !slots.has(chr[i] * 16777216 + col[i])) this.glyph(chr[i], col[i]); }
      for (let i = 0; i < this.n; i++) {
        if (chr[i] === pc[i] && col[i] === pk[i]) continue;
        pc[i] = chr[i]; pk[i] = col[i]; const x = (i % cols) * dw, y = ((i / cols) | 0) * dh; cx.clearRect(x, y, dw, dh);
        const s = chr[i] ? slots.get(chr[i] * 16777216 + col[i]) : null; if (s != null) cx.drawImage(this.at, (s % 64) * dw, ((s / 64) | 0) * dh, dw, dh, x, y, dw, dh);
      }
    }
  }

  // ---- the whale
  const COLS = 140, ROWS = 28, NOSE = 127, BASE = 18.6, WX = 39, LEN = 92, TAU = Math.PI * 2;
  // half thickness above and below the spine, by the distance from the nose (cells across, rows down)
  const KEYS = [[0, .1, .5], [1.5, 1.1, 1.8], [4, 2.5, 3.1], [8, 4, 4.5], [14, 5.1, 5.7], [24, 5.7, 6.6], [36, 5.2, 6.5], [48, 4.5, 5.3], [60, 3.5, 3.9], [72, 2.5, 2.6], [82, 1.75, 1.7], [92, 1.2, 1.1]];
  const TOP = new Float32Array(LEN * 4 + 8), BOT = new Float32Array(LEN * 4 + 8);
  for (let q = 0; q < TOP.length; q++) {
    const d = Math.min(LEN, q / 4); let i = 1; while (i < KEYS.length - 1 && d > KEYS[i][0]) i++;
    const a = KEYS[Math.max(0, i - 2)], b = KEYS[i - 1], c = KEYS[i], e = KEYS[Math.min(KEYS.length - 1, i + 1)], w = c[0] - b[0], t = clamp((d - b[0]) / w);
    [TOP, BOT].forEach((A, k) => { k++; const m0 = (c[k] - a[k]) / Math.max(1, c[0] - a[0]) * w, m1 = (e[k] - b[k]) / Math.max(1, e[0] - b[0]) * w, t2 = t * t, t3 = t2 * t; A[q] = (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1; });
  }
  const at = (A, d) => { const q = clamp(d, 0, LEN) * 4, i = q | 0; return A[i] + (A[i + 1] - A[i]) * (q - i); };
  const FILL = '.:-=+*#%@';
  // what grows on a week without sessions: low and green, so it is never read as a tower
  const LOTS = ['grass', 'palm', 'grass', 'hut', 'grass', 'lamp', 'palm', 'grass', 'hut', 'lamp', 'grass', 'palm', 'grass'];
  function make(env) {
    const rnd = env.rnd;
    const streaks = Array.from({ length: 46 }, (_, i) => ({ x: rnd() * 170, y: .5 + rnd() * 27, z: i % 3, n: 2 + Math.floor(rnd() * 7) }));
    const stars = Array.from({ length: 60 }, () => ({ x: rnd() * COLS, y: rnd() * rnd() * 20, p: rnd() * TAU, k: rnd() }));
    const drops = Array.from({ length: 220 }, () => ({ on: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, age: 0, kind: 0 })); let nd = 0;
    const drop = (x, y, vx, vy, life, kind) => { const p = drops[nd = (nd + 1) % drops.length]; p.on = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = life; p.age = 0; p.kind = kind; };
    const lo = new Float32Array(COLS), hi = new Float32Array(COLS), back = new Float32Array(26);
    const HOMES = [[27, 21.5], [17, 24], [46, 25.4], [15, 18.4], [66, 26.6], [30, 26.7]];
    const fish = []; let P, spout = 0, spoutCarry = 0, happy = 9, upset = 99, blink = 0, nextBlink = 3, nose = 0, breath = 6, boat = 0, sx = 0, bob = 0, look = 0, inX = 0;

    // the colours of the hour: day, dusk and dawn, night
    function palette(e) {
      const h = e.hour, bump = (m, w) => smooth(w, w * .35, Math.abs(h - m)), dusk = Math.max(bump(17.4, 2.6), bump(6.2, 1.9)), night = h < 12 ? smooth(6.4, 4.8, h) : smooth(18, 19.6, h), D = e.dark;
      const three = (d, k, n) => mix(mix(hex(d), hex(k), dusk), hex(n), night);
      const day = h >= 5.5 && h < 18.75, p = day ? (h - 5.5) / 13.25 : ((h + 24 - 18.75) % 24) / 10.75;
      return {
        dusk, night, day,
        deep: D ? three('#2c5c9e', '#46488f', '#26336f') : three('#1f4f8f', '#3b3a86', '#1d2860'),
        back: D ? three('#4f8fd4', '#7a6cc0', '#4259ad') : three('#2f70b8', '#5b4da8', '#34479a'),
        rim: D ? three('#bfe4ff', '#ffb47c', '#9db4ff') : three('#4d97d8', '#d9672f', '#5b72d0'),
        belly: D ? three('#dbe7ee', '#ffd9bd', '#a3b2dc') : three('#a08c74', '#b0745c', '#6474a8'),
        groove: D ? three('#7790a8', '#a37a86', '#55659c') : three('#cbbba6', '#d8b3a4', '#a3aed2'),
        line: D ? three('#56718c', '#8a6272', '#46558c') : three('#a9c3da', '#e0b49c', '#aab6dc'),
        green: D ? three('#7cc48a', '#a9b56a', '#4f8f88') : three('#2f8a4a', '#6f7d22', '#2f6f6c'),
        wood: D ? three('#d8a878', '#eba877', '#8f86a8') : three('#96612f', '#a35425', '#5f5784'),
        win: D ? 0xffd66b : 0xc27803, bio: D ? 0x7ff0e0 : 0x1a8f9a, tower: D ? mix(e.ink.text3, hex('#ffd9b0'), .25 * dusk) : e.ink.text3,
        // the sun goes down on the left, behind the palms; the moon takes the same road
        sun: [lerp(84, 42, p), 15.4 - Math.sin(clamp(p) * Math.PI) * 9.5],
      };
    }
    P = palette(env);
    const spineY = (d, t, s) => { const u = d / 100; return -(1.7 * u * u) + Math.sin(t * 1.25 - d * .052) * (.28 + 1.25 * u * u) * (s < 1 ? .8 : 1); };

    function body(l) { return FILL[clamp(Math.round(2 + l * 6.4), 2, 8) | 0]; }
    // a tapered limb: discs along a curve, each lit like a ball, nearest one wins. Used for the tail, the flukes and the fin.
    const zb = new Float32Array(COLS * ROWS);
    function limb(g, x0, y0, x1, y1, x2, y2, x3, y3, r0, r1, r2, tone, a, s) {
      const N = Math.ceil(26 * Math.max(.5, s));
      for (let k = 0; k <= N; k++) {
        const t = k / N, m = 1 - t, A = m * m * m, B = 3 * m * m * t, C = 3 * m * t * t, D = t * t * t;
        const cx = A * x0 + B * x1 + C * x2 + D * x3, cy = A * y0 + B * y1 + C * y2 + D * y3, r = t < .5 ? lerp(r0, r1, t * 2) : lerp(r1, r2, t * 2 - 1), rx = r / .625;
        for (let y = Math.ceil(cy - r); y <= cy + r; y++) for (let x = Math.ceil(cx - rx); x <= cx + rx; x++) {
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
          const nx = (x - cx) / rx, ny = (y - cy) / r, q = nx * nx + ny * ny; if (q > 1) continue;
          const nz = Math.sqrt(1 - q), z = nz * r + .01, i = y * COLS + x; if (zb[i] >= z) continue; zb[i] = z;
          const l = clamp(.22 + nz * .5 - ny * .5 * Math.min(1, r) + nx * sx * .3);
          g.put(x, y, body(l), l > .62 ? mix(P.back, P.rim, (l - .62) * 2.4) : mix(P.deep, P.back, l * 1.6), a * tone);
        }
      }
    }
    // one whale, nose at (X, Y), s = its size. The big one also reports its outline (lo, hi) for the drifting lines and the town.
    function whale(g, e, X, Y, s, a, big) {
      const t = big ? e.t : e.t * 1.5 + 2, roll = big && happy < 2.4 ? Math.sin(happy / 2.4 * Math.PI) : 0; zb.fill(0);
      const yb = Y + spineY(90, t, s) * s, bx = X - 90 * s, beat = Math.sin(t * 1.25 - 5.3), lag = Math.sin(t * 1.25 - 6.2);
      // the stalk curls up, the flukes open to both sides: the part that says "whale"
      const fx = X - 109 * s, fy = yb + (-6.6 + beat * 1.3) * s;
      limb(g, bx, yb, X - 102 * s, yb + .5 * s, X - 109 * s, yb + (-1.6 + beat * .5) * s, fx, fy, 1.2 * s, 1.15 * s, .85 * s, 1, a, s);
      limb(g, fx + 1 * s, fy + .3 * s, fx - 6 * s, fy - 1.7 * s, fx - 11 * s, fy + (-1.2 + lag * .6) * s, fx - 16 * s, fy + (-3.6 + lag * 1.5) * s, 1.05 * s, 1.35 * s, .35 * s, 1, a, s);
      limb(g, fx - 1 * s, fy + .3 * s, fx + 6 * s, fy - 1.7 * s, fx + 11 * s, fy + (-1.5 + lag * .5) * s, fx + 15 * s, fy + (-4 + lag * 1.3) * s, 1.05 * s, 1.3 * s, .35 * s, .92, a, s);
      const x0 = Math.ceil(X - LEN * s), x1 = Math.floor(X);
      for (let x = Math.max(0, x0); x <= Math.min(COLS - 1, x1); x++) {
        const d = (X - x) / s, c = Y + spineY(d, t, s) * s, up = at(TOP, d) * s, dn = at(BOT, d) * s * (big ? 1 + .035 * Math.sin(t * .7) : 1), y0 = c - up, y1 = c + dn;
        if (big) { lo[x] = y0; hi[x] = y1; }
        const front = clamp(1 - d / 9), mouth = big && upset < 6 ? .12 + .4 * smooth(3, 17, d) : .52 - .2 * smooth(3, 12, d) - .17 * smooth(12, 19, d), edge = d < 19 ? mouth : lerp(.15, .3, smooth(19, 33, d)) + .55 * smooth(44, 74, d);
        for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
          const cov = Math.min(y + .5 - y0, y1 - y + .5); if (cov < .12) continue; // how much of this cell the body fills
          const v = clamp((y - c) / (y < c ? up : dn), -1, 1), nz = Math.sqrt(1 - v * v), vb = edge - roll * .55, k = Math.round((y - c) / s), dd = Math.floor(d);
          if (v > vb && d > .8) { // the pale belly, grooves run along it as rows of = and -
            const lit = clamp(1.05 - Math.max(0, v - .3) * .75 + front * .1), gr = d < 56 && (k & 1) && big;
            g.put(x, y, cov < .5 ? '-' : gr ? '-' : v > .82 ? '=' : '=', mix(gr ? P.groove : P.belly, P.deep, (1 - lit) * .8 + smooth(44, 78, d) * .45), a);
          } else {
            const l = clamp(.14 + nz * .42 - v * .58 + front * sx * .35 + (noise(d * .22, k * .8, 3) - .5) * .22), hot = clamp((l - .52) * 1.9);
            g.put(x, y, cov < .42 ? (y < c ? '.' : '-') : cov < .75 && y < c ? '=' : body(l), l > .52 ? mix(P.back, P.rim, hot) : mix(P.deep, P.back, l * 1.7), a);
            if (!big) continue;
            const h = hash(dd, k, 11);
            if (h > .984 && cov > .8 && v > -.8) g.put(x, y, 'o', mix(P.back, P.rim, .5), a); // old barnacle marks
            if (P.night > .3 && h < .1 && cov > .8) { const tw = .5 + .5 * Math.sin(t * 1.1 - d * .12 + h * 60); if (tw > .4) g.put(x, y, tw > .75 ? '*' : '+', mix(P.back, P.bio, tw), a * P.night + .3); }
          }
          if (d > 1.2 && d < 18.8 && Math.abs((v - mouth) * (v > 0 ? dn : up)) < .5 * s + .02) { if (big) g.put(x, y, ' '); else g.put(x, y, '-', P.deep, a); } // the smile
        }
      }
      // the eye: a dark socket, a light that follows the pointer, a lid now and then
      const ed = 23, ex = Math.round(X - ed * s), ey = Math.round(Y + spineY(ed, t, s) * s - .7 * s), white = e.dark ? 0xffffff : 0x0b1530;
      if (big) {
        const shut = blink > 0, glad = happy < 2.6;
        for (let q = -1; q <= 1; q++) for (let k = q ? -1 : -2; k <= (q ? 1 : 2); k++) g.put(ex + k, ey + q, ' ');
        if (glad) { g.text(ex - 1, ey - 1, '.-.', white); g.put(ex - 2, ey, '/', white); g.put(ex + 2, ey, '\\', white); }
        else {
          g.text(ex - 1, ey - 1, shut ? '   ' : '.-.', P.rim); g.text(ex - 1, ey + 1, "'-'", P.rim); g.put(ex - 2, ey, '(', P.rim); g.put(ex + 2, ey, ')', P.rim);
          if (shut) g.text(ex - 1, ey, '---', P.rim); else g.put(ex + Math.round(look), ey, '@', white);
        }
        if (upset < 6) { g.text(ex - 1, ey - 1, '-._', white); g.put(ex + 2, ey - 1, '_', white); }
      } else g.put(ex, ey, blink > 0 ? '-' : '@', white, a);
      // the near fin paddles
      const fd = 33 * s, px = X - fd, py = Y + spineY(33, t, s) * s + 2.6 * s, sw = Math.sin(t * .9) * .5 + (roll ? Math.sin(happy * 9) * .8 : 0); zb.fill(0);
      limb(g, px, py, px - 4 * s, py + 2.6 * s, px - 10 * s, py + (4.4 + sw) * s, px - 17 * s, py + (4.4 + sw * 2.2) * s, 1.1 * s, 1.25 * s, .4 * s, 1, a, s);
    }

    // the weeks: a tower for a week with sessions, something small and green for one without
    function town(g, e) {
      for (let i = 0; i < 26; i++) {
        const x = WX + i * 3 + Math.round(inX), y = Math.floor(back[i] + .35), v = e.weeks[i].v, hot = e.hot === i, now = i === e.now, grow = e.still ? 1 : smooth(.9 + i * .03, 1.6 + i * .03, e.t);
        if (!v) {
          const kind = LOTS[(i * 5 + 1) % LOTS.length], gc = hot ? e.ink.text : P.green, wc = hot ? e.ink.text : P.wood, sway = noise(e.t * .5 - i * .3, 4) > .55;
          if (grow < .5) continue;
          if (kind === 'palm') { g.put(x, y, sway ? '/' : '|', wc); g.put(x, y - 1, '|', wc); g.text(x - 1, y - 2, sway ? '~Y,' : ',Y,', gc); }
          else if (kind === 'hut') { g.text(x, y, '[]', wc); g.text(x, y - 1, '/\\', hot ? e.ink.text : mix(P.wood, P.rim, .4)); if (P.night > .4) g.put(x + 1, y, ':', P.win); }
          else if (kind === 'lamp') { g.put(x, y, '|', e.ink.text4); g.put(x, y - 1, P.night > .4 || P.dusk > .4 ? '*' : 'o', P.night > .4 || P.dusk > .4 ? P.win : e.ink.text4); g.put(x + 1, y, ',', gc); }
          else { g.put(x, y, sway ? ',' : '"', gc); g.put(x + 1, y, sway ? '"' : ',', gc); }
          continue;
        }
        const h = Math.max(1, Math.round(v * 9)), n = Math.max(1, Math.round(h * grow)), base = hot || now ? e.ink.text : mix(P.tower, e.ink.text2, i & 1 ? .35 : 0);
        for (let k = 0; k < n; k++) for (let q = 0; q < 2; q++) {
          const roof = k === n - 1, lit = !roof && hash(i, k * 2 + q, Math.floor(e.t / 9 + hash(i, k) * 9)) < .16 + .4 * Math.max(P.night, P.dusk * .6);
          g.put(x + q, y - k, roof ? '=' : lit ? ':' : '#', lit ? P.win : hot ? e.ink.text : roof ? mix(base, P.rim, .35) : base);
        }
        if (now && grow > .9) { const f = Math.sin(e.t * 4) > 0; g.put(x, y - n, '|', e.ink.text); g.text(x + 1, y - n, f ? '>~' : '~>', P.dusk > .4 ? 0xff7a6b : e.dark ? 0xffd66b : 0xc9501a); }
      }
    }
    // sun or moon: the '=' bands of the picture before this one
    function sky(g, e) {
      const [cx, cy] = P.sun, R = 5.4, S = e.dark ? ['#fff3c4', '#ffd66b', '#f9b23c', '#f58a2e', '#ee6a3a', '#e0485a'] : ['#c27803', '#c96a0a', '#cf5a14', '#d4491f', '#d63a2e', '#c92a4a'];
      for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(ROWS, cy + R); y++) for (let x = Math.floor(cx - 9); x <= cx + 9; x++) {
        const dx = (x - cx) * .625, dy = y - cy, q = Math.hypot(dx, dy); if (q > (P.day ? R : 4)) continue;
        if (P.day) { const o = Math.round((dy + R) / (2 * R) * 9); if (o === 5 || o === 7) continue; g.put(x, y, '=', hex(S[clamp(Math.round((o / 9 * .45 + P.dusk * .55) * 6), 0, 5)]), .92); }
        else if (Math.hypot(dx - 1.5, dy + .7) > 3.3) g.put(x, y, q > 3.2 ? '+' : '#', e.dark ? 0xc9d3ff : 0x5b6390, .9);
      }
      if (P.night > .2) for (const s of stars) { const tw = .5 + .5 * Math.sin(e.t * (.5 + s.k) + s.p); g.put(s.x, s.y, s.k > .85 ? '+' : s.k > .5 ? '*' : '.', e.dark ? 0xc9d3ff : 0x7a83b8, P.night * (.2 + .6 * tw) * fade(s.x, s.y)); }
    }
    const fade = (x, y) => smooth(0, 22, x) * smooth(COLS, COLS - 14, x) * smooth(-1, 3, y) * smooth(ROWS, ROWS - 3, y);
    // drifting lines: far ones slow and faint, near ones fast; they bend round the body like water
    function drift(g, e) {
      for (const s of streaks) {
        const x0 = ((s.x - e.t * [2.6, 5, 8.5][s.z]) % 170 + 170) % 170 - 15, n = s.n + s.z * 2;
        for (let k = 0; k < n; k++) {
          const x = Math.round(x0 + k); if (x < 0 || x >= COLS) continue;
          const xa = Math.min(x, NOSE - 1), ahead = clamp(1 - (x - NOSE) / 9), c = (lo[xa] + hi[xa]) / 2, half = x > NOSE - 2 ? 3.4 * ahead * ahead : (hi[xa] - lo[xa]) / 2; let y = s.y + Math.sin(e.t * .4 + s.x + k * .2) * .5;
          if (half > .4) { const q = y - c, w = half + 3; if (Math.abs(q) < w) y = c + (q < 0 ? -1 : 1) * (half + .9 + Math.abs(q) / w * 2.1); }
          g.put(x, y, s.z === 0 ? '.' : s.z === 1 ? '-' : k === 0 || k === n - 1 ? '-' : '~', P.line, (.45 + s.z * .22) * fade(x, y) * Math.sin((k + .7) / (n + .4) * Math.PI));
        }
      }
    }
    const wake = (n, k = 1) => { spout = Math.max(spout, n); breath = 9; happy = k ? 0 : happy; };

    return {
      top: (i, e) => [WX + i * 3 + 1 + inX, back[i] + .35 - (e.weeks[i].v ? Math.max(1, Math.round(e.weeks[i].v * 9)) : 2)],
      week: (c, r) => { const i = Math.floor((c - WX + .5) / 3); return i >= 0 && i < 26 && r <= back[i] + 1.5 && r > 1 ? i : null; },
      event(type, e) {
        P = palette(e);
        if (type === 'done') { wake(1.7); for (let i = 0; i < 26; i++) drop(30 + rnd() * 95, -rnd() * 14, -1.5 - rnd() * 2, 3.4 + rnd() * 2.4, 5.5, 2); }
        if (type === 'error') { upset = 0; happy = 9; spout = 0; }
      },
      click(c, r, e) { const x = Math.round(c); if (x > 2 && r > 8) { upset = 99; wake(1.3); } },
      step(e) {
        const { t, dt } = e; if (P.key !== e.look) { P = palette(e); P.key = e.look; }
        inX = e.still ? 0 : -58 * Math.pow(1 - clamp(t / 1.9), 3); happy += dt; upset += dt; blink -= dt; nextBlink -= dt; breath -= dt; spout -= dt;
        if (nextBlink < 0) { blink = .16; nextBlink = 2.6 + rnd() * 4.5; }
        sx = (P.sun[0] - 76) / 40; bob = Math.sin(t * .55) * .55 + (happy < 2.4 ? -2.2 * Math.sin(happy / 2.4 * Math.PI * 2) * (1 - happy / 2.4) * 1.3 : 0) + (upset < 6 ? .5 * smooth(0, .6, upset) : 0);
        nose = NOSE + inX + Math.sin(t * .31) * .8 + (upset < .9 ? (Math.floor(upset * 16) & 1 ? .9 : -.9) : 0);
        const wx = e.pointer.on ? clamp((e.pointer.c - (nose - 23)) / 14, -1, 1) : noise(t * .22, 9) > .62 ? 1 : noise(t * .22, 17) > .66 ? -1 : 0; look += (wx - look) * .2;
        for (let i = 0; i < 26; i++) { const d = nose - (WX + i * 3 + .5 + inX); back[i] = BASE + bob + spineY(d, t, 1) - at(TOP, d); }
        // breathing: a small puff now and then; a big one for good news
        const bx = nose - 9, by = BASE + bob - at(TOP, 9) - .6;
        if (breath < 0) { breath = 9 + rnd() * 4; for (let i = 0; i < 9; i++) drop(bx + rnd(), by, (rnd() - .55) * 3, -3 - rnd() * 4.5, .8 + rnd() * .5, 1); }
        if (spout > 0) for (spoutCarry += 62 * dt; spoutCarry > 1; spoutCarry--) { const side = rnd() < .5 ? -1 : 1; drop(bx + rnd() * 1.4 - .4, by, side * (1.2 + rnd() * 6.5) - 1, -14.5 - rnd() * 5, 2, 0); }
        for (const p of drops) { if (!p.on) continue; p.age += dt; if (p.kind === 0) p.vy += 17 * dt; else if (p.kind === 1) { p.vy *= .94; p.vx -= 1.5 * dt; } p.x += p.vx * dt; p.y += p.vy * dt; if (p.age > p.life || p.y > ROWS || (p.kind !== 1 && p.vy > 0 && p.x > 0 && p.x < COLS && p.y > lo[p.x | 0] && lo[p.x | 0] > 0)) p.on = false; }
        // the fish: one per running session, a new one swims in from behind, a finished one darts off ahead
        e.running.forEach((r) => { if (!fish.find((f) => f.id === r.id && !f.go)) { const used = fish.filter((f) => !f.go).map((f) => f.slot), slot = HOMES.findIndex((_, k) => !used.includes(k)); if (slot >= 0) fish.push({ ...r, slot, x: -14 - slot * 5, y: HOMES[slot][1], go: false, p: slot * 1.7 }); } });
        for (const f of fish) {
          if (!e.running.some((r) => r.id === f.id)) f.go = true;
          const [hx, hy] = HOMES[f.slot];
          if (f.go) { f.x += (18 + f.x * .1) * dt; f.y += (Math.max(f.y, 26.4) - f.y) * .08; }
          else { f.x += (hx + Math.sin(t * .37 + f.p) * 5.5 - f.x) * .045; f.y += (hy + Math.sin(t * .61 + f.p * 2) * .9 - f.y) * .08; }
        }
        for (let i = fish.length - 1; i >= 0; i--) if (fish[i].go && fish[i].x > COLS + 4) fish.splice(i, 1);
        boat += ((e.waiting ? 1 : 0) - boat) * .06;
      },
      draw(g, e) {
        lo.fill(0); hi.fill(0); const Y = BASE + bob, t = e.t;
        // the outline first, so the lines know where to bend
        for (let x = Math.max(0, Math.ceil(nose - LEN)); x <= Math.min(COLS - 1, nose); x++) { const d = nose - x, c = Y + spineY(d, t, 1); lo[x] = c - at(TOP, d); hi[x] = c + at(BOT, d); }
        drift(g, e); sky(g, e);
        // the surprise: a calf passes behind, about every half minute
        const cy = (t + 10) % 34; if (cy < 15 && t > 20) { const q = cy / 15; whale(g, e, -4 + q * 185, 21.6 + Math.sin(t * .9) * .8 - 1.5 * q, .27, .95, false); }
        whale(g, e, nose, Y, 1, 1, true); town(g, e);
        for (const f of fish) {
          const x = Math.round(f.x), y = Math.round(f.y), w = Math.sin(t * 7 + f.p) > 0, c = e.dark ? lift(f.color) : mix(f.color, 0x101828, .36), nm = f.name;
          for (let k = -nm.length - 2; k < 7; k++) if (x + k >= 0 && x + k < COLS && y >= 0 && y < ROWS) g.put(x + k, y, ' '); // room to read
          g.text(x, y, w ? '><((o>' : '>-((o>', c); g.put(x + 4, y, 'o', e.ink.text); g.text(x - nm.length - 1, y, nm, e.ink.text4);
          const b = (t * .8 + f.p) % 3; if (b < 1.2) g.put(x + 7 + (b > .7), y - 1 - b * 1.6, b > .6 ? 'o' : '.', c, 1 - b / 1.3);
        }
        if (boat > .05) {
          const tap = Math.max(0, Math.sin(t * 1.7)) ** 6, x = Math.round(NOSE + 5 + (1 - boat) * 12 - tap * 2), y = Math.round(Y + 1.4 + Math.sin(t * 1.1) * .4), c = e.ink.text, w = e.dark ? 0xe9bb45 : 0x9a6700;
          g.text(x, y, '\\___/', c); g.text(x + 1, y - 1, '/|\\', c); g.put(x + 2, y - 2, '|', e.ink.text3); g.put(x + 2, y - 3, '!', w); if (e.waiting > 1) g.text(x + 4, y - 3, String(e.waiting), w);
        }
        const water = e.dark ? mix(0x9fd8ff, P.rim, .12) : mix(0x2f80c4, P.rim, .25);
        for (const p of drops) { if (!p.on) continue; const k = p.age / p.life; if (p.kind === 2) g.put(p.x, p.y, Math.sin(p.age * 6 + p.x) > .2 ? '*' : '+', P.win, clamp(1.3 - k) * smooth(-1, 2, p.y)); else g.put(p.x, p.y, p.kind === 1 ? (k < .4 ? 'o' : '.') : p.vy < -7 ? '|' : p.vy < -1 ? (p.vx < 0 ? '\\' : '/') : p.vy < 5 ? 'o' : '.', water, p.kind === 1 ? .9 - k * .8 : 1 - k * .5); }
        if (upset < 6) { const c = e.dark ? 0xff7a6b : 0xb3261e, x = Math.round(nose - 1), y = Math.round(Y - 8 - Math.sin(t * 1.3) * .4), a = smooth(6, 5, upset) * smooth(.1, .4, upset); g.text(x, y - 1, '.---.', c, a); g.text(x, y, '( ! )', c, a); g.text(x, y + 1, "'-,-'", c, a); g.put(x, y + 2, 'o', c, a); }
      },
    };
  }

  // ---- the driver: the clock, the page's colours, the loop
  const STEP = 1 / 20, FACE = '500 8px "Geist Mono"';
  return (cv) => {
    let s = 7; const root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const e = { t: 0, dt: STEP, rnd: () => (s = (s * 16807) % 2147483647) / 2147483647, pointer: { c: -99, r: -99, on: false }, hot: null, now: 25, weeks: Array.from({ length: 26 }, () => ({ v: 0 })), running: [], waiting: 0, still, hour: 12, dark: true, ink: {}, look: '' };
    let grid = null, whale = null, busy = false, last = 0, was = '', ready = false;
    // any CSS colour as a number: a pixel is painted with it, over the page colour when it is see-through
    const px = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const read = (name, under) => {
      cv.style.color = `var(${name})`; const c = getComputedStyle(cv).color; cv.style.color = '';
      for (const f of [under, c]) if (f) { px.fillStyle = f; px.fillRect(0, 0, 1, 1); }
      const [r, g, b] = px.getImageData(0, 0, 1, 1).data; return [r << 16 | g << 8 | b, c];
    };
    // the hour in steps of ten minutes, the theme and the screen's pixel ratio: looked at before every picture, acted on when changed
    function look() {
      const d = new Date(), hour = d.getHours() + Math.floor(d.getMinutes() / 10) / 6, skin = `${root.dataset.theme}|${root.dataset.palette}`;
      if (!grid || grid.dpr !== devicePixelRatio) grid = new Grid(cv, COLS, ROWS, 5, 8, devicePixelRatio || 1);
      if (e.skin !== skin) {
        const [bg, css] = read('--bg'); e.skin = skin; e.bg = bg; e.dark = root.dataset.theme === 'dark';
        e.ink = Object.fromEntries([['text', '--text'], ['text2', '--text-2'], ['text3', '--text-3'], ['text4', '--text-4'], ['off', '--text-off']].map(([k, v]) => [k, read(v, css)[0]]));
      }
      grid.bg = e.bg; e.hour = hour; e.look = `${hour}|${skin}`; whale ||= make(e);
    }
    const tick = () => { e.t += STEP; whale.step(e); }, draw = () => { grid.clear(); whale.draw(grid, e); grid.flush(); };
    const freeze = () => { look(); for (let i = 0; i < 120; i++) tick(); draw(); }; // reduced motion: six seconds later, at once
    function run(now) {
      busy = false; if (!cv.checkVisibility()) return; // on the shelf or in a low window: set() starts it again
      look(); const lag = Math.floor((now - last) / 1000 / STEP);
      if (lag > 0) { const k = Math.min(6, lag); last = k < lag ? now : last + k * STEP * 1000; for (let i = 0; i < k; i++) tick(); draw(); } else if (lag < 0) last = now;
      wake();
    }
    function wake() { if (busy || !ready) return; busy = true; setTimeout(() => requestAnimationFrame(run), document.hasFocus() ? 30 : 110); } // a hidden page gets no frames, so it waits by itself
    document.fonts.load(FACE).catch(() => {}).then(() => { ready = true; last = performance.now(); if (still) freeze(); else wake(); });
    addEventListener('resize', () => { if (!still) wake(); });
    if (still) new MutationObserver(() => { if (ready) freeze(); }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
    const cell = (ev) => { const b = cv.getBoundingClientRect(); return [(ev.clientX - b.left) / b.width * COLS, (ev.clientY - b.top) / b.height * ROWS]; };
    cv.addEventListener('pointermove', (ev) => { const [c, r] = cell(ev); Object.assign(e.pointer, { c, r, on: true }); });
    cv.addEventListener('pointerleave', () => Object.assign(e.pointer, { c: -99, r: -99, on: false }));
    cv.addEventListener('click', (ev) => { if (whale && !still) whale.click(...cell(ev), e); });
    return {
      // weeks: 26 token counts, oldest first. running: [{ id, name, color }], a fish each. waiting: how many reviews wait.
      set(d) {
        const { weeks, running, waiting } = d, key = JSON.stringify(d) + (still ? `${new Date().getHours()}|${root.dataset.theme}|${root.dataset.palette}` : '');
        if (key === was) { if (!still) wake(); return; } was = key;
        const max = Math.max(...weeks, 0) || 1; e.weeks = weeks.map((v) => ({ v: v / max })); e.waiting = waiting;
        e.running = running.map((r) => ({ id: r.id, name: r.name, color: /^#[0-9a-f]{6}$/i.test(r.color || '') ? hex(r.color) : 0x9a9aa6 }));
        if (!still) wake(); else if (ready) freeze();
      },
      event(type) { if (whale && !still) whale.event(type, e); }, // 'done' or 'error'
      hot(i) { if (e.hot === i) return; e.hot = i; if (still && whale) draw(); },
      weekAt: (ev) => (whale ? whale.week(...cell(ev).map(Math.floor)) : null),
      spot(i) { const b = cv.getBoundingClientRect(), [c, r] = whale.top(i, e); return { x: b.left + c / COLS * b.width, y: b.top + r / ROWS * b.height }; }, // the top of a week, on the screen
    };
  };
})();
