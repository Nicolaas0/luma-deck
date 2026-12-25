// How a knowledge item reads in a first message.
//
// Until 18 Dec 2026 an aura carried project knowledge itself (it made the nakama a "project master"). That knowledge
// now lives in mods (server/mods.js), which use describe() below for their items, as the project file cards do
// (server/projects.js). Notes and small text files go into the message as text; images, big files and paths are given
// by saved path, so the nakama opens only what the task needs.
import fs from 'node:fs';
import { folderLine } from './foldercard.js';

export const INLINE_ITEM = 6_000;   // characters of one note or text file put into the message
export const INLINE_TOTAL = 24_000; // and of all of them together; the rest is given by path (also the budget of a message's project file cards)

const indent = (s) => String(s).split('\n').map((l) => '  ' + l).join('\n');

// One knowledge item as text. `room` is how many inline characters are left; the item reports what it used.
// `head` starts the line: the mods block uses "- [path-1]", a project file card '@proto  "Main proto"' (server/projects.js).
export function describe(m, room, head = `- [${m.tag}]`) {
  if (m.kind === 'link') return { text: `${head}  ${m.url}${m.name ? ` (${m.name})` : ''}`, used: 0 };
  if (m.kind === 'path') return { text: `${head}  ${m.target} (a path on this computer; open it with Read)`, used: 0 };
  // A folder is short, like a path: its path and one line, built now so it shows the folder as it is when the session
  // starts. The whole card (tree, README head) went into every first message and cost thousands of tokens (16 Dec 2026);
  // a folder attached to one message (@folder-1, server/refs.js) still gets it.
  if (m.kind === 'folder') return { text: `${head}  ${m.target} (a folder on this computer; open files inside it with Read)\n  ${folderLine(m.target)}`, used: 0 };
  if (m.kind === 'image') return { text: `${head}  "${m.name}", an image saved at ${m.path} (open it with Read)`, used: 0 };
  let body = null;
  if (m.text && m.path) { try { body = fs.readFileSync(m.path, 'utf8'); } catch {} }
  const fits = body != null && body.length <= INLINE_ITEM && body.length <= room;
  if (m.kind === 'note' && body != null && fits) return { text: `${head}  note "${m.name}":\n${indent(body)}`, used: body.length };
  if (fits) return { text: `${head}  "${m.name}", saved at ${m.path}:\n${indent(body)}`, used: body.length };
  return { text: `${head}  ${m.kind === 'note' ? `note "${m.name}"` : `"${m.name}"`}, saved at ${m.path} (open it with Read)`, used: 0 };
}

// Put text in front of a message's content (a string, or content blocks with the text first).
export function prependText(content, prefix) {
  if (typeof content === 'string') return prefix + content;
  const blocks = [...content];
  const i = blocks.findIndex((b) => b.type === 'text');
  if (i >= 0) blocks[i] = { ...blocks[i], text: prefix + blocks[i].text };
  else blocks.unshift({ type: 'text', text: prefix.trimEnd() });
  return blocks;
}
