// ---- tiny markdown ---------------------------------------------------------------
// Links and images in a reply open from here: a web link in a new tab, a local file through
// /api/file (relative paths resolve against `cwd`, the session's folder). A .md opens in the
// file viewer already formatted, an image in the viewer, an .html live in the page viewer (pageview.js), anything else in its own app.
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const MD_EXT = /\.(md|markdown)$/i;
const HTML_EXT = /\.html?$/i;
const PATHISH = /^(?:[a-zA-Z]:[\\/]|file:|\.{0,2}[\\/])?[^\s`*<>|"]*[\\/][^\s`*<>|"\\/]+\.(md|markdown|png|jpe?g|gif|webp|svg|pdf|html?|json|txt|csv|log)$/i;
const fileUrl = (p, cwd) => `/api/file?path=${encodeURIComponent(p)}${cwd ? `&cwd=${encodeURIComponent(cwd)}` : ''}`;
const isWeb = (u) => /^(https?:|mailto:)/i.test(u);
const dirOf = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');
const inlineMarks = (h) => h
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/(^|[\s(])[_*](?!\s)([^_*]+?)(?<!\s)[_*](?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
const localPath = (u) => (/^file:/i.test(u) ? u : u.replace(/#.*$/, '').replace(/:\d+(-\d+)?$/, ''));
function linkHtml(label, u, cwd) {
  if (isWeb(u)) return `<a href="${esc(u)}" target="_blank" rel="noopener">${label}</a>`;
  if (/^(#|javascript:|data:)/i.test(u)) return label;
  const p = localPath(u), hash = /\.html?([?#].+)$/i.exec(u)?.[1]; // page.html#/route opens on that route
  return `<a href="${esc(fileUrl(p, cwd))}" class="flink" data-file="${esc(p)}" data-cwd="${esc(cwd)}"${hash ? ` data-hash="${esc(hash)}"` : ''} title="${esc(p)}">${label}</a>`;
}
// An image is a figure: the picture, its file name small underneath (design/chat-revamp-2026-11-21, Images A).
// `cap` is the label of a link to the same file that stood next to it (mdInline merges the two); otherwise the file name.
// The tooltip has the path, and the alt text when it says more than the file name.
const imgName = (u) => {
  const p = String(u).replace(/[?#].*$/, '').replace(/[\\/]+$/, '');
  if (isWeb(u) && p.split('/').length <= 3) return p.split('/')[2] || u; // a bare host
  const n = p.split(/[\\/]/).pop() || p;
  try { return decodeURIComponent(n); } catch { return n; }
};
function imgHtml(alt, u, cwd, cap = '') {
  if (/^(javascript:|data:)/i.test(u)) return esc(alt);
  const web = isWeb(u) || /^\/refs\//.test(u), p = web ? u : localPath(u); // /refs/…: a photo Luma took of a page (server/eyes.js), served by the deck
  const src = web ? u : fileUrl(p, cwd);
  const name = imgName(p);
  const open = web ? `href="${esc(u)}" target="_blank" rel="noopener"` : `href="${esc(src)}" data-file="${esc(p)}" data-cwd="${esc(cwd)}"`;
  const tip = alt && alt.trim().toLowerCase() !== name.toLowerCase() ? `${alt.trim()}\n${p}` : p;
  return `<a class="fig${web ? '' : ' flink'}" ${open} title="${esc(tip)}"><span class="fig-img"><img src="${esc(src)}" alt="${esc(alt || name)}" loading="lazy" onerror="this.closest('.fig').classList.add('broken')"><span class="fig-miss">${ico('image')}Couldn't load</span></span><span class="fig-cap">${ico('image')}<span>${cap || esc(web && String(alt || '').trim() ? String(alt).trim() : name)}</span></span></a>`; // a web image's file name says nothing (image-1-1024x768.png): its alt does

}
// Figures come out of mdInline wrapped in \u0002 … \u0003, so a paragraph can lift them into a row of their own (md, figRun).
const FIG_RX = /\u0002([\s\S]*?)\u0003/g;
const MD_TARGET = String.raw`\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)`;
const imgKey = (u, cwd) => (isWeb(u) ? u : fxResolve(localPath(u), cwd).full.toLowerCase());
// The merge rule: a link and an image to the same file, side by side (only spaces or a line break between, either order),
// become one figure; the link goes and its label is the caption. A link to another file is left alone.
function mergeFigures(t, cwd, keep, hold) {
  const rx = new RegExp(String.raw`(!?)\[([^\]]*)\]` + MD_TARGET, 'g'), toks = [];
  for (const m of t.matchAll(rx)) toks.push({ img: !!m[1], label: m[2], u: (m[3] || m[4] || '').trim(), at: m.index, end: m.index + m[0].length });
  const ok = (x) => x.u && !/^(#|javascript:|data:)/i.test(x.u) && (x.img || x.label);
  const out = new Map(); // token index -> replacement ('' for the link that goes)
  toks.forEach((im, i) => {
    if (!im.img || !ok(im) || out.has(i)) return;
    for (const j of [i - 1, i + 1]) {
      const ln = toks[j];
      if (!ln || ln.img || out.has(j) || !ok(ln)) continue;
      const [a, b] = j < i ? [ln, im] : [im, ln];
      if (t.slice(a.end, b.at).trim() || imgKey(ln.u, cwd) !== imgKey(im.u, cwd)) continue;
      // the link's label as plain text: code held aside comes back without its tags
      const cap = ln.label.split(/\u0000(\d+)\u0000/).map((s, k) => (k % 2 ? String(keep[s] || '').replace(/<[^>]+>/g, '') : esc(s))).join('');
      out.set(i, hold(`\u0002${imgHtml(im.label, im.u, cwd, cap)}\u0003`)); out.set(j, '');
      return;
    }
  });
  if (!out.size) return t;
  let s = '', at = 0;
  toks.forEach((x, i) => { if (!out.has(i)) return; s += t.slice(at, x.at) + out.get(i); at = x.end; });
  return s + t.slice(at);
}
function mdInline(t, cwd, figs = false) {
  // Code, images and links are held aside first, so bold and italics never reach inside them.
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  // Inside backticks a path may hold spaces ("reports/Expected case SLS-08.md"), so test it with spaces stood in.
  t = t.replace(/`([^`]+)`/g, (_, c) => hold(PATHISH.test(c.trim().replace(/ /g, '_')) ? linkHtml(`<code>${esc(c)}</code>`, c.trim(), cwd) : `<code>${esc(c)}</code>${termBtn(c)}`));
  t = mergeFigures(t, cwd, keep, hold);
  t = t.replace(new RegExp(String.raw`!\[([^\]]*)\]` + MD_TARGET, 'g'), (_, alt, a, b) => hold(`\u0002${imgHtml(alt, a || b, cwd)}\u0003`));
  t = t.replace(new RegExp(String.raw`\[([^\]]+)\]` + MD_TARGET, 'g'), (_, label, a, b) => hold(linkHtml(inlineMarks(esc(label).replace(/\u0000(\d+)\u0000/g, (m, i) => keep[i])), a || b, cwd)));
  t = t.replace(/\bhttps?:\/\/[^\s<>()\u0000]+[^\s<>().,;:!?'"\u0000]/g, (u) => hold(linkHtml(esc(u), u, cwd)));
  const html = inlineMarks(esc(t)).replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
  return figs ? html : html.replace(/[\u0002\u0003]/g, '');
}
// A paragraph with figures: its text stays a paragraph, its figures sit side by side in a row that wraps, in their order.
function figRun(html) {
  if (!html.includes('\u0002')) return `<p>${html}</p>`;
  let out = '', run = [];
  const flush = () => { if (run.length) { out += `<div class="figs${run.length > 1 ? ' multi' : ''}">${run.join('')}</div>`; run = []; } };
  html.split(FIG_RX).forEach((part, k) => {
    if (k % 2) { run.push(part); return; }
    if (!part.trim()) return;
    flush(); out += `<p>${part.trim()}</p>`;
  });
  flush();
  return out;
}
// A link and an image to the same file one blank line apart count as side by side: the blank line between them is dropped.
// Only when the link is its whole paragraph: a link inside a sentence ("See the [light version](x)") stays, and the
// image after it shows on its own. `prev` is the paragraph so far (its lines), `next` and `after` the two lines past the blank.
function pairAcross(prev, next, after, cwd) {
  const p = prev.join(' ').trim();
  if (!p || !next) return false;
  const tok = String.raw`(!?)\[[^\]]*\]` + MD_TARGET;
  const end = new RegExp(tok + String.raw`\s*$`).exec(p), start = new RegExp(String.raw`^\s*` + tok).exec(next);
  if (!end || !start || end[1] === start[1]) return false;
  const whole = (t) => new RegExp(String.raw`^\s*\[[^\]]*\]` + MD_TARGET + String.raw`\s*$`).test(t);
  if (end[1] ? !(whole(next) && !(after || '').trim()) : !whole(p)) return false; // the link's paragraph holds the link alone
  const a = (end[2] || end[3] || '').trim(), b = (start[2] || start[3] || '').trim();
  return !!a && !!b && imgKey(a, cwd) === imgKey(b, cwd);
}
function md(src, cwd = '') {
  const lines = String(src ?? '').split('\n');
  let html = '', inCode = false, code = '', lang = '', list = null, para = [], table = null, quote = [];
  const inline = (t) => mdInline(t, cwd);
  const flushPara = () => { if (para.length) { html += figRun(mdInline(para.join(' '), cwd, true)); para = []; } };
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  const flushQuote = () => { if (quote.length) { html += `<blockquote>${md(quote.join('\n'), cwd).replace(/^<div class="md">|<\/div>$/g, '')}</blockquote>`; quote = []; } };
  const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const flushTable = () => {
    if (!table) return;
    const rows = table; table = null;
    const sep = rows[1] && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(rows[1]);
    if (!sep) { para.push(...rows.map((r) => r.trim())); flushPara(); return; }
    const align = cells(rows[1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
    const td = (tag, c, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ''}>${inline(c)}</${tag}>`;
    html += `<div class="tbl"><table><thead><tr>${cells(rows[0]).map((c, i) => td('th', c, i)).join('')}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${cells(r).map((c, i) => td('td', c, i)).join('')}</tr>`).join('')}</tbody></table></div>`;
  };
  const flushAll = () => { flushPara(); closeList(); flushTable(); flushQuote(); };
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    if (/^\s*```/.test(raw)) { flushAll(); if (inCode) { html += `</code></pre>${termBtn(code, lang)}`; inCode = false; } else { html += '<pre><code>'; inCode = true; code = ''; lang = raw.trim().slice(3).trim().split(/\s/)[0]; } continue; }
    if (inCode) { html += esc(raw) + '\n'; code += raw + '\n'; continue; }
    if (/^\s*\|/.test(raw)) { if (!table) { flushPara(); closeList(); flushQuote(); table = []; } table.push(raw); continue; }
    flushTable();
    const q = raw.match(/^\s*>\s?(.*)/);
    if (q) { flushPara(); closeList(); quote.push(q[1]); continue; }
    flushQuote();
    const h = raw.match(/^(#{1,6})\s+(.*)/);
    if (h) { flushPara(); closeList(); const n = Math.min(h[1].length, 4); html += `<h${n}>${inline(h[2].replace(/\s+#+\s*$/, ''))}</h${n}>`; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) { flushPara(); closeList(); html += '<hr>'; continue; }
    const ul = raw.match(/^\s*[-*+]\s+(.*)/), ol = raw.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) { flushPara(); const kind = ul ? 'ul' : 'ol'; if (list !== kind) { closeList(); html += `<${kind}>`; list = kind; } html += `<li>${inline((ul || ol)[1].replace(/^\[([ xX])\]\s+/, (m, x) => (x === ' ' ? '☐ ' : '☑ ')))}</li>`; continue; }
    if (!raw.trim()) { if (para.length && pairAcross(para, lines[li + 1], lines[li + 2], cwd)) continue; flushPara(); closeList(); continue; }
    closeList(); para.push(raw.trim());
  }
  flushAll(); if (inCode) html += '</code></pre>';
  return `<div class="md">${html}</div>`;
}

// ---- readable: an agent's summary or question context shaped for scanning (review inbox) -----------------------------
// Agents are asked to write "answer line, then labelled groups of short bullets" (server/classes.js), but older items
// are prose. Both are shaped here before md(): the first sentence becomes a large lead, "Label:" at the start of a
// paragraph or on its own line becomes a section label, "- Label: text" bullets get a bold label, and bare file names
// become code chips. The text itself is never changed or cut.
const LABEL_RX = /^(?:\*\*)?(\p{L}[\p{L}\p{N} '’+&/-]{0,30}?)(?:\*\*)?:(?:\*\*)?(?:\s+(.*))?$/u;
const isLabel = (l) => l.length <= 32 && l.trim().split(/\s+/).length <= 4 && !/https?$/i.test(l);
const FILE_RX = /(^|[\s(“"'])((?:[\w.-]+[\\/])*[\w-][\w.-]*\.(?:js|cjs|mjs|ts|tsx|jsx|css|html?|json|md|py|xml|png|jpe?g|gif|svg|webp|pdf|xlsx|csv|figcraft|ndjson|txt|log))(?=[\s),.;:!?”"']|$)/gi;
const ABBR = new Set(['e.g', 'i.e', 'vs', 'etc', 'dll', 'dsb', 'mis', 'no', 'hlm', 'mr', 'dr', 'st']);
function chipFiles(line) { // outside backticks and link targets only
  return line.split(/(`[^`]*`|\]\([^)]*\)|https?:\/\/\S+)/).map((part, i) => (i % 2 ? part : part.replace(FILE_RX, '$1`$2`'))).join('');
}
function firstSentence(text) {
  const rx = /[.!?](?=\s+\S)/g;
  for (let m; (m = rx.exec(text));) {
    const before = text.slice(0, m.index + 1);
    if ((before.match(/`/g) || []).length % 2 || (before.match(/\[/g) || []).length !== (before.match(/\]/g) || []).length) continue;
    const word = (text.slice(0, m.index).match(/[\p{L}\p{N}.]+$/u) || [''])[0].toLowerCase();
    if (word.length <= 1 || ABBR.has(word)) continue; // "e.g.", "13.", "A."
    return [before, text.slice(m.index + 1).trim()];
  }
  return [text, ''];
}
// ownLine: only a label alone on its line becomes a label; "Aku cuma buat ngobrol: ..." stays a sentence (Luma's chat answers)
function readable(src, cwd = '', { lead = true, ownLine = false } = {}) {
  const lines = String(src ?? '').replace(/\r/g, '').trim().split('\n');
  const out = [];
  let inCode = false, prevBlank = true, leadHtml = '';
  for (let i = 0; i < lines.length; i++) {
    let raw = lines[i];
    if (/^\s*```/.test(raw)) { inCode = !inCode; out.push(raw); prevBlank = false; continue; }
    if (inCode || /^\s*[|>#]/.test(raw)) { out.push(raw); prevBlank = !raw.trim(); continue; }
    if (!raw.trim()) { out.push(''); prevBlank = true; continue; }
    raw = chipFiles(raw);
    const li = raw.match(/^(\s*(?:[-*+]|\d+[.)])\s+)(.*)$/);
    if (li) {
      const m = li[2].match(LABEL_RX);
      out.push(m && m[2] && isLabel(m[1]) && !li[2].startsWith('**') ? `${li[1]}**${m[1]}:** ${m[2]}` : raw);
      prevBlank = false; continue;
    }
    const t = raw.trim();
    const bold = t.match(/^\*\*([^*]{1,40})\*\*:?$/);
    const m = bold ? null : t.match(LABEL_RX);
    const first = lead && !out.some((l) => l.trim()); // "Done: ..." as the very first line stays the lead
    if (bold || (m && isLabel(m[1]) && (!m[2] || (!ownLine && prevBlank && !first)))) { // a label: on its own line, or opening a paragraph
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(`#### ${bold ? bold[1] : m[1]}`);
      if (m && m[2]) out.push(m[2]);
      prevBlank = !(m && m[2]); continue;
    }
    out.push(raw); prevBlank = false;
  }
  if (lead) { // the first block, when it is a plain paragraph, gives up its first sentence as the lead
    const start = out.findIndex((l) => l.trim());
    if (start >= 0 && !/^\s*([-*+]\s|\d+[.)]\s|[|>#]|```)/.test(out[start])) {
      let end = start; while (end + 1 < out.length && out[end + 1].trim() && !/^\s*([-*+]\s|\d+[.)]\s|[|>#]|```)/.test(out[end + 1])) end++;
      let [first, rest] = firstSentence(out.slice(start, end + 1).map((l) => l.trim()).join(' '));
      // "Beres." / "Done." alone says nothing: the sentence after it joins the lead
      if (rest && first.replace(/[*`]/g, '').trim().split(/\s+/).length <= 2) { const [b, r2] = firstSentence(rest); first = `${first} ${b}`; rest = r2; }
      if (first.length <= 280) {
        leadHtml = `<p class="lead"><span class="mk">${mdInline(first, cwd)}</span></p>`;
        out.splice(start, end - start + 1, ...(rest ? [rest] : []));
      }
    }
  }
  return `<div class="md readable">${markUp(leadHtml + md(out.join('\n'), cwd).replace(/^<div class="md">|<\/div>$/g, ''))}</div>`;
}
// Highlights for scanning: a section label gets a tone from its name (bad news amber/red, checks green, changes blue),
// and counts like "42 pass", "1 failed", "3 skipped" get a marker in their colour ("0 failed" reads as good news).
// Only text outside tags, code and links is touched; the words stay as written.
const TONE_RX = [
  ['err', /^(fail|failed|failing|errors?|broken|gagal|error)\b/i],
  ['warn', /^(not done|not checked|risks?|known issues?|issues?|problems?|blocked|caveats?|open|todo|left|bad news|belum|risiko|masalah|kendala|catatan risiko|yang belum)\b/i],
  ['ok', /^(checked|verified|verification|tested|tests?|passed|done|works?|dicek|dicheck|diuji|teruji|hasil cek|sudah|selesai)\b/i],
  ['info', /^(what changed|changed|changes|plan|what i found|found|findings?|fixed|built|perubahan|yang berubah|rencana|temuan|diperbaiki)\b/i],
];
const COUNT_RX = /\b(\d+)(\s*\/\s*\d+)?\s+(pass(?:ed|es|ing)?|ok|green|lulus|berhasil|fail(?:ed|s|ing|ures?)?|errors?|gagal|skip(?:ped|s)?|warnings?|dilewati)\b/gi;
function markUp(html) {
  html = html.replace(/<h4>(.*?)<\/h4>/g, (m, t) => {
    const hit = TONE_RX.find(([, rx]) => rx.test(t.replace(/<[^>]+>/g, '').trim()));
    return hit ? `<h4 class="tone-${hit[0]}">${t}</h4>` : m;
  });
  let skip = 0; // inside <code>, <a> or <pre>
  return html.split(/(<[^>]+>)/).map((part, i) => {
    if (i % 2) { const t = part.match(/^<(\/?)(code|a|pre)\b/i); if (t) skip += t[1] ? -1 : 1; return part; }
    if (skip > 0 || !/\d/.test(part)) return part;
    return part.replace(COUNT_RX, (m, n, of, word) => {
      const w = word.toLowerCase();
      const tone = /^(pass|ok|green|lulus|berhasil)/.test(w) ? 'ok' : /^(skip|warn|dilewati)/.test(w) ? 'warn' : 'err';
      return `<mark class="cnt ${+n === 0 && tone !== 'ok' ? 'ok' : tone}">${m}</mark>`;
    });
  }).join('');
}

