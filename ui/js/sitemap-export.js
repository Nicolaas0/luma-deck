/* Export HTML on the Map (ui/js/sitemap.js): the open map as one .html file that works anywhere, without Luma and offline.
   The file is not a picture: it carries the Map's own scripts (sitemap-layout.js, sitemap.js), so both lenses, the three modes,
   the panel, search and the keys are the same code as here. What those scripts need from the deck is in sitemap-standalone.js
   (never loaded by the deck itself, only fetched here). The style is style.css cut down to the rules those scripts can use.
   Built in the page, no server route: everything it needs is already served. */

// the deck's helpers and icons the Map uses, written into the file as they are here
const SMX_HELPERS = () => ({ $, $$, esc, pjSet, segThumb });

// One CSS file cut down to the rules a page can use: `words` holds every word in its scripts, and a rule stays when one of its
// selectors names only classes from there. Rules by id and the colour palettes other than Luma's are left out.
function smxCss(css, words) {
  const PALETTE = /\[data-palette="(?!luma-)/;
  const uses = (sel) => {
    const s = sel.replace(/:not\([^()]*\)/g, '');
    return !/#[\w-]/.test(s) && !PALETTE.test(s) && [...s.matchAll(/\.(-?[a-z_][\w-]*)/gi)].every((m) => words.has(m[1]));
  };
  // the end of a block or a statement, past strings and brackets
  const skip = (s, i, stops) => {
    for (let depth = 0, q = ''; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") q = c;
      else if (!depth && stops.includes(c)) return i;
      else if (c === '(' || c === '{' || c === '[') depth++;
      else if (c === ')' || c === '}' || c === ']') depth--;
    }
    return i;
  };
  const list = (sel) => { const out = []; for (let i = 0; i < sel.length;) { const j = skip(sel, i, ','); out.push(sel.slice(i, j).trim()); i = j + 1; } return out; };
  const frames = [];
  const walk = (s) => {
    let out = '';
    for (let i = 0; i < s.length;) {
      const a = skip(s, i, '{;'), head = s.slice(i, a).trim();
      if (s[a] !== '{') { i = a + 1; continue; }
      const b = skip(s, a + 1, '}'), body = s.slice(a + 1, b).trim();
      i = b + 1;
      if (/^@(media|supports|container|layer)\b/.test(head)) { const inner = walk(body); if (inner) out += `${head}{${inner}}\n`; }
      else if (/^@font-face/.test(head)) continue; // the fonts go in as data, below
      else if (/^@keyframes/.test(head)) frames.push([head.split(/\s+/)[1], `${head}{${body}}\n`]);
      else if (head[0] === '@') out += `${head}{${body}}\n`;
      else { const keep = list(head).filter(uses); if (keep.length) out += `${keep.join(',')}{${body}}\n`; }
    }
    return out;
  };
  const all = walk(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  return all + frames.filter(([n]) => new RegExp(`animation[^;}]*\\b${n}\\b`).test(all)).map(([, block]) => block).join('');
}

const smxData = async (url) => {
  const r = await fetch(url); if (!r.ok) return '';
  const blob = await r.blob();
  return new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(blob); });
};
const smxText = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`Could not read ${url}`); return r.text(); };

// The whole file as text. shots: with the screenshots in it (a shot that is not on disk is left out, as on the board).
async function smExportHtml(p, map, { shots = true } = {}) {
  const [css, layout, view, boot, sans, code] = await Promise.all([
    smxText('/style.css'), smxText('/js/sitemap-layout.js'), smxText('/js/sitemap.js'), smxText('/js/sitemap-standalone.js'),
    smxData('/fonts/Geist-Variable.woff2'), smxData('/fonts/GeistMono-Variable.woff2'),
  ]);
  const pics = {};
  if (shots) await Promise.all([...new Set(map.pages.map((x) => x.shot).filter(Boolean))].map(async (s) => { const d = await smxData(smShotUrl(p.id, map, s)).catch(() => ''); if (d) pics[s] = d; }));
  const out = { ...map, pages: map.pages.map((x) => { const { shot, ...rest } = x; return shot && pics[shot] ? { ...rest, shot } : rest; }) };
  // it opens on the view the owner has now: lens, mode, lines, folded lanes
  const pref = { smLens: PREF.smLens, smMode: PREF.smMode, smAll: PREF.smAll, smMenu: PREF.smMenu, smFold: { [`map/${map.id}`]: PREF.smFold?.[`${p.id}/${map.id}`] || [] } };
  const data = { project: p.name, exportedAt: Date.now(), pref, map: out, shots: pics };

  const icons = Object.fromEntries([...new Set([...(view + boot).matchAll(/\bico\('([\w-]+)'\)/g)].map((m) => m[1]))].filter((n) => ICONS[n]).map((n) => [n, ICONS[n]]));
  const helpers = Object.entries(SMX_HELPERS()).map(([n, f]) => `const ${n} = ${f};`).join('\n') + `\nconst ICONS = ${JSON.stringify(icons)};\nconst ico = ${ico};`;
  const words = new Set((layout + view + boot + helpers).match(/[a-z_][\w-]*/gi));
  const face = (name, src) => (src ? `@font-face{font-family:"${name}";src:url("${src.replace(/^data:[^;,]*/, 'data:font/woff2')}") format("woff2");font-weight:100 900;font-display:swap}\n` : '');
  const js = (s) => `<script>\n${s.replace(/<\/(script)/gi, '<\\/$1')}\n</script>`;
  const mode = currentTheme();
  return `<!doctype html>
<html lang="en" data-theme="${mode}" data-palette="luma-${mode}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(map.site)} · Map</title>
<style>
${face('Geist', sans)}${face('Geist Mono', code)}${smxCss(css, words)}</style>
</head>
<body>
<noscript>This map needs JavaScript to be shown.</noscript>
<script type="application/json" id="map-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
${js(helpers)}
${js(boot)}
${js(layout)}
${js(view)}
<script>mapStart();</script>
</body>
</html>
`;
}

// The button: asks about the screenshots when the map has any (they show what was on the screen), then hands the file over
// as a download.
async function smExport(p, map, btn) {
  const n = new Set(map.pages.map((x) => x.shot).filter(Boolean)).size;
  let shots = false;
  if (n) {
    const a = await modal({
      title: 'Export this map as HTML?', icon: 'download', tone: 'plain',
      body: 'You get one file that opens in any browser, without Luma. Clicking pages, search and the views all work in it.<br><br>The screenshots show what was on the screen when the site was scanned. Leave them out if whoever gets the file should not see that.',
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'no', label: 'Without screenshots' }, { id: 'yes', label: `With ${smPl(n, 'screenshot')}`, kind: 'primary', focus: true }],
    });
    if (a === 'cancel') return;
    shots = a === 'yes';
  }
  busy(btn, true);
  try {
    const url = URL.createObjectURL(new Blob([await smExportHtml(p, map, { shots })], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${map.id}-map.html`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000); // the desktop app asks where to save first
    toast(`${a.download} is ready`);
  } catch (e) { toast(`Could not export the map: ${e.message}`, true); }
  finally { busy(btn, false); }
}
