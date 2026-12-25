// The box on the page, drawn like Luma's composer on the home (ui/js/composer.js, Luma dark tokens from ui/style.css):
// 1. pick: the page freezes under a dim veil; drag an area, take the whole view, or scan the visual hierarchy: first the capture
//    (an area, this view or the full page), then the scan. scan.js captures and measures, scan-fix.js finds the problems and
//    their fixes, scan-view.js shows it; from there the pictures and the fixes can go to the box too.
// 2. the box: the screenshot and the page as refs, the brief, then one bar: the aura and project chips and the model (or a
//    session chip), Pick again, and Start as the square arrow.
// Everything lives in a closed shadow root, so the page's styles do not reach it and its scripts cannot read it.
// All calls to Luma go through background.js.
(() => {
  if (window.__lumaCapture) return;
  window.__lumaCapture = true;

  const MAX_BYTES = 3.5 * 1024 * 1024; // Luma takes images up to 3.7 MB
  const ask = (msg) => new Promise((resolve, reject) => chrome.runtime.sendMessage(msg, (r) => {
    if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
    if (r?.error) return reject(Object.assign(new Error(r.error), { status: r.status }));
    resolve(r?.data);
  }));

  // ---- tiny DOM helpers
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
    return n;
  };
  // Icons from Luma (ui/js/core.js), stroked like there.
  const ICONS = {
    image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    send: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
    page: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z"/><path d="M12 9v9"/><path d="m9 15 3 3 3-3"/>',
    layers: '<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h5"/>',
    crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  };
  const ico = (name, cls = '') => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.75'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
    s.innerHTML = ICONS[name]; // fixed strings above, never page or server text
    return s;
  };
  // The Luma mark (SUDUT_GLYPH in ui/settings.js): ink in the text colour, the corner violet.
  const lumaMark = () => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '8 8 48 48'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<path fill="currentColor" d="M25 10H19A9 9 0 0 0 10 19V45A9 9 0 0 0 19 54H45A9 9 0 0 0 54 45V39A29 29 0 0 1 25 10Z"/><path style="fill:var(--violet)" d="M28 10H45A9 9 0 0 1 54 19V36A26 26 0 0 1 28 10Z"/>';
    return s;
  };
  // The menu cursor from Luma's roster menu: a 3x5 pixel arrow.
  const pxCursor = () => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 3 5'); s.setAttribute('class', 'cur'); s.setAttribute('shape-rendering', 'crispEdges'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<path fill="currentColor" d="M0 0h1v1h-1zM0 1h2v1h-2zM0 2h3v1h-3zM0 3h2v1h-2zM0 4h1v1h-1z"/>';
    return s;
  };
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const face = (who) => (who?.icon
    ? el('span', { class: 'fc' }, el('img', { src: who.icon, alt: '' }))
    : el('span', { class: 'fc' }, el('span', { class: 'av', style: `--av:${/^#[0-9a-f]{6}$/i.test(who?.color || who?.nakamaColor || '') ? (who.color || who.nakamaColor) : '#3e4a50'}` }, initials(who?.name || who?.nakamaName))));
  const projTile = (p) => el('span', { class: 'pl', style: /^#[0-9a-f]{6}$/i.test(p?.color || '') ? `--pc:${p.color}` : '' }, p ? initials(p.name)[0] : '');
  const kb = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
  const host_ = (u) => { try { return new URL(u).host; } catch { return ''; } };

  // Session status as Luma shows it (ui/js/core.js STATUS_LABEL / STATUS_TONE).
  const STATUS = { running: ['working', 'live'], idle: ['idle', 'off'], done: ['done', 'ok'], error: ['error', 'err'], stopped: ['stopped', 'off'], detached: ['detached', 'off'], cancelled: ['cancelled', 'off'] };
  const pill = (st) => { const [label, tone] = STATUS[st] || [st, 'off']; return el('span', { class: `pill ${tone}` }, tone !== 'off' ? el('span', { class: 'dot' }) : null, label); };

  // The accent, by the rules of applyAccent (ui/settings.js): it paints Start with black or white on it, whichever reads better.
  // The focus edge and the picked area take it only when it shows on the dark (3:1); else the focus is grey, the area violet.
  function accentVars(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return '';
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const on = (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? '#000000' : '#ffffff';
    const seen = (lum + 0.05) / (0.0028 + 0.05) >= 3; // 0.0028: --bg, zinc 950
    return `--lime:${hex};--lime-press:color-mix(in srgb, ${hex} 86%, #000);--primary-fg:${on};${seen
      ? `--focus:${hex};--focus-ring:0 0 0 3px color-mix(in srgb, ${hex} 55%, transparent);--pick:${hex};--pick-fg:${on};`
      : '--focus:var(--text-4);--focus-ring:0 0 0 2px color-mix(in srgb, var(--text-4) 80%, transparent);'}`;
  }

  // Geist for as long as the box is open, from the extension's own file. Without it the box falls back to the system's sans.
  let face_ = null;
  async function wearFace() {
    try {
      const bytes = Uint8Array.from(atob(await ask({ type: 'luma-face' })), (c) => c.charCodeAt(0));
      if (!host || face_) return;
      face_ = new FontFace('Luma Geist', bytes, { weight: '100 900' });
      document.fonts.add(face_);
      await face_.load();
    } catch {}
  }

  // Luma dark, as ui/style.css has it (sections 1, 2 and 30): zinc on near-black, 1px hairlines, tinted badges, Geist.
  const CSS = `
    :host { all: initial; }
    .root {
      --bg: #09090b; --surface: #0f0f11; --well: #18181b; --well-hover: #222225;
      --hairline: rgba(255,255,255,.08); --hairline-strong: rgba(255,255,255,.15);
      --text: #fafafa; --text-2: #d4d4d8; --text-3: #a1a1aa; --text-4: #8b8b94; --text-off: #52525b;
      --hover: rgba(255,255,255,.035);
      --lime: #fafafa; --lime-press: #d4d4d8; --primary-fg: #09090b;
      --focus: #71717a; --focus-ring: 0 0 0 2px rgba(113,113,122,.85); --focus-soft: 0 0 0 3px color-mix(in srgb, var(--focus) 18%, transparent);
      --violet: #8b74ff; --pick: var(--violet); --pick-fg: #09090b;
      --ok: #5fd6a2; --err: #ff8577; --live: #86b4e6; --ok-wash: rgba(95,214,162,.14); --err-wash: rgba(255,133,119,.14); --info-wash: rgba(134,180,230,.14);
      --shadow-md: 0 10px 24px -6px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.06); --shadow-xl: 0 24px 64px -12px rgba(0,0,0,.75);
      --font: "Luma Geist", "Geist", "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      --ease-out: cubic-bezier(.16, 1, .3, 1);
      position: fixed; inset: 0; z-index: 2147483647; color: var(--text); font: 400 13px/1.43 var(--font);
      -webkit-font-smoothing: antialiased; color-scheme: dark; cursor: crosshair; user-select: none;
    }
    * { box-sizing: border-box; }
    svg { flex: none; }
    [hidden] { display: none !important; }

    /* the frozen page and the veil */
    img.bg { position: absolute; inset: 0; width: 100vw; height: 100vh; display: block; pointer-events: none; }
    .dim { position: absolute; inset: 0; background: rgba(9,9,11,.58); transition: background .2s var(--ease-out); }
    .root.picking .dim { background: transparent; }
    .root.boxed { cursor: default; }
    .root.boxed .dim { background: rgba(9,9,11,.72); backdrop-filter: blur(2px); }
    .sel { position: absolute; display: none; outline: 1.5px solid var(--pick); box-shadow: 0 0 0 100vmax rgba(9,9,11,.58); pointer-events: none; }
    .sel i { position: absolute; width: 6px; height: 6px; border-radius: 1px; background: var(--pick); }
    .sel i:nth-child(1) { left: -4px; top: -4px; } .sel i:nth-child(2) { right: -4px; top: -4px; }
    .sel i:nth-child(3) { left: -4px; bottom: -4px; } .sel i:nth-child(4) { right: -4px; bottom: -4px; }
    .sel .size { position: absolute; left: -1.5px; top: calc(100% + 6px); padding: 2px 6px; border-radius: 4px; background: var(--pick); color: var(--pick-fg); font: 500 11px/16px var(--font); font-variant-numeric: tabular-nums; white-space: nowrap; }

    /* buttons, as .btn in Luma */
    button { font: inherit; cursor: pointer; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 32px; padding: 0 12px; border: 1px solid var(--hairline); border-radius: 6px; background: var(--well); color: var(--text); font-size: 13.5px; font-weight: 500; white-space: nowrap; transition: background .12s, color .12s, transform .12s, border-color .12s; }
    .btn svg { width: 14px; height: 14px; }
    .btn:hover { background: var(--well-hover); border-color: var(--hairline-strong); }
    .btn:active { transform: translateY(1px); }
    .btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .btn.primary { background: var(--lime); color: var(--primary-fg); border-color: transparent; font-weight: 600; }
    .btn.primary:hover { background: var(--lime-press); }
    .btn.primary:focus-visible { box-shadow: none; outline: 1.5px solid var(--focus); outline-offset: 2px; }
    .btn.primary:has(> kbd) { padding-right: 6px; }
    .btn > kbd { font: 500 11px/1 var(--font); padding: 4px 5px; margin-left: 2px; border-radius: 4px; background: color-mix(in srgb, currentColor 12%, transparent); }
    .btn.quiet { background: transparent; border-color: transparent; color: var(--text-2); }
    .btn.quiet:hover { background: var(--well); color: var(--text); }
    .btn.sm { height: 26px; padding: 0 9px; font-size: 12.5px; border-radius: 5px; }
    .btn.icon { flex: none; width: 28px; height: 28px; padding: 0; color: var(--text-3); }
    .btn.icon:hover { color: var(--text); }
    /* Start: the square arrow, its keys in the tooltip */
    .btn.go { flex: none; width: 30px; height: 30px; margin-left: 2px; padding: 0; border-radius: 8px; }
    .btn.go svg { width: 15px; height: 15px; stroke-width: 2.25; }
    .btn.busy { position: relative; color: transparent !important; pointer-events: none; }
    .btn.busy::after { content: ""; position: absolute; width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid var(--primary-fg); border-right-color: transparent; animation: spin .8s linear infinite; }
    .btn.busy:not(.primary)::after { border-color: var(--text-2); border-right-color: transparent; }
    @keyframes spin { to { transform: rotate(360deg); } }

    /* the mark: Luma's own in the text colour with its violet corner; another logo picked in Settings as its picture */
    .mk { display: inline-grid; place-items: center; flex: none; width: 20px; height: 20px; color: var(--text); }
    .mk svg { width: 18px; height: 18px; display: block; }
    .mk img { width: 20px; height: 20px; display: block; image-rendering: pixelated; }
    .brand { display: inline-flex; align-items: center; gap: 7px; flex: none; font-size: 13.5px; font-weight: 600; letter-spacing: -.1px; }
    .brand b { font-weight: inherit; }

    /* stage 1: the bar over the frozen page */
    .bar1 { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 7px 0 11px;
      border: 1px solid var(--hairline-strong); border-radius: 10px; background: var(--surface); box-shadow: var(--shadow-xl); cursor: default; white-space: nowrap; animation: drop .22s var(--ease-out); }
    .bar1 .sep { width: 1px; height: 18px; background: var(--hairline); }
    .bar1 .tip { color: var(--text-3); }
    @keyframes drop { from { opacity: 0; transform: translate(-50%, -8px); } }

    /* stage 2: the composer */
    .wrap { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(660px, calc(100vw - 32px)); cursor: default; user-select: text; animation: pop .24s var(--ease-out); }
    @keyframes pop { from { opacity: 0; transform: translate(-50%, calc(-50% + 10px)); } }
    .box { position: relative; display: flex; flex-direction: column; border: 1px solid var(--hairline-strong); border-radius: 10px; background: var(--surface); box-shadow: var(--shadow-xl); transition: border-color .12s, box-shadow .2s var(--ease-out); }
    .box:focus-within:not(:has(.menu:focus-within)) { border-color: var(--focus); box-shadow: var(--focus-soft), var(--shadow-xl); }
    .top { display: flex; align-items: center; gap: 4px; padding: 6px 6px 6px 12px; border-bottom: 1px solid var(--hairline); }
    .top .grow { flex: 1; }
    .top .host { min-width: 0; margin-right: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--text-4); }
    /* the quiet switch of the home's bar: a hairline track, the picked side a soft tile that slides */
    .seg { position: relative; display: inline-flex; flex: none; margin-left: 10px; padding: 2px; border-radius: 6px; box-shadow: inset 0 0 0 1px var(--hairline); }
    .seg .thumb { position: absolute; top: 2px; left: 0; width: 0; height: 24px; border-radius: 4px; background: var(--well-hover); transition: transform .2s var(--ease-out), width .2s var(--ease-out); }
    .seg button { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px; border: 0; border-radius: 4px; background: transparent; color: var(--text-4); font-size: 12.5px; font-weight: 500; white-space: nowrap; transition: color .12s; }
    .seg button svg { width: 13px; height: 13px; }
    .seg button:hover, .seg button[aria-pressed="true"] { color: var(--text); }
    .seg button:focus-visible { outline: none; box-shadow: inset 0 0 0 1.5px var(--focus); }
    .seg button:disabled { opacity: .5; cursor: not-allowed; color: var(--text-4); }

    .note { display: flex; align-items: flex-start; gap: 8px; margin: 10px 12px 0; padding: 7px 10px; border-radius: 8px; font-size: 12.5px; line-height: 18px; }
    .note svg { width: 14px; height: 14px; margin-top: 2px; }
    .note.err { background: var(--err-wash); color: var(--err); }
    .note.ok { background: var(--ok-wash); color: var(--ok); }

    .pair { display: flex; flex-direction: column; gap: 8px; margin: 10px 12px 0; padding: 10px; border: 1px solid var(--hairline); border-radius: 8px; background: var(--well); }
    .pair p { margin: 0; color: var(--text-3); font-size: 12.5px; display: flex; gap: 8px; align-items: flex-start; }
    .pair p svg { width: 14px; height: 14px; margin-top: 2px; color: var(--text-4); }
    .pair .row { display: flex; align-items: center; gap: 6px; }
    .pair input { height: 28px; min-width: 0; padding: 0 9px; border: 1px solid var(--hairline-strong); border-radius: 6px; background: var(--surface); color: var(--text); font: 13px var(--font); font-variant-numeric: tabular-nums; }
    .pair input::placeholder { color: var(--text-4); }
    .pair input:focus { outline: none; border-color: var(--focus); box-shadow: var(--focus-soft); }
    .pair input.code { flex: 1; }
    .pair input.port { width: 76px; }
    .pair .btn { height: 28px; }
    .pair b { color: var(--text-2); font-weight: 500; }

    .shot { flex: none; margin: 12px 12px 0; border: 1px solid var(--hairline); border-radius: 8px; background: var(--bg); overflow: hidden; display: grid; place-items: center; }
    .shot img { display: block; max-width: 100%; max-height: min(230px, 34vh); object-fit: contain; }
    .refs { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px 0; }
    .ref { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; height: 26px; padding: 0 8px 0 7px; border: 1px solid var(--hairline); border-radius: 6px; color: var(--text-2); font-size: 12px; font-weight: 500; }
    .ref svg { width: 13px; height: 13px; color: var(--text-4); }
    .ref span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ref small { color: var(--text-4); font-size: 11.5px; font-weight: 400; font-variant-numeric: tabular-nums; white-space: nowrap; }

    /* the brief grows with its text */
    textarea { display: block; width: 100%; field-sizing: content; min-height: 64px; max-height: min(220px, 24vh); margin: 0; padding: 12px 14px 4px; border: 0; background: transparent; color: var(--text); resize: none; overflow-y: auto; outline: none; font: 400 14px/20px var(--font); letter-spacing: -.1px; }
    textarea::placeholder { color: var(--text-4); }

    .bar { position: relative; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding: 4px 6px 6px; }
    .bar-end { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; flex: none; }
    .chip { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 28px; max-width: 200px; padding: 0 7px 0 3px; border: 1px solid var(--hairline); border-radius: 6px; background: var(--surface); color: var(--text); font: 500 13px var(--font); transition: border-color .12s, background .12s, color .12s; }
    .chip:hover { border-color: var(--hairline-strong); background: var(--hover); }
    .chip[aria-expanded="true"], .chip:focus-visible { border-color: var(--focus); box-shadow: var(--focus-ring); outline: none; }
    .chip.pj { max-width: 170px; }
    .chip.ss { max-width: 400px; padding-left: 9px; }
    /* the model: quiet text after a hairline; a pick for this session only reads in full ink */
    .mdl { display: inline-flex; flex: none; margin-left: 4px; padding-left: 6px; box-shadow: inset 1px 0 0 var(--hairline); }
    .chip.md { max-width: 190px; padding-left: 7px; border-color: transparent; background: transparent; color: var(--text-3); font-size: 12.5px; }
    .chip.md:hover { background: var(--hover); color: var(--text); }
    .chip.md.own { color: var(--text); }
    .chip.md[aria-expanded="true"], .chip.md:focus-visible { border-color: var(--focus); }
    .chip .nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chip .chev { width: 14px; height: 14px; color: var(--text-4); transform: rotate(90deg); }
    .chip .code, .opt .code { flex: none; font: 500 11.5px var(--font); font-variant-numeric: tabular-nums; letter-spacing: -.1px; color: var(--text-4); white-space: nowrap; }
    .pv { width: 14px; height: 14px; flex: none; display: block; object-fit: contain; }
    .fc { width: 20px; height: 20px; flex: none; display: grid; place-items: center; }
    .fc img { width: 100%; height: 100%; display: block; }
    .fc img.pv { width: 14px; height: 14px; }
    .av { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 4px; background: var(--av); color: #fff; font-size: 9px; font-weight: 600; }
    .none { width: 20px; height: 20px; flex: none; border: 1.5px dashed var(--hairline-strong); border-radius: 50%; }
    /* a project: its initial on its colour */
    .pl { display: grid; place-items: center; width: 20px; height: 20px; flex: none; border-radius: 5px; background: color-mix(in srgb, var(--pc, var(--text-off)) 28%, var(--surface)); color: color-mix(in srgb, var(--pc, var(--text-off)) 60%, var(--text)); font-size: 11px; font-weight: 600; line-height: 1; }

    .menu { position: absolute; left: 6px; bottom: calc(100% + 2px); z-index: 2; width: min(400px, calc(100% - 12px)); max-height: min(300px, 50vh); overflow: auto; padding: 0 6px 6px; border: 1px solid var(--hairline-strong); border-radius: 10px; background: var(--surface); box-shadow: var(--shadow-md); scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.2) transparent; animation: mn .15s var(--ease-out); }
    @keyframes mn { from { opacity: 0; transform: translateY(4px); } }
    .menu .mh { position: sticky; top: 0; z-index: 1; padding: 9px 6px 4px; background: var(--surface); color: var(--text-4); font-size: 11px; line-height: 16px; font-weight: 600; letter-spacing: .5px; text-transform: uppercase; }
    .opt { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px 0 4px; border: 0; border-radius: 8px; background: transparent; color: var(--text-2); font: 450 13px var(--font); text-align: left; }
    .opt:hover, .opt.act { background: var(--hover); color: var(--text); }
    .opt[aria-selected="true"] { background: var(--well); color: var(--text); font-weight: 600; }
    .opt:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--focus); }
    .opt .cur { width: 6px; height: 10px; color: var(--text); visibility: hidden; flex: none; }
    .opt[aria-selected="true"] .cur { visibility: visible; }
    .opt .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .opt .n { flex: none; font-size: 12px; font-weight: 450; font-variant-numeric: tabular-nums; color: var(--text-4); }
    .opt .fc { width: 24px; height: 24px; }
    .empty { padding: 4px 6px 8px; color: var(--text-4); font-size: 12.5px; }

    .pill { display: inline-flex; align-items: center; gap: 6px; height: 20px; padding: 0 9px; border-radius: 999px; font-size: 12px; line-height: 1; font-weight: 450; white-space: nowrap; background: rgba(255,255,255,.1); color: rgba(255,255,255,.75); flex: none; }
    .pill .dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
    .pill.live { background: var(--info-wash); color: var(--live); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--live) 22%, transparent); }
    .pill.ok { background: var(--ok-wash); color: var(--ok); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ok) 22%, transparent); }
    .pill.err { background: var(--err-wash); color: var(--err); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--err) 22%, transparent); }

    .done { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 32px 20px 30px; text-align: center; }
    .done .tick { display: grid; place-items: center; width: 40px; height: 40px; margin-bottom: 6px; border-radius: 10px; background: var(--ok-wash); color: var(--ok); animation: pop2 .3s var(--ease-out); }
    .done .tick svg { width: 20px; height: 20px; stroke-width: 2.25; }
    .done b { font-size: 15px; font-weight: 600; letter-spacing: -.1px; }
    .done > span:last-child { color: var(--text-3); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @keyframes pop2 { from { transform: scale(.6); opacity: 0; } }

    /* narrow windows: the long words go, the bar wraps */
    @media (max-width: 560px) {
      .bar1 .tip, .bar1 .sep, .btn > kbd, .top .host, .top .brand b { display: none; }
      .btn.primary:has(> kbd) { padding-right: 9px; }
      .seg { margin-left: 4px; }
      .chip { max-width: 130px; } .chip.md { max-width: 150px; } .chip.ss { max-width: calc(100% - 66px); }
    }
    @media (prefers-reduced-motion: reduce) { .root *, .root *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; } .btn.busy::after { animation-duration: .8s !important; } }
    ${window.__lumaScanView.CSS}
  `;

  // A scan comes with a brief to start from, in the owner's language: the words of a brief decide what language the answer is in.
  function scanPrompt(lang, { mode, picks, count, tried }) {
    const list = picks.map((u, i) => `${i + 1}. "${u.label}"`).join(', ');
    if (mode === 'fix') return lang === 'id'
      ? `Perbaiki halaman ini. Di catatan Visual hierarchy scan ada ${count} fix yang sudah kucentang, lengkap dengan elemen, nilai sekarang dan nilai barunya. Cari sumbernya di kode (token, komponen atau CSS) dan ubah di situ, jangan inline. Kalau ada fix yang bentrok dengan design system atau merusak bagian lain, tanya dulu. Yang tidak kucentang jangan diubah.${tried ? ' Screenshot "with-fixes" adalah preview hasilnya.' : ''}${list ? ` Yang harus dilihat duluan: ${list}.` : ''} Kirim screenshot sebelum dan sesudah.`
      : `Fix this page. The Visual hierarchy scan note has ${count === 1 ? 'the 1 fix' : `the ${count} fixes`} I ticked, each with the element, the value now and the new value. Find where it comes from in the code (a token, a component or the CSS) and change it there, not inline. If a fix clashes with the design system or breaks something else, ask first. Leave what I did not tick.${tried ? ' The "with-fixes" screenshots are a preview of the result.' : ''}${list ? ` What should be seen first: ${list}.` : ''} Send screenshots from before and after.`;
    return lang === 'id'
      ? `Nilai visual hierarchy halaman ini, jangan ubah kode dulu. Nomor di screenshot adalah urutan pandang hasil scan. Apa yang sudah pas, apa yang mengganggu, dan fix mana di catatan yang layak dikerjakan?${list ? ` Yang harus dilihat duluan: ${list}.` : ''}`
      : `Judge the visual hierarchy of this page; do not change code yet. The numbers on the screenshot are the order the scan found. What works, what gets in the way, and which fixes in the note are worth doing?${list ? ` What should be seen first: ${list}.` : ''}`;
  }

  let host = null, onKey = null;
  function close() { host?.remove(); host = null; if (face_) document.fonts.delete(face_); face_ = null; if (onKey) window.removeEventListener('keydown', onKey, true); onKey = null; }

  chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === 'luma-open') open(msg.shot, msg.page); });

  function open(shot, page) {
    close();
    host = el('div', { 'data-luma-capture': '' });
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.append(el('style', {}, CSS));
    // Keys typed in the box stay in the box: the page's own shortcuts do not see them.
    for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, (e) => e.stopPropagation());
    document.documentElement.append(host);

    const img = new Image();
    img.src = shot;
    const sizeTag = el('span', { class: 'size' });
    const sel = el('div', { class: 'sel' }, el('i'), el('i'), el('i'), el('i'), sizeTag);
    let conf = null, state = null;
    // the mark, in the bar and in the box: Luma's own, or another logo picked in Settings once the state is here
    const marks = [];
    const paintMarks = () => { const l = state?.look; for (const m of marks) m.replaceChildren(l?.logoId && l.logoId !== 'sudut' && l.logo ? el('img', { src: l.logo, alt: '' }) : lumaMark()); };
    const brand = () => { const m = el('span', { class: 'mk' }); marks.push(m); paintMarks(); return el('span', { class: 'brand' }, m, el('b', {}, 'Luma')); };
    const whole = el('button', { class: 'btn primary sm', onclick: (e) => { e.stopPropagation(); takeWhole(); } }, ico('crop'), 'Whole view', el('kbd', {}, 'Enter'));
    const tip = el('span', { class: 'tip' }, 'Drag to pick an area');
    // the bar asks what to capture: for a screenshot, or (after Scan hierarchy) for a scan
    let forScan = false;
    const scanBtn = el('button', { class: 'btn sm', title: 'What on this page gets looked at first, and what to fix', onclick: () => barFor(true) }, ico('layers'), 'Scan hierarchy');
    const viewBtn = el('button', { class: 'btn primary sm', onclick: () => scanPage('view') }, ico('crop'), 'This view', el('kbd', {}, 'Enter'));
    const fullBtn = el('button', { class: 'btn sm', title: 'Scrolls the page from top to bottom and captures each screen, at most 8', onclick: () => scanPage('full') }, ico('page'), 'Full page');
    const offBtn = el('button', { class: 'btn quiet sm', onclick: () => (forScan ? barFor(false) : close()) });
    const bar1 = el('div', { class: 'bar1', onmousedown: (e) => e.stopPropagation(), onclick: (e) => e.stopPropagation() },
      brand(), el('span', { class: 'sep' }), tip, whole, scanBtn, viewBtn, fullBtn, offBtn);
    function barFor(scan) {
      forScan = scan;
      whole.hidden = scanBtn.hidden = scan; viewBtn.hidden = fullBtn.hidden = !scan;
      tip.textContent = scan ? 'Capture for the scan: drag an area, or' : 'Drag to pick an area';
      offBtn.textContent = scan ? 'Back' : 'Cancel';
    }
    barFor(false);
    const root = el('div', { class: 'root' }, el('img', { class: 'bg', src: shot, alt: '' }), el('div', { class: 'dim' }), sel, bar1);
    shadow.append(root);

    wearFace();

    // The look picked in Luma (logo, accent) comes with the state; asked now, so the bar has it by the time anyone looks.
    const wearLook = () => { paintMarks(); if (state.look?.accent) root.style.cssText += accentVars(state.look.accent); };
    const ready = (async () => {
      conf = await ask({ type: 'luma-conf' }).catch(() => ({ port: 4310, key: '' }));
      if (!conf.key) return;
      try { state = await ask({ type: 'luma-state' }); } catch (e) { state = { error: e }; return; }
      wearLook();
    })();

    const box = { open: false };
    onKey = (e) => {
      if (!host) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (box.menu) return box.closeMenu(true);
        return close();
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && box.open && box.send) { e.preventDefault(); e.stopPropagation(); box.closeMenu?.(); return box.send(); }
      if (e.key === 'Enter' && !box.open && !box.scan && !shadow.activeElement) { e.preventDefault(); e.stopPropagation(); if (forScan) scanPage('view'); else takeWhole(); }
    };
    window.addEventListener('keydown', onKey, true);

    // ---- stage 1: pick the area
    let start = null;
    root.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || box.open || box.scan) return;
      start = { x: e.clientX, y: e.clientY };
      root.classList.add('picking');
      bar1.hidden = true;
      Object.assign(sel.style, { display: 'block', left: `${start.x}px`, top: `${start.y}px`, width: '0px', height: '0px' });
      sizeTag.textContent = '0 × 0';
    });
    root.addEventListener('mousemove', (e) => {
      if (!start) return;
      const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY);
      const w = Math.abs(e.clientX - start.x), h = Math.abs(e.clientY - start.y);
      Object.assign(sel.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      const k = (img.naturalWidth || innerWidth) / innerWidth;
      sizeTag.textContent = `${Math.round(w * k)} × ${Math.round(h * k)}`;
      sizeTag.style.top = y + h + 30 > innerHeight ? 'auto' : ''; sizeTag.style.bottom = y + h + 30 > innerHeight ? 'calc(100% + 6px)' : '';
    });
    root.addEventListener('mouseup', (e) => {
      if (!start) return;
      const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY);
      const w = Math.abs(e.clientX - start.x), h = Math.abs(e.clientY - start.y);
      start = null;
      if (w < 8 || h < 8) { root.classList.remove('picking'); sel.style.display = 'none'; bar1.hidden = false; return; } // a click, not a drag
      if (forScan && (w < 40 || h < 30)) { root.classList.remove('picking'); sel.style.display = 'none'; bar1.hidden = false; tip.textContent = 'That area is too small to scan. Drag a bigger one, or'; return; }
      if (forScan) scanPage('area', { x, y, w, h }); else img.decode().then(() => crop(x, y, w, h));
    });
    function takeWhole() { img.decode().then(() => crop(0, 0, innerWidth, innerHeight)); }

    // ---- or scan the hierarchy: fresh shots with the box out of the way, each measured in the same moment (the page may have
    // scrolled since the first one). The icon's badge counts the screens of a full page.
    let scanned = null; // { mode, note, picks, count, tried, more } once a scan goes to the box
    async function clearOfBox(work) {
      const mine = host;
      mine.style.display = 'none';
      try {
        return await work((i, n) => { if (host !== mine) throw new Error('Closed.'); return ask({ type: 'luma-shot', i, n }); });
      } finally { mine.style.display = ''; }
    }
    async function scanPage(what, area) {
      if (box.scan) return;
      box.scan = true;
      const mine = host;
      let cap = null;
      root.classList.remove('picking'); sel.style.display = 'none';
      try { cap = await clearOfBox((shoot) => window.__lumaScan.capture(what, area, shoot)); } catch (e) { tip.textContent = `Could not capture this page: ${e.message}`; }
      if (host !== mine) return;
      if (!cap) { box.scan = false; bar1.hidden = false; return; }
      bar1.hidden = true;
      const view = window.__lumaScanView.open({ el, ico, root, brand, cap, close,
        preview: (c) => clearOfBox((shoot) => window.__lumaScanFix.try_(c, shoot)),
        back: () => { marks.length = 1; box.scan = false; bar1.hidden = false; barFor(true); },
        send: ({ pictures, ...rest }) => {
          const all = pictures.map(({ canvas, name }) => ({ ...encoded(canvas, 0, 0, canvas.width, canvas.height), name }));
          view.remove(); marks.length = 1; box.scan = false; barFor(false);
          scanned = { ...rest, more: all.slice(1) }; image = all[0]; showBox();
        } });
    }

    // ---- the cut image, kept under Luma's size limit
    let image = null;
    function crop(x, y, w, h) {
      const k = img.naturalWidth / innerWidth;
      scanned = null;
      image = encoded(img, Math.round(x * k), Math.round(y * k), Math.round(w * k), Math.round(h * k));
      showBox();
    }
    function encoded(from, sx, sy, cw, ch) {
      let data, mime, c;
      for (let scale = 1; ; scale *= 0.8) {
        c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(cw * scale)); c.height = Math.max(1, Math.round(ch * scale));
        c.getContext('2d').drawImage(from, sx, sy, cw, ch, 0, 0, c.width, c.height);
        data = c.toDataURL('image/png'); mime = 'image/png';
        if (data.length * 0.75 > MAX_BYTES) { data = c.toDataURL('image/jpeg', 0.85); mime = 'image/jpeg'; }
        if (data.length * 0.75 <= MAX_BYTES || scale < 0.2) break;
      }
      return { mime, data: data.replace(/^data:[^,]*,/, ''), preview: data, w: c.width, h: c.height, bytes: Math.round((data.length - data.indexOf(',') - 1) * 0.75) };
    }

    // ---- stage 2: the composer
    let wrap = null;
    async function showBox() {
      box.open = true;
      bar1.hidden = true;
      root.classList.remove('picking'); root.classList.add('boxed');
      sel.style.display = 'none';
      wrap?.remove();

      const last = await ask({ type: 'luma-last' }).catch(() => ({}));
      let mode = last.mode === 'message' ? 'message' : 'new';
      let pick = { nakamaId: last.nakamaId, projectId: last.projectId, sessionId: last.sessionId };
      // own: model override for this capture only (resets on reopening or switching aura).
      let own = '';

      // notes: an error or a hint above the screenshot
      const note = el('div', { class: 'note', hidden: true });
      const say = (text, tone = 'err') => { note.replaceChildren(ico(tone === 'ok' ? 'check' : 'x'), el('span', {}, text)); note.className = `note ${tone}`; note.hidden = !text; };

      // pairing: the code from Luma, Settings, and the port
      const keyIn = el('input', { class: 'code', type: 'text', placeholder: 'Pairing code', 'aria-label': 'Pairing code', spellcheck: 'false', autocomplete: 'off' });
      const portIn = el('input', { class: 'port', type: 'number', min: '1', max: '65535', 'aria-label': 'Port', title: 'Port' });
      const connect = el('button', { class: 'btn primary sm', onclick: savePair }, 'Connect');
      keyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); savePair(); } });
      const pair = el('div', { class: 'pair', hidden: true },
        el('p', {}, ico('lock'), el('span', {}, 'Paste the pairing code from Luma: ', el('b', {}, 'Settings, Chrome extension, Copy'), '.')),
        el('div', { class: 'row' }, keyIn, portIn, connect));

      // run by: a new session, or a message to one already there
      const segNew = el('button', { type: 'button', onclick: () => setMode('new') }, ico('plus'), 'New session');
      const segMsg = el('button', { type: 'button', onclick: () => setMode('message') }, ico('message'), 'Send to a session');
      const thumb = el('span', { class: 'thumb' });
      const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Send as' }, thumb, segNew, segMsg);
      const moveThumb = () => { const on = mode === 'new' ? segNew : segMsg; thumb.style.width = `${on.offsetWidth}px`; thumb.style.transform = `translateX(${on.offsetLeft}px)`; };
      new ResizeObserver(moveThumb).observe(seg); // the first layout, and Geist arriving
      const pairBtn = el('button', { class: 'btn icon quiet', title: 'Pairing code and port', 'aria-label': 'Pairing code and port', onclick: () => { pair.hidden = !pair.hidden; if (!pair.hidden) keyIn.focus(); } }, ico('lock'));

      // the refs: the screenshot and the page
      const refs = el('div', { class: 'refs' },
        el('span', { class: 'ref' }, ico('image'), el('span', {}, 'Screenshot'), el('small', {}, `${image.w}×${image.h} · ${kb(image.bytes)}`)),
        scanned?.more.length ? el('span', { class: 'ref', title: scanned.more.map((m) => m.name).join(', ') }, ico('image'), el('span', {}, `${scanned.more.length} more`), el('small', {}, scanned.tried ? 'with the fixes on' : 'screens')) : null,
        scanned ? el('span', { class: 'ref', title: 'The fixes with their elements and values, the order, and what you want seen first, as a note' }, ico('layers'), el('span', {}, 'Hierarchy scan'), scanned.mode === 'fix' ? el('small', {}, `${scanned.count} ${scanned.count === 1 ? 'fix' : 'fixes'}`) : null) : null,
        page.url ? el('span', { class: 'ref', title: page.url }, ico('link'), el('span', {}, page.title || host_(page.url)), el('small', {}, host_(page.url))) : null);

      const prompt = el('textarea', { 'aria-label': 'Prompt', spellcheck: 'true' });
      // Enter sends, Shift+Enter is a new line, as on the home (ui/commands.js); Ctrl+Enter still does, from anywhere in the box (onKey).
      // A held key does not send: Enter also takes the whole view, and may still be down when the box opens.
      prompt.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing) return; e.preventDefault(); if (!e.repeat) send(); });

      // the chips
      const chev = () => ico('chevron', 'chev');
      const who = el('button', { type: 'button', class: 'chip', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' });
      const proj = el('button', { type: 'button', class: 'chip pj', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' });
      const mdl = el('button', { type: 'button', class: 'chip md', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' });
      const sess = el('button', { type: 'button', class: 'chip ss', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' });
      const mdlBox = el('span', { class: 'mdl' }, mdl);
      const go = el('button', { class: 'btn primary go', type: 'button', onclick: send }, ico('send'));
      const bar = el('div', { class: 'bar' }, who, proj, mdlBox, sess,
        el('span', { class: 'bar-end' }, el('button', { class: 'btn icon quiet', type: 'button', title: 'Pick again', 'aria-label': 'Pick again', onclick: pickAgain }, ico('crop')), go));

      const body = el('div', { class: 'box' },
        el('div', { class: 'top' }, brand(), seg, el('span', { class: 'grow' }), page.url ? el('span', { class: 'host' }, host_(page.url)) : null, pairBtn,
          el('button', { class: 'btn icon quiet', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', onclick: close }, ico('x'))),
        note, pair,
        el('div', { class: 'shot' }, el('img', { src: image.preview, alt: 'The screenshot to send' })),
        refs, prompt, bar);
      wrap = el('div', { class: 'wrap', onmousedown: (e) => { e.stopPropagation(); if (box.menu && !e.composedPath().includes(box.menu) && !e.composedPath().some((n) => n.classList?.contains('chip'))) box.closeMenu(); } }, body);
      root.append(wrap);

      function pickAgain() { box.closeMenu?.(); marks.length = 1; wrap.remove(); wrap = null; image = null; scanned = null; box.open = false; box.send = null; root.classList.remove('boxed'); bar1.hidden = false; }

      const nk = (id) => state?.nakama?.find((n) => n.id === id);
      const pj = (id) => state?.projects?.find((p) => p.id === id);
      const ss = (id) => state?.sessions?.find((s) => s.id === id);
      const md = (id) => state?.models?.find((m) => m.id === id);
      const modelProvider = (id) => (/^gemini-/.test(String(id || '')) ? 'gemini' : 'claude');
      const providerFace = (prov) => {
        const src = state?.look?.providers?.[prov];
        return src ? el('img', { class: 'pv', src, alt: '' }) : null;
      };
      const baseModel = () => nk(pick.nakamaId)?.model || '';
      const sessionModel = () => own || baseModel();
      const modelLabel = (id) => md(id)?.label || id || 'Model';

      function paint() {
        segNew.setAttribute('aria-pressed', String(mode === 'new')); segMsg.setAttribute('aria-pressed', String(mode === 'message')); moveThumb();
        who.hidden = proj.hidden = mode !== 'new'; sess.hidden = mode !== 'message';
        const n = nk(pick.nakamaId), p = pj(pick.projectId), s = ss(pick.sessionId);
        const mId = sessionModel(), mInfo = md(mId), mProv = mInfo?.provider || modelProvider(mId);
        who.replaceChildren(n ? face(n) : el('span', { class: 'none' }), el('span', { class: 'nm' }, n ? n.name : 'Pick an aura'), chev());
        proj.replaceChildren(projTile(p), el('span', { class: 'nm' }, p ? p.name : 'No project'), chev());
        mdl.replaceChildren(providerFace(mProv) || '', el('span', { class: 'nm' }, modelLabel(mId)), chev());
        mdlBox.hidden = mode !== 'new' || !state?.models?.length;
        mdl.classList.toggle('own', Boolean(own));
        mdl.title = mId ? `${modelLabel(mId)} · ${own ? 'This session only' : `Default for ${n ? n.name : 'the aura'}`}` : 'Model';
        mdl.setAttribute('aria-label', `Model: ${mdl.title}`);
        sess.replaceChildren(s ? el('span', { class: 'code' }, s.code ? `S-${s.code}` : '') : null, el('span', { class: 'nm' }, s ? s.title : 'Pick a session'), s ? pill(s.status) : null, chev());
        proj.hidden = mode !== 'new' || !state?.projects?.length;
        go.title = `${mode === 'new' ? 'Start session' : 'Send'} (Enter, Shift+Enter for a new line)`; go.setAttribute('aria-label', mode === 'new' ? 'Start session' : 'Send');
        prompt.placeholder = mode === 'new'
          ? `What should ${n ? n.name : 'the aura'} do with this screenshot? Enter starts it.`
          : `A message to ${s ? (s.code ? `S-${s.code}` : s.title) : 'the session'}, with this screenshot. Enter sends it.`;
      }
      function setMode(m) { mode = m; box.closeMenu?.(); paint(); prompt.focus(); }

      // ---- the menus: Luma's roster menu, opening upward over the brief
      box.menu = null;
      box.closeMenu = (refocus) => {
        if (!box.menu) return;
        const chip = box.menu._chip; box.menu.remove(); box.menu = null;
        chip.setAttribute('aria-expanded', 'false'); if (refocus) chip.focus();
      };
      function openMenu(chip, heading, items, current, row, choose) {
        const was = box.menu?._chip; box.closeMenu();
        if (was === chip) return;
        const opts = [], nodes = [];
        let lastGroup = null;
        for (const it of items) {
          if (it.group && it.group !== lastGroup) { lastGroup = it.group; nodes.push(el('div', { class: 'mh' }, it.group)); }
          const b = el('button', { type: 'button', class: 'opt', role: 'option', 'aria-selected': String(it.id === current), onclick: () => { choose(it.id); box.closeMenu(true); paint(); } }, pxCursor(), ...row(it));
          b._id = it.id; opts.push(b); nodes.push(b);
        }
        if (!lastGroup) nodes.unshift(el('div', { class: 'mh' }, heading));
        const m = el('div', { class: 'menu', role: 'listbox', 'aria-label': heading }, ...(opts.length ? nodes : [el('div', { class: 'mh' }, heading), el('div', { class: 'empty' }, 'Nothing here yet')]));
        m._chip = chip; box.menu = m;
        chip.setAttribute('aria-expanded', 'true');
        bar.append(m);
        m.style.left = `${Math.min(Math.max(8, chip.offsetLeft), Math.max(8, bar.clientWidth - m.offsetWidth - 8))}px`;
        let act = Math.max(0, opts.findIndex((o) => o._id === current));
        const mark = () => opts.forEach((o, i) => o.classList.toggle('act', i === act));
        if (opts.length) { mark(); opts[act].focus(); opts[act].scrollIntoView({ block: 'nearest' }); }
        m.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; mark(); opts[act].focus(); }
          if (e.key === 'Tab') box.closeMenu();
        });
      }
      // the auras under their class, as on the home
      const crew = () => { const all = state?.nakama || [], cls = [...new Set(all.map((n) => n.className))]; return cls.flatMap((c) => all.filter((n) => n.className === c).map((n) => ({ ...n, group: c || 'Other' }))); };
      who.onclick = () => openMenu(who, 'Auras', crew(), pick.nakamaId,
        (n) => [face(n), el('span', { class: 'nm' }, n.name), el('span', { class: 'n' }, modelLabel(n.model))], (id) => { if (id !== pick.nakamaId) own = ''; pick.nakamaId = id; });
      proj.onclick = () => openMenu(proj, 'Project', state?.projects || [], pick.projectId,
        (p) => [projTile(p), el('span', { class: 'nm' }, p.name)], (id) => { pick.projectId = id; });
      mdl.onclick = () => {
        const def = baseModel();
        openMenu(mdl, 'Model for this session', state?.models || [], sessionModel(),
          (m) => [el('span', { class: 'fc' }, providerFace(m.provider) || ''), el('span', { class: 'nm' }, m.label), el('span', { class: 'n' }, m.id === def ? `default · ${m.meta}` : m.meta)],
          (id) => { own = id === def ? '' : id; });
      };
      sess.onclick = () => openMenu(sess, 'Sessions from the last 7 days', state?.sessions || [], pick.sessionId,
        (s) => [face({ icon: s.icon, name: s.nakamaName, color: s.nakamaColor }), el('span', { class: 'code' }, s.code ? `S-${s.code}` : ''), el('span', { class: 'nm' }, s.title), pill(s.status)], (id) => { pick.sessionId = id; });
      for (const chip of [who, proj, mdl, sess]) chip.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); chip.click(); } });

      box.send = send;
      paint();
      prompt.focus();

      // ---- connect: the state came with the bar, or comes now
      await ready;
      portIn.value = conf.port; keyIn.value = conf.key;
      if (!conf.key) { pair.hidden = false; keyIn.focus(); return; }
      if (state?.error) return failed(state.error);
      fill();

      function fill() {
        const has = (list, id) => list.some((x) => x.id === id);
        if (!has(state.nakama, pick.nakamaId)) pick.nakamaId = has(state.nakama, state.lastNakamaId) ? state.lastNakamaId : state.nakama[0]?.id;
        if (!has(state.projects, pick.projectId)) pick.projectId = has(state.projects, state.lastProjectId) ? state.lastProjectId : state.projects[0]?.id;
        if (!has(state.sessions, pick.sessionId)) pick.sessionId = state.sessions[0]?.id;
        if (mode === 'message' && !state.sessions.length) mode = 'new';
        segMsg.disabled = !state.sessions.length; segMsg.title = state.sessions.length ? '' : 'No sessions from the last 7 days';
        if (scanned && !prompt.value) prompt.value = scanPrompt(state.lang, scanned);
        paint();
        prompt.focus();
      }
      function failed(e) {
        say(e.message);
        if (e.status === 403) { pair.hidden = false; keyIn.focus(); }
      }
      async function savePair() {
        connect.classList.add('busy');
        await ask({ type: 'luma-save-conf', key: keyIn.value, port: portIn.value });
        conf = { key: keyIn.value.trim(), port: Number(portIn.value) || 4310 };
        try {
          state = await ask({ type: 'luma-state' });
          say(''); pair.hidden = true;
          wearLook();
          fill();
        } catch (e) { failed(e); }
        connect.classList.remove('busy');
      }

      async function send() {
        if (go.classList.contains('busy')) return;
        const text = prompt.value.trim();
        if (!text) { say('Write a prompt first.'); prompt.focus(); return; }
        if (!state || state.error) return failed(state?.error || new Error('Not connected to Luma yet.'));
        const req = { mode, prompt: text, image: { mime: image.mime, data: image.data, ...(image.name ? { name: image.name } : {}) }, page,
          ...(scanned ? { scan: scanned.note, more: scanned.more.map(({ mime, data, name }) => ({ mime, data, name })) } : {}),
          nakamaId: pick.nakamaId, projectId: pick.projectId, sessionId: pick.sessionId,
          ...(mode === 'new' && own ? { model: own } : {}) };
        if (mode === 'new' && !req.nakamaId) return say('Pick an aura.');
        if (mode === 'message' && !req.sessionId) return say('Pick a session.');
        go.classList.add('busy'); say('');
        try {
          const out = await ask({ type: 'luma-send', body: req });
          const s = ss(pick.sessionId);
          body.replaceChildren(el('div', { class: 'done' }, el('span', { class: 'tick' }, ico('check')),
            el('b', {}, mode === 'new' ? 'Session started' : out.resumed ? 'Sent; the session is resuming' : 'Sent to the session'),
            el('span', {}, mode === 'new' ? `${nk(pick.nakamaId)?.name || ''}${own ? ` (${modelLabel(own)})` : ''} · ${out.title || ''}` : `${s?.code ? `S-${s.code} · ` : ''}${s?.title || ''}`)));
          const mine = host;
          setTimeout(() => { if (host === mine) close(); }, 1500); // not a box opened since
        } catch (e) {
          go.classList.remove('busy');
          failed(e);
        }
      }
    }
  }
})();
