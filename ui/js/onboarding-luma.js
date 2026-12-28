// ---- first-run setup, the living part: Luma, the opening, the links, the tutorial films, the finale ------------------
// One canvas behind the whole of #ob. Luma is the ASCII ball of the chat (lumaBall in ui/js/chat.js: same ramp, same light, same
// two eyes) drawn large, one particle per character: it gathers out of the dark, follows the pointer with its light and its
// eyes, flies to wherever the page puts a [data-perch], and closes its eyes while a key is typed.
//   perch      an element with data-perch="full" (the ball fills it) or "peek" (it looks over the element under it)
//   .ob-tile   a provider; data-state on | wait | off | err draws the line of characters between it and Luma
//   film       a small sketch of what happens on the user's screen, one scene per tutorial step (OB_FILMS)
// Everything here is decoration: the canvas and the stage are hidden from screen readers, and the steps on the left say it all.
// prefers-reduced-motion: no loop at all, each change draws one still frame.
const OL_COLS = 34, OL_ROWS = 20, OL_TONES = 16, OL_RAMP = ' .:-=+*#%@';
const OL_INK = [[143, 115, 255], [198, 156, 255], [255, 155, 214]]; // --lf-ink of the dark theme: the stage is dark in every palette
const OL_EYE = '#f7f4ff', OL_STAR = OL_TONES, OL_RED = OL_TONES + 1;
let OL = null; // everything the canvas knows, only while setup shows

const olMix = (a, b, t) => a + (b - a) * t;
const olClamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const olOut = (t) => 1 - (1 - olClamp(t)) ** 3;
function olInk(t) {
  const i = t < .5 ? 0 : 1, f = t < .5 ? t * 2 : t * 2 - 1;
  return `rgb(${[0, 1, 2].map((k) => Math.round(olMix(OL_INK[i][k], OL_INK[i + 1][k], f))).join(',')})`;
}

function olOpen(host) {
  olClose();
  const cv = document.createElement('canvas');
  cv.className = 'ob-sky';
  cv.setAttribute('aria-hidden', 'true');
  host.prepend(cv);
  const parts = [];
  for (let y = 0; y < OL_ROWS; y++) for (let x = 0; x < OL_COLS; x++) {
    const u = ((x + .5) / OL_COLS) * 2 - 1, v = ((y + .5) / OL_ROWS) * 2 - 1, d = u * u + v * v;
    if (d > 1) continue;
    parts.push({
      u, v, z: Math.sqrt(1 - d), tone: Math.round(olClamp((u + v + 2) / 4) * (OL_TONES - 1)),
      ox: 0, oy: 0, vx: 0, vy: 0, lag: .15 + Math.random() * .5,
      a: Math.random() * Math.PI * 2, far: .35 + Math.random() * .75, wait: Math.random() * .55, dur: 1.1 + Math.random() * .5, // the opening
    });
  }
  OL = {
    host, cv, cx: cv.getContext('2d'), parts, stars: [], sparks: [], w: 0, h: 0, dpr: 1, atlas: null, aw: 0, ah: 0,
    c: { x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0 }, to: null, seen: 0, links: [], light: { x: -.5, y: -.55 }, look: { x: 0, y: 0 }, ptr: { x: 0, y: 0, at: -1e9 },
    mood: '', happy: 0, hot: 0, born: -1e7, blink: 0, last: 0, measured: 0, raf: 0, types: [], film: null, still: reduced(), was: null,
  };
  const o = OL;
  o.move = (ev) => { const b = host.getBoundingClientRect(); o.ptr = { x: ev.clientX - b.left, y: ev.clientY - b.top, at: performance.now() }; };
  host.addEventListener('pointermove', o.move, { passive: true });
  o.resize = new ResizeObserver(() => { olSize(); olKick(); });
  o.resize.observe(host);
  olSize();
  document.fonts?.load('600 16px "Geist Mono"').then(() => { if (OL === o) { olAtlas(); olKick(); } }, () => {});
  if (!o.still) o.raf = requestAnimationFrame(olTick);
}
function olClose() {
  if (!OL) return;
  cancelAnimationFrame(OL.raf);
  OL.resize.disconnect();
  OL.host.removeEventListener('pointermove', OL.move);
  OL.cv.remove();
  OL = null;
}
function olSize() {
  const o = OL, b = o.host.getBoundingClientRect();
  o.w = b.width; o.h = b.height; o.dpr = Math.min(2, devicePixelRatio || 1);
  o.cv.width = Math.round(o.w * o.dpr); o.cv.height = Math.round(o.h * o.dpr);
  olAtlas();
  o.stars = Array.from({ length: Math.min(170, Math.round((o.w * o.h) / 7500)) }, () => ({
    x: Math.random(), y: Math.random(), g: Math.random() < .72 ? 1 : Math.random() < .6 ? 5 : 6, s: 9 + Math.random() * 6, a: .1 + Math.random() * .4, p: Math.random() * 6.3, v: .4 + Math.random() * 1.4, d: 2 + Math.random() * 9,
  }));
}
// every character in every colour, drawn once: a frame only copies
function olAtlas() {
  const o = OL, ah = Math.round(22 * o.dpr), aw = Math.round(ah * .72), at = document.createElement('canvas');
  at.width = aw * OL_RAMP.length; at.height = ah * (OL_TONES + 2);
  const x = at.getContext('2d');
  x.font = `600 ${Math.round(ah * .92)}px "Geist Mono", Consolas, monospace`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let t = 0; t < OL_TONES + 2; t++) {
    x.fillStyle = t === OL_STAR ? '#c9c4e4' : t === OL_RED ? '#ff8577' : olInk(t / (OL_TONES - 1));
    for (let g = 1; g < OL_RAMP.length; g++) x.fillText(OL_RAMP[g], (g + .5) * aw, (t + .54) * ah);
  }
  Object.assign(o, { atlas: at, aw, ah });
}
function olPut(g, tone, x, y, h, a) {
  const o = OL;
  if (a < .02) return;
  o.cx.globalAlpha = Math.min(1, a);
  const w = (h * o.aw) / o.ah;
  o.cx.drawImage(o.atlas, g * o.aw, tone * o.ah, o.aw, o.ah, x - w / 2, y - h / 2, w, h);
}

// Where the page wants Luma, and the providers' tiles. Read a few times a second, never per character.
function olMeasure() {
  const o = OL, b = o.host.getBoundingClientRect();
  const perch = $$('[data-perch]', o.host).findLast((e) => e.getClientRects().length);
  const first = !o.to;
  if (perch) {
    const r = perch.getBoundingClientRect(), x = r.left - b.left + r.width / 2, peek = perch.dataset.perch === 'peek';
    const R = peek ? r.height / 1.36 : Math.min(r.width, r.height) / 2;
    o.to = { x, y: peek ? r.bottom - b.top - R * .36 : r.top - b.top + r.height / 2, r: R };
    o.show = true;
  } else { // a narrow window: the strip has its own small face
    const face = $('.ob-strip .luma-face', o.host)?.getBoundingClientRect();
    if (face?.width) o.to = { x: face.left - b.left + face.width / 2, y: face.top - b.top + face.height / 2, r: face.width / 2 };
    o.show = false;
  }
  if (!o.to) return;
  if (first || o.still) Object.assign(o.c, o.to, { vx: 0, vy: 0, vr: 0 });
  o.links = $$('.ob-tile', o.host).filter((e) => e.getClientRects().length).map((e) => {
    const r = e.getBoundingClientRect(), left = r.left - b.left + r.width / 2 < o.to.x;
    return { x: (left ? r.right : r.left) - b.left + (left ? 8 : -8), y: r.top - b.top + r.height / 2, left, state: e.dataset.state };
  });
}

function olStill() { if (OL) { olMeasure(); olFilmTick(0); olDraw(performance.now(), 0); } }
function olKick(ms = 0) { // something changed: a still page draws it, a moving one runs at full speed for a while
  if (!OL) return;
  if (!OL.still) { OL.hot = Math.max(OL.hot, performance.now() + ms); return; }
  cancelAnimationFrame(OL.raf);
  OL.raf = requestAnimationFrame(olStill);
}
function olTick(now) {
  const o = OL;
  if (!o) return;
  o.raf = requestAnimationFrame(olTick);
  if (now > o.hot && now - o.last < 31) return; // 30 frames a second while nothing flies
  const dt = Math.min(.04, (now - (o.last || now)) / 1000);
  o.last = now;
  if (now - o.measured > 160 || !o.to) { o.measured = now; olMeasure(); }
  if (!o.to) return;
  olTypes(now); olFilmTick(now);
  // the ball flies on a spring; its characters trail behind it
  const c = o.c, x0 = c.x, y0 = c.y;
  for (const [k, v] of [['x', 'vx'], ['y', 'vy'], ['r', 'vr']]) { c[v] += ((o.to[k] - c[k]) * 58 - c[v] * 11.5) * dt; c[k] += c[v] * dt; }
  const dx = c.x - x0, dy = c.y - y0;
  if (Math.abs(c.vx) + Math.abs(c.vy) + Math.abs(c.vr) > 12) o.hot = Math.max(o.hot, now + 120);
  const near = now - o.ptr.at < 1500;
  for (const p of o.parts) {
    p.ox -= dx * p.lag; p.oy -= dy * p.lag;
    if (near) { // the pointer pushes the characters apart
      const px = c.x + p.u * c.r + p.ox - o.ptr.x, py = c.y + p.v * c.r + p.oy - o.ptr.y, reach = c.r * .42, d = Math.hypot(px, py);
      if (d < reach && d > .1) { const f = (1 - d / reach) * 2600 * dt; p.vx += (px / d) * f; p.vy += (py / d) * f; }
    }
    p.vx += (-95 * p.ox - 12 * p.vx) * dt; p.vy += (-95 * p.oy - 12 * p.vy) * dt;
    p.ox += p.vx * dt; p.oy += p.vy * dt;
  }
  for (const s of o.sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= 1 - 1.8 * dt; s.vy *= 1 - 1.8 * dt; s.life -= dt; }
  o.sparks = o.sparks.filter((s) => s.life > 0);
  olDraw(now, dt);
}

function olDraw(now, dt) {
  const o = OL, { cx, c } = o, t = now / 1000, still = o.still;
  if (!o.to) return;
  cx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
  cx.clearRect(0, 0, o.w, o.h);
  const live = now - o.ptr.at < 3500, px = live ? (o.ptr.x - o.w / 2) / o.w : 0, py = live ? (o.ptr.y - o.h / 2) / o.h : 0;
  const age = still ? 99 : (now - o.born) / 1000;
  for (const s of o.stars) olPut(s.g, OL_STAR, s.x * o.w - px * s.d, s.y * o.h - py * s.d, s.s, s.a * (still ? .8 : .55 + .45 * Math.sin(t * s.v + s.p)) * olClamp(age / .8));

  // the light: where the pointer is, else once round in 12 seconds (1.6 while it waits), as the small face does
  const wait = o.mood === 'wait', turn = t * (Math.PI * 2) / (wait ? 1.6 : 12);
  let lx = still ? -.55 : Math.cos(turn) * .8, ly = still ? -.6 : Math.sin(turn) * .8;
  if (live && !wait) { lx = olClamp((o.ptr.x - c.x) / (c.r * 2.4), -.92, .92); ly = olClamp((o.ptr.y - c.y) / (c.r * 2.4), -.92, .92); }
  const ease = still ? 1 : 1 - Math.exp(-dt * 7);
  o.light.x = olMix(o.light.x, lx, ease); o.light.y = olMix(o.light.y, ly, ease);
  const n = Math.hypot(o.light.x, o.light.y, .62);

  o.seen = still ? Number(o.show) : olClamp(o.seen + (o.show ? 4 : -5) * dt);
  for (const l of o.links) olLink(l, t, age);

  // the eyes look at the pointer, at the field that has the focus, or about
  let ex = 0, ey = 0;
  if (live) { const d = Math.hypot(o.ptr.x - c.x, o.ptr.y - c.y) || 1, k = Math.min(1, d / (c.r * 1.6)); ex = ((o.ptr.x - c.x) / d) * k; ey = ((o.ptr.y - c.y) / d) * k; }
  else if (!still) { ex = Math.round(Math.sin(t * .55) * 1.4) * .7; ey = Math.sin(t * .31) * .25; }
  o.look.x = olMix(o.look.x, ex, still ? 1 : 1 - Math.exp(-dt * 9)); o.look.y = olMix(o.look.y, ey, still ? 1 : 1 - Math.exp(-dt * 9));
  const awake = olClamp((age - 1.75) / .18), shy = document.activeElement?.id === 'ob-key', happy = now < o.happy;
  if (!still && now > o.blink + 260) o.blink = now + 2400 + Math.random() * 4200;
  const lid = !still && now > o.blink ? Math.abs((now - o.blink) / 130 - 1) : 1;
  const sx = o.look.x * .13, sy = -.12 + o.look.y * .1;

  const ch = (2 * c.r) / OL_ROWS, size = ch * 1.12;
  if (o.seen > 0) for (const p of o.parts) {
    let x = c.x + p.u * c.r + p.ox, y = c.y + p.v * c.r + p.oy, a = 1;
    const at = age - p.wait;
    if (at < p.dur) { // the opening: a slow disc of characters winds itself up into the ball
      const e = olOut(at / p.dur), ang = p.a + (1 - e) * 2.9 + age * .1, far = p.far * Math.max(o.w, o.h) * .62;
      x = olMix(c.x + Math.cos(ang) * far, x, e); y = olMix(c.y + Math.sin(ang) * far * .5, y, e);
      a = olClamp(age * 1.6) * olMix(.45, 1, e);
    } else if (awake > .5 && !shy && !happy && (Math.abs(p.u + .33 - sx) < .135 || Math.abs(p.u - .33 - sx) < .135) && Math.abs(p.v - sy) < .34 * lid) continue; // room for the eyes
    let b = .28 + .72 * Math.max(0, (p.u * o.light.x + p.v * o.light.y + p.z * .62) / n);
    if (wait && !still) b = olClamp(b + .2 * Math.sin(p.v * 9 + p.u * 4 - t * 7), .12, 1); // thinking: waves run over it
    const g = Math.max(1, Math.min(9, Math.round(b * 9)));
    olPut(g, p.tone, x, y, size, a * (.45 + .55 * b) * o.seen);
  }
  for (const s of o.sparks) olPut(s.g, s.tone, s.x, s.y, s.s, olClamp(s.life * 1.6) * o.seen);
  if (awake > 0 && o.seen > 0) olEyes(c, sx, sy, awake * lid, shy ? 'shy' : happy ? 'happy' : '', o.seen);
  cx.globalAlpha = 1;
}
function olEyes(c, sx, sy, open, how, a) {
  const { cx } = OL, r = c.r;
  cx.save();
  cx.globalAlpha = a; cx.fillStyle = cx.strokeStyle = OL_EYE; cx.shadowColor = 'rgba(247,244,255,.7)'; cx.shadowBlur = r * .14 * OL.dpr;
  for (const u of [-.33, .33]) {
    const x = c.x + (u + sx) * r, y = c.y + sy * r;
    cx.beginPath();
    if (how) { // two arcs: down when it does not look, up when it is glad
      const up = how === 'happy';
      cx.lineWidth = r * .085; cx.lineCap = 'round';
      cx.arc(x, y + (up ? r * .1 : -r * .06), r * .15, up ? Math.PI * 1.08 : Math.PI * .08, up ? Math.PI * 1.92 : Math.PI * .92);
      cx.stroke();
    } else {
      const w = r * .2, h = Math.max(r * .05, r * .6 * open);
      cx.roundRect(x - w / 2, y - h / 2, w, h, r * .06);
      cx.fill();
    }
  }
  cx.restore();
}
// The line of characters between Luma and a provider: broken, searching or flowing.
function olLink(l, t, age) {
  const o = OL, c = o.c, side = l.left ? -1 : 1, x0 = c.x + side * (c.r + 10), len = Math.abs(l.x - x0);
  if (len < 24 || (l.left ? l.x > x0 : l.x < x0) || Math.abs(c.vx) + Math.abs(c.vr) > 90) return;
  const n = Math.round(len / 10), still = o.still, seen = o.seen * olClamp((age - 2) / .4);
  const run = still ? .5 : (t * .8) % 1, scan = still ? .5 : (1 - Math.cos(t * 3.4)) / 2;
  for (let i = 0; i < n; i++) {
    const f = (i + .5) / n, x = x0 + side * f * len;
    let y = olMix(c.y + (l.y - c.y) * .2, l.y, f), g = 1, a = .5, tone = Math.round((l.left ? 1 - f : f) * (OL_TONES - 1));
    if (l.state === 'on') {
      const wave = Math.sin(f * 11 + (still ? 0 : t * 6));
      y += wave * 3.2; g = Math.round(5 + wave * 2.4); a = .95;
    } else if (l.state === 'wait') {
      const k = Math.max(0, 1 - Math.abs(f - scan) * 5);
      g = Math.max(1, Math.round(k * 7)); a = .5 + k * .5;
    } else {
      if (f > .4 && f < .6) { if (l.state !== 'err') continue; tone = OL_RED; g = 6; a = .8; } else {
        const k = Math.max(0, 1 - Math.abs(f - run * .5) * 9) * (f < .4 ? 1 - run : 0); // it reaches out and does not arrive
        g = Math.max(1, Math.round(k * 6)); a = .5 + k * .5;
      }
    }
    olPut(g, tone, x, y, 13, a * seen);
  }
}
// good news: the ball bursts open, sparks fly, and it pulls itself together again
function olBurst(power = 1) {
  if (!OL) return;
  const o = OL, now = performance.now();
  o.happy = now + 2600;
  if (o.still) { olKick(); setTimeout(olKick, 2700); return; }
  olKick(2600);
  for (const p of o.parts) { const f = (240 + Math.random() * 520) * power; p.vx += (p.u + (Math.random() - .5) * .5) * f * 2; p.vy += (p.v + (Math.random() - .5) * .5) * f * 2; }
  for (let i = 0; i < 70 * power; i++) {
    const a = Math.random() * 6.3, v = 160 + Math.random() * 460;
    o.sparks.push({ x: o.c.x + Math.cos(a) * o.c.r, y: o.c.y + Math.sin(a) * o.c.r, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 5 + Math.floor(Math.random() * 4), tone: Math.floor(Math.random() * OL_TONES), s: 9 + Math.random() * 9, life: .5 + Math.random() * .7 });
  }
}

// ---- words that write themselves: the letters come out of the same characters as the ball
function olSay(el, text, { wait = 0, speed = 26 } = {}) {
  if (!el || el._said === text) return;
  el._said = text;
  if (!OL || OL.still) { el.textContent = text; return; }
  OL.types = OL.types.filter((x) => x.el !== el);
  OL.types.push({ el, text, at: performance.now() + wait, speed });
  el.textContent = '';
}
function olTypes(now) {
  if (!OL.types.length) return;
  OL.types = OL.types.filter((x) => {
    const n = Math.floor((now - x.at) / x.speed);
    if (n < 0) return true;
    if (n >= x.text.length + 2) { x.el.textContent = x.text; return false; }
    const tail = x.text.slice(Math.max(0, n - 2), n).replace(/\S/g, () => OL_RAMP[3 + Math.floor(Math.random() * 6)]);
    x.el.textContent = x.text.slice(0, Math.max(0, n - 2)) + tail;
    return true;
  });
}

// ---- what Luma says on the stage, from what the steps know
function obLumaLine() {
  const d = OB.d, w = OB.w, step = obStep().id, name = d.name.trim().split(/\s+/)[0] || '';
  if (OB.offline) return 'I lost the connection. Try again in a moment.';
  if (step === 'welcome') return name ? `Nice to ${d.rerun ? 'see you again' : 'meet you'}, ${name}.` : 'What should I call you?';
  if (step === 'claude') {
    if (document.activeElement?.id === 'ob-key') return 'Eyes closed. I am not looking.';
    if (w.claudeBusy === 'key' || S.claude?.verifying) return 'Asking Anthropic about your key...';
    if (obClaudeOn()) return 'Claude is with us.';
    if (w.watching === 'claude') return 'I am listening. Sign in, and I will notice.';
    if (w.claudeBusy) return 'Looking around on this computer...';
    if (w.keyError || w.claudeError || S.claude?.error) return 'That did not work. We can try again.';
    return obHowKey(w) ? 'Three steps to a key. I show you each one.' : 'Four small steps. I show you each one.';
  }
  if (step === 'gemini') {
    if (obGeminiOn()) return obClaudeOn() ? 'Two of them. Now we are quick.' : 'Antigravity is with us.';
    if (obGeminiWaiting()) return 'Google is asking you something. I wait here.';
    if (w.watching === 'gemini') return 'I am listening. Once it is installed, I will notice.';
    if (w.geminiError || S.gemini?.error) return 'That did not work. We can try again.';
    return obClaudeOn() ? 'A second one is nice to have. Not a must.' : 'Install it once, connect it once. Done.';
  }
  if (w.saving) return 'Writing it all down...';
  const ready = (d.rerun || (d.cwd && d.preset)) && !w.gone && (obClaudeOn() || obGeminiOn());
  return ready ? `Ready when you are${name ? `, ${name}` : ''}.` : !d.cwd && !d.rerun ? 'Where do we work? Pick a folder.' : 'And who comes along? Pick a team.';
}
const obProvState = (id) => {
  const w = OB.w, c = S.claude || {}, g = S.gemini || {};
  if (id === 'claude') return obClaudeOn() ? 'on' : w.claudeBusy || c.verifying || w.watching === 'claude' || !c.checked ? 'wait' : w.keyError || w.claudeError || c.error ? 'err' : 'off';
  return obGeminiOn() ? 'on' : obGeminiWaiting() || w.geminiBusy || w.watching === 'gemini' || !g.checked ? 'wait' : w.geminiError || g.error ? 'err' : 'off';
};
// The stage was painted: Luma's mood follows, and a provider that has just come on is good news.
function obLumaSync() {
  if (!OL || !OB.d) return;
  const step = obStep().id, w = OB.w, now = { claude: obClaudeOn(), gemini: obGeminiOn(), preset: OB.d.preset || '', cwd: OB.d.cwd || '' };
  const busy = step === 'claude' ? obProvState('claude') : step === 'gemini' ? obProvState('gemini') : '';
  OL.mood = w.saving || busy === 'wait' ? 'wait' : '';
  if (OL.was) {
    if ((step === 'claude' && now.claude && !OL.was.claude) || (step === 'gemini' && now.gemini && !OL.was.gemini)) olBurst(1);
    else if (step === 'project' && ((now.preset && now.preset !== OL.was.preset) || (now.cwd && now.cwd !== OL.was.cwd))) olBurst(.3);
  }
  OL.was = now;
  olSay($('.ob-line', OL.host), obLumaLine());
  olKick(500);
}

// ---- the opening: Luma alone on a dark stage, before step 1
function obIntroHtml() {
  return `<section class="ob-intro" aria-labelledby="ob-hi" hidden>
      <div class="ob-hero" data-perch="full"></div>
      <h2 id="ob-hi" tabindex="-1" aria-label="Hi. I am Luma."></h2>
      <p>I run a crew of AI agents on your computer.<br>They do the work, you approve every result.</p>
      <button type="button" class="btn ob-start">Get started</button>
    </section>`;
}
function obIntroOpen(host) {
  const root = document.documentElement, intro = $('.ob-intro', host);
  root.classList.add('ob-dark');
  host.classList.add('intro');
  intro.hidden = false;
  $('.ob-col', host).inert = true;
  try { window.lumaShell?.setTheme('dark', rgbHex(cssRgb('var(--stage)')), '#e6e7e8'); } catch {} // Windows' own buttons sit on the same dark
  OL.born = performance.now();
  olKick(4500);
  olSay($('#ob-hi', host), OB.d.rerun ? 'Hi again. Still Luma.' : 'Hi. I am Luma.', { wait: 2000, speed: 55 });
  if (OB.d.rerun) $('#ob-hi', host).setAttribute('aria-label', 'Hi again. Still Luma.');
  $('.ob-start', host).onclick = obIntroDone;
  // the heading has the focus, so it is read out; Enter anywhere starts
  $('#ob-hi', host).focus({ preventScroll: true });
  intro.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.repeat) { ev.preventDefault(); obIntroDone(); } };
}
function obIntroDone() {
  const host = $('#ob');
  if (!host.classList.contains('intro')) return;
  OB.d.met = true; obSave();
  if (OL && performance.now() - OL.born < 2200) OL.born = performance.now() - 2200; // pressed early: it is whole at once
  document.documentElement.classList.remove('ob-dark');
  host.classList.remove('intro'); host.classList.add('enter');
  setTimeout(() => host.classList.remove('enter'), 900);
  $('.ob-intro', host).remove();
  $('.ob-col', host).inert = false;
  tellShell(currentTheme());
  obRender();
  if (OL) { olMeasure(); olKick(1600); }
}

// ---- the finale: everything is saved, the crew comes to Luma, then the deck opens
function obFinale(then) {
  const host = $('#ob'), team = S.teams.find((t) => t.id === S.settings?.lastTeamId);
  const crew = (team ? teamSeats(team).map(({ n }) => n) : S.nakama).slice(0, 8), name = OB.d.name.trim().split(/\s+/)[0] || '';
  const box = document.createElement('section');
  box.className = 'ob-finale';
  box.setAttribute('role', 'status');
  box.innerHTML = `<div class="ob-hero" data-perch="full">${crew.map((n, i) => `<span class="ob-mate" style="--i:${i};--at:${Math.round(crew.length > 1 ? (220 / (crew.length - 1)) * i - 200 : -90)}deg">${avatar(n.name, n.color, 'lg', n.icon)}</span>`).join('')}</div>
    <h2>${esc(`Your crew is ready${name ? `, ${name}` : ''}.`)}</h2><p>Opening Luma</p>`;
  host.append(box);
  host.classList.add('finale');
  $('.ob-col', host).inert = true;
  let gone = false;
  const go = () => { if (gone) return; gone = true; removeEventListener('keydown', go); then(); };
  addEventListener('keydown', go);
  box.onclick = go;
  olMeasure(); olKick(4000);
  if (OL && !OL.still) setTimeout(() => olBurst(.8), 650);
  setTimeout(go, OL?.still ? 900 : 2600);
}

// ---- the films: what the user is about to see on their own screen, sketched. A scene is plain HTML whose parts carry a time:
//   data-at="900"               shows from then on (.in)
//   data-type data-at data-cps  its text is typed; cps 0: pasted at once
//   data-path="0,60,80;900,50,40;1500,50,40,x"  the pointer: at ms, x% and y%; x = it clicks there
// A frame is a pure function of the scene's time, so a still page can show any scene at its end.
const fmWin = (title, body, cls = '') => `<div class="fm-win ${cls}"><div class="fm-bar"><span>${title}</span><i></i><i></i><i></i></div><div class="fm-in">${body}</div></div>`;
const fmType = (text, at, cps = 0) => `<span data-type="${esc(text)}" data-at="${at}" data-cps="${cps}"></span>`;
const fmAt = (at, html, cls = '') => `<div class="fm-a ${cls}" data-at="${at}">${html}</div>`;
const fmMouse = (path) => `<svg class="fm-mouse" data-path="${path}" viewBox="0 0 16 20" aria-hidden="true"><path d="M1 1v15l4-3.6 2.6 6 2.7-1.2-2.6-5.8H13z"/></svg>`;
const fmKeys = (at, ...keys) => `<div class="fm-keys fm-a" data-at="${at}">${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</div>`;
const fmWeb = (address, body) => fmWin(`<span class="fm-url">${ico('lock')}${address}</span>`, body, 'web');
const fmPrompt = (rest) => `<div><span class="fm-dim">PS C:\\&gt;</span> ${rest}</div>`;
const fmOpenShell = `<div class="fm-start">
    ${fmAt(1500, `<span class="fm-app">${ico('terminal')}</span><span><b>Windows PowerShell</b><small>App</small></span>`, 'fm-hit')}
    <div class="fm-search">${ico('search')}${fmType('powershell', 700, 14)}<i class="fm-caret"></i></div>
  </div>${fmKeys(0, 'Windows key')}${fmKeys(2200, 'Enter')}`;
const obShort = (cmd) => (cmd.length > 44 ? cmd.replace(/'.*[\\/](claude(?:\.exe)?)'/, "'...\\$1'") : cmd);
const OB_FILMS = {
  claude: () => [
    { step: 1, ms: 3600, html: fmOpenShell },
    { step: 2, ms: 3800, html: fmWin('Windows PowerShell', `${fmPrompt(fmType(obShort(obLoginCmd()), 800))}${fmAt(2000, 'Opening browser to sign in...')}`, 'term') + fmKeys(500, 'Ctrl', 'V') + fmKeys(1500, 'Enter') },
    { step: 3, ms: 3800, html: fmWeb('claude.ai', `<div class="fm-card"><b>Sign in with your Claude account</b><i class="fm-l"></i><i class="fm-l s"></i><span class="fm-btn">Authorize</span></div>${fmAt(2300, `${ico('check')}You can close this tab`, 'fm-ok')}`) + fmMouse('0,82,88;1300,50,66;1700,50,66,x') },
    { step: 4, ms: 3800, html: fmWin('Windows PowerShell', `${fmPrompt(`<span class="fm-dim">${esc(obShort(obLoginCmd()))}</span>`)}<div>Opening browser to sign in...</div>${fmAt(500, 'Login successful.', 'fm-good')}`, 'term') + fmAt(1500, `<span class="fm-face">${lumaFace(26, 'talk')}</span><span>Claude is connected</span><em>${ico('check')}</em>`, 'fm-toast') },
  ],
  key: () => [
    { step: 1, ms: 3400, html: fmWeb('platform.claude.com/settings/keys', `<div class="fm-page"><b>API keys</b><span class="fm-btn at-r">Create key</span><i class="fm-l"></i><i class="fm-l"></i><i class="fm-l s"></i></div>`) + fmMouse('0,30,90;1400,84,33;1900,84,33,x') },
    { step: 2, ms: 3600, html: fmWeb('platform.claude.com/settings/keys', `<div class="fm-card"><b>Your new key</b><span class="fm-field">sk-ant-••••••••••••</span><span class="fm-btn">Copy key</span></div>${fmAt(1900, `${ico('check')}Copied`, 'fm-ok')}`) + fmMouse('0,84,33;1100,50,74;1600,50,74,x') },
    { step: 3, ms: 3800, html: fmWin('Luma', `<div class="fm-card"><b>Paste it here</b><span class="fm-field on">${fmType('••••••••••••••••••••', 700)}<i class="fm-caret"></i></span><span class="fm-btn">Connect Claude</span></div>${fmAt(2300, `${ico('check')}Claude is connected`, 'fm-ok')}`) + fmKeys(400, 'Ctrl', 'V') + fmMouse('0,50,90;900,50,90;1500,50,74;1800,50,74,x') },
  ],
  gemini: () => [
    { step: 1, ms: 3400, html: fmOpenShell },
    { step: 1, ms: 4200, html: fmWin('Windows PowerShell', `${fmPrompt(fmType(OB_AGY_INSTALL, 700))}${fmAt(1700, `<span class="fm-load">${fmType('####################', 1700, 16)}</span>`)}${fmAt(3100, 'Installed.', 'fm-good')}`, 'term') + fmKeys(400, 'Ctrl', 'V') + fmKeys(1300, 'Enter') },
    { step: 2, ms: 3200, html: fmWin('Luma', `<div class="fm-card l"><b>Google may suspend your Antigravity access</b><i class="fm-l"></i><i class="fm-l"></i><span class="fm-tick"><i class="fm-a" data-at="1700">${ico('check')}</i>I understand</span></div>`) + fmMouse('0,80,90;1200,24,69;1600,24,69,x') },
    { step: 3, ms: 3800, html: fmWeb('accounts.google.com', `<div class="fm-card"><b>Choose an account</b><span class="fm-acc"><i>Y</i><span>You<small>you@example.com</small></span></span></div>${fmAt(2200, `${ico('check')}Signed in`, 'fm-ok')}`) + fmMouse('0,80,88;1200,50,60;1700,50,60,x') },
    { step: 3, ms: 3400, html: fmWin('Luma', `<div class="fm-card"><b>Google account</b>${fmAt(500, 'Your Gemini models are here', 'fm-row')}${fmAt(900, 'Your crew can use them', 'fm-row')}</div>${fmAt(1500, `${ico('check')}Antigravity is connected`, 'fm-ok')}`) },
  ],
};
// from: the first step still to do. hold: stay on this step (0: play on).
function obFilm(box, id, { from = 1, hold = 0 } = {}) {
  const f = OL?.film, key = `${id}|${from}`;
  if (f?.key === key && f.box === box) { f.hold = hold; return; }
  const scenes = OB_FILMS[id]().filter((s) => s.step >= from);
  box.innerHTML = `<div class="ob-film"><div class="fm-view"></div><div class="fm-dots">${scenes.map(() => '<i><b></b></i>').join('')}</div></div>`;
  if (OL) { OL.film = { key, box, scenes, hold, over: 0, at: -1, t0: 0 }; olFilmGo(hold ? Math.max(0, scenes.findIndex((s) => s.step === hold)) : 0); }
}
function olFilmGo(i) {
  const f = OL.film;
  f.at = i; f.t0 = performance.now();
  $('.fm-view', f.box).innerHTML = `<div class="fm-scene">${f.scenes[i].html}</div>`;
  $$('.fm-dots i', f.box).forEach((e, k) => { e.className = k < i ? 'done' : k === i ? 'now' : ''; });
  obFilmMark();
  if (OL.still) olFilmTick(0);
}
// the step the film shows is lit in the list on the left; pointing at a step plays that one
function obFilmMark() {
  const f = OL?.film, step = f?.box.isConnected && f.scenes[f.at]?.step;
  for (const li of $$('#ob .ob-steps > li')) li.classList.toggle('show', !!step && Number(li.dataset.scene) === step);
}
function obFilmWire(body) {
  for (const li of $$('.ob-steps > li', body)) {
    const step = Number(li.dataset.scene);
    const over = () => { const f = OL?.film; if (!f || f.over === step) return; f.over = step; const i = f.scenes.findIndex((s) => s.step === step); if (i >= 0 && f.scenes[f.at].step !== step) olFilmGo(i); };
    li.onpointerenter = over;
    li.addEventListener('focusin', over);
    li.onpointerleave = () => { if (OL?.film) OL.film.over = 0; };
    li.addEventListener('focusout', () => { if (OL?.film) OL.film.over = 0; });
  }
  obFilmMark();
}
function olFilmTick(now) {
  const f = OL.film;
  if (!f) return;
  if (!f.box.isConnected || !f.box.firstElementChild?.classList.contains('ob-film')) { OL.film = null; return; }
  const scene = f.scenes[f.at], t = OL.still ? 1e9 : now - f.t0, box = f.box;
  for (const e of $$('[data-at]', box)) {
    const at = t - Number(e.dataset.at);
    if (e.dataset.type === undefined) { e.classList.toggle('in', at >= 0); continue; }
    const cps = Number(e.dataset.cps), n = at < 0 ? 0 : cps ? Math.floor((at / 1000) * cps) + 1 : 1e9, text = e.dataset.type.slice(0, n);
    if (e.textContent !== text) e.textContent = text;
  }
  for (const e of $$('.fm-mouse', box)) {
    const ps = (e._path ||= e.dataset.path.split(';').map((p) => p.split(','))), i = Math.max(0, ps.findLastIndex((p) => t >= Number(p[0]))), a = ps[i], b = ps[i + 1] || a;
    const k = b === a ? 1 : olClamp((t - a[0]) / (b[0] - a[0])), s = k * k * (3 - 2 * k), click = ps.find((p) => p[3])?.[0], since = t - click;
    e.style.left = `${olMix(+a[1], +b[1], s)}%`; e.style.top = `${olMix(+a[2], +b[2], s)}%`;
    e.classList.toggle('press', since >= 0 && since < 180);
    box.firstElementChild.classList.toggle('clicked', since >= 0);
  }
  const bar = $('.fm-dots .now b', box);
  if (bar) bar.style.transform = `scaleX(${olClamp(t / scene.ms)})`;
  if (OL.still || t < scene.ms + 500) return;
  const want = f.over || f.hold, same = f.scenes.map((s, i) => [s, i]).filter(([s]) => !want || s.step === want).map(([, i]) => i);
  olFilmGo(same.length ? same[(same.indexOf(f.at) + 1) % same.length] : (f.at + 1) % f.scenes.length);
}
