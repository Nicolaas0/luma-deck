/* What Settings is made of and other views use too: the MCP servers with their logos (they also mark a step in a session's
   transcript), the notification sounds, the logo and the accent. The page itself is ui/js/settings-view.js.
   Loaded before the ui/js/ files; it uses their helpers (S, $, esc, ico, api, toast, PREF …) only when called. */

// ---- MCP servers, for the transcript ------------------------------------------------------------------
// The server behind a tool name ("mcp__figcraft__create_node" -> FigCraft), with its name and logo.
function mcpFor(tool) {
  if (!tool || !tool.startsWith('mcp__') || tool.startsWith('mcp__console__')) return null;
  const s = (S.mcp?.servers || []).find((x) => tool.startsWith(x.prefix));
  if (s) return { name: s.label || s.title || s.name, logo: s.logoUrl, tool: tool.slice(s.prefix.length).replace(/_/g, ' ') };
  // a server the deck has not read yet: its name from the tool name
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  return m ? { name: m[1].replace(/^claude_ai_/, '').replace(/_/g, ' '), logo: null, tool: m[2].replace(/_/g, ' ') } : null;
}
const mcpLogo = (m, cls = '') => (m?.logo ? `<img class="mcp-logo ${cls}" src="${esc(m.logo)}" alt="" loading="lazy">` : `<span class="mcp-logo none ${cls}">${esc((m?.name || '?').slice(0, 1).toUpperCase())}</span>`);

// ---- notification sounds ------------------------------------------------------------------------------
// Synthesised in the page (no files). Each is a list of notes: [start s, Hz, length s, volume, decay, glide, partials].
const BELL = [[1, 1], [2.76, 0.18], [5.4, 0.05]], SOFT = [[1, 1], [2, 0.25], [3, 0.08]], WOOD = [[1, 1], [4, 0.2]], SINE = [[1, 1]];
const SOUNDS = {
  drop:   { name: 'Water drop', note: 'One short, soft drop', notes: [[0, 880, 0.5, 1, 11, 0.55, [[1, 1], [2, 0.12]]]] },
  dew:    { name: 'Dew', note: 'Two soft bell notes, rising', notes: [[0, 659.25, 0.9, 0.8, 5, 0, SOFT], [0.13, 987.77, 0.95, 0.7, 5, 0, SOFT]] },
  glass:  { name: 'Glass chime', note: 'Three bright notes, quick', notes: [[0, 1046.5, 1, 0.6, 7, 0, BELL], [0.09, 1318.5, 1, 0.6, 7, 0, BELL], [0.18, 1568, 1, 0.6, 7, 0, BELL]] },
  marimba: { name: 'Marimba', note: 'Two warm wooden taps', notes: [[0, 392, 0.5, 0.9, 12, 0, WOOD], [0.16, 587.33, 0.6, 0.9, 12, 0, WOOD]] },
  pop:    { name: 'Pop', note: 'A quick bubble, like a chat message', notes: [[0, 300, 0.18, 1, 28, 1.8, SINE], [0.07, 520, 0.2, 0.55, 24, 1.2, SINE]] },
  knock:  { name: 'Knock knock', note: 'Two taps, like someone at the door', notes: [[0, 196, 0.22, 1, 22, 0.25, [[1, 1], [2.3, 0.35]]], [0.17, 196, 0.22, 0.8, 22, 0.25, [[1, 1], [2.3, 0.35]]]] },
  ding:   { name: 'Ding dong', note: 'A low and a high note, like a doorbell', notes: [[0, 784, 0.9, 0.8, 4.5, 0, BELL], [0.28, 587.33, 1.2, 0.8, 3.8, 0, BELL]] },
  chirp:  { name: 'Chirp', note: 'A small bird, up then up again', notes: [[0, 1400, 0.12, 0.7, 16, -0.35, SINE], [0.11, 1900, 0.14, 0.7, 16, -0.3, SINE], [0.24, 2400, 0.2, 0.6, 12, -0.25, SINE]] },
  rise:   { name: 'Little fanfare', note: 'Three notes climbing, then a held top', notes: [[0, 523.25, 0.4, 0.6, 8, 0, SOFT], [0.1, 659.25, 0.4, 0.6, 8, 0, SOFT], [0.2, 783.99, 0.4, 0.6, 8, 0, SOFT], [0.32, 1046.5, 1, 0.75, 4.5, 0, BELL]] },
  // the playful ones: voices (see playVoice), not bell notes
  meow:   { name: 'Kitten', note: 'A small "mew", up then down', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 640], [0.12, 900], [0.3, 880], [0.52, 620]], filter: ['bandpass', 4, [[0, 500], [0.13, 950], [0.34, 760], [0.52, 450]]], vib: [6, 30], amp: [[0, 0], [0.06, 1], [0.34, 0.9], [0.52, 0]] },
    { at: 0, wave: 'sawtooth', pitch: [[0, 640], [0.12, 900], [0.3, 880], [0.52, 620]], filter: ['bandpass', 7, [[0, 1300], [0.13, 2300], [0.3, 1600], [0.52, 900]]], vib: [6, 30], amp: [[0, 0], [0.06, 0.6], [0.3, 0.4], [0.52, 0]] }] },
  // more cats: each is a sawtooth "throat" through two bandpass "mouth" shapes; trem rolls an r (the trill cats greet with)
  trill:  { name: 'Cat hello', note: 'A rolling "mrrp?", the way cats say hi', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 430], [0.1, 520], [0.24, 720], [0.32, 780]], filter: ['bandpass', 4, [[0, 600], [0.2, 1100], [0.32, 1300]]], trem: [27, 0.85], amp: [[0, 0], [0.03, 2.4], [0.25, 2.2], [0.33, 0]] },
    { at: 0, wave: 'sawtooth', pitch: [[0, 430], [0.1, 520], [0.24, 720], [0.32, 780]], filter: ['bandpass', 6, [[0, 1500], [0.32, 2600]]], trem: [27, 0.85], amp: [[0, 0], [0.03, 1.2], [0.25, 1], [0.33, 0]] }] },
  nyah:   { name: 'Nyah!', note: 'A quick, bright "nyah!"', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 720], [0.05, 1000], [0.14, 1150], [0.22, 950]], filter: ['bandpass', 3, [[0, 450], [0.06, 1300], [0.16, 1200], [0.22, 700]]], vib: [8, 20], amp: [[0, 0], [0.02, 0.6], [0.06, 1], [0.17, 0.85], [0.23, 0]] },
    { at: 0, wave: 'sawtooth', pitch: [[0, 720], [0.05, 1000], [0.14, 1150], [0.22, 950]], filter: ['bandpass', 6, [[0, 1800], [0.06, 2800], [0.22, 2000]]], vib: [8, 20], amp: [[0, 0], [0.06, 0.5], [0.17, 0.4], [0.23, 0]] }] },
  mewmew: { name: 'Mew mew', note: 'Two tiny kitten mews, quick and high', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 950], [0.06, 1250], [0.18, 1050]], filter: ['bandpass', 4, [[0, 800], [0.07, 1600], [0.18, 1000]]], vib: [7, 25], amp: [[0, 0], [0.03, 1], [0.12, 0.8], [0.19, 0]] },
    { at: 0, wave: 'sawtooth', pitch: [[0, 950], [0.06, 1250], [0.18, 1050]], filter: ['bandpass', 7, [[0, 2000], [0.07, 3000], [0.18, 2200]]], vib: [7, 25], amp: [[0, 0], [0.03, 0.45], [0.12, 0.35], [0.19, 0]] },
    { at: 0.23, wave: 'sawtooth', pitch: [[0, 1050], [0.07, 1400], [0.2, 1200]], filter: ['bandpass', 4, [[0, 900], [0.08, 1800], [0.2, 1100]]], vib: [7, 25], amp: [[0, 0], [0.03, 1], [0.13, 0.8], [0.21, 0]] },
    { at: 0.23, wave: 'sawtooth', pitch: [[0, 1050], [0.07, 1400], [0.2, 1200]], filter: ['bandpass', 7, [[0, 2200], [0.08, 3200], [0.2, 2400]]], vib: [7, 25], amp: [[0, 0], [0.03, 0.45], [0.13, 0.35], [0.21, 0]] }] },
  purr:   { name: 'Purr and mew', note: 'A short purr, then a happy mew', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 110], [0.36, 104]], filter: ['lowpass', 1, [[0, 550]]], trem: [25, 1], amp: [[0, 0], [0.05, 0.6], [0.3, 0.6], [0.38, 0]] },
    { at: 0.36, wave: 'sawtooth', pitch: [[0, 620], [0.1, 880], [0.24, 860], [0.34, 700]], filter: ['bandpass', 4, [[0, 600], [0.1, 1100], [0.34, 750]]], vib: [6, 25], amp: [[0, 0], [0.04, 1], [0.24, 0.85], [0.35, 0]] },
    { at: 0.36, wave: 'sawtooth', pitch: [[0, 620], [0.1, 880], [0.24, 860], [0.34, 700]], filter: ['bandpass', 7, [[0, 1400], [0.1, 2400], [0.34, 1500]]], vib: [6, 25], amp: [[0, 0], [0.04, 0.5], [0.24, 0.35], [0.35, 0]] }] },
  mrow:   { name: 'Curious cat', note: 'A "mrrow?" that ends like a question', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 470], [0.13, 540]], filter: ['bandpass', 4, [[0, 500], [0.13, 900]]], trem: [24, 0.8], amp: [[0, 0], [0.03, 1.6], [0.12, 1.4], [0.15, 0]] },
    { at: 0.12, wave: 'sawtooth', pitch: [[0, 540], [0.14, 520], [0.26, 600], [0.38, 860]], filter: ['bandpass', 4, [[0, 900], [0.14, 800], [0.38, 1400]]], vib: [6, 20], amp: [[0, 0], [0.03, 1.7], [0.3, 1.5], [0.4, 0]] },
    { at: 0.12, wave: 'sawtooth', pitch: [[0, 540], [0.14, 520], [0.26, 600], [0.38, 860]], filter: ['bandpass', 7, [[0, 1700], [0.14, 1500], [0.38, 2700]]], vib: [6, 20], amp: [[0, 0], [0.03, 0.8], [0.3, 0.6], [0.4, 0]] }] },
  monster: { name: 'Little monster', note: 'A small friendly growl that ends in a question', voices: [
    { at: 0, wave: 'sawtooth', pitch: [[0, 150], [0.25, 118], [0.46, 200]], filter: ['lowpass', 7, [[0, 260], [0.16, 1100], [0.46, 650]]], trem: [30, 0.9], amp: [[0, 0], [0.04, 1], [0.36, 0.9], [0.46, 0]] },
    { at: 0.44, wave: 'sine', pitch: [[0, 520], [0.13, 940]], amp: [[0, 0], [0.01, 0.45], [0.09, 0.35], [0.14, 0]] }] },
  squeak: { name: 'Squeaky toy', note: 'Two squeaks, like a rubber toy', voices: [
    { at: 0, wave: 'square', pitch: [[0, 1250], [0.05, 1850], [0.12, 1650]], filter: ['bandpass', 2, [[0, 2000]]], vib: [26, 45], amp: [[0, 0], [0.01, 0.5], [0.1, 0.4], [0.13, 0]] },
    { at: 0.17, wave: 'square', pitch: [[0, 1400], [0.06, 2100], [0.17, 1800]], filter: ['bandpass', 2, [[0, 2200]]], vib: [26, 45], amp: [[0, 0], [0.01, 0.5], [0.14, 0.4], [0.18, 0]] }] },
  boing:  { name: 'Boing', note: 'A spring that wobbles and settles', voices: [
    { at: 0, wave: 'triangle', pitch: [[0, 140], [0.07, 430], [0.6, 390]], vib: [13, [[0, 0], [0.06, 320], [0.6, 30]]], amp: [[0, 0], [0.01, 0.7], [0.2, 0.5], [0.6, 0]] },
    { at: 0, wave: 'sine', pitch: [[0, 280], [0.07, 860], [0.6, 780]], vib: [13, [[0, 0], [0.06, 320], [0.6, 30]]], amp: [[0, 0], [0.01, 0.25], [0.2, 0.14], [0.5, 0]] }] },
  robot:  { name: 'Little robot', note: 'A happy beep-boop-beep', voices: [
    { at: 0, wave: 'square', pitch: [[0, 880], [0.06, 1320]], filter: ['lowpass', 3, [[0, 2600]]], amp: [[0, 0], [0.005, 0.33], [0.06, 0.33], [0.075, 0]] },
    { at: 0.1, wave: 'square', pitch: [[0, 620], [0.07, 560]], filter: ['lowpass', 3, [[0, 2000]]], amp: [[0, 0], [0.005, 0.33], [0.07, 0.33], [0.085, 0]] },
    { at: 0.21, wave: 'square', pitch: [[0, 1050], [0.16, 1760]], filter: ['lowpass', 3, [[0, 3000]]], vib: [18, 40], amp: [[0, 0], [0.005, 0.3], [0.15, 0.28], [0.19, 0]] }] },
};
const SOUND_DEFAULT = 'drop';
let _actx = null;
function playSound(id) {
  const def = SOUNDS[id];
  if (!def) return; // 'off' or unknown
  try {
    _actx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (_actx.state === 'suspended') _actx.resume();
    const t0 = _actx.currentTime + 0.02, master = _actx.createGain();
    master.gain.value = 0.22; master.connect(_actx.destination);
    for (const v of def.voices || []) playVoice(_actx, master, t0 + v.at, v);
    for (const [at, hz, len, vol, decay, glide, parts] of def.notes || []) {
      for (const [mult, amp] of parts) {
        const o = _actx.createOscillator(), g = _actx.createGain(), s = t0 + at;
        o.type = 'sine';
        o.frequency.setValueAtTime(hz * mult * (1 + glide), s);
        if (glide) o.frequency.exponentialRampToValueAtTime(hz * mult, s + 0.06);
        g.gain.setValueAtTime(0.0001, s);
        g.gain.linearRampToValueAtTime(vol * amp, s + 0.004);
        g.gain.setTargetAtTime(0.0001, s + 0.004, 1 / decay);
        o.connect(g); g.connect(master);
        o.start(s); o.stop(s + len + 0.1);
      }
    }
  } catch {}
}
// A voice: one oscillator shaped over time, for the playful sounds. pitch, amp and the filter frequency are [s, value] points
// joined by straight ramps; filter = [type, Q, points]. vib = [Hz, cents or [s, cents] points] wobbles the pitch,
// trem = [Hz, depth 0-1] wobbles the volume (a growl).
function playVoice(ctx, out, s, v) {
  const path = (p, pts) => { p.setValueAtTime(pts[0][1], s + pts[0][0]); for (const [t, x] of pts.slice(1)) p.linearRampToValueAtTime(x, s + t); };
  const end = s + v.amp[v.amp.length - 1][0] + 0.05;
  const lfo = (hz, depth, param) => {
    const l = ctx.createOscillator(), d = ctx.createGain();
    l.frequency.value = hz;
    if (Array.isArray(depth)) path(d.gain, depth); else d.gain.value = depth;
    l.connect(d); d.connect(param); l.start(s); l.stop(end);
  };
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = v.wave || 'sine';
  path(o.frequency, v.pitch);
  if (v.vib) lfo(v.vib[0], v.vib[1], o.detune);
  let node = o;
  if (v.filter) { const f = ctx.createBiquadFilter(); f.type = v.filter[0]; f.Q.value = v.filter[1]; path(f.frequency, v.filter[2]); o.connect(f); node = f; }
  path(g.gain, v.amp);
  node.connect(g); node = g;
  if (v.trem) { const t = ctx.createGain(); t.gain.value = 1 - v.trem[1] / 2; lfo(v.trem[0], v.trem[1] / 2, t.gain); g.connect(t); node = t; }
  node.connect(out);
  o.start(s); o.stop(end);
}
const soundChoice = () => (PREF.sound === 'off' ? 'off' : SOUNDS[PREF.sound] ? PREF.sound : SOUND_DEFAULT);

// ---- logo and accent colour (Settings > Look) ---------------------------------------------------------
// S.settings.logo: one of LOGOS (missing = 'sudut'). S.settings.accent: null (follow the theme) or '#rrggbb', one for every theme.
// Sudut (the Luma logo, 12-20) and the four coloured logos keep their own colours; a, b, c and Klasik are drawn in the accent
// (--lime) with --primary-fg on it. An accent is set as inline custom properties on <html>, which win over every palette block in style.css.
const LOGOS = [
  { id: 'sudut', name: 'Luma', kind: 'luma' },
  { id: 'senja', name: 'Senja Ungu', kind: 'colour' },
  { id: 'laut', name: 'Fajar Laut', kind: 'colour' },
  { id: 'neon', name: 'Malam Neon', kind: 'colour' },
  { id: 'pastel', name: 'Pagi Pastel', kind: 'colour' },
  { id: 'a', name: 'Fajar Piksel', kind: 'mono' },
  { id: 'b', name: 'L di Atas Dek', kind: 'mono' },
  { id: 'c', name: 'Si Luma', kind: 'mono' },
  { id: 'klasik', name: 'Klasik', kind: 'klasik' },
];
// The Luma logo (design/luma-brand-2026-12-20, option O "Sudut"); before 12-20 it was Klasik, the T3 look's plain sunrise.
const LOGO_DEFAULT = 'sudut';
// Presets from the logo palettes (design/logo-pixel-2026-11-20/warna-A): each one carries black or white text at 4.5:1 or more.
const ACCENTS = [
  { hex: '#cdfe00', name: 'Luma lime' },
  { hex: '#ffb23e', name: 'Senja jingga' },
  { hex: '#e8566c', name: 'Senja pink' },
  { hex: '#7a2f6e', name: 'Senja ungu' },
  { hex: '#1f3a5f', name: 'Laut biru' },
  { hex: '#38e1c4', name: 'Neon toska' },
  { hex: '#9fd8ff', name: 'Pastel langit' },
];
const ACCENT_VARS = ['--lime', '--lime-press', '--primary-fg', '--focus', '--focus-ring', '--on', '--on-fg'];
// the old sunrise mark (Klasik), drawn in currentColor
const KLASIK_GLYPH = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 10.5a6 6 0 0 1 12 0Z"/><rect x="3" y="12.75" width="18" height="2.5" rx="1.25"/><rect x="7" y="17.25" width="10" height="2.5" rx="1.25"/></svg>';
// the Luma mark (ui/logos/sudut.svg without its tile): ink in currentColor, the corner in --lu-v (violet per theme, style.css)
const SUDUT_GLYPH = '<svg viewBox="8 8 48 48" aria-hidden="true"><path fill="currentColor" d="M25 10H19A9 9 0 0 0 10 19V45A9 9 0 0 0 19 54H45A9 9 0 0 0 54 45V39A29 29 0 0 1 25 10Z"/><path style="fill:var(--lu-v)" d="M28 10H45A9 9 0 0 1 54 19V36A26 26 0 0 1 28 10Z"/></svg>';
const LOGO_SVG = {}; // ui/logos/<name>.svg as text, for the one-colour logos (inline, so they take the accent)
let logoSvgLoad = null, logoSent = null;

// WCAG 2 contrast
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const relLum = (c) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const contrastOf = (a, b) => { const [x, y] = [relLum(a), relLum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// black or white, whichever reads better on the colour (the better one is always 4.58:1 or more)
const textOn = (c) => (contrastOf(c, [0, 0, 0]) >= contrastOf(c, [255, 255, 255]) ? '#000000' : '#ffffff');
// a CSS colour (a token, var(), a hex) as [r, g, b], read back from the page
function cssRgb(v) {
  const p = document.createElement('i'); p.style.cssText = `position:absolute;visibility:hidden;color:${v}`;
  document.body.append(p); const s = getComputedStyle(p).color; p.remove();
  const n = (s.match(/[\d.]+/g) || ['0', '0', '0']).map(Number);
  return s.startsWith('color(') ? n.slice(0, 3).map((x) => x * 255) : n.slice(0, 3);
}
// While setup shows, its unsaved pick (setupLook, ui/js/onboarding.js) is what the page wears; S.settings stays what is saved.
const brandLook = () => setupLook() || S.settings;
const logoChoice = () => { const id = brandLook()?.logo; return LOGOS.some((l) => l.id === id) ? id : LOGO_DEFAULT; };
const accentChoice = () => { const a = brandLook()?.accent; return /^#[0-9a-f]{6}$/i.test(a || '') ? a.toLowerCase() : null; };

function loadLogoSvgs() {
  return (logoSvgLoad ||= Promise.all(['a', 'b', 'c', 'klasik', 'a-mark', 'b-mark', 'c-mark'].map(async (n) => {
    try { const r = await fetch(`/logos/${n}.svg`); if (r.ok) LOGO_SVG[n] = (await r.text()).replace(/<title>[\s\S]*?<\/title>/, '').replace('<svg ', '<svg aria-hidden="true" '); } catch {}
  })).then(() => { // arrived after the first paint: draw the mark, favicon and cards again
    if (typeof S === 'undefined' || !S.booted) return;
    try { applyBrand(); if (S.view === 'settings') renderSettings(); } catch (e) { console.error(e); }
  }));
}
// a one-colour logo's 32 tile with its lime and ink swapped for the given colours (CSS for inline, hex for the favicon)
const logoTile = (id, bg, fg) => (LOGO_SVG[id] || '').replace(/fill="#cdfe00"/gi, bg.startsWith('var') ? `style="fill:${bg}"` : `fill="${bg}"`).replace(/fill="#0a1217"/gi, fg.startsWith('var') ? `style="fill:${fg}"` : `fill="${fg}"`);
// the logo on a Settings card, 32 px
function logoArt(l) {
  if (l.kind === 'colour' || l.kind === 'luma') return `<img src="/logos/${l.id}.svg" width="32" height="32" alt="">`;
  return logoTile(l.id, 'var(--lime)', 'var(--primary-fg)') || '<i class="lp-blank"></i>';
}
// the title-bar mark, 20 px: Luma = its mark in the text colour; coloured = its own 20 px art; a/b/c = the 12 px glyph on an
// accent tile; Klasik = the sunrise
function markFor(id) {
  const l = LOGOS.find((x) => x.id === id);
  if (l.kind === 'luma') return { cls: 'mark lu', html: SUDUT_GLYPH };
  if (l.kind === 'colour') return { cls: 'mark', html: `<img src="/logos/${id}-20.svg" width="20" height="20" alt="">` };
  if (l.kind === 'mono') return { cls: 'mark px', html: LOGO_SVG[`${id}-mark`] || '' };
  return { cls: 'mark kl', html: KLASIK_GLYPH };
}

// The accent: inline custom properties on <html>, derived from the one colour.
function applyAccent() {
  const root = document.documentElement, a = accentChoice();
  ACCENT_VARS.forEach((k) => root.style.removeProperty(k));
  let cache = null;
  if (a) {
    const c = hexRgb(a);
    // focus outlines need 3:1 on the page: the accent when it has it, else the quiet metadata grey (--text-4, 4.5:1 or better).
    // Not the text colour: on dark that was a glaring white ring around every focused field (owner, 12-18).
    const seen = contrastOf(c, cssRgb('var(--bg)')) >= 3;
    cache = { '--lime': a, '--lime-press': `color-mix(in srgb, ${a} 86%, #000)`, '--primary-fg': textOn(c), '--focus-ring': seen ? `0 0 0 3px rgba(${c.join(',')},.55)` : '0 0 0 2px color-mix(in srgb, var(--text-4) 80%, transparent)' };
    for (const k in cache) root.style.setProperty(k, cache[k]);
    root.style.setProperty('--focus', seen ? a : 'var(--text-4)');
    if (!seen) { root.style.setProperty('--on', 'var(--text)'); root.style.setProperty('--on-fg', 'var(--bg)'); } // a switch that is on must not look off (style.css .switch)
  }
  if (setupLook()) return; // a preview is not remembered: Close and the next start show what is saved
  try { cache ? localStorage.setItem('ac-accent', JSON.stringify(cache)) : localStorage.removeItem('ac-accent'); } catch {}
}
// Title-bar mark, favicon and the desktop shell follow the logo; call after settings load, a logo or accent change, a theme change.
function applyBrand() {
  applyAccent();
  const id = logoChoice(), l = LOGOS.find((x) => x.id === id);
  const paint = () => {
    const el = $('#tb-mark'), m = markFor(id);
    if (el) { el.className = m.cls; el.innerHTML = m.html; }
    let fav = `/logos/${id}.svg`;
    if (l.kind !== 'colour' && LOGO_SVG[id]) fav = 'data:image/svg+xml,' + encodeURIComponent(logoTile(id, rgbHex(cssRgb('var(--lime)')), rgbHex(cssRgb('var(--primary-fg)'))));
    const link = $('#favicon'); if (link && link.getAttribute('href') !== fav) link.setAttribute('href', fav);
    if (setupLook()) return;
    try { localStorage.setItem('ac-brand', JSON.stringify({ cls: m.cls, html: m.html, fav })); } catch {}
  };
  paint();
  // the window, tray and shortcuts take a logo when it is saved, not on each pick in setup
  if (setupLook()) return setupRepaint();
  if (logoSent !== id) { logoSent = id; try { window.lumaShell?.setLogo?.(id); } catch {} }
}
// paint the last mark and favicon before the server answers, so a reload does not flash the default logo
try { const b = JSON.parse(localStorage.getItem('ac-brand') || 'null'); const el = document.getElementById('tb-mark'); if (b && el) { el.className = b.cls; el.innerHTML = b.html; } } catch {}
loadLogoSvgs();

async function saveBrand(patch, focusSel) {
  S.settings = { ...S.settings, ...patch };
  applyBrand(); renderSettings();
  if (focusSel) $(focusSel, $('#settings-body'))?.focus();
  try { await api('PUT', '/api/settings', patch); } catch (e) { toast(e.message, true); }
}

// The look controls, one renderer for Settings and setup. Each wire function takes the root it was drawn in and says what
// was picked to onChange; what a pick does (save it, or only preview it) is the caller's.
function themeCards() {
  const pal = currentPalette();
  return [['dark', 'Dark'], ['light', 'Light']].map(([mode, label]) => `<div class="tp-group" role="group" aria-label="${label} themes"><span class="label">${label}</span><div class="tp-row">${THEMES.filter((t) => t.mode === mode).map((t) => `<button type="button" class="tp-card" data-p="${t.id}" aria-pressed="${t.id === pal}" title="${esc(t.name)} (${label.toLowerCase()})"><span class="tp-sw" style="background:${t.sw.bg}"><i style="background:${t.bar}"></i><b style="background:${t.sw.text}"></b><s style="background:${t.sw.accent}"></s><u style="background:${t.sw.surface}"></u></span><span class="tp-nm">${esc(t.name)}</span></button>`).join('')}</div></div>`).join('\n');
}
// onChange(id, event)
function wireThemeCards(root, onChange) {
  $$('.tp-card[data-p]', root).forEach((b) => b.onclick = (ev) => onChange(b.dataset.p, ev));
}
function brandRows() {
  const logo = logoChoice(), acc = accentChoice(), theme = themeById(currentPalette());
  const preset = ACCENTS.find((p) => p.hex === acc), custom = acc && !preset ? acc : null;
  const on = (v) => (v === (acc || '') || (v === 'custom' && custom));
  const sw = (v, bg, name, extra = '') => `<button type="button" role="radio" class="ac-sw${extra}" data-accent="${v}" aria-checked="${!!on(v)}" tabindex="${on(v) ? 0 : -1}" title="${esc(name)}"><span class="ac-dot" style="background:${bg}"></span><span class="ac-nm">${esc(name)}</span></button>`;
  let warn = '';
  if (acc) {
    const r = contrastOf(hexRgb(acc), cssRgb('var(--bg)'));
    if (r < 3) warn = `<p class="set-note warn">${ico('alert')}${esc(preset?.name || acc)} is hard to see on the ${esc(theme.name)} ${theme.mode} background (${r.toFixed(1)}:1, under 3:1). It still applies.</p>`;
  }
  return `<div class="set-row stack">
        <div class="sr-l"><b>Logo</b><small>In the title bar, the taskbar and the browser tab. The one-colour ones take the accent colour.</small></div>
        <div class="lp-row" role="group" aria-label="Logo">${LOGOS.map((l) => `<button type="button" class="tp-card lp-card" data-logo="${l.id}" aria-pressed="${l.id === logo}" title="${esc(l.name)}"><span class="lp-art${l.kind === 'colour' ? ' px' : ''}">${logoArt(l)}</span><span class="tp-nm">${esc(l.name)}</span></button>`).join('')}</div>
      </div>
      <div class="set-row stack">
        <div class="sr-l"><b>Accent colour<em class="ac-now">${esc(preset?.name || acc || 'Follow theme')}</em></b><small>Buttons, the current view, selections and focus rings. One colour for every theme; text on it turns black or white to stay readable.</small></div>
        <div class="ac-row" role="radiogroup" aria-label="Accent colour">
          ${sw('', theme.sw.accent, 'Follow theme', ' follow')}
          ${ACCENTS.map((p) => sw(p.hex, p.hex, p.name)).join('')}
          ${sw('custom', custom || 'conic-gradient(from 90deg, #e8566c, #ffb23e, #cdfe00, #38e1c4, #9fd8ff, #7a2f6e, #e8566c)', 'Custom', ' custom')}
          <input type="color" id="ac-pick" class="sr" tabindex="-1" aria-hidden="true" value="${custom || acc || '#ffb23e'}">
        </div>
        ${warn}
      </div>`;
}
// onChange(patch, { focus }) for a pick, onChange(patch, { live: true }) while the colour picker is being dragged
function wireBrandRows(root, onChange) {
  $$('.lp-card', root).forEach((b) => b.onclick = () => { if (b.dataset.logo !== logoChoice()) onChange({ logo: b.dataset.logo }, { focus: `.lp-card[data-logo="${b.dataset.logo}"]` }); });
  const group = $('.ac-row', root), pick = $('#ac-pick', root);
  if (!group) return;
  const choose = (b) => {
    const v = b.dataset.accent;
    if (v === 'custom') { try { pick.showPicker(); } catch { pick.click(); } return; }
    if ((v || null) !== accentChoice()) onChange({ accent: v || null }, { focus: `.ac-sw[data-accent="${v}"]` });
  };
  group.onclick = (ev) => { const b = ev.target.closest('.ac-sw'); if (b) choose(b); };
  // arrows move through the swatches and pick (Custom only takes focus: Enter or Space opens its picker)
  group.onkeydown = (ev) => {
    const all = $$('.ac-sw', group), i = all.indexOf(document.activeElement);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (step && i >= 0) {
      ev.preventDefault();
      const n = all[(i + step + all.length) % all.length];
      all.forEach((x) => x.tabIndex = x === n ? 0 : -1); n.focus();
      if (n.dataset.accent !== 'custom') choose(n);
    } else if (ev.key === 'Home' || ev.key === 'End') { ev.preventDefault(); const n = all[ev.key === 'Home' ? 0 : all.length - 1]; n.focus(); if (n.dataset.accent !== 'custom') choose(n); }
  };
  // the picker previews as you drag, saves when it closes
  pick.oninput = () => { onChange({ accent: pick.value }, { live: true }); const d = $('.ac-sw.custom .ac-dot', root); if (d) d.style.background = pick.value; };
  pick.onchange = () => onChange({ accent: pick.value.toLowerCase() }, { focus: '.ac-sw.custom' });
}
