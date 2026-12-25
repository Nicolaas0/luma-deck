/* References for a brief or a message: images, files, links, paths, folders and notes, tagged by kind and
   counted per kind across the whole session (@image-1, @image-2, @file-1, @link-1, @path-1, @folder-1, @note-1),
   so a tag means the same thing in every message. They are made by pasting or dropping into the text
   (a link becomes a link, a file path a path, a folder path a folder, long text a note, code a file), with the
   paperclip, or with the Folder button (the computer's folder dialog).
   Type @ in the text to pick one; tags are coloured in the text box.
   Loaded before the ui/js/ files; it uses their helpers (ico, esc, toast) only when called. */
const REF_IMG = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const REF_TEXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|ya?ml|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|php|sql|sh|ps1|bat|ini|toml|env|log|svg|vue|svelte|c|h|cpp|cs)$/i;
const REF_MAX_EDGE = 1568;                 // the model sees no more detail than this on the long edge
const REF_MAX_IMAGE = 3.6 * 1024 * 1024;   // per image, after resizing
const REF_MAX_FILE = 20 * 1024 * 1024;
const REF_MAX = 20;
const REF_KINDS = ['image', 'file', 'link', 'path', 'folder', 'note'];
const REF_TOKEN = /(^|[\s([{"'`])@(image|file|link|path|folder|note|s)-(\d{1,4})(?![\w-]|\.\w)/gi; // s = a session code, @s-12
const REF_ICON = { image: 'image', file: 'file', link: 'link', path: 'file', folder: 'folder', note: 'note', s: 'terminal' };

const refTagsIn = (text) => [...new Set([...String(text || '').matchAll(REF_TOKEN)].map((m) => `${m[2].toLowerCase()}-${Number(m[3])}`))];
const refKind = (tag) => String(tag).split('-')[0];
// Every tag a session already has, from its count per kind.
function tagsFromCounts(counts) {
  const out = new Map();
  for (const k of REF_KINDS) for (let i = 1; i <= (Number(counts?.[k]) || 0); i++) out.set(`${k}-${i}`, k);
  return out;
}
// Session codes: every session has one (S-12), written @s-12 to point at it (server/sessionrefs.js).
const sessionTags = () => S.sessions.filter((s) => s.code).map((s) => `s-${s.code}`);
// For the @ menu: the other sessions, the most recently active first.
const sessionOptions = (exceptId) => S.sessions.filter((s) => s.code && s.id !== exceptId).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 60)
  .map((s) => ({ tag: `s-${s.code}`, kind: 's', label: s.title || 'Untitled', thumb: '', group: 'Sessions' }));
// "@image-1" with the kind's colour, as text marks wherever a tag is shown. The kind is given for a project handle
// (@brand-guide is kind proj, not "brand").
const refTagHtml = (tag, cls = 'rtag', kind = refKind(tag)) => `<span class="${cls} k-${kind}">@${esc(tag)}</span>`;
// Project handles (@proto) are their own matcher, apart from the reference tags: the project's handles only, longest
// first, with the same edges. Runs on escaped text, so the left edge also takes &quot; and &#39;. null when there are none.
const refReEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function refHandleRe(handles) {
  const list = (handles instanceof Map ? [...handles.keys()] : [...(handles || [])]).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  const alt = list.map(refReEsc).join('|');
  return new RegExp('(^|[\\s(\\[{`]|&quot;|&#39;)@(' + alt + ')(?![\\w-]|\\.\\w)', 'gi');
}
const refBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const refUrl = (sid, file) => `/refs/${encodeURIComponent(sid)}/${encodeURIComponent(file)}`;
function refLabel(r) {
  if (r.kind === 'path' || r.kind === 'folder') return refPathLabel(r.target);
  if (r.kind === 'link') return r.name || String(r.url || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (r.kind === 'note') return r.name && r.name !== 'Note' ? r.name : String(r.text || 'Note').trim().split('\n')[0].slice(0, 60) || 'Note';
  return r.name || r.kind;
}
const refLines = (n) => (n ? ` · ${n.toLocaleString()} line${n === 1 ? '' : 's'}` : '');
function refDetail(r) {
  if (r.kind === 'image') return `Image${r.w ? ` · ${r.w}×${r.h}` : ''}${r.bytes ? ` · ${refBytes(r.bytes)}` : ''}`;
  if (r.kind === 'link') return 'Link';
  if (r.kind === 'path') return `Path${r.hash ? ` · ${r.hash}` : refPathParent(r.target) ? ` · ${refPathParent(r.target)}` : ''}`;
  if (r.kind === 'folder') return `Folder${refPathParent(r.target) ? ` · ${refPathParent(r.target)}` : ''}`;
  if (r.kind === 'note') return `Note${refLines(r.lines)}`;
  if (r.code) return `${r.code}${refLines(r.lines)}`;
  return r.bytes ? refBytes(r.bytes) : 'File';
}
// A path's name is its last part; its detail line shows the folder it is in.
const refPathParts = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
const refPathLabel = (p) => refPathParts(p).pop() || String(p || '');
const refPathParent = (p) => refPathParts(p).slice(-2, -1)[0] || '';
// A path or folder card / chip carries its path, so a right-click on it offers VS Code, Explorer and so on (ui/explorer.js).
const refFsAttrs = (r) => ((r.kind === 'path' || r.kind === 'folder') && r.target ? ` data-fsp="${esc(r.target)}" data-fsd="${r.kind === 'folder' ? 1 : 0}"` : '');
const refThumb = (r, src) => `<span class="ref-th">${r.kind === 'image' && src ? `<img src="${esc(src)}" alt="">` : ico(REF_ICON[r.kind] || 'file')}</span>`;

// ---- reading what was dropped, pasted or picked ------------------------------------------------
function readFileAs(file, how) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error(`Could not read ${file.name || 'the file'}`));
    if (how === 'text') fr.readAsText(file); else fr.readAsDataURL(file);
  });
}
function loadImage(src) {
  return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('This image type cannot be read here; save it as PNG or JPEG')); im.src = src; });
}
const dataBytes = (url) => Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4);

// Big screenshots are shrunk to what the model can use, so they stay well inside the limit.
async function prepImage(file) {
  const url = await readFileAs(file, 'dataURL');
  if (file.type === 'image/gif') {
    if (file.size > REF_MAX_IMAGE) throw new Error(`${file.name || 'The GIF'} is over 3.6 MB`);
    const im = await loadImage(url).catch(() => null);
    return { mime: 'image/gif', data: url, w: im?.naturalWidth, h: im?.naturalHeight };
  }
  const im = await loadImage(url);
  const w = im.naturalWidth, h = im.naturalHeight;
  const scale = Math.min(1, REF_MAX_EDGE / Math.max(w, h));
  if (scale === 1 && REF_IMG.includes(file.type) && file.size <= REF_MAX_IMAGE) return { mime: file.type, data: url, w, h };
  const cw = Math.round(w * scale), ch = Math.round(h * scale);
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const cx = cv.getContext('2d');
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(im, 0, 0, cw, ch);
  if (file.type === 'image/png' || file.type === 'image/webp') {
    const out = cv.toDataURL(file.type);
    if (dataBytes(out) <= REF_MAX_IMAGE) return { mime: file.type, data: out, w: cw, h: ch };
  }
  // jpeg has no transparency: paint white under it first
  const bg = document.createElement('canvas'); bg.width = cw; bg.height = ch;
  const bx = bg.getContext('2d'); bx.fillStyle = '#fff'; bx.fillRect(0, 0, cw, ch); bx.drawImage(cv, 0, 0);
  for (const q of [0.9, 0.8, 0.7, 0.55]) {
    const out = bg.toDataURL('image/jpeg', q);
    if (dataBytes(out) <= REF_MAX_IMAGE) return { mime: 'image/jpeg', data: out, w: cw, h: ch };
  }
  throw new Error(`${file.name || 'The image'} is too large even after shrinking`);
}

const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
function pastedName(mime) {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `screenshot-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${EXT[mime] || '.png'}`;
}

async function fileToRef(file, pasted) {
  if (file.type.startsWith('image/') && !/svg/.test(file.type)) {
    const p = await prepImage(file);
    let name = pasted || !file.name || /^image\.\w+$/.test(file.name) ? pastedName(p.mime) : file.name;
    if (p.mime !== file.type) name = name.replace(/\.\w+$/, '') + EXT[p.mime];
    return { kind: 'image', name, mime: p.mime, data: p.data, w: p.w, h: p.h, bytes: dataBytes(p.data) };
  }
  if (REF_TEXT.test(file.name) || file.type.startsWith('text/') || file.type === 'application/json') {
    const text = await readFileAs(file, 'text');
    return { kind: 'file', name: file.name, text, bytes: file.size };
  }
  if (file.size > REF_MAX_FILE) throw new Error(`${file.name} is over 20 MB`);
  return { kind: 'file', name: file.name, data: await readFileAs(file, 'dataURL'), bytes: file.size };
}

// ---- pasted text: links, long text and code become references on their own ----------------------
// Ctrl+Shift+V pastes as plain text instead, and a pasted card can be put back as text.
const PASTE_URL = /^(?:https?:\/\/[^\s<>"]+|www\.[^\s<>"]+\.[^\s<>"]+)$/i;
const PASTE_NOTE_CHARS = 500, PASTE_NOTE_LINES = 8, PASTE_MAX = 400000;
// A line that reads as code: ends on a bracket or semicolon, a keyword with code symbols, an operator,
// a tag, a CSS rule, a shell command, a comment, or indentation that is not a list.
const CODE_LINE = [
  /[;{}[\]]\s*$/,
  /^\s*(?:import|export|from|const|let|var|function|class|def|return|if|elif|else|for|while|switch|case|try|catch|public|private|protected|static|async|await|using|package|#include)\b.*[=(){};:<>[\]]/,
  /^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WITH|FROM|WHERE|JOIN|GROUP BY|ORDER BY|LIMIT)\b/,
  /=>|===|!==|::|->|\+=|&&|\|\|/,
  /^\s*<\/?[a-z][\w-]*(?:\s[^>]*)?\/?>/i,
  /^\s*[\w-]+\s*:\s*[^;]+;\s*$/,
  /^\s*(?:\$ |npm |npx |git |cd |node |pip |python )/,
  /^\s*(?:\/\/|\/\*|\*\s|--\s)/,
  /^(?: {2,}|\t)(?![-*+•]\s|\d+[.)]\s)\S/,
];
const CODE_LANGS = { json: ['JSON', 'json'], html: ['HTML', 'html'], css: ['CSS', 'css'], py: ['Python', 'py'], sql: ['SQL', 'sql'], sh: ['Shell', 'sh'], ts: ['TypeScript', 'ts'], js: ['JavaScript', 'js'], code: ['Code', 'txt'] };
// null when the text is not code, else a key of CODE_LANGS.
function codeLang(s) {
  const body = s.split('\n').filter((l) => l.trim());
  if (/^[{[]/.test(s) && /[}\]]$/.test(s)) { try { JSON.parse(s); return body.length >= 2 || s.length > 80 ? 'json' : null; } catch {} }
  if (body.length < 3) return null;
  const hits = body.filter((l) => CODE_LINE.some((re) => re.test(l))).length;
  if (hits / body.length < 0.45) return null;
  if (/^\s*<(?:!doctype|html|head|body|div|span|section|template|[a-z][\w-]*)[\s>]/i.test(s) && /<\/[a-z]/i.test(s)) return 'html';
  if (/^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WITH)\b/m.test(s)) return 'sql';
  if (/^\s*(?:def|class) \w+.*:\s*$/m.test(s) || /^\s*(?:from [\w.]+ import|import [\w.]+\s*$)/m.test(s)) return 'py';
  if (/\b(?:const|let|var|function|require\(|=>|import .+ from)\b|=>/.test(s)) return /\binterface \w+|:\s*(?:string|number|boolean)\b/.test(s) ? 'ts' : 'js';
  if (/^[^{}\n]+\{[^}]*:[^}]*;/m.test(s)) return 'css';
  if (/^\s*(?:\$ |npm |npx |git |cd |node |pip )/m.test(s)) return 'sh';
  return 'code';
}
// ---- pasted paths: a file or folder on this computer -----------------------------------------------------
// file:///C:/a/b.html#/x · "C:\a b\c.txt" (Explorer's Copy as path) · C:\a\b · \\server\share\x · /home/a/b · ~/a/b · ./a/b
// -> { target, hash }: the path as the computer writes it, and the part after # (a page's own route) kept apart.
const PATH_WIN = /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/\s]+[\\/])[^\n<>"|?*]+$/;
const PATH_REST = /^(?:\/(?!\/)[^\s/<>"|?*]+(?:\/[^\s<>"|?*]+)+|(?:~|\.{1,2})[\\/][^\s<>"|?*]+)$/;
function parsePath(word) {
  let s = String(word || '').trim().replace(/^(["'])(.+)\1$/, '$2').trim();
  let hash = '', fromUrl = false;
  if (/^file:\/\//i.test(s)) {
    fromUrl = true;
    const h = s.indexOf('#'); if (h >= 0) { hash = s.slice(h); s = s.slice(0, h); }
    s = s.replace(/\?.*$/, '').replace(/^file:\/\/\/?/i, (m) => (m.endsWith('///') ? '' : '//'));
    try { s = decodeURIComponent(s); } catch {}
    if (/^\/[a-zA-Z]:\//.test(s)) s = s.slice(1);
    if (/^[a-zA-Z]:\//.test(s) || s.startsWith('//')) s = s.replace(/\//g, '\\');
    else if (!s.startsWith('/')) s = '/' + s;
  } else {
    const h = s.search(/#[/!]/); if (h >= 0) { hash = s.slice(h); s = s.slice(0, h); }
  }
  if (PATH_REST.test(s)) return { target: s, hash };
  if (!PATH_WIN.test(s)) return null;
  // spaces are fine in a path Explorer copied, but a sentence that starts with a drive letter is not a path
  if (/\s/.test(s) && !fromUrl && !/\.\w{1,8}$/.test(s)) return null;
  return { target: s, hash };
}
// Every line (or quoted / space-separated word) of a paste is a path, or null.
function pathsIn(s) {
  const out = [];
  for (const line of s.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const one = parsePath(line);
    if (one) { out.push({ ...one, raw: line }); continue; }
    const words = line.match(/"[^"]+"|'[^']+'|\S+/g) || [];
    const many = words.map(parsePath);
    if (!many.length || many.some((x) => !x)) return null;
    out.push(...many.map((x, i) => ({ ...x, raw: words[i] })));
  }
  return out.length ? out : null;
}
function pastedTime() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
// What a paste of plain text should become: a list of refs, { error }, or null to paste it as text.
function textToRefs(raw) {
  const t = String(raw || '').replace(/\r\n?/g, '\n');
  const s = t.trim();
  if (!s) return null;
  const words = s.split(/\s+/);
  if (words.every((w) => PASTE_URL.test(w))) return words.map((w) => ({ kind: 'link', url: /^www\./i.test(w) ? `https://${w}` : w, pasted: w }));
  const paths = pathsIn(s);
  if (paths) return paths.map((p) => ({ kind: 'path', target: p.target, hash: p.hash, pasted: p.raw }));
  if (s.length > PASTE_MAX) return { error: 'That text is too long to attach (over 400,000 characters).' };
  const lines = s.split('\n').length;
  const lang = codeLang(s);
  if (lang) {
    const [label, ext] = CODE_LANGS[lang];
    const text = t.replace(/^(?:[ \t]*\n)+/, '').trimEnd(); // keep the first line's indentation
    return [{ kind: 'file', name: `pasted-${pastedTime()}.${ext}`, text, bytes: new Blob([text]).size, code: label, lines, pasted: t }];
  }
  if (s.length >= PASTE_NOTE_CHARS || lines >= PASTE_NOTE_LINES) return [{ kind: 'note', text: s, name: s.split('\n')[0].trim().slice(0, 60) || 'Note', lines, pasted: t }];
  return null;
}

// ---- the tray: the tagged references next to a brief or above the message box ---------------------
// It shows only when something is attached. base(): the session's count per kind so far ({ image: 2, … }),
// so new ones continue the count.
let refFolderPick = Promise.resolve(); // the folder dialog open now, shared by every tray: one at a time
function refTray({ ta, host, base = () => ({}), onChange = () => {} }) {
  const items = [];
  let reading = 0, picking = 0;
  const input = document.createElement('input');
  input.type = 'file'; input.multiple = true; input.hidden = true;
  const num = (i) => {
    const kind = items[i].kind;
    let k = Number(base()?.[kind]) || 0;
    for (let j = 0; j <= i; j++) if (items[j].kind === kind) k++;
    return `${kind}-${k}`;
  };

  function render() {
    const cards = items.map((r, i) => `
      <div class="ref" data-i="${i}"${refFsAttrs(r)}>
        <button type="button" class="ref-n k-${r.kind}" data-ins="${i}" title="Put @${num(i)} in the text">@${num(i)}</button>
        ${refThumb(r, r.data)}
        <span class="ref-tx"><b title="${esc(r.url || r.target || r.name || '')}">${esc(refLabel(r))}</b><small>${esc(refDetail(r))}</small></span>
        ${r.pasted != null ? `<button type="button" class="ref-x" data-raw="${i}" title="Put it back as plain text" aria-label="Put @${num(i)} back as plain text">${ico('back')}</button>` : ''}
        <button type="button" class="ref-x" data-rm="${i}" title="Remove" aria-label="Remove @${num(i)}">${ico('x')}</button>
      </div>`).join('') + (reading ? `<div class="ref loading"><span class="ref-th">${ico('image')}</span><span class="ref-tx"><b>Reading…</b><small>${reading} item${reading > 1 ? 's' : ''}</small></span></div>` : '');
    host.innerHTML = `<div class="refs-list">${cards}</div>`;
    host.appendChild(input);
    onChange(items.length);
  }

  async function addFiles(files, { insert = false } = {}) {
    const list = [...files].filter((f) => f && f.size !== undefined);
    if (!list.length) return;
    const room = REF_MAX - items.length;
    if (room <= 0) { toast(`Up to ${REF_MAX} references per message.`, true); return; }
    if (list.length > room) toast(`Only the first ${room} were added; up to ${REF_MAX} per message.`, true);
    const take = list.slice(0, room);
    reading += take.length; render();
    for (const f of take) {
      try {
        const r = await fileToRef(f, insert);
        items.push(r);
        if (insert) putToken(num(items.length - 1));
      } catch (e) { toast(e.message, true); }
      reading--; render();
    }
  }

  // Pasted text turned into refs: each lands where it was pasted, as its @tag.
  function addPasted(refs) {
    const room = REF_MAX - items.length;
    if (room < refs.length) { toast(`Up to ${REF_MAX} references per message.`, true); return false; }
    for (const r of refs) { items.push(r); putToken(num(items.length - 1)); }
    render();
    return true;
  }

  // Puts "@tag " at the caret, with a space before it when the text runs right up to it.
  function putToken(n) {
    const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
    const before = ta.value.slice(0, s);
    const lead = before && !/[\s([{]$/.test(before) ? ' ' : '';
    ta.setRangeText(`${lead}@${n} `, s, e, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // Removing a reference drops its tag from the text and moves later tags of that kind down by one.
  // With put, the tag is replaced by that text instead (a pasted card put back as plain text).
  function remove(i, put = null) {
    const [kind, gk] = num(i).split('-'); const gone = Number(gk);
    items.splice(i, 1);
    const had = ta.value;
    let found = false;
    // the text before a tag is looked at, not taken, so tags side by side are all seen
    ta.value = had.replace(/(?<=^|[\s([{"'`])@(image|file|link|path|folder|note)-(\d{1,3})(?![\w-]|\.\w) ?/gi, (m, kd, d) => {
      const k = Number(d);
      if (kd.toLowerCase() !== kind) return m;
      if (k === gone) { if (put == null || found) return ''; found = true; return put + (m.endsWith(' ') && !/\s$/.test(put) ? ' ' : ''); }
      return k > gone ? `@${kind}-${k - 1}${m.endsWith(' ') ? ' ' : ''}` : m;
    });
    if (put != null && !found) { const at = ta.selectionStart ?? ta.value.length; ta.setRangeText(put, at, ta.selectionEnd ?? at, 'end'); }
    if (ta.value !== had) ta.dispatchEvent(new Event('input', { bubbles: true }));
    render();
  }

  host.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.rm != null) remove(Number(b.dataset.rm));
    else if (b.dataset.raw != null) { const i = Number(b.dataset.raw); remove(i, items[i].pasted); ta.focus(); }
    else if (b.dataset.ins != null) { ta.focus(); putToken(num(Number(b.dataset.ins))); }
  });
  input.onchange = () => { addFiles(input.files); input.value = ''; };

  // Paste into the text: a screenshot or file, a link, a long text or a piece of code is attached and
  // its @ lands where it was pasted. Ctrl+Shift+V pastes the text as it is.
  let plainOnce = false;
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') plainOnce = true; });
  ta.addEventListener('paste', (e) => {
    const plain = plainOnce; plainOnce = false;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files, { insert: true }); return; }
    if (plain) return;
    const refs = textToRefs(e.clipboardData?.getData('text/plain'));
    if (!refs) return;
    e.preventDefault();
    if (refs.error) { toast(refs.error, true); return; }
    if (!refs.some((r) => r.kind === 'path')) { addPasted(refs); return; }
    // Pasted paths: the server says which are folders; those become @folder. The @ still lands where it was pasted.
    const s = ta.selectionStart, en = ta.selectionEnd, had = ta.value;
    reading++; render();
    folderKinds(refs).then((out) => {
      reading--;
      if (ta.value === had) ta.setSelectionRange(s, en);
      if (!addPasted(out)) render();
    });
  });

  // A path ref the server finds to be a folder becomes { kind: 'folder' }; a file or a missing path stays a path,
  // and so does every path when the server cannot be asked.
  async function folderKinds(refs) {
    const paths = refs.filter((r) => r.kind === 'path');
    let kinds = [];
    try { kinds = (await api('POST', '/api/path-info', { targets: paths.map((r) => r.target).slice(0, REF_MAX) })).kinds || []; } catch {}
    return refs.map((r) => {
      const k = r.kind === 'path' ? kinds[paths.indexOf(r)] : '';
      return k === 'folder' ? { kind: 'folder', target: r.target, name: refPathLabel(r.target), pasted: r.pasted } : r;
    });
  }

  // The Folder button: the computer's own folder dialog, opened by the server. The pick is tagged @folder-N at the
  // caret. Only one dialog can be open, so a second click waits for the first; a cancelled dialog adds nothing.
  async function addFolder(start = '', btn = null) {
    if (items.length >= REF_MAX) { toast(`Up to ${REF_MAX} references per message.`, true); return; }
    busy(btn, true); picking++;
    let path = null;
    const turn = refFolderPick.then(() => api('POST', '/api/pick-folder', { start, title: 'Folder to tag as context', ok: 'Tag this folder' }));
    refFolderPick = turn.catch(() => {});
    try { path = (await turn).path || null; } catch (e) { toast(e.message, true); }
    picking--; busy(btn, false);
    if (!path) return;
    if (items.length >= REF_MAX) { toast(`Up to ${REF_MAX} references per message.`, true); return; }
    items.push({ kind: 'folder', target: path, name: refPathLabel(path) });
    ta.focus();
    putToken(num(items.length - 1));
    render();
  }

  // From the Explorer panel (ui/explorer.js): [{ target, dir }] -> each is tagged @folder-N or @path-N at the caret, in order.
  // One already in the tray is not added twice. Returns the tags, the earlier ones included.
  function addPaths(list) {
    const tags = [];
    for (const { target, dir } of list) {
      const kind = dir ? 'folder' : 'path';
      const have = items.findIndex((r) => r.kind === kind && r.target === target);
      if (have >= 0) { tags.push(num(have)); continue; }
      if (items.length >= REF_MAX) { toast(`Up to ${REF_MAX} references per message.`, true); break; }
      items.push({ kind, target, name: refPathLabel(target) });
      const t = num(items.length - 1);
      putToken(t); tags.push(t);
    }
    render();
    return tags;
  }

  function dropTarget(el) {
    let depth = 0;
    const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    el.addEventListener('dragenter', (e) => { if (!has(e)) return; e.preventDefault(); depth++; el.classList.add('drag'); });
    el.addEventListener('dragover', (e) => { if (has(e)) e.preventDefault(); });
    el.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) el.classList.remove('drag'); });
    el.addEventListener('drop', (e) => { if (!has(e)) return; e.preventDefault(); depth = 0; el.classList.remove('drag'); addFiles(e.dataTransfer.files); });
  }

  render();
  const self = {
    items,
    ta,
    dropTarget,
    pick: () => input.click(),
    addFolder,
    addPaths,
    // The tag a path already has in this tray, or ''.
    tagOf(target, dir) { const i = items.findIndex((r) => r.kind === (dir ? 'folder' : 'path') && r.target === target); return i >= 0 ? num(i) : ''; },
    get busy() { return reading > 0 || picking > 0; },
    // Empties the tray, or with a list drops only those items (what a save in flight sent; one added meanwhile stays).
    clear(only) { for (let i = items.length - 1; i >= 0; i--) if (!only || only.includes(items[i])) items.splice(i, 1); render(); },
    // What the server is sent: no thumbnails or sizes.
    payload: () => items.map(({ kind, name, mime, data, text, url, target, hash }) => ({ kind, name, mime, data, text, url, target, hash })),
    // Every tag the text may use: the session's earlier ones and these. tag -> kind
    known() {
      const out = tagsFromCounts(base());
      items.forEach((r, i) => out.set(num(i), r.kind));
      for (const t of sessionTags()) out.set(t, 's');
      return out;
    },
    // Every @tag must be an existing reference.
    check(text) {
      const known = this.known();
      const bad = refTagsIn(text).filter((t) => !known.has(t));
      if (!bad.length) return '';
      const list = bad.map((t) => '@' + t).join(', ');
      return known.size ? `${list} ${bad.length > 1 ? 'are' : 'is'} not in the references.` : `${list} points at a reference, but none is attached.`;
    },
    // For the @ menu: these, tagged as they will be.
    options: () => items.map((r, i) => ({ tag: num(i), kind: r.kind, label: refLabel(r), thumb: r.kind === 'image' ? r.data : '' })),
  };
  host._tray = self; // a right-click on a card or chip finds the tray to tag into (ui/explorer.js)
  return self;
}

// ---- the @ menu ------------------------------------------------------------------------------------------
// Where the caret is on screen, measured with a hidden copy of the textarea.
function caretPoint(ta, pos) {
  const cs = getComputedStyle(ta);
  const d = document.createElement('div');
  for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'tabSize']) d.style[p] = cs[p];
  Object.assign(d.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
  d.textContent = ta.value.slice(0, pos);
  const sp = document.createElement('span'); sp.textContent = ta.value.slice(pos) || '.'; d.appendChild(sp);
  document.body.appendChild(d);
  const r = ta.getBoundingClientRect();
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  const pt = { x: r.left + sp.offsetLeft - ta.scrollLeft, y: r.top + sp.offsetTop - ta.scrollTop, lh };
  d.remove();
  return pt;
}

// list(): [{ tag, kind, label, thumb, mark?, group? }] — everything @ can point at right now. A header is drawn where the
// group changes (no group: "References"); a row shows its mark when it has one (a project file's type mark), else the thumb.
function atMenu(ta, list) {
  let box = null, sel = 0, start = -1, opts = [];
  const close = () => { if (box) box.remove(); box = null; start = -1; };
  const query = () => {
    if (ta.selectionStart !== ta.selectionEnd) return null;
    const m = /(^|[\s([{"'`])@([\w-]{0,20})$/.exec(ta.value.slice(0, ta.selectionStart)); // handles are up to 20
    return m ? { at: ta.selectionStart - m[2].length - 1, q: m[2] } : null;
  };
  function update() {
    const q = query(), all = list();
    if (!q || !all.length) return close();
    const qq = q.q.toLowerCase();
    const next = all.filter((r) => !qq || r.tag.includes(qq) || r.label.toLowerCase().includes(qq));
    if (!next.length) return close();
    if (q.at !== start || next.length !== opts.length) sel = 0;
    opts = next; start = q.at;
    if (!box) {
      box = document.createElement('div'); box.className = 'atmenu'; box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'References');
      box.addEventListener('mousedown', (e) => { e.preventDefault(); const o = e.target.closest('[data-k]'); if (o) pick(Number(o.dataset.k)); });
      document.body.appendChild(box);
    }
    let group = null;
    box.innerHTML = opts.map((r, k) => {
      const g = r.group || 'References', head = g !== group ? `<div class="at-h">${esc(g)}</div>` : '';
      group = g;
      return `${head}<div class="at-o${k === sel ? ' on' : ''}" data-k="${k}" role="option" aria-selected="${k === sel}">${r.mark || refThumb(r, r.thumb)}${refTagHtml(r.tag, 'rtag', r.kind || refKind(r.tag))}<span>${esc(r.label)}</span></div>`;
    }).join('');
    const p = caretPoint(ta, start);
    const w = box.offsetWidth, h = box.offsetHeight;
    const x = Math.max(8, Math.min(p.x - 6, innerWidth - w - 8));
    const below = p.y + p.lh + 4;
    box.style.left = x + 'px';
    box.style.top = (below + h > innerHeight - 8 ? Math.max(8, p.y - h - 4) : below) + 'px';
    box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function pick(k) {
    const r = opts[k]; if (!r) return;
    ta.setRangeText(`@${r.tag} `, start, ta.selectionStart, 'end');
    close();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }
  ta.addEventListener('input', update);
  ta.addEventListener('click', update);
  ta.addEventListener('blur', () => setTimeout(close, 120));
  ta.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; update(); }
    else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); pick(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  return { close };
}

// ---- in the transcript ----------------------------------------------------------------------------------
// The session's references so far, from its log.
function sessionRefs(sid) {
  const out = [];
  for (const e of S.logs[sid] || []) if (e.kind === 'user' && e.refs) out.push(...e.refs);
  return out;
}
// @tags in a message, coloured where the tag is a real reference; then the handles of the session's project (an ink pill).
function refText(text, known, handles = null) {
  let html = esc(text);
  if (known.size) {
    html = html.replace(/(^|[\s(\[{])@(image|file|link|path|folder|note|s)-(\d{1,4})(?![\w-]|\.\w)/gi, (m, pre, k, d) => {
      const tag = `${k.toLowerCase()}-${Number(d)}`;
      return known.has(tag) ? pre + refTagHtml(tag, 'refpill') : m;
    });
  }
  const re = refHandleRe(handles);
  return re ? html.replace(re, (m, pre, h) => pre + refTagHtml(h.toLowerCase(), 'refpill', 'proj')) : html;
}
function refStrip(sid, refs, cwd = '') {
  if (!refs?.length) return '';
  return `<div class="rstrip">${refs.map((r) => {
    // a tagged folder is only shown; its full path is in the tooltip
    if (r.kind === 'folder') return `<span class="rchip"${refFsAttrs(r)} title="${esc(r.target || '')}">${refTagHtml(r.tag)}${ico(REF_ICON.folder)}<span>${esc(refLabel(r))}</span></span>`;
    // a path with a file name opens in the file viewer like any linked file; a folder is only shown
    if (r.kind === 'path') {
      const file = /\.\w{1,8}$/.test(r.target);
      return `<${file ? 'a' : 'span'} class="rchip${file ? ' flink' : ''}"${refFsAttrs(r)}${file ? ` href="${esc(fileUrl(r.target, cwd))}" data-file="${esc(r.target)}" data-cwd="${esc(cwd)}"${r.hash ? ` data-hash="${esc(r.hash)}"` : ''}` : ''} title="${esc(r.target + (r.hash || ''))}">${refTagHtml(r.tag)}${ico(REF_ICON.path)}<span>${esc(refLabel(r))}</span></${file ? 'a' : 'span'}>`;
    }
    const href = r.kind === 'link' ? r.url : r.file ? refUrl(sid, r.file) : '';
    const tag = href ? 'a' : 'span';
    const attrs = href ? ` href="${esc(href)}" target="_blank" rel="noopener"` : '';
    if (r.kind === 'image' && r.file) return `<a class="rimg"${attrs} title="@${esc(r.tag)} ${esc(r.name)}"><img src="${esc(href)}" alt="${esc(r.name)}" loading="lazy">${refTagHtml(r.tag)}</a>`;
    return `<${tag} class="rchip"${attrs} title="${esc(r.url || r.name || '')}">${refTagHtml(r.tag)}${ico(REF_ICON[r.kind] || 'file')}<span>${esc(refLabel(r))}</span></${tag}>`;
  }).join('')}</div>`;
}

// ---- tags coloured inside the text box ---------------------------------------------------------------
// A textarea cannot colour part of its text, so its text is made transparent and a copy with the
// same box and type sits behind it, drawing the text with each @tag as a coloured pill. The caret
// and selection stay the textarea's own. known(): Map tag -> kind; a tag not in it shows as an error.
const HL_PROPS = ['boxSizing', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantLigatures', 'letterSpacing', 'lineHeight', 'textTransform', 'textIndent', 'wordSpacing', 'tabSize', 'paddingTop', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius'];
function refHighlight(ta, known) {
  const wrap = document.createElement('div');
  wrap.className = 'hl-wrap';
  ta.parentNode.insertBefore(wrap, ta);
  const hl = document.createElement('div');
  hl.className = 'hl'; hl.setAttribute('aria-hidden', 'true');
  wrap.append(hl, ta);
  ta.classList.add('hl-ta');
  function sync() {
    const cs = getComputedStyle(ta);
    for (const p of HL_PROPS) hl.style[p] = cs[p];
    const sb = ta.offsetWidth - ta.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    hl.style.paddingRight = `${parseFloat(cs.paddingRight) + Math.max(0, sb)}px`;
    Object.assign(hl.style, { top: ta.offsetTop + 'px', left: ta.offsetLeft + 'px', width: ta.offsetWidth + 'px', height: ta.offsetHeight + 'px' });
    hl.scrollTop = ta.scrollTop;
  }
  function paint() {
    const k = known();
    let html = esc(ta.value).replace(/(^|[\s(\[{]|&quot;|&#39;|`)@(image|file|link|path|folder|note|s)-(\d{1,4})(?![\w-]|\.\w)/gi, (m, pre, kd, d) => {
      const tag = `${kd.toLowerCase()}-${Number(d)}`;
      return `${pre}<mark class="tok k-${k.has(tag) ? kd.toLowerCase() : 'bad'}">${m.slice(pre.length)}</mark>`;
    });
    // a second pass for the project's handles (known as kind 'proj'): never inside the first pass's marks, since a handle is
    // never a reference tag; an unknown @word stays plain
    const re = refHandleRe([...k].filter(([, v]) => v === 'proj').map(([h]) => h));
    if (re) html = html.replace(re, (m, pre) => `${pre}<mark class="tok k-proj">${m.slice(pre.length)}</mark>`);
    hl.innerHTML = html.replace(/\[\[[^\]\n]*\]\]/g, (m) => `<mark class="tok slot">${m}</mark>`) + '\n'; // template slots (ui/commands.js)
    sync();
  }
  ta.addEventListener('input', paint);
  ta.addEventListener('scroll', () => { hl.scrollTop = ta.scrollTop; });
  if (window.ResizeObserver) new ResizeObserver(sync).observe(ta);
  paint();
  return { paint };
}
