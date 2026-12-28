// ---- Mode Tanya on the page (plans/mode-tanya.md, phase 2) ------------------------------------------------------------------
// A chat (session.kind 'chat', answered by "Luma", server/chat.js) reads as a chat: your message in a bubble on the right,
// Luma's answer as plain prose on the left (owner's pick 2026-12-20). The answer streams in as `delta` events
// ({ sessionId, from, text, think? }, at most every 50 ms): they go into S.stream, and only the one live node of the open
// chat is painted again (paintStream), never the transcript (renderLog redraws every part it was given, see typing-lag-audit).
// The whole answer lands in the log as a `text` entry when it is done; the live node then gives way to the normal reply.
const isChat = (s) => s?.kind === 'chat';
// Luma's face (owner 12-21, S-752, design 4 "Bola"): a ball drawn in ASCII, shaded .:-=+*#%@ like the Senja sun on Home,
// with two white eyes; a nakama is a square aura with no glyph. LF_N frames of the ball with the light at another spot of
// one orbit sit in a strip that CSS steps through (section 29), so the light goes round the ball: slowly when idle, fast in
// `think` (no words yet, the eyes look around too) and `busy` (session head while it answers), `talk` (words coming) bobs.
// The ball is drawn at 10 px type in a 60 px box and scaled to --lf (--lf-k), so it stays crisp at 20 px. st: '' | 'think'
// | 'talk' | 'busy'. seed (a number, e.g. the answer's time) shifts the blink, so faces on one screen do not all blink
// together; nothing is random, so a redraw gives the same HTML and patchLog leaves the node alone.
const LF_N = 16, LF_RAMP = ' .:-=+*#%@';
const lfStrips = {};
// Settings > Look draws a bigger one with more characters (ui/js/settings-view.js).
function lumaBall(C = 10, R = 6, px = 60) {
  if (lfStrips[px]) return lfStrips[px];
  const cw = px / C, ch = px / R, r = px / 2, frames = []; // 10 x 6 characters of 6 x 10 px: a 60 px square
  for (let k = 0; k < LF_N; k++) {
    const a = -2.3 + (k * 2 * Math.PI) / LF_N, lx = Math.cos(a) * .8, ly = Math.sin(a) * .8, n = Math.hypot(lx, ly, .62); // frame 0: light from the top left
    const rows = [];
    for (let y = 0; y < R; y++) {
      let row = '';
      for (let x = 0; x < C; x++) {
        const nx = ((x + .5) * cw - r) / r, ny = ((y + .5) * ch - r) / r, d = nx * nx + ny * ny;
        if (d > 1) { row += ' '; continue; }
        const b = .3 + .7 * Math.max(0, (nx * lx + ny * ly + Math.sqrt(1 - d) * .62) / n);
        row += LF_RAMP[Math.max(1, Math.min(9, Math.round(b * 9)))];
      }
      rows.push(row);
    }
    frames.push(`<b>${rows.join('\n')}</b>`);
  }
  return (lfStrips[px] = frames.join(''));
}
const lumaFace = (px = 20, st = '', seed = 0) => `<span class="luma-face${st ? ` lf-${st}` : ''}" style="--lf:${px}px;--lf-k:${+(px / 60).toFixed(4)};--lf-d:-${(Math.abs(Math.floor(seed / 997)) % 70) / 10}s" aria-hidden="true"><span class="lf-ball"><span class="lf-strip">${lumaBall()}</span></span><i></i><i></i></span>`;

// Luma's answers in colour (owner 12-20: "kasih warna biar gampang dicerna"): readable() (markdown.js) turns "Label:" lines
// into labels, bare file names into chips and counts into marks; a label that gives the pick ("Saranku:", "Intinya:") then
// gets the pick tone. The CSS (.lmd, section 29): colour in the labels only, no boxes (owner 12-22, design 1 "Polos").
const PICK_RX = /^(saran(ku|nya)?|pilihan(ku)?|rekomendasi(ku)?|intinya|kesimpulan(nya)?|jawaban(nya)?|my pick|i recommend|recommendation|i'?d pick|bottom line|short answer|tl;?dr)\b/i;
function chatHtml(text, cwd = '') {
  const { body, gals } = chatGalleries(chatNext(text).body.replace(PAREN_URL, (u) => u.replace(/\(/g, '%28').replace(/\)/g, '%29')));
  return chatLinks(readable(body, cwd, { lead: false, ownLine: true }).replace(/^<div class="md readable">|<\/div>$/g, '')
    .replace(/<h4>(.*?)<\/h4>/g, (m, t) => (PICK_RX.test(t.replace(/<[^>]+>/g, '').trim()) ? `<h4 class="tone-pick">${t}</h4>` : m))
    .replace(/<li><b>([^<]{1,40}:)<\/b>/g, '<li><b class="lbl">$1</b>') // a bullet's "Label:"
    .replace(/<blockquote>/g, `<blockquote>${ico('alert')}`))
    .replace(/<p>\u0004(\d+)\u0004<\/p>/g, (_, i) => galleryHtml(gals[i], cwd));
}
const CHAT_MEMO = new Map(); // finished answers only; the one being written is drawn fresh (paintStream)
function chatMd(text, cwd = '') {
  const k = `${cwd}\u0000${text}`;
  let h = CHAT_MEMO.get(k);
  if (h === undefined) { if (CHAT_MEMO.size > 500) CHAT_MEMO.clear(); h = `<div class="md lmd">${chatHtml(text, cwd)}</div>`; CHAT_MEMO.set(k, h); }
  return h;
}

// ---- Links, sources, pictures and next steps in an answer (owner 12-22, S-840: "gak ada link referensi"; plans/luma-brainstorm.md
// phase 2, design 1 "Polos"). The prompt (server/chat.js) says how Luma writes them:
//   [site](address) after a fact      a small tag with the site's name; its page is listed under the answer (chatSourcesHtml)
//   [Name](address)                   a link with an arrow: it opens outside Luma
//   1. [Name](page): why + ![](pic)   two or more in a row: a gallery, each picture a way to its page
//   >> a | b | c, the last line       buttons that send the words as your next message (chatNextHtml)
const PAREN_URL = /(?<=\]\()https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)+(?=\))/g; // .../wiki/Anora_(film): its brackets would end the link early
const unesc = (h) => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
// one page, however its address was written: no scheme, www, hash, tracking or closing slash
const pageKey = (u) => { try { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/.test(k)) x.searchParams.delete(k); return decodeURI(`${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}${x.search}`).toLowerCase(); } catch { return String(u); } };

// The answer without its last ">> a | b" line, and those next steps. While it is being written the half line is held back too.
function chatNext(text) {
  const m = /(?:^|\n)[ \t]*>(?:>[ \t]*([^\n]*))?\s*$/.exec(text);
  if (!m) return { body: text, next: [] };
  return { body: text.slice(0, m.index), next: [...new Set((m[1] || '').split('|').map((x) => x.replace(/[*`]/g, '').trim()).filter((x) => x && x.length <= 80))].slice(0, 3) };
}
function chatNextHtml(next) {
  return next.length ? `<div class="nx">${next.map((x) => `<button type="button" class="nxb" data-say="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : '';
}
async function chatSayNext(btn) {
  const sid = S.sel.session, all = $$('.nxb', btn.parentElement);
  all.forEach((b) => { b.disabled = true; });
  try { await api('POST', `/api/sessions/${sid}/message`, { text: btn.dataset.say }); }
  catch (e) { toast(e.message, true); all.forEach((b) => { b.disabled = false; }); }
}

// "Name, its picture, why" blocks, two or more in a row, become one gallery: { body: the text with a mark in their place, gals }.
// The why stands after the name, or in a line of its own before or after the picture (as Luma wrote it before 12-22).
const GAL_HEAD = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*)?(?:\d+[.)]\s*)?\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)(?:\*\*)?\s*[:.,–—-]*\s*(.*)$/;
const GAL_PIC = /^\s*!\[([^\]]*)\]\(<?([^)\s>]+)>?\)\s*$/;
const GAL_TEXT = /^\s*(?![-*+>|#!]|\d+[.)]\s|```)(?!.*:\s*$)\S/; // a plain line: no list, label, note, table, picture
function chatGalleries(text) {
  const L = text.split('\n'), out = [], gals = [];
  const skip = (i) => { while (i < L.length && !L[i].trim()) i++; return i; };
  const at = (i) => { // the block that starts at line i, or null
    const h = GAL_HEAD.exec(L[i] || '');
    if (!h) return null;
    let why = h[3].trim(), j = skip(i + 1);
    if (!why && GAL_TEXT.test(L[j] || '') && !GAL_HEAD.test(L[j]) && GAL_PIC.test(L[skip(j + 1)] || '')) { why = L[j].trim(); j = skip(j + 1); }
    const p = GAL_PIC.exec(L[j] || '');
    return p ? { t: h[1], u: h[2], why, alt: p[1], src: p[2], end: j + 1 } : null;
  };
  let code = false;
  for (let i = 0; i < L.length;) {
    if (/^\s*```/.test(L[i])) code = !code;
    const run = [];
    let j = i, after = false;
    for (let b; !code && (b = at(j)); j = skip(b.end)) {
      const k = skip(b.end); // the line after the picture is this one's why when the next block follows it, or the one before had its why there
      if (!b.why && GAL_TEXT.test(L[k] || '') && !GAL_HEAD.test(L[k]) && (after || at(skip(k + 1)))) { b.why = L[k].trim(); b.end = k + 1; after = true; }
      run.push(b);
    }
    if (run.length < 2) { out.push(L[i++]); continue; }
    gals.push(run); out.push('', `\u0004${gals.length - 1}\u0004`, ''); i = run[run.length - 1].end;
  }
  return { body: out.join('\n'), gals };
}
function galleryHtml(run, cwd) {
  const src = (u) => (isWeb(u) || /^\/refs\//.test(u) ? u : /^(javascript|data):/i.test(u) ? '' : fileUrl(localPath(u), cwd));
  return `<div class="gal">${run.map((b, i) => `<div class="g"><a class="gi" href="${esc(b.u)}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><img src="${esc(src(b.src))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('miss')"><span class="gm">${ico('image')}${esc(hostOf(b.u))}</span></a><a class="gt" href="${esc(b.u)}" target="_blank" rel="noopener" title="${esc(b.u)}"><span class="gn">${i + 1}</span><b>${esc(b.t.replace(/[*`]/g, ''))}</b>${ico('external')}</a><span class="gs">${esc(hostOf(b.u))}</span>${b.why ? `<span class="gd">${chatLinks(mdInline(b.why.replace(/^\p{Ll}/u, (c) => c.toUpperCase()), cwd))}</span>` : ''}</div>`).join('')}</div>`;
}

// Web links of an answer: a label that is only the site's name (or a number) is a source tag, a bare address is cut to what
// says something, every other link gets the arrow. Brackets around tags go: "Anora ([oscars.org](…))" reads "Anora oscars.org".
const squash = (t) => t.toLowerCase().replace(/^https?:\/\/|^www\./g, '').replace(/[^\p{L}\p{N}]/gu, '');
function isCite(label, u) {
  const h = hostOf(u), t = squash(unesc(label.replace(/<[^>]+>/g, '')));
  if (!h || !t || label.includes('<code')) return false;
  return /^\d{1,2}$/.test(t) || /^(sumber|source|link|disini|here)$/.test(t) || t === squash(h) || h.split('.').slice(0, -1).some((p) => squash(p) === t);
}
function chatLinks(html) {
  return html.replace(/<a href="(https?:[^"]+)" target="_blank" rel="noopener">(.*?)<\/a>/g, (m, u, label) => {
    const url = unesc(u), h = hostOf(url);
    if (label !== u && isCite(label, url)) return `<a class="cite" href="${u}" target="_blank" rel="noopener" title="${u}">${/^(\d{1,2}|sumber|source|link|di ?sini|here)$/i.test(label.trim()) || label.includes('<') ? esc(h) : label}</a>`;
    if (label === u) { const t = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''); label = esc(t.length > 48 ? `${t.slice(0, 47)}…` : t); }
    return `<a class="xl" href="${u}" target="_blank" rel="noopener" title="${u}">${label}<span class="xi">\u2060${ico('external')}</span></a>`;
  }).replace(/\s*[([]((?:<a class="cite"[^>]*>[^<]*<\/a>(?:\s*[,;·&]\s*|\s+)?)+)[)\]]/g, (m, x) => ' ' + x.replace(/<\/a>\s*[,;·&]\s*/g, '</a> ').trim())
    .replace(/((?:\s*<a class="cite"[^>]*>[^<]*<\/a>)+)\.(?=\s|<|$)/g, '.$1'); // the full stop belongs to the sentence, not after the tag
}

// The sources under an answer. pages: what the web steps of this chat brought back (tool_result.pages, server/chat.js webPages),
// which names the pages. The tags of the answer count; an answer with no web link at all shows what Luma opened, or else what
// its search found, and says so: those were read, not cited.
const SRC_WORDS = { id: { cite: 'Sumber', open: 'Halaman yang dibuka', found: 'Hasil pencarian', loose: 'nggak ada di hasil pencarian, cek dulu', more: (n) => `Tampilkan ${n} lagi`, less: 'Ringkas' }, en: { cite: 'Sources', open: 'Pages opened', found: 'Search results', loose: 'not in the search results, check it', more: (n) => `Show ${n} more`, less: 'Show fewer' } };
const SRC_CAP = 4;
function chatSourcesHtml(s, i, html, last) {
  const entries = S.logs[s.id] || [], base = entries.base || 0, names = new Map(), use = {}, open = [], found = []; let yours = '';
  let turn = i - base; // where this answer's turn starts: your last message before it
  while (turn > 0 && entries[turn]?.kind !== 'user') turn--;
  for (let n = 0; n < Math.min(entries.length, i - base); n++) {
    const e = entries[n];
    if (e.kind === 'tool') use[e.toolUseId] = e.tool;
    else if (e.kind === 'user') yours += ` ${e.text}`;
    for (const p of (e.kind === 'tool_result' && e.pages) || []) {
      const k = pageKey(p.u);
      if (p.t || !names.has(k)) names.set(k, p.t || '');
      if (n > turn) (use[e.toolUseId] === 'WebSearch' ? found : open).push(p.u);
    }
  }
  const cited = [...html.matchAll(/<a class="cite" href="([^"]+)"/g)].map((m) => unesc(m[1]));
  const linked = /<a class="(?:xl|gi)"/.test(html);
  const kind = cited.length ? 'cite' : !last || linked ? '' : open.length ? 'open' : found.length ? 'found' : '';
  if (!kind) return '';
  const w = SRC_WORDS[s.lang === 'en' ? 'en' : 'id'], seen = new Set();
  const list = (kind === 'cite' ? cited : kind === 'open' ? open : found.slice(0, 6)).filter((u) => !seen.has(pageKey(u)) && seen.add(pageKey(u)));
  const key = `${s.id}:src:${i}`, all = S.ui.full.has(key);
  const row = (u) => {
    const loose = kind === 'cite' && names.size > 0 && !names.has(pageKey(u)) && !yours.includes(u); // an address no web step gave: it may be made up
    const h = hostOf(u), path = decodeSafe(u.replace(/^https?:\/\/[^/]+\/?/, '').replace(/[?#].*$/, '').replace(/\/$/, ''));
    let icon = ''; try { icon = new URL('/favicon.ico', u).href; } catch { /* a letter then */ }
    return `<li><a class="src" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(u)}"><span class="sfav" aria-hidden="true">${esc(h[0] || '?')}${icon ? `<img src="${esc(icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onload="this.naturalWidth > 1 && this.parentNode.classList.add('ok')" onerror="this.remove()">` : ''}</span><span class="stx"><b>${esc(pageName(names.get(pageKey(u)), path, h))}</b><span${loose ? ' class="loose"' : ''}>${esc(h)}${loose ? ` · ${w.loose}` : ''}</span></span>${ico('external')}</a></li>`;
  };
  const more = list.length - SRC_CAP;
  return `<div class="srcs"><h5>${w[kind]}</h5><ul>${(all ? list : list.slice(0, SRC_CAP)).map(row).join('')}</ul>${more > 0 ? `<button type="button" class="src-more" data-full="${key}" aria-expanded="${all}">${all ? w.less : w.more(more)}</button>` : ''}</div>`;
}
const pathName = (p) => p.split('/').pop().replace(/\.(md|html?|php|aspx?)$/i, '').replace(/[-_]+/g, ' ').trim(); // "previous-releases" reads "previous releases"
// A search's title is sometimes only the site ("Watch CBS News"): then the words of the address say more, when it has some.
function pageName(title, path, h) {
  const own = String(title || '').split(/\s+/).filter((x) => squash(x) && !squash(h).includes(squash(x))), slug = pathName(path);
  const t = own.length > 1 || slug.split(' ').length < 3 ? title || slug || h : slug;
  return t.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}
const decodeSafe = (t) => { try { return decodeURIComponent(t); } catch { return t; } };
// One answer of Luma's: the text, its sources, and under the newest one its next steps. last: the last words of this turn;
// newest: nothing came after them and Luma is done.
function chatSayHtml(s, e, i, last, newest) {
  const h = chatMd(e.text, s.cwd);
  return h + chatSourcesHtml(s, i, h, last) + (newest && !e.stopped ? chatNextHtml(chatNext(e.text || '').next) : '');
}

// sessionId -> { text, think, base, at }. base: the characters of the answer this page never got (opened mid-answer), so the
// next delta's `from` is checked against base + text.length; at: when the answer started on this page (the Thinking seconds).
S.stream = {};
function onDelta(d) {
  if (!d?.sessionId || typeof d.text !== 'string') return;
  const st = (S.stream[d.sessionId] ||= { text: '', think: '', base: 0, tbase: 0, at: Date.now() });
  const k = d.think ? 'think' : 'text', bk = d.think ? 'tbase' : 'base';
  const have = st[bk] + st[k].length, from = Number(d.from) || 0;
  if (from === 0) { st[k] = d.text; st[bk] = 0; } // a new answer (or its thinking) starts at 0
  else if (from <= have && from >= st[bk]) st[k] = st[k].slice(0, from - st[bk]) + d.text; // the next piece (or one sent again)
  else { st[k] = d.text; st[bk] = from; } // a gap: this page joined late; what it missed is shown as "…"
  streamSoon(d.sessionId);
}
// A new message of yours or a finished answer ends what was streaming (log 'user' / 'text' entries, connect.js).
function streamEnd(sessionId) { delete S.stream[sessionId]; }

let streamFrame = 0;
function streamSoon(sid) {
  if (sid !== S.sel.session || S.view !== 'sessions' || streamFrame) return;
  streamFrame = requestAnimationFrame(() => { streamFrame = 0; paintStream(S.sel.session); });
}
// The open chat's live node: the answer so far as markdown, or the status row (below) until the first words. One node, its
// own innerHTML; the transcript around it is not touched. The log follows the text down while you are at its bottom.
// Called on every delta and on every redraw of the chat (renderLog): the session's open tool lives on the session, not in
// the stream, and the row's parts are written only when they change, so the icon keeps moving.
function paintStream(sid) {
  const log = $('#log'), live = log && log.querySelector('.clive[data-live]');
  if (!live || live.dataset.live !== sid) return;
  const st = S.stream[sid], s = S.sessions.find((x) => x.id === sid);
  const text = st?.text || '', body = $('.cbody', live);
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const md0 = text ? (st.base ? '…' : '') + text : '';
  if (body._md !== md0) { body._md = md0; body.innerHTML = md0 ? chatHtml(md0, s?.cwd || '') : ''; }
  live.classList.toggle('has-text', !!text);
  paintChatStatus(live, s, st);
  if (atBottom) log.scrollTop = log.scrollHeight;
}

// ---- Status while Luma works (phase 5, owner's pick 12-21: design 1 "Garis", design/mode-tanya-status-2026-12-21): one quiet
// line, a moving icon in Luma's violet, then plain words and the seconds. Berpikir: a spark that breathes; reading the
// project's files: an open book turning a page; searching the web: a magnifier sweeping; opening a page: a globe rolling.
// Not the work session's tail (no kind label, no spinner, no left rule). The steps already done fold into one grey line over
// the answer ("Membaca 3 file · Mencari 2 kali"), which opens into the list (chatStepsHtml). Words follow the chat's language.
const CHAT_IC = {
  think: '<path class="spark" d="M11 4.5c.7 4.6 2.9 6.8 7.5 7.5-4.6.7-6.8 2.9-7.5 7.5-.7-4.6-2.9-6.8-7.5-7.5 4.6-.7 6.8-2.9 7.5-7.5z"/><path class="twinkle" d="M19 2.5v5M16.5 5h5"/>',
  read: '<path d="M12 6.5C10.4 5.2 7.8 4.5 3.5 4.5v13c4.3 0 6.9.7 8.5 2"/><path d="M12 6.5c1.6-1.3 4.2-2 8.5-2v13c-4.3 0-6.9.7-8.5 2"/><path d="M12 6.5v13"/><path class="leaf" d="M12 6.5c1.4-1 3.4-1.6 6.5-1.8v12.6c-3.1.2-5.1.8-6.5 1.8z"/>',
  search: '<g class="lens"><circle cx="10.5" cy="10.5" r="5.5"/><path d="M14.6 14.6l4.6 4.6"/></g>',
  web: '<circle cx="12" cy="12" r="8.5"/><path d="M3.8 9.5h16.4M3.8 14.5h16.4" opacity=".55"/><ellipse class="mer" cx="12" cy="12" rx="4" ry="8.5"/><ellipse class="mer b" cx="12" cy="12" rx="4" ry="8.5"/>',
};
const chatIc = (k, still) => `<svg class="cic${still ? ' cic-s' : ''}" viewBox="0 0 24 24" aria-hidden="true">${CHAT_IC[k] || CHAT_IC.think}</svg>`;
const CHAT_WORDS = {
  id: { think: 'Berpikir', Read: 'Membaca', Grep: 'Mencari', Glob: 'Mencari file', WebSearch: 'Mencari', WebFetch: 'Membuka', inProj: 'di proyek', secs: (n) => `${n} dtk`,
    sum: { Read: (n) => `Membaca ${n} file`, Grep: (n) => `Mencari di proyek ${n} kali`, WebSearch: (n) => `Mencari ${n} kali`, WebFetch: (n) => `Membuka ${n} halaman` } },
  en: { think: 'Thinking', Read: 'Reading', Grep: 'Searching for', Glob: 'Finding files', WebSearch: 'Searching the web for', WebFetch: 'Opening', inProj: 'in the project', secs: (n) => `${n}s`,
    sum: { Read: (n) => `Read ${n} file${n === 1 ? '' : 's'}`, Grep: (n) => `Searched the project ${n} time${n === 1 ? '' : 's'}`, WebSearch: (n) => `Searched the web ${n} time${n === 1 ? '' : 's'}`, WebFetch: (n) => `Opened ${n} page${n === 1 ? '' : 's'}` } },
};
// seeing a page (server/eyes.js): look, a photo of it from a browser in the background; chrome, a step in the owner's Chrome
Object.assign(CHAT_WORDS.id, { look: 'Melihat', chrome: 'Melihat', viaChrome: 'di Chrome kamu', inChrome: 'Melihat halaman di Chrome kamu' });
Object.assign(CHAT_WORDS.en, { look: 'Looking at', chrome: 'Looking at', viaChrome: 'in your Chrome', inChrome: 'Looking at the page in your Chrome' });
CHAT_WORDS.id.sum.look = (n) => `Melihat ${n} situs`;
CHAT_WORDS.id.sum.chrome = (n) => `${n} langkah di Chrome kamu`;
CHAT_WORDS.en.sum.look = (n) => `Looked at ${n} site${n === 1 ? '' : 's'}`;
CHAT_WORDS.en.sum.chrome = (n) => `${n} step${n === 1 ? '' : 's'} in your Chrome`;
const chatToolKind = (name) => (name === 'mcp__eyes__look' ? 'look' : String(name || '').startsWith('mcp__claude-in-chrome__') ? 'chrome' : name === 'Glob' ? 'Grep' : name);
const chatWords = (s) => CHAT_WORDS[s?.lang === 'en' ? 'en' : 'id'];
const chatSecs = (ms, s) => (ms < 0 ? '' : ms < 60e3 ? chatWords(s).secs(Math.floor(ms / 1000)) : fmtDur(ms));
// A tool step as the status says it: the icon's kind and the words. text: the step's summary (server toolSummary): the
// file's path for Read, "pattern in path" for Grep and Glob, the query for WebSearch, the address for WebFetch.
function chatStep(name, text, s) {
  const w = chatWords(s), t = String(text || '');
  const q = (x) => `<span class="q">“${esc(x)}”</span>`;
  if (name === 'Read') return { k: 'read', h: `${w.Read} <code class="cf">${esc(baseName(t) || t)}</code>`, tip: t }; // the file chip of the answers (.md a.flink code)
  if (name === 'Grep' || name === 'Glob') {
    const at = t.lastIndexOf(' in '), pat = at > 0 ? t.slice(0, at) : t;
    return { k: 'read', h: name === 'Grep' ? `${w.Grep} ${q(pat)} ${w.inProj}` : `${w.Glob} <code>${esc(pat)}</code>`, tip: t };
  }
  if (name === 'WebSearch') return { k: 'search', h: `${w.WebSearch} ${q(t)}`, tip: t };
  const kind = chatToolKind(name);
  if (kind === 'WebFetch' || kind === 'look' || kind === 'chrome') {
    let host = ''; try { host = new URL(t).host.replace(/^www\./, ''); } catch { /* not a URL */ }
    if (kind === 'chrome' && !t) return { k: 'web', h: w.inChrome, tip: '' }; // a zoom, a scroll: the page is open already
    return { k: 'web', h: `${w[kind]} <span class="dom">${esc(host || t)}</span>${kind === 'chrome' ? ` ${w.viaChrome}` : ''}`, tip: t };
  }
  return { k: 'think', h: esc(name || ''), tip: t };
}
// The status row of the live node: the open tool (session.tool, set and cleared by the server) or Berpikir with the
// thinking's last line when Sonnet sends any. Seconds run from the tool's start, or from the last thing in the log.
function paintChatStatus(live, s, st) {
  const row = $('.cst', live);
  if (!row || !s) return;
  const tool = s.tool && s.tool.name ? s.tool : null;
  let k = 'think', h, tip = '', since;
  if (tool) {
    ({ k, h, tip } = chatStep(tool.name, tool.text, s));
    since = tool.t;
  } else {
    const line = (st?.think || '').trim().split('\n').pop().slice(-160);
    h = line ? esc(line) : `${chatWords(s).think}<span class="dots"></span>`;
    const ents = S.logs[s.id] || [];
    since = ents[ents.length - 1]?.t || Number(row.dataset.since) || 0;
  }
  if (row.dataset.k !== k) { row.dataset.k = k; $('.cic-w', row).innerHTML = chatIc(k); }
  const w = $('.w', row);
  if (w._h !== h) { w._h = h; w.innerHTML = h; row.title = tip; }
  const sec = $('.tsec', row);
  if (sec && Number(sec.dataset.since) !== since) { sec.dataset.since = since; sec.textContent = chatSecs(Date.now() - since, s); }
}
// the seconds go on by themselves, as the work tail's (tickTail)
setInterval(() => { for (const el of document.querySelectorAll('#log .cst .tsec')) { const s = S.sessions.find((x) => x.id === el.closest('.clive')?.dataset.live); el.textContent = chatSecs(Date.now() - Number(el.dataset.since || Date.now()), s); } }, 1000);

// The steps of one reply, folded into a grey line over the answer: "Membaca 3 file · Mencari 2 kali · 9 dtk", the chevron opens
// the list (a row per step, the icon still). live: the reply is still being worked on, so its open step is left out (the
// status row says it). Opened or shut is kept like a group of steps (S.ui.groups, onLogClick).
function chatStepsHtml(s, b, live, fr) {
  const steps = b.steps.filter((x) => x.e.kind === 'tool' && (x.done || !live));
  if (!steps.length) return '';
  const w = chatWords(s), key = `${s.id}:g:${b.i}`, open = S.ui.groups.get(key) === true;
  const count = {};
  for (const x of steps) { const n = chatToolKind(x.e.tool); count[n] = (count[n] || 0) + 1; }
  const sum = ['Read', 'Grep', 'WebSearch', 'WebFetch', 'look', 'chrome'].filter((n) => count[n]).map((n) => w.sum[n](count[n])).join(' · ') || `${steps.length}`;
  const t0 = steps[0].e.t || 0, t1 = Math.max(0, ...steps.map((x) => x.end || x.e.t || 0));
  const secs = t0 && t1 - t0 >= 1000 ? chatSecs(t1 - t0, s) : ''; // under a second: no "0 dtk"
  const errs = steps.filter((x) => x.err).length;
  const rows = steps.map((x) => {
    const c = chatStep(x.e.tool, x.e.text, s), d = x.end && x.e.t && x.end - x.e.t >= 1000 ? chatSecs(x.end - x.e.t, s) : '';
    return `<li class="cr${x.err ? ' err' : ''}" title="${esc(c.tip)}">${chatIc(c.k, true)}<span class="w">${c.h}</span>${x.err ? `<span class="cerr">${s.lang === 'en' ? 'failed' : 'gagal'}</span>` : ''}${d ? `<span class="sec2">${d}</span>` : ''}</li>`;
  }).join('');
  return `<div class="csteps${open ? ' open' : ''}${fr}" data-key="${key}"><button class="csum" type="button" aria-expanded="${open}">${ico('chevron')}<span class="ct">${esc(sum)}</span>${errs ? `<span class="cerr">${errs} ${s.lang === 'en' ? 'failed' : 'gagal'}</span>` : ''}${secs ? `<span class="sec2">· ${secs}</span>` : ''}</button><ul class="clist">${rows}</ul></div>`;
}

// ---- The switches "Baca file" and "Internet" (phase 5, owner 12-21): what Luma may use in a chat (defaults: ASK_DEFAULT). On the
// Home composer they go with a new chat (POST /api/chats read, web); in a chat they change it (PUT /api/chats/:id/tools),
// and the next message resumes Luma with the new tools. A chat with neither is as lean as before.
const ASK_TOOLS = [
  { k: 'read', ic: 'file', l: 'Baca file', tip: 'Baca file: Luma boleh membaca file di folder proyek. Tidak bisa mengubah file.' },
  { k: 'web', ic: 'globe', l: 'Internet', tip: 'Internet: Luma boleh mencari di web, membuka halaman dan melihat tampilannya.' },
  { k: 'chrome', ic: 'monitor', l: 'Chrome', tip: 'Chrome: Luma boleh melihat halaman lewat Chrome kamu, untuk situs seperti Dribbble yang menolak browser otomatis. Tabnya kelihatan. Luma tidak bisa klik atau mengetik. Chrome dan ekstensi Claude harus nyala.' },
];
// one switch pressed: Chrome needs Internet, so it brings it along, and Internet off takes Chrome off (the server does the same)
function chatToolsFlip(t = {}, k) {
  const next = { read: !!t.read, web: !!t.web, chrome: !!t.chrome };
  next[k] = !next[k];
  if (k === 'chrome' && next.chrome) next.web = true;
  if (k === 'web' && !next.web) next.chrome = false;
  return next;
}
const ASK_COST = 'Saat nyala, jawaban bisa lebih lambat dan sedikit lebih mahal.';
// A new chat starts with Internet on (owner 12-21, S-780: "aku gak mau cari manual lagi"); Luma searches only when asked to
// find something. The Home note then speaks only of a switch turned on beyond this.
const ASK_DEFAULT = Object.freeze({ read: false, web: true, chrome: false });
// labels: names beside the icons (Home); without, icons only (a chat's composer, where the text box needs the room)
function chatToolsHtml(t = {}, labels = true) {
  return `<span class="atools${labels ? '' : ' icons'}" role="group" aria-label="Yang boleh dipakai Luma">${ASK_TOOLS.map((x) => `<button type="button" class="atog" data-tool="${x.k}" aria-pressed="${!!t[x.k]}" title="${esc(`${x.tip} ${ASK_COST}`)}" aria-label="${x.l}">${ico(x.ic)}${labels ? `<span class="l">${x.l}</span>` : ''}</button>`).join('')}</span>`;
}
function chatToolsSync(root, t = {}) {
  const g = root && $('.atools', root);
  if (g) $$('.atog', g).forEach((b) => b.setAttribute('aria-pressed', String(!!t[b.dataset.tool])));
}
// the small line that says what "on" costs: over the Home bar, in a chat's placeholder ('' when both are off)
const chatToolsOn = (t = {}) => ASK_TOOLS.filter((x) => t[x.k]).map((x) => x.l).join(' dan ');
const chatToolsNote = (t = {}) => (chatToolsOn(t) ? `${chatToolsOn(t)} nyala: jawaban bisa lebih lambat dan sedikit lebih mahal.` : '');
// a switch in an open chat: saved on the chat at once; the page shows it before the server answers
async function chatToolToggle(sid, k) {
  const s = S.sessions.find((x) => x.id === sid);
  if (!s) return;
  const was = { read: !!s.chatTools?.read, web: !!s.chatTools?.web, chrome: !!s.chatTools?.chrome }, next = chatToolsFlip(was, k);
  s.chatTools = next; chatToolsSync($('#composer'), next); $('#msg') && ($('#msg').placeholder = chatPlaceholder(s));
  try { upsert(S.sessions, await api('PUT', `/api/chats/${sid}/tools`, { [k]: next[k] })); }
  catch (e) {
    s.chatTools = was; chatToolsSync($('#composer'), was);
    toast(/not found/i.test(e.message) ? 'Restart the Luma server once to use these switches.' : e.message, true);
  }
}
function chatPlaceholder(s) {
  if (LIVE.includes(s?.status)) return 'Luma is answering. Esc stops it.';
  const on = chatToolsOn(s?.chatTools);
  return on ? `Reply to Luma. ${on} nyala: bisa lebih lambat.` : 'Reply to Luma. @ for a file';
}

// While Luma answers, the composer's send button turns into Stop (owner's pick 2026-12-20); the box stays the reply box.
function chatStopSync(root, answering) {
  const send = $('#btn-send', root), stop = $('#btn-ask-stop', root);
  if (!send || !stop || stop.hidden === !answering) return;
  const had = document.activeElement === (answering ? send : stop);
  send.hidden = answering; stop.hidden = !answering;
  if (had) (answering ? stop : send).focus();
}

// Jadikan tugas (phase 3): once Luma has answered, the chat head offers to turn the idea into work. One short call writes the
// brief (POST /api/chats/:id/brief, server/chat.js writeChatBrief); the brief and the project go to the Home composer in Kerja
// (composer.js prefill with task), where you pick the aura and Start. The session started from it carries fromChat.
// The head is redrawn on every session event, so the busy state lives here, not on the button.
let chatBriefFor = null;
function chatTaskBtnHtml(s, answering) {
  if (answering) return '';
  const on = chatBriefFor === s.id;
  return `<button class="btn sm${on ? ' busy' : ''}" type="button" id="btn-to-task" ${on ? 'disabled' : ''} title="Jadikan tugas: Luma writes a brief from this chat and puts it in the Home composer. You pick the aura and Start." aria-label="Jadikan tugas">${ico('wrench')}<span class="l">${on ? 'Menulis brief' : 'Jadikan tugas'}</span></button>`;
}
async function chatToTask(sid) {
  if (chatBriefFor) return;
  if (!(await leaveBrief())) return; // a brief half written on the Home is not thrown away without asking
  chatBriefFor = sid; renderSessionDetail();
  try {
    const r = await api('POST', `/api/chats/${sid}/brief`);
    chatBriefFor = null;
    newSession({ projectId: r.projectId, cwd: r.cwd, task: r.brief, fromChat: r.fromChat });
  } catch (e) {
    chatBriefFor = null;
    toast(/not found/i.test(e.message) ? 'Restart the Luma server once to use Jadikan tugas.' : e.message, true);
    if (S.sel.session === sid) renderSessionDetail();
  }
}

// The live node a working chat ends its transcript with (transcriptParts). Its HTML stays the same for the whole answer, so
// patchLog keeps the node and paintStream's content in it; name: the Luma name line when this answer is the first since you wrote.
// The status row (.cst, design 1 "Garis") is filled by paintChatStatus, not here.
function chatLiveHtml(s, name, since) {
  return `<div class="say clive" data-live="${esc(s.id)}">${name}<div class="md lmd cbody"></div><div class="cst" data-since="${since || 0}"><span class="cic-w"></span><span class="w"></span><span class="tsec sec2" data-since="${since || 0}"></span></div></div>`;
}
// Your message as a bubble on the right, its ref thumbnails under it. Long ones fold like the work transcript's (.more).
function chatYouHtml(s, b, known, handles, fr) {
  const text = b.e.text || '', lines = text.split('\n').length;
  const key = `${s.id}:f:${b.i}`, full = S.ui.full.has(key), long = text.length > 900 || lines > 14;
  const more = long ? `<button class="more bmore${full ? ' on' : ''}" type="button" data-full="${key}" data-lines="${lines}" aria-expanded="${full}">${moreLabel(full, lines)}</button>` : '';
  const tm = b.e.t ? ` title="${esc(fmtTime(b.e.t))}"` : '';
  return `<div class="you cyou${fr}"><div class="cbub"${tm}><div class="ybody ctext${long && !full ? ' clamp' : ''}">${refText(text, known, handles)}</div>${more}</div>${refStrip(s.id, b.e.refs, s.cwd)}</div>`;
}
