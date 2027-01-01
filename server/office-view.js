// A Word, Excel, PowerPoint or CSV file as plain HTML, so a hand-in's document can be read in the inbox (ui/js/inbox-files.js)
// without an app for it, on a phone or from a server too. The words, headings, lists, tables and pictures; not the exact
// layout: for that there is Download. The three Office formats are zips of XML, read here with node's own zlib.
// Everything that comes out is built here from escaped text: nothing of the file's own markup is passed on.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const OFFICE = /\.(docx|xlsx|pptx|csv|tsv)$/i;
const MAX_FILE = 30 * 1024 * 1024, MAX_PART = 60 * 1024 * 1024, MAX_IMG = 4 * 1024 * 1024, MAX_IMGS = 24 * 1024 * 1024;
const MAX_ROWS = 300, MAX_COLS = 40, MAX_BLOCKS = 4000;
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---- the zip: name -> its bytes, unpacked when asked for
function openZip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && end > buf.length - 65600 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) throw new Error('This file is damaged, or not really an Office file');
  const at = new Map();
  for (let i = 0, p = buf.readUInt32LE(end + 16), n = buf.readUInt16LE(end + 10); i < n && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const nl = buf.readUInt16LE(p + 28);
    at.set(buf.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/'), { how: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), full: buf.readUInt32LE(p + 24), off: buf.readUInt32LE(p + 42) });
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  const bytes = (name) => {
    const e = at.get(name.replace(/^\//, ''));
    if (!e) return null;
    if (e.full > MAX_PART) throw new Error('This file is too big to show here');
    const from = e.off + 30 + buf.readUInt16LE(e.off + 26) + buf.readUInt16LE(e.off + 28), raw = buf.subarray(from, from + e.size);
    return e.how === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART }) : raw;
  };
  return { bytes, text: (name) => bytes(name)?.toString('utf8') ?? '', names: () => [...at.keys()] };
}

// ---- just enough XML: { n: name without its prefix, a: attributes, c: children }, text as strings
const unxml = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (_, h, d, w) => { if (w) return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[w.toLowerCase()]; try { return String.fromCodePoint(h ? parseInt(h, 16) : Number(d)); } catch { return ''; } });
function parseXml(src) {
  const root = { n: '', a: {}, c: [] }, stack = [root], rx = /<(?:!--[\s\S]*?--|\?[\s\S]*?\?|!\[CDATA\[([\s\S]*?)\]\]|![^>]*|(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?))>|([^<]+)/g;
  for (const m of src.matchAll(rx)) {
    const top = stack.at(-1);
    if (m[6] !== undefined) top.c.push(unxml(m[6]));
    else if (m[1] !== undefined) top.c.push(m[1]);
    else if (m[3] && m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const a = {};
      for (const x of (m[4] || '').matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[x[1].replace(/^(?!r:)[\w.-]+:/, '')] = unxml(x[2] ?? x[3]);
      const el = { n: m[3].replace(/^.*:/, ''), a, c: [] };
      top.c.push(el);
      if (!m[5]) stack.push(el);
    }
  }
  return root;
}
const kid = (e, n) => e?.c.find((x) => x.n === n);
const kids = (e, n) => (e ? e.c.filter((x) => x.n === n) : []);
const all = (e, n, out = []) => { for (const x of e?.c || []) if (x.n) { if (x.n === n) out.push(x); all(x, n, out); } return out; };
const textOf = (e) => (e?.c || []).map((x) => (typeof x === 'string' ? x : textOf(x))).join('');
// A part's links: id -> path of the part it points at, from the root of the zip
function relsOf(zip, part) {
  const dir = path.posix.dirname(part), out = new Map();
  for (const r of all(parseXml(zip.text(`${dir}/_rels/${path.posix.basename(part)}.rels`)), 'Relationship')) if (r.a.TargetMode !== 'External') out.set(r.a.Id, r.a.Target.startsWith('/') ? r.a.Target.slice(1) : path.posix.normalize(`${dir}/${r.a.Target}`));
  return out;
}
function pictures(zip) {
  let spent = 0;
  return (name) => {
    const type = name && IMG[path.posix.extname(name).toLowerCase()], data = type && zip.bytes(name);
    if (!data || data.length > MAX_IMG || (spent += data.length) > MAX_IMGS) return '';
    return `<figure><img src="data:${type};base64,${data.toString('base64')}" alt=""></figure>`;
  };
}

// ---- Word
function docx(zip) {
  const main = 'word/document.xml', body = kid(kid(parseXml(zip.text(main)), 'document'), 'body');
  if (!body) throw new Error('This Word file has no text that can be read');
  const rels = relsOf(zip, main), pic = pictures(zip), heads = new Map(), ordered = new Map();
  for (const s of all(parseXml(zip.text('word/styles.xml')), 'style')) { // what a style is called says its level, in any language the id is in
    const name = kid(s, 'name')?.a.val || '', m = /^heading (\d)/i.exec(name);
    if (m || /^title$/i.test(name)) heads.set(s.a.styleId, m ? Math.min(4, Number(m[1]) + 1) : 1);
  }
  const num = parseXml(zip.text('word/numbering.xml')), shapes = new Map(all(num, 'abstractNum').map((x) => [x.a.abstractNumId, x]));
  for (const n of all(num, 'num')) ordered.set(n.a.numId, kids(shapes.get(kid(n, 'abstractNumId')?.a.val), 'lvl').map((l) => kid(l, 'numFmt')?.a.val !== 'bullet'));
  const runs = (e) => e.c.map((r) => {
    if (['hyperlink', 'ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(r.n)) return runs(r);
    if (r.n !== 'r') return '';
    const p = kid(r, 'rPr'), on = (n) => { const x = kid(p, n); return x && !/^(0|false|none)$/.test(x.a.val || ''); };
    let t = r.c.map((x) => (x.n === 't' ? esc(textOf(x)) : x.n === 'tab' ? ' ' : x.n === 'br' || x.n === 'cr' ? '<br>' : x.n === 'drawing' || x.n === 'pict' ? [...all(x, 'blip'), ...all(x, 'imagedata')].map((b) => pic(rels.get(b.a['r:embed'] || b.a['r:id']))).join('') : '')).join('');
    if (t.trim()) { if (on('b')) t = `<b>${t}</b>`; if (on('i')) t = `<i>${t}</i>`; }
    return t;
  }).join('');
  let left = MAX_BLOCKS;
  const blocks = (e) => {
    let html = '', list = null; // the open list: 'ul' or 'ol'
    const close = () => { if (list) html += `</${list}>`; list = null; };
    for (const x of e.c) {
      if (!x.n || left-- <= 0) continue;
      if (x.n === 'p') {
        const pr = kid(x, 'pPr'), h = heads.get(kid(pr, 'pStyle')?.a.val), n = kid(pr, 'numPr'), id = kid(n, 'numId')?.a.val, lv = Number(kid(n, 'ilvl')?.a.val || 0), t = runs(x).replace(/<\/b><b>|<\/i><i>/g, '');
        if (n && id !== '0' && !h) {
          const want = ordered.get(id)?.[lv] ? 'ol' : 'ul';
          if (list !== want) { close(); html += `<${list = want}>`; }
          html += `<li${lv ? ` style="margin-left:${Math.min(lv, 6) * 20}px"` : ''}>${t}</li>`; continue;
        }
        close();
        if (t.trim()) html += h ? `<h${h}>${t.replace(/<\/?b>/g, '')}</h${h}>` : t.startsWith('<figure>') && t.endsWith('</figure>') ? t : `<p>${t}</p>`;
      } else if (x.n === 'tbl') {
        close();
        html += `<div class="tbl"><table><tbody>${kids(x, 'tr').map((r) => `<tr>${kids(r, 'tc').map((c) => { const span = Number(kid(kid(c, 'tcPr'), 'gridSpan')?.a.val || 1); return `<td${span > 1 ? ` colspan="${Math.min(span, 60)}"` : ''}>${blocks(c).replace(/^<p>([\s\S]*)<\/p>$/, (all, t) => (t.includes('<p>') ? all : t))}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
      } else if (x.n === 'sdt') { close(); html += blocks(kid(x, 'sdtContent') || { c: [] }); }
    }
    close();
    return html;
  };
  const html = blocks(body);
  return { html, cut: left <= 0 ? 'Only the first part is shown. Download it for the rest.' : '' };
}

// ---- Excel and CSV: a table per sheet
function sheetHtml(rows, name, more) { // rows: arrays of { t: text, n: is a number } | undefined
  const wide = Math.min(MAX_COLS, rows.reduce((a, r) => Math.max(a, r?.length || 0), 0));
  const cell = (c, tag) => `<${tag}${c?.n ? ' class="num"' : ''}>${esc(String(c?.t ?? '').slice(0, 2000))}</${tag}>`;
  const line = (r, tag) => `<tr>${Array.from({ length: wide }, (_, i) => cell(r?.[i], tag)).join('')}</tr>`;
  const head = rows.findIndex((r) => r?.some((c) => c?.t)), data = rows.slice(head + 1);
  return { name, rows: more, html: head < 0 ? '<p>This sheet is empty.</p>' : `<div class="tbl"><table><thead>${line(rows[head], 'th')}</thead><tbody>${data.map((r) => line(r, 'td')).join('')}</tbody></table></div>` };
}
const cutNote = (n) => (n > MAX_ROWS ? `The first ${MAX_ROWS} of ${n.toLocaleString('en-US')} rows are shown. Download it for the rest.` : '');
const colOf = (ref) => [...String(ref).replace(/\d+$/, '')].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
function xlsx(zip) {
  const main = 'xl/workbook.xml', book = parseXml(zip.text(main)), rels = relsOf(zip, main);
  const shared = all(parseXml(zip.text('xl/sharedStrings.xml')), 'si').map((s) => all(s, 't').map(textOf).join(''));
  const st = parseXml(zip.text('xl/styles.xml')), fmts = new Map(all(st, 'numFmt').map((f) => [f.a.numFmtId, f.a.formatCode || '']));
  const xfs = kids(all(st, 'cellXfs')[0], 'xf').map((x) => x.a.numFmtId || '0');
  const isDate = (s) => { const id = xfs[Number(s || 0)] || '0', n = Number(id); return (n >= 14 && n <= 22) || (n >= 45 && n <= 47) || /[ymdhs]/i.test((fmts.get(id) || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')); };
  const epoch = /^(1|true)$/.test(all(book, 'workbookPr')[0]?.a.date1904 || '') ? 24107 : 25569;
  const date = (v) => { const d = new Date(Math.round((v - epoch) * 86400) * 1000); if (Number.isNaN(d.getTime())) return String(v); const s = d.toISOString(); return v < 1 ? s.slice(11, 16) : s.slice(0, 10) + (v % 1 ? ` ${s.slice(11, 16)}` : ''); };
  const value = (c) => {
    const v = textOf(kid(c, 'v'));
    if (c.a.t === 's') return { t: shared[Number(v)] ?? '' };
    if (c.a.t === 'inlineStr') return { t: all(c, 't').map(textOf).join('') };
    if (c.a.t === 'b') return { t: v === '1' ? 'TRUE' : 'FALSE' };
    if (v === '' || c.a.t === 'str' || c.a.t === 'e') return { t: v };
    if (isDate(c.a.s)) return { t: date(Number(v)) };
    const pct = /%/.test(fmts.get(xfs[Number(c.a.s || 0)]) || '') || ['9', '10'].includes(xfs[Number(c.a.s || 0)]), n = Number(v);
    return { n: true, t: !Number.isFinite(n) ? v : pct ? `${(n * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%` : n.toLocaleString('en-US', { maximumFractionDigits: 4, useGrouping: false }) };
  };
  const notes = [], sheets = [];
  for (const s of all(book, 'sheet').filter((x) => !/hidden/i.test(x.a.state || '')).slice(0, 20)) {
    const list = all(parseXml(zip.text(rels.get(s.a['r:id']) || '')), 'row'), rows = [];
    for (const r of list.slice(0, MAX_ROWS)) { const row = []; kids(r, 'c').forEach((c, i) => { const at = c.a.r ? colOf(c.a.r) : i; if (at < MAX_COLS) row[at] = value(c); }); rows.push(row); }
    sheets.push(sheetHtml(rows, s.a.name || `Sheet ${sheets.length + 1}`, list.length)); notes.push(cutNote(list.length));
  }
  if (!sheets.length) throw new Error('This workbook has no sheet that can be read');
  return { sheets: sheets.map((s, i) => ({ ...s, cut: notes[i] })) };
}
function csv(text, tab) {
  const src = text.replace(/^\uFEFF/, ''), first = src.slice(0, src.search(/\r?\n|$/)), count = (c) => first.split(c).length;
  const sep = tab ? '\t' : [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = []; let row = [], cell = '', quoted = false, total = 0;
  const endCell = () => { row.push({ t: cell, n: /^-?\d[\d.,]*%?$/.test(cell.trim()) }); cell = ''; };
  const endRow = () => { endCell(); if (row.length > 1 || row[0].t) { total++; if (rows.length < MAX_ROWS) rows.push(row); } row = []; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) endRow();
  return { sheets: [{ ...sheetHtml(rows, '', total), cut: cutNote(total) }] };
}

// ---- PowerPoint: the words and pictures of each slide, in order
function pptx(zip) {
  const main = 'ppt/presentation.xml', rels = relsOf(zip, main), pic = pictures(zip);
  const slides = all(parseXml(zip.text(main)), 'sldId').map((s) => rels.get(s.a['r:id'])).filter(Boolean).slice(0, 120);
  if (!slides.length) throw new Error('This presentation has no slide that can be read');
  const html = slides.map((part, i) => {
    const tree = all(parseXml(zip.text(part)), 'spTree')[0], links = relsOf(zip, part);
    let title = '', body = '';
    const lines = (e) => all(e, 'p').map((p) => esc(all(p, 't').map(textOf).join('')).trim()).filter(Boolean);
    const walk = (e) => { for (const x of e?.c || []) {
      if (x.n === 'sp') { const t = lines(kid(x, 'txBody')); if (!title && /title/i.test(all(x, 'ph')[0]?.a.type || '')) title = t.join(' '); else body += t.map((l) => `<p>${l}</p>`).join(''); }
      else if (x.n === 'pic') body += all(x, 'blip').map((b) => pic(links.get(b.a['r:embed']))).join('');
      else if (x.n === 'graphicFrame') { const t = all(x, 'tbl')[0]; if (t) body += `<div class="tbl"><table><tbody>${kids(t, 'tr').map((r) => `<tr>${kids(r, 'tc').map((c) => `<td>${lines(c).join('<br>')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }
      else if (x.n === 'grpSp') walk(x);
    } };
    walk(tree);
    return `<section><small>Slide ${i + 1}</small>${title ? `<h2>${title}</h2>` : ''}${body || (title ? '' : '<p>No text on this slide.</p>')}</section>`;
  }).join('');
  return { html, slides: slides.length };
}

// -> { html, cut?, slides? } or { sheets: [{ name, rows, html, cut }] }. Throws in words for the owner.
export async function officeView(file) {
  const ext = path.extname(file).toLowerCase(), st = await fs.promises.stat(file).catch(() => null);
  if (!st?.isFile()) throw new Error(`Not found: ${file}`);
  if (st.size > MAX_FILE) throw new Error('This file is too big to show here. Download it to read it');
  const data = await fs.promises.readFile(file);
  if (ext === '.csv' || ext === '.tsv') return csv(data.toString('utf8'), ext === '.tsv');
  try { return { '.docx': docx, '.xlsx': xlsx, '.pptx': pptx }[ext](openZip(data)); } catch (e) { throw e instanceof RangeError || e.code ? new Error('This file is damaged, or not really an Office file') : e; }
}
