// References: images, files, links and notes handed in with a brief or a follow-up.
// Each is tagged by kind and counted per kind across the whole session (@image-1, @image-2, @file-1,
// @link-1, @path-1, @folder-1, @note-1), so a tag means the same thing in every message. A path is a file or
// folder on this computer, given by where it is (nothing is copied). A folder ref is the same, but the
// message also carries a card about it (server/foldercard.js), built when the message is sent.
// Images go to the model as real image blocks; text files and notes are put inline; other files
// are saved and given by path so the agent can Read them (Read is never asked about, see askReason).
import fs from 'node:fs';
import path from 'node:path';
import { folderCard } from './foldercard.js';

export const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const MAX_REFS = 20;              // per message
const MAX_IMAGE = 3.7 * 1024 * 1024; // decoded bytes; base64 stays under the API's 5 MB per image
const MAX_FILE = 20 * 1024 * 1024;
const MAX_TEXT = 400_000;         // characters kept for a text file or note
const INLINE_TEXT = 100_000;      // characters put into the message; longer files are given by path

export const REF_KINDS = ['image', 'file', 'link', 'path', 'folder', 'note'];
const REF_RE = /(^|[\s([{"'`])@(image|file|link|path|folder|note)-(\d{1,3})(?![\w-]|\.\w)/gi;

// The tags a text points at, like "image-1".
export function refTags(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(REF_RE)) out.add(`${m[2].toLowerCase()}-${Number(m[3])}`);
  return [...out];
}

// Tags for new refs, continuing the session's count per kind.
export function assignTags(refs, counts) {
  const next = Object.fromEntries(REF_KINDS.map((k) => [k, Number(counts?.[k]) || 0]));
  const tags = refs.map((r) => `${r.kind}-${++next[r.kind]}`);
  return { tags, counts: next };
}

export function knownTags(counts) {
  const out = new Set();
  for (const k of REF_KINDS) for (let i = 1; i <= (Number(counts?.[k]) || 0); i++) out.add(`${k}-${i}`);
  return out;
}

function safeName(name, fallback) {
  const base = path.basename(String(name || '')).replace(/[^\w.\- ()]+/g, '_').replace(/^\.+/, '').slice(0, 80).trim();
  return base || fallback;
}

// Whatever the browser sent, reduced to what is allowed. Throws with a plain message.
export function cleanRefs(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error('References must be a list');
  if (list.length > MAX_REFS) throw new Error(`Up to ${MAX_REFS} references per message`);
  return list.map((r, i) => {
    const kind = String(r?.kind || '');
    const label = `Reference ${i + 1}`;
    if (kind === 'image') {
      const mime = String(r.mime || '');
      if (!IMAGE_TYPES[mime]) throw new Error(`${label}: images must be PNG, JPEG, GIF or WebP`);
      const data = String(r.data || '').replace(/^data:[^,]*,/, '');
      const bytes = Math.floor(data.length * 3 / 4);
      if (!data) throw new Error(`${label}: the image is empty`);
      if (bytes > MAX_IMAGE) throw new Error(`${label}: the image is over 3.7 MB, make it smaller`);
      return { kind, mime, data, name: safeName(r.name, `image${IMAGE_TYPES[mime]}`), bytes };
    }
    if (kind === 'file') {
      const name = safeName(r.name, 'file');
      if (r.text != null) {
        const text = String(r.text);
        if (text.length > MAX_TEXT) throw new Error(`${label}: ${name} is too long to attach`);
        return { kind, name, text, bytes: text.length };
      }
      const data = String(r.data || '').replace(/^data:[^,]*,/, '');
      const bytes = Math.floor(data.length * 3 / 4);
      if (!data) throw new Error(`${label}: ${name} is empty`);
      if (bytes > MAX_FILE) throw new Error(`${label}: ${name} is over 20 MB`);
      return { kind, name, data, bytes };
    }
    if (kind === 'link') {
      const url = String(r.url || '').trim();
      if (!/^https?:\/\/\S+$/i.test(url)) throw new Error(`${label}: a link must start with http:// or https://`);
      return { kind, url: url.slice(0, 2000), name: String(r.name || '').trim().slice(0, 120) };
    }
    if (kind === 'path') {
      const target = String(r.target || '').trim();
      if (!target || /[\r\n\0]/.test(target)) throw new Error(`${label}: a path must be one non-empty line`);
      return { kind, target: target.slice(0, 1000), hash: String(r.hash || '').trim().slice(0, 500) };
    }
    if (kind === 'folder') {
      const target = String(r.target || '').trim();
      if (!target || /[\r\n\0]/.test(target)) throw new Error(`${label}: a folder path must be one non-empty line`);
      return { kind, target: target.slice(0, 1000) };
    }
    if (kind === 'note') {
      const text = String(r.text || '').trim();
      if (!text) throw new Error(`${label}: the note is empty`);
      if (text.length > MAX_TEXT) throw new Error(`${label}: the note is too long`);
      return { kind, text, name: String(r.name || '').trim().slice(0, 120) || 'Note' };
    }
    throw new Error(`${label}: unknown kind "${kind}"`);
  });
}

// Every @tag in the text must exist once these refs are added.
export function checkRefTags(text, known) {
  const missing = refTags(text).filter((t) => !known.has(t));
  if (missing.length) throw new Error(`${missing.map((t) => '@' + t).join(', ')} ${missing.length > 1 ? 'have' : 'has'} no reference`);
}

// Writes the refs to <dir>/<tag>-<name> and returns what the log and the UI keep (no data).
export function saveRefs(dir, refs, tags) {
  if (!refs.length) return [];
  fs.mkdirSync(dir, { recursive: true });
  return refs.map((r, i) => {
    const tag = tags[i];
    const meta = { tag, kind: r.kind, name: r.name || '' };
    if (r.kind === 'link') { meta.url = r.url; return meta; }
    if (r.kind === 'path') { meta.target = r.target; if (r.hash) meta.hash = r.hash; return meta; }
    if (r.kind === 'folder') { meta.name = folderName(r.target); meta.target = r.target; return meta; }
    const fileName = r.kind === 'note' ? `${tag}.md` : `${tag}-${r.name}`;
    const file = path.join(dir, fileName);
    if (r.data) fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    else fs.writeFileSync(file, r.text, 'utf8');
    meta.file = fileName;
    meta.path = file;
    meta.bytes = r.bytes ?? Buffer.byteLength(r.text || '');
    if (r.mime) meta.mime = r.mime;
    return meta;
  });
}

// The last part of a folder path ("C:\code\app\" -> "app"); the path itself for a drive root.
function folderName(target) {
  return String(target).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(target);
}

function kb(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// The user message for the SDK: the text alone when there are no refs, else content blocks.
export function buildContent(text, refs, metas) {
  if (!refs.length) return text;
  const legend = metas.map((m, i) => {
    const r = refs[i];
    if (r.kind === 'image') return `@${m.tag}  "${m.name}" (shown below; saved at ${m.path})`;
    if (r.kind === 'link') return `@${m.tag}  ${m.url}${m.name ? ` (${m.name})` : ''}`;
    if (r.kind === 'path') return `@${m.tag}  ${m.target}${m.hash ? `  (position inside it: ${m.hash})` : ''} (a path on this computer, not attached; open it with Read)`;
    if (r.kind === 'folder') return `@${m.tag}  ${m.target} (a folder on this computer, not attached; its card is below; open files inside it with Read)`;
    if (r.kind === 'note') return `@${m.tag}  "${m.name}" (below)`;
    const inline = r.text != null && r.text.length <= INLINE_TEXT;
    return `@${m.tag}  "${m.name}", ${kb(m.bytes)} (${inline ? 'content below; ' : ''}saved at ${m.path}${inline ? '' : '; open it with Read'})`;
  });
  const blocks = [{
    type: 'text',
    text: `${text}\n\n---\nReferences with this message. The message points at them by tag (@image-1, @file-1, @link-1, @path-1, @folder-1, @note-1 and so on). To hand one to another aura, give them its saved path.\n${legend.join('\n')}`,
  }];
  refs.forEach((r, i) => {
    const m = metas[i];
    if (r.kind === 'image') {
      blocks.push({ type: 'text', text: `@${m.tag}  ${m.name}` });
      blocks.push({ type: 'image', source: { type: 'base64', media_type: r.mime, data: r.data } });
    } else if (r.kind === 'note') {
      blocks.push({ type: 'text', text: `@${m.tag}  "${m.name}":\n${r.text}` });
    } else if (r.kind === 'folder') {
      // Built now, so the card shows the folder as it is when the message goes out.
      blocks.push({ type: 'text', text: `@${m.tag}  ${m.name}:\n${folderCard(r.target)}` });
    } else if (r.kind === 'file' && r.text != null && r.text.length <= INLINE_TEXT) {
      blocks.push({ type: 'text', text: `@${m.tag}  ${m.name}:\n\`\`\`\n${r.text}\n\`\`\`` });
    }
  });
  return blocks;
}

// For the static route: a stored ref file, or null when the path is not one.
export function refFile(root, sessionId, fileName) {
  if (!/^[\w-]+$/.test(sessionId)) return null;
  const dir = path.join(root, sessionId);
  const file = path.normalize(path.join(dir, fileName));
  if (!file.startsWith(dir + path.sep)) return null;
  return fs.existsSync(file) ? file : null;
}

export function removeRefs(root, sessionId) {
  if (!/^[\w-]+$/.test(sessionId)) return;
  try { fs.rmSync(path.join(root, sessionId), { recursive: true, force: true }); } catch {}
}
