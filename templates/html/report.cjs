// Puts the house style around a report. A report is written as content only (header, lead, sections); this adds the style,
// the script and the font from template.html, so every report looks the same and nobody copies the style by hand.
//   node report.cjs build <file.html> [--lang id|en]   check the content, then wrap it in place
//     an older report with another look is refused; --restyle gives it this look, only when the owner asked for that
//   node report.cjs open <file.html>                   back to content only, to edit it; build again after
//   node report.cjs check <file.html>                  only check, change nothing
// Rules and components: DESIGN-GUIDE.md. Every component rendered: guide.html.
'use strict';
const fs = require('fs'), path = require('path');
const HERE = __dirname;

const template = () => fs.readFileSync(path.join(HERE, 'template.html'), 'utf8').replace(/\r\n/g, '\n');
const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); return a < 0 || b < 0 ? '' : s.slice(a, b + to.length); };
const esc = (s) => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;');
const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

// A full page or content only, both come out as { wide, body, lang }.
function read(file) {
  const s = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = s.match(/<main\b[^>]*class="([^"]*\bdoc\b[^"]*)"[^>]*>([\s\S]*)<\/main>/);
  if (!m && /<html\b|<body\b/i.test(s)) throw new Error('This is a page of its own, without <main class="doc">. Write the content only: header, lead, sections.');
  return { full: /<html\b/i.test(s), ours: /<meta name="generator" content="luma-report">/.test(s), page: s, wide: !!m && /\bwide\b/.test(m[1]), body: (m ? m[2] : s).trim(), lang: (s.match(/<html[^>]*\blang="([\w-]+)"/i) || [])[1] };
}
const guessLang = (body) => { const t = plain(body).toLowerCase(), n = (re) => (t.match(re) || []).length; return n(/\b(yang|dan|di|ini|tidak|untuk|dengan)\b/g) > n(/\b(the|and|of|is|not|for|with)\b/g) ? 'id' : 'en'; };

// Width and height of a png, jpg, webp or svg; null when it cannot be told.
function pictureSize(file) {
  const b = fs.readFileSync(file);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b[0] === 0xff && b[1] === 0xd8) for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } const t = b[i + 1]; if (t >= 0xc0 && t <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(t)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); }
  if (/\.svg$/i.test(file)) { const t = b.toString('utf8').match(/<svg\b[^>]*>/); const v = t && t[0].match(/viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/), w = t && t[0].match(/\swidth="([\d.]+)(px)?"/), h = t && t[0].match(/\sheight="([\d.]+)(px)?"/); return w && h ? [+w[1], +h[1]] : v ? [+v[1], +v[2]] : null; }
  return null;
}

function problems(file, body) {
  const bad = [], dir = path.dirname(path.resolve(file)), guide = path.resolve(file) === path.join(HERE, 'guide.html');
  const live = body.replace(/<pre\b[\s\S]*?<\/pre>/g, '').replace(/<!--[\s\S]*?-->/g, ''), sections = live.match(/<section\b[\s\S]*?<\/section>/g) || [];
  const slot = live.match(/\[\[[^\]]*\]\]/); if (slot) bad.push(`An empty slot is still there: ${slot[0]}`);
  if (/<style\b|<script\b|<link\b/i.test(live)) bad.push('No <style>, <script> or <link> in the content: the template brings its own.');
  if (!guide && /\sstyle=/i.test(live)) bad.push('No style="" attributes. Use the classes in DESIGN-GUIDE.md.');
  if (!guide && (live.match(/<h1\b/g) || []).length !== 1) bad.push('Exactly one <h1>, in <header class="doc-head">.');
  if (!/class="lead\b/.test(live)) bad.push('No <p class="lead">: the answer comes first.');
  if (!sections.length) bad.push('No <section>: every h2 part goes in its own <section>.');
  for (const t of live.match(/<table\b/g) ? live.split(/<table\b/).slice(0, -1) : []) if (!/<div class="table-wrap">\s*$/.test(t)) { bad.push('A table is not directly inside <div class="table-wrap">.'); break; }
  for (const f of live.match(/<figure\b[\s\S]*?<\/figure>/g) || []) if (!/<figcaption\b/.test(f)) bad.push(`A figure has no <figcaption>: ${plain(f).slice(0, 50) || (f.match(/src="([^"]*)"/) || [])[1] || 'figure'}`);
  const h2 = live.match(/<h2\b[\s\S]*?<\/h2>/g) || [], counted = h2.filter((h) => /class="n"/.test(h)).length; if (!guide && counted && counted < h2.length) bad.push(`${counted} of ${h2.length} h2 parts have a number. Number all of them, from the first to the sources, or none: the same numbers stand beside the text.`);
  drawings(live, bad); if (!guide && !/<figure\b[^>]*class="[^"]*\b(flow|mind)\b/.test(live) && !sections.some((x) => /^<section\b[^>]*class="[^"]*\bcompare\b/.test(x))) bad.push('No drawing. Every report shows its point as a picture: a flowchart (figure.flow) for steps, causes or decisions, or a mind map (figure.mind) for what belongs together. See "Flowchart and mind map" in DESIGN-GUIDE.md.');
  const sizes = {};
  for (const t of live.match(/<img\b[^>]*>/g) || []) {
    const src = (t.match(/\ssrc="([^"]*)"/) || [])[1] || '';
    if (!/\salt="[^"]+"/.test(t)) bad.push(`Picture without alt text: ${src}`);
    if (/^(https?:)?\/\//i.test(src)) { bad.push(`Picture from the internet: ${src}. Put the file next to the report.`); continue; }
    if (/^data:/.test(src)) continue;
    const at = path.resolve(dir, decodeURIComponent(src.split(/[?#]/)[0])); if (!src || !fs.existsSync(at)) bad.push(`Picture not found: ${src || '(no src)'}`); else sizes[src] = pictureSize(at);
  }
  for (const s of sections.filter((x) => /^<section\b[^>]*class="[^"]*\bcompare\b/.test(x))) {
    const name = plain((s.match(/<h2\b[\s\S]*?<\/h2>/) || ['(no h2)'])[0]), shots = (s.match(/<figure\b[\s\S]*?<\/figure>/g) || []).map((f) => (f.match(/<img\b[^>]*\ssrc="([^"]*)"/) || [])[1]);
    if (!/<h2\b/.test(s)) bad.push('A comparison has no <h2>.');
    if (!/class="shots"/.test(s) || shots.length < 1 || shots.length > 2) bad.push(`${name}: <div class="shots"> needs one or two figures, it has ${shots.length}.`);
    if (shots.length === 2 && !(/\sdata-a="[^"]+"/.test(s) && /\sdata-b="[^"]+"/.test(s))) bad.push(`${name}: name both sides with data-a and data-b on the section.`);
    (s.match(/<li\b[^>]*>(?=\s*<h3)/g) || []).forEach((li, i) => {
      for (const k of ['a', 'b']) {
        const v = (li.match(new RegExp(`\\sdata-box-${k}="([^"]*)"`)) || [])[1]; if (v === undefined) continue;
        const r = v.split(',').map(Number), size = sizes[shots.length === 2 ? shots[k === 'a' ? 0 : 1] : shots[0]];
        if (shots.length === 1 && k === 'a') bad.push(`${name}, finding ${i + 1}: one picture uses data-box-b, not data-box-a.`);
        else if (r.length !== 4 || !r.every(Number.isFinite) || r[2] <= 0 || r[3] <= 0) bad.push(`${name}, finding ${i + 1}: data-box-${k}="${v}" has to be x,y,width,height in picture pixels.`);
        else if (size && (r[0] < 0 || r[1] < 0 || r[0] + r[2] > size[0] + 1 || r[1] + r[3] > size[1] + 1)) bad.push(`${name}, finding ${i + 1}: box ${k} ${v} falls outside the picture (${size.join(' x ')}).`);
      }
    });
  }
  return [...new Set(bad)];
}

// Flowcharts and mind maps: every line goes somewhere, and no more in one picture than can be read.
const ICONS = () => [...cut(template(), 'const STEP = {', '\n  };').matchAll(/([a-z]+): '</g)].map((m) => m[1]);
function drawings(live, bad) {
  const long = (name, t) => { const s = plain(t.replace(/<small\b[\s\S]*?<\/small>/g, '')); if (!s) bad.push(`${name}: a box is empty.`); else if (s.length > 60) bad.push(`${name}: "${s.slice(0, 40)}..." is ${s.length} letters, at most 60. Put detail in <small> or in the text.`); };
  for (const f of live.match(/<figure\b[^>]*class="[^"]*\bflow\b[^"]*"[\s\S]*?<\/figure>/g) || []) {
    const name = `Flowchart "${plain((f.match(/<figcaption\b[\s\S]*?<\/figcaption>/) || ['?'])[0]).slice(0, 40)}"`, L = [...f.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/g)].map((m, i) => ({ at: (k) => (m[1].match(new RegExp(`\\sdata-${k}="([^"]*)"`)) || [])[1], i, text: m[2] })), ids = L.map((l) => l.at('id') || String(l.i + 1)), reached = new Set();
    if (!/<ol\b/.test(f)) { bad.push(`${name}: the steps go in an <ol>.`); continue; }
    if (L.length < 3 || L.length > 14) bad.push(`${name}: ${L.length} steps. Between 3 and 14; split a longer one into two flowcharts.`);
    ids.forEach((id, i) => { if (ids.indexOf(id) !== i) bad.push(`${name}: data-id="${id}" is used twice.`); });
    L.forEach((l, i) => {
      long(name, l.text); const kind = l.at('kind'), tone = l.at('tone'), to = l.at('to'), out = to === undefined ? (kind !== 'end' && ids[i + 1] ? [[ids[i + 1], '']] : []) : to.split(';').filter((x) => x.trim()).map((x) => { const k = x.indexOf(':'); return k < 0 ? [x.trim(), ''] : [x.slice(0, k).trim(), x.slice(k + 1).trim()]; });
      if (kind && !['start', 'step', 'ask', 'data', 'end'].includes(kind)) bad.push(`${name}: data-kind="${kind}" does not exist. Use start, ask, data or end, or leave it out.`);
      if (tone && !['focus', 'good', 'risk'].includes(tone)) bad.push(`${name}: data-tone="${tone}" does not exist. Use focus, good or risk.`);
      const pic = l.at('icon'); if (pic !== undefined && !ICONS().includes(pic)) bad.push(`${name}: data-icon="${pic}" does not exist. Use one of: ${ICONS().join(', ')}.`);
      for (const [id, label] of out) { if (!ids.includes(id)) bad.push(`${name}: "${ids[i]}" goes to "${id}", which is not there. Write data-to="id:label; id:label".`); else if (id === ids[i]) bad.push(`${name}: "${id}" goes to itself.`); reached.add(id); if (label.length > 18) bad.push(`${name}: the label "${label}" is too long, at most 18 letters.`); }
      if (kind === 'ask' && (out.length < 2 || out.some((o) => !o[1]))) bad.push(`${name}: the question "${ids[i]}" needs two or more answers, each with its label.`);
      l.out = out.length;
    });
    L.forEach((l, i) => { if (!l.out && !reached.has(ids[i])) bad.push(`${name}: "${ids[i]}" is not connected to anything.`); });
  }
  for (const f of live.match(/<figure\b[^>]*class="[^"]*\bmind\b[^"]*"[\s\S]*?<\/figure>/g) || []) {
    const name = `Mind map "${plain((f.match(/<figcaption\b[\s\S]*?<\/figcaption>/) || ['?'])[0]).slice(0, 40)}"`; let depth = 0, deep = 0, roots = 0, n = 0;
    for (const m of f.matchAll(/<(\/?)(ul|ol)\b[^>]*>|<li\b[^>]*>([\s\S]*?)(?=<\/li>|<ul\b|<ol\b)/g)) { if (m[2]) depth += m[1] ? -1 : 1; else { n++; deep = Math.max(deep, depth); if (depth === 1) roots++; long(name, m[3]); } }
    if (roots !== 1) bad.push(`${name}: the outer <ul> holds one <li>, the subject; it has ${roots}.`);
    if (deep > 4) bad.push(`${name}: at most three levels under the subject.`);
    if (n < 4 || n > 32) bad.push(`${name}: ${n} items. Between 4 and 32.`);
  }
}

function wrap({ body, wide, lang }) {
  const t = template(), title = esc(plain((body.match(/<h1\b[\s\S]*?<\/h1>/) || ['Report'])[0]));
  const font = fs.readFileSync(path.join(HERE, 'inter-latin.woff2')).toString('base64');
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="luma-report">
<title>${title}</title>
${cut(t, '<style>', '</style>')}
</head>
<body>
<main class="doc${wide ? ' wide' : ''}">

${body}

</main>

${cut(t, '<dialog class="lightbox"', '</script>')}
<style>/* Inter, Latin subset, SIL Open Font License 1.1 */
@font-face { font-family: "Inter Report"; font-weight: 400 600; font-display: swap; src: url(data:font/woff2;base64,${font}) format("woff2"); }</style>
</body>
</html>
`;
}

function main([what, file, ...rest]) {
  if (!['build', 'open', 'check'].includes(what) || !file) { console.log('usage: node report.cjs build|open|check <file.html> [--lang id|en] [--restyle]'); return 2; }
  if (!fs.existsSync(file)) { console.log(`Not found: ${file}`); return 2; }
  const doc = read(file);
  if (what !== 'check' && doc.full && !doc.ours && !rest.includes('--restyle')) throw new Error('This report was not made with report.cjs and keeps its own look: edit the file itself. Only when the owner asks for the new look, add --restyle. Nothing changed.');
  if (what === 'open') { fs.writeFileSync(file, (doc.wide ? `<main class="doc wide">\n\n${doc.body}\n\n</main>` : doc.body) + '\n'); console.log(`Content only now: ${file}. Edit it, then build again.`); return 0; }
  const bad = problems(file, doc.body);
  const t = template(), same = ['<style>|</style>', '<dialog class="lightbox"|</script>'].every((p) => { const [a, b] = p.split('|'); return cut(doc.page, a, b) === cut(t, a, b); });
  if (what === 'check' && !bad.length && !same) bad.push(doc.full ? 'Style or script differs from the template. Run build again.' : 'Content only, not built yet. Run build.');
  if (bad.length) { console.log(`NOT OK, ${what === 'build' ? 'nothing written' : 'nothing changed'}:\n- ${bad.join('\n- ')}`); return 1; }
  if (what === 'build') { const i = rest.indexOf('--lang'); fs.writeFileSync(file, wrap({ ...doc, lang: (i >= 0 && rest[i + 1]) || doc.lang || guessLang(doc.body) })); }
  console.log(`OK: ${file}`); return 0;
}
if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.log('NOT OK: ' + e.message); process.exitCode = 1; } }
module.exports = { read, problems, wrap };
