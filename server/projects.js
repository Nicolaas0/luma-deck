// Projects (20 Nov 2026, design/projects-2026-11-20/spec.md).
//
// A project is a name, a colour, a working folder, one paragraph about it and its important files. Every
// top-level session belongs to one project and the sessions it spawns inherit it. A file is a named slot
// ("Main proto") with a short handle (@proto): a path or folder is only pointed at, a pasted image, note or
// file is saved in data/projects/<id>/. Every session gets a short Project card in its first message, and a
// message that names a handle goes out with that file's card (resolved here, on the server).
//
// Pure helpers plus the file operations, so they can be checked without the SDK (tools/projects-check.cjs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { cleanRefs, assignTags, saveRefs, refFile } from './refs.js';
import { describe, INLINE_TOTAL } from './projectmaster.js';
import { NAKAMA_COLORS } from './classes.js';

const MAX_FILES = 40;      // per project
const MAX_HANDLES = 8;     // file cards per message
const NAME_MAX = 40;
const SLOT_MAX = 40;
const LINE_MAX = 120;

// ---- handles ---------------------------------------------------------------------------------------
// Kept apart from the reference tags (@image-1, @s-12): a handle never looks like one.
export const RESERVED = /^(image|file|link|path|folder|note|s)(-\d+)?$/;
const HANDLE_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const FILLER = new Set(['main', 'the', 'a', 'an', 'our', 'my', 'new']);

// A typed handle, normalised ("@Proto" -> "proto") and checked. Throws plain messages.
export function cleanHandle(raw) {
  const h = String(raw ?? '').trim().replace(/^@/, '').toLowerCase();
  if (RESERVED.test(h)) throw new Error(`@${h} is kept for references; pick another handle`);
  if (h.length < 2 || h.length > 20 || !HANDLE_RE.test(h)) throw new Error('A handle is 2 to 20 small letters, digits and dashes, and starts with a letter');
  return h;
}

const cut20 = (s) => s.slice(0, 20).replace(/-+$/, '');
function shape(words) {
  let h = cut20(words.join('-'));
  if (/^\d/.test(h)) h = cut20('f' + h);
  if (!h) h = 'doc';
  if (h.length < 2) h = `${h}-doc`; // one letter is too short for a handle
  return h;
}

// The handle a slot name gives ("Main proto" -> "proto"), unique against `taken`.
export function deriveHandle(slot, taken = []) {
  const used = new Set(taken);
  const all = String(slot || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const kept = all.filter((w) => !FILLER.has(w));
  const words = kept.length ? kept : all;
  let h = shape(words.slice(0, 2));
  if (RESERVED.test(h)) h = shape(words);
  if (RESERVED.test(h)) h = cut20('my-' + h);
  if (!used.has(h)) return h;
  for (let i = 2; ; i++) {
    const tail = `-${i}`;
    const c = h.slice(0, 20 - tail.length).replace(/-+$/, '') + tail;
    if (!used.has(c)) return c;
  }
}

// ---- folders ---------------------------------------------------------------------------------------
const sameCase = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;
const normDir = (p) => sameCase(path.resolve(String(p)).replace(/[\\/]+$/, ''));
const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);
const lastPart = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(p);

// The project whose folder is `cwd` or holds it; the longest folder wins. Projects with no folder never match.
export function projectForFolder(projects, cwd) {
  if (!cwd) return null;
  const c = normDir(cwd);
  let best = null, len = -1;
  for (const p of projects || []) {
    if (!p.cwd) continue;
    const pc = normDir(p.cwd);
    if (inside(c, pc) && pc.length > len) { best = p; len = pc.length; }
  }
  return best;
}

function uniqueName(projects, base) {
  const b = String(base || 'Project').trim().slice(0, NAME_MAX) || 'Project';
  const taken = new Set((projects || []).map((p) => p.name.toLowerCase()));
  if (!taken.has(b.toLowerCase())) return b;
  for (let i = 2; ; i++) {
    const n = `${b.slice(0, NAME_MAX - String(i).length - 1)} ${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

// The first colour no project uses yet, then round again.
export function nextColor(projects) {
  const used = new Set((projects || []).map((p) => p.color));
  return NAKAMA_COLORS.find((c) => !used.has(c)) || NAKAMA_COLORS[(projects || []).length % NAKAMA_COLORS.length];
}

// A project made from a folder (the first-run filing, a session in a new folder) looks for its logo at once (v2 2.2).
export function newProject(projects, { name, cwd = '', about = '', color } = {}) {
  const at = Date.now(), hit = findLogo(cwd);
  return { id: randomUUID(), name: uniqueName(projects, name), color: color || nextColor(projects), cwd, about, files: [], counts: {}, createdAt: at, folders: [], logo: hit ? { kind: 'auto', ...hit, at } : { kind: 'none', source: '', at } };
}

// Where a folder would be filed, without making anything: an existing project, or the folder itself.
function folderKey(projects, cwd) {
  if (!cwd) return { key: 'unsorted' };
  const hit = projectForFolder(projects, cwd);
  if (hit) return { key: 'id:' + hit.id, project: hit };
  const dir = path.resolve(String(cwd)).replace(/[\\/]+$/, '') || String(cwd);
  return { key: 'dir:' + sameCase(dir), make: { name: lastPart(dir), cwd: dir } };
}

// The project for a folder, made (and pushed into `projects`) when there is none.
export function ensureProjectForFolder(projects, cwd) {
  const k = folderKey(projects, cwd);
  if (k.project) return k.project;
  if (k.key === 'unsorted') {
    const u = projects.find((p) => !p.cwd && p.name.toLowerCase() === 'unsorted');
    if (u) return u;
    k.make = { name: 'Unsorted', cwd: '' };
  }
  const p = newProject(projects, k.make);
  projects.push(p);
  return p;
}

// ---- filing old sessions (section 3) ---------------------------------------------------------------
// Whole trees, oldest root first. A tree goes where most of its spawned sessions worked (a tie: the root's
// own folder); a tree with no children goes by the root's folder. Only the winning folder's project is made.
// Only sessions without a valid project are touched. Returns how many were filed.
export function fileSessions(projects, sessions, { defaultCwd } = {}) {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const valid = (s) => !!s.projectId && projects.some((p) => p.id === s.projectId);
  const rootOf = (s) => { let r = s; for (let i = 0; i < 50 && r.parentId && byId.has(r.parentId); i++) r = byId.get(r.parentId); return r; };
  const trees = new Map(); // root id -> members (root first)
  for (const s of sessions) {
    const r = rootOf(s);
    if (!trees.has(r.id)) trees.set(r.id, [r]);
    if (s !== r) trees.get(r.id).push(s);
  }
  const roots = [...trees.keys()].map((id) => byId.get(id)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  let filed = 0;
  for (const root of roots) {
    const members = trees.get(root.id);
    const todo = members.filter((s) => !valid(s));
    if (!todo.length) continue;
    let project;
    if (valid(root)) project = projects.find((p) => p.id === root.projectId); // a child spawned by an old server after the migration
    else {
      const cwdOf = (s) => s.cwd || defaultCwd || '';
      const kids = members.filter((s) => s !== root);
      let pickCwd = cwdOf(root);
      if (kids.length) {
        const tally = new Map(); // key -> { n, cwd }
        for (const s of kids) {
          const k = folderKey(projects, cwdOf(s)).key;
          const t = tally.get(k) || { n: 0, cwd: cwdOf(s) };
          t.n++;
          tally.set(k, t);
        }
        const top = Math.max(...[...tally.values()].map((t) => t.n));
        const winners = [...tally.values()].filter((t) => t.n === top);
        if (winners.length === 1) pickCwd = winners[0].cwd;
      }
      project = ensureProjectForFolder(projects, pickCwd);
    }
    for (const s of todo) { s.projectId = project.id; s.cardProjectId = project.id; filed++; }
  }
  return filed;
}

// ---- a new session's project (section 4.3) ---------------------------------------------------------
// The parent's project (a spawned child always inherits), else the one asked for (unknown: throw, before any
// session exists), else the project of the folder, else a new project named after the folder.
export function resolveProject(store, { projectId, parent, cwd }) {
  const fromParent = parent && store.projects.find((p) => p.id === parent.projectId);
  if (fromParent) return fromParent;
  if (projectId) {
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) throw new Error(`Unknown project: ${projectId}`);
    return p;
  }
  const hit = projectForFolder(store.projects, cwd);
  if (hit) return hit;
  const before = store.projects.length;
  const made = ensureProjectForFolder(store.projects, cwd);
  if (store.projects.length !== before) store.projectsChanged();
  return made;
}

// ---- the Project card (section 5.1) ----------------------------------------------------------------
const KIND_LABEL = { path: 'file', folder: 'folder', image: 'image saved in Luma', file: 'file saved in Luma', note: 'note saved in Luma', link: 'link' };
const sentence = (l) => (/[.!?]$/.test(l) ? l : l + '.'); // "The live UI shell" -> "The live UI shell."
const whereOf = (f) => (f.kind === 'path' || f.kind === 'folder' ? f.target : f.kind === 'link' ? f.url : f.path);
const pointer = (f) => f.kind === 'path' || f.kind === 'folder';

export function projectCard(project, session, exists = fs.existsSync) {
  if (!project) return '';
  const name = project.name;
  const lines = [
    `# Project: ${name}`,
    '',
    `This session belongs to the project ${name}. Its important files are listed below, each with a handle (@proto and so on). Nothing here is attached: open what the task needs with Read. When a message names a handle, that file's card comes with the message.`,
    '',
  ];
  if (project.about) lines.push(`About: ${project.about}`);
  lines.push(project.cwd ? `Working folder: ${project.cwd}` : 'Working folder: none set for this project.');
  const scwd = session?.cwd;
  if (scwd && (!project.cwd || !inside(normDir(scwd), normDir(project.cwd)))) lines.push(`This session works in ${scwd}, outside the project folder.`);
  lines.push('');
  const files = project.files || [];
  const fileLine = (f) => {
    const gone = pointer(f) && !exists(f.target);
    return `- @${f.handle}  ${f.slot}: ${whereOf(f)} (${KIND_LABEL[f.kind] || f.kind}${gone ? '; not found when this session started, it may have moved' : ''})${f.line ? `. ${sentence(f.line)}` : ''}`;
  };
  // v2 4.4: grouped only when a folder holds a file; otherwise the v1 text, byte for byte.
  const folders = (project.folders || []).filter((n) => files.some((f) => f.folder === n));
  if (!files.length) lines.push('Files: none yet.');
  else if (!folders.length) {
    lines.push('Files:');
    for (const f of files) lines.push(fileLine(f));
  } else {
    lines.push('Files (grouped as the owner keeps them; a group is a heading in this list, not a folder on disk):');
    for (const f of files) if (!folders.includes(f.folder)) lines.push(fileLine(f));
    for (const n of folders) {
      lines.push('', `${n}:`);
      for (const f of files) if (f.folder === n) lines.push(fileLine(f));
    }
  }
  lines.push('', 'When you brief another aura, name the handles or paths it needs. A session you spawn belongs to this project and gets this card too.');
  return lines.join('\n');
}

// ---- file cards for the handles a message names (section 5.2) --------------------------------------
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The project's handles a text names, in order of first use (lower-case).
export function projectHandles(project, text) {
  const handles = (project?.files || []).map((f) => f.handle).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!handles.length) return [];
  const re = new RegExp(`(^|[\\s([{"'\`])@(${handles.map(escapeRe).join('|')})(?![\\w-]|\\.\\w)`, 'gi');
  const out = [];
  for (const m of String(text || '').matchAll(re)) { const h = m[2].toLowerCase(); if (!out.includes(h)) out.push(h); }
  return out;
}

// The text to add after a message that names project handles; '' when it names none. Never throws:
// an unknown @word (a decorator, @types/node, a mail address) is left alone.
export function projectFileBlock(project, text, exists = fs.existsSync) {
  const named = projectHandles(project, text);
  if (!named.length) return '';
  let room = INLINE_TOTAL;
  const lines = [];
  for (const h of named.slice(0, MAX_HANDLES)) {
    const f = project.files.find((x) => x.handle === h);
    const head = `@${f.handle}  "${f.slot}"`;
    let t;
    if (pointer(f) && !exists(f.target)) t = `${head}  ${f.target} (not found when this message was sent; it may have moved or been renamed. Ask the reviewer if you need it.)`;
    else { const d = describe(f, room, head); room -= d.used; t = d.text; }
    if (f.line) {
      // On the head line; a head that ends with ':' (an inline note or file) keeps the colon after the line.
      const i = t.indexOf('\n'), first = i < 0 ? t : t.slice(0, i), rest = i < 0 ? '' : t.slice(i);
      t = first.endsWith(':') ? `${first.slice(0, -1)}. ${f.line.replace(/[.:;,]+$/, '')}:${rest}` : `${first}. ${sentence(f.line)}${rest}`;
    }
    lines.push(t);
  }
  if (named.length > MAX_HANDLES) lines.push(`(more than ${MAX_HANDLES} handles; open the rest from the project card)`);
  return `\n\n---\nProject files this message points at, by handle (@proto and so on). They belong to the project ${project.name}; nothing is attached.\n\n${lines.join('\n')}`;
}

// ---- the project form (POST / PUT /api/projects) ---------------------------------------------------
// Only what the form edits; files and counts have their own routes. An unknown colour keeps the project's
// own (a new project takes the first colour no project uses yet, store.upsertProject). Lives here rather
// than next to sanitiseTeam in index.js so tools/projects-check.cjs can check it without a server.
export function sanitiseProject(p) {
  const out = {
    id: p.id,
    name: String(p.name || '').replace(/\s+/g, ' ').trim(), // one line: it heads the card ("# Project: ...")
    color: /^#[0-9a-fA-F]{6}$/.test(p.color || '') ? p.color : undefined,
    // Left out of the body: kept as it is (a new project gets '').
    cwd: p.cwd === undefined ? undefined : String(p.cwd ?? '').trim(),
    about: p.about === undefined ? undefined : String(p.about || '').replace(/\s+/g, ' ').trim().slice(0, 600),
  };
  if (!out.name) throw new Error('A project needs a name');
  if (out.name.length > NAME_MAX) throw new Error(`Keep the name under ${NAME_MAX} characters`);
  if (out.cwd && !path.isAbsolute(out.cwd)) throw new Error('The working folder must be a full path');
  return out;
}

// ---- the files of a project (saved at once, outside the form) --------------------------------------
const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const noExt = (n) => String(n || '').replace(/\.[^.]+$/, '') || String(n || '');

function slotFrom(meta) {
  let s = '';
  if (meta.kind === 'path') s = noExt(lastPart(meta.target));
  else if (meta.kind === 'folder') s = meta.name || lastPart(meta.target);
  else if (meta.kind === 'link') { s = meta.name; if (!s) { try { s = new URL(meta.url).host.replace(/^www\./, ''); } catch { s = 'Link'; } } }
  else if (meta.kind === 'note') s = meta.name || 'Note';
  else s = noExt(meta.name);
  return upperFirst(oneLine(s, SLOT_MAX)) || upperFirst(meta.kind);
}

export function addProjectFiles(store, dir, project, { refs, slot, line, folder } = {}) {
  const list = cleanRefs(refs);
  if (!list.length) throw new Error('Nothing to add');
  const into = folderIn(project, folder);
  const files = project.files || (project.files = []);
  if (files.length + list.length > MAX_FILES) throw new Error(`Up to ${MAX_FILES} files per project`);
  const { tags, counts } = assignTags(list, project.counts);
  const metas = saveRefs(path.join(dir, project.id), list, tags);
  const taken = files.map((f) => f.handle);
  const one = list.length === 1 && oneLine(slot, SLOT_MAX);
  const l = oneLine(line, LINE_MAX);
  metas.forEach((m, i) => {
    const s = one || slotFrom(m);
    const handle = deriveHandle(s, taken);
    taken.push(handle);
    const { tag, ...rest } = m;
    const f = { tag, slot: s, handle, handleAuto: true, ...rest, line: l, addedAt: Date.now(), folder: into };
    if (list[i].text != null) f.text = true;
    files.push(f);
  });
  project.counts = counts;
  groupFiles(project); // new files land at the end of their group
  store.projectsChanged();
  return project;
}

const fileOf = (project, tag) => {
  const f = (project.files || []).find((x) => x.tag === tag);
  if (!f) throw new Error('No such file in this project');
  return f;
};

// `folder` (and `before`) move the file after the edit (v2 5.3); an unknown folder is refused before anything changes.
export function editProjectFile(store, project, tag, { slot, handle, line, folder, before } = {}) {
  const f = fileOf(project, tag);
  if (folder !== undefined) folderIn(project, folder);
  const others = project.files.filter((x) => x !== f);
  let newSlot = f.slot;
  if (slot !== undefined) {
    newSlot = oneLine(slot, 1000);
    if (!newSlot || newSlot.length > SLOT_MAX) throw new Error(`A file name is 1 to ${SLOT_MAX} characters`);
  }
  let newHandle = f.handle, auto = f.handleAuto;
  if (handle !== undefined && handle !== null) {
    newHandle = cleanHandle(handle);
    const clash = others.find((x) => x.handle === newHandle);
    if (clash) throw new Error(`@${newHandle} is already used by ${clash.slot}`);
    auto = false;
  } else if (newSlot !== f.slot && f.handleAuto) {
    newHandle = deriveHandle(newSlot, others.map((x) => x.handle));
  }
  f.slot = newSlot;
  f.handle = newHandle;
  f.handleAuto = auto;
  if (line !== undefined) f.line = oneLine(line, LINE_MAX);
  if (folder !== undefined) return moveProjectFile(store, project, tag, { folder, before });
  store.projectsChanged();
  return project;
}

// The full order from the page; the server re-groups, so a wrong group order cannot break the rule (v2 4.2).
export function orderProjectFiles(store, project, order) {
  const files = project.files || [];
  const want = Array.isArray(order) ? order.map(String) : null;
  if (!want || want.length !== files.length || new Set(want).size !== want.length || !want.every((t) => files.some((f) => f.tag === t))) {
    throw new Error('The file list changed; reload the page');
  }
  project.files = want.map((t) => files.find((f) => f.tag === t));
  groupFiles(project);
  store.projectsChanged();
  return project;
}

export function removeProjectFile(store, project, tag) {
  const f = fileOf(project, tag);
  project.files = project.files.filter((x) => x !== f);
  if (f.path && f.file) { try { fs.unlinkSync(f.path); } catch {} }
  store.projectsChanged();
  return project;
}

// ---- sub-folders (design/projects-2026-11-20/v2/spec.md, section 4) ---------------------------------
// One level, a free name, per project. `project.folders` is the owner's order; `file.folder` is one of its names, or
// '' for the top level ("Files"). `project.files` stays one array, always grouped: top level first, then each folder.
export const MAX_FOLDERS = 12;
export const FOLDER_MAX = 30;

export function cleanFolder(raw, taken = []) {
  const n = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!n || n.length > FOLDER_MAX) throw new Error(`A folder name is 1 to ${FOLDER_MAX} characters`);
  if (/[\\/]/.test(n)) throw new Error('A folder name cannot hold / or \\');
  const clash = taken.find((t) => t.toLowerCase() === n.toLowerCase());
  if (clash) throw new Error(`There is already a folder called ${clash}`);
  return n;
}

// "New folder", then "New folder 2", "New folder 3"…: the first free one (ignoring case).
export function nextFolderName(folders = []) {
  const taken = new Set(folders.map((n) => n.toLowerCase()));
  if (!taken.has('new folder')) return 'New folder';
  for (let i = 2; ; i++) if (!taken.has(`new folder ${i}`)) return `New folder ${i}`;
}

// A folder named in a request: '' (or none) is the top level; anything else must exist.
function folderIn(project, name) {
  if (name === undefined || name === null || name === '') return '';
  const hit = (project.folders || []).find((n) => n === String(name));
  if (!hit) throw new Error('No such folder');
  return hit;
}

// Stable sort by group: the top level, then the folders in their order; the owner's order inside a group.
// A file with no folder, or a folder that is gone, belongs to the top level.
export function groupFiles(project) {
  const folders = project.folders || [];
  const files = project.files || [];
  for (const f of files) if (typeof f.folder !== 'string' || (f.folder && !folders.includes(f.folder))) f.folder = '';
  const g = (f) => (f.folder ? folders.indexOf(f.folder) + 1 : 0);
  project.files = files.map((f, i) => ({ f, i })).sort((a, b) => g(a.f) - g(b.f) || a.i - b.i).map((x) => x.f);
  return project;
}

const folderOf = (project, name) => {
  const n = String(name ?? '');
  const list = project.folders || [];
  const hit = list.find((x) => x === n) || list.find((x) => x.toLowerCase() === n.toLowerCase());
  if (!hit) throw new Error('No such folder');
  return hit;
};

// A missing name gives the first free "New folder"; a blank one is refused like any other bad name.
export function addFolder(store, project, name) {
  const folders = project.folders || (project.folders = []);
  if (folders.length >= MAX_FOLDERS) throw new Error(`Up to ${MAX_FOLDERS} folders per project`);
  folders.push(cleanFolder(name === undefined || name === null ? nextFolderName(folders) : name, folders));
  store.projectsChanged();
  return project;
}

export function renameFolder(store, project, oldName, newName) {
  const was = folderOf(project, oldName);
  const n = cleanFolder(newName, project.folders.filter((x) => x !== was));
  project.folders = project.folders.map((x) => (x === was ? n : x));
  for (const f of project.files || []) if (f.folder === was) f.folder = n;
  store.projectsChanged();
  return project;
}

export function orderFolders(store, project, order) {
  const folders = project.folders || [];
  const want = Array.isArray(order) ? order.map(String) : null;
  if (!want || want.length !== folders.length || new Set(want).size !== want.length || !want.every((n) => folders.includes(n))) {
    throw new Error('The folder list changed; reload the page');
  }
  project.folders = want;
  groupFiles(project);
  store.projectsChanged();
  return project;
}

// Its files keep their order and go to the end of the top level. The reply says how many moved.
export function removeFolder(store, project, name) {
  const was = folderOf(project, name);
  const files = project.files || [];
  const moved = files.filter((f) => f.folder === was);
  const rest = files.filter((f) => f.folder !== was);
  for (const f of moved) f.folder = '';
  project.files = [...rest.filter((f) => !f.folder), ...moved, ...rest.filter((f) => f.folder)];
  project.folders = project.folders.filter((x) => x !== was);
  groupFiles(project);
  store.projectsChanged();
  return { ...project, moved: moved.length };
}

// Into `folder` ('' = top level): before `before` when that is a file of the target group, else at its end.
// The folder it is already in, with no `before` or before itself, changes nothing.
export function moveProjectFile(store, project, tag, { folder, before } = {}) {
  const f = fileOf(project, tag);
  const into = folderIn(project, folder);
  if (into === (f.folder || '') && (!before || before === tag)) { store.projectsChanged(); return project; }
  const rest = project.files.filter((x) => x !== f);
  const at = before ? rest.findIndex((x) => x.tag === before && (x.folder || '') === into) : -1;
  f.folder = into;
  if (at < 0) rest.push(f);
  else rest.splice(at, 0, f);
  project.files = rest;
  groupFiles(project);
  store.projectsChanged();
  return project;
}

// ---- the logo (v2 section 2) ------------------------------------------------------------------------
// project.logo: { kind: 'upload', file, mime, at } (saved in data/projects/<id>/), { kind: 'auto', path, source, mime, at }
// (a file in the working folder, pointed at, never copied) or { kind: 'none', source: 'owner' | '', at } (initials).
// `at` moves with every change: it is the ?v= of /project-logo/<id>, so the long cache never shows an old logo.
export const MAX_LOGO = 512 * 1024;
export const LOGO_SCAN_MAX = 1024 * 1024;
export const LOGO_DIRS = ['', 'ui', 'public', 'static'];
const LOGO_EXTS = ['svg', 'png', 'webp', 'jpg', 'jpeg', 'ico', 'gif'];
export const LOGO_NAMES = ['favicon.svg', 'favicon.ico', ...LOGO_EXTS.map((e) => `logo.${e}`), ...LOGO_EXTS.map((e) => `icon.${e}`)];
const LOGO_MIME = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon' };
const UPLOAD_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg' };

// The first logo in the working folder: cwd, then ui/, public/, static/ (one level each); in each, favicon.svg,
// favicon.ico, logo.*, icon.*. Only a regular file of 1 MB or less. Pure apart from `stat`.
export function findLogo(cwd, exists = fs.statSync) {
  if (!cwd) return null;
  const st = (p) => { try { return exists(p); } catch { return null; } };
  const root = st(cwd);
  if (!root || !root.isDirectory()) return null;
  for (const d of LOGO_DIRS) {
    const dir = d ? path.join(cwd, d) : cwd;
    if (d) { const s = st(dir); if (!s || !s.isDirectory()) continue; }
    for (const n of LOGO_NAMES) {
      const p = path.join(dir, n);
      const s = st(p);
      if (s && s.isFile() && s.size <= LOGO_SCAN_MAX) return { path: p, source: d ? `${d}/${n}` : n, mime: LOGO_MIME[path.extname(n)] };
    }
  }
  return null;
}

// Never the same `at` twice, so two changes in one millisecond still give a new URL (and a new upload file name).
const logoAt = (project) => Math.max(Date.now(), (Number(project.logo?.at) || 0) + 1);

function dropUpload(dir, project) {
  const l = project.logo;
  if (l?.kind !== 'upload' || !l.file || !dir) return;
  const f = refFile(dir, project.id, l.file);
  if (f) { try { fs.unlinkSync(f); } catch {} }
}

// Looks in the working folder. Without `force` (a new project, a changed folder) an upload and the owner's Initials are
// left alone; with it ("Find in folder") it always runs. Returns true / false (found or not), or null when skipped.
// `dir` (data/projects) lets a replaced upload's file go.
export function autoLogo(store, project, { force = false, dir } = {}) {
  const cur = project.logo || {};
  if (!force && (cur.kind === 'upload' || (cur.kind === 'none' && cur.source === 'owner'))) return null;
  const hit = findLogo(project.cwd);
  const same = hit ? cur.kind === 'auto' && cur.path === hit.path : cur.kind === 'none' && cur.source === '';
  if (same && !force) return !!hit;
  dropUpload(dir, project);
  const at = logoAt(project);
  project.logo = hit ? { kind: 'auto', ...hit, at } : { kind: 'none', source: '', at };
  store.projectsChanged();
  return !!hit;
}

// Do the bytes match the declared type? Rasters by their magic bytes; SVG as UTF-8 text that starts with <svg or <?xml
// and holds no <script.
const startsWith = (buf, bytes, at = 0) => buf.length >= at + bytes.length && bytes.every((b, i) => buf[at + i] === b);
function logoBytesMatch(mime, buf) {
  if (mime === 'image/png') return startsWith(buf, [0x89, 0x50, 0x4e, 0x47]);
  if (mime === 'image/jpeg') return startsWith(buf, [0xff, 0xd8, 0xff]);
  if (mime === 'image/gif') return startsWith(buf, [0x47, 0x49, 0x46, 0x38]);
  if (mime === 'image/webp') return startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8);
  if (mime === 'image/svg+xml') {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf).trim(); } catch { return false; }
    return /^(<svg|<\?xml)/i.test(text) && !/<script/i.test(text);
  }
  return false;
}

// An uploaded logo as a data URL (the page shrinks rasters to 256 px and sends SVG as it is).
export function setProjectLogo(store, dir, project, data) {
  const m = /^data:(image\/[\w.+-]+);base64,([\s\S]*)$/.exec(String(data || ''));
  const ext = m && UPLOAD_EXT[m[1].toLowerCase()];
  if (!ext) throw new Error('Use a PNG, JPEG, WebP, GIF or SVG image');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw new Error('Use a PNG, JPEG, WebP, GIF or SVG image');
  if (buf.length > MAX_LOGO) throw new Error('The logo is over 512 KB');
  if (!logoBytesMatch(m[1].toLowerCase(), buf)) throw new Error('That is not a PNG, JPEG, WebP, GIF or SVG image');
  const at = logoAt(project);
  const file = `logo-${at}${ext}`;
  fs.mkdirSync(path.join(dir, project.id), { recursive: true });
  fs.writeFileSync(path.join(dir, project.id, file), buf);
  dropUpload(dir, project);
  project.logo = { kind: 'upload', file, mime: m[1].toLowerCase(), at };
  store.projectsChanged();
  return project;
}

// Initials. `owner`: the owner chose them, so a changed folder does not look for a logo again.
export function clearProjectLogo(store, dir, project, { owner = true } = {}) {
  dropUpload(dir, project);
  project.logo = { kind: 'none', source: owner ? 'owner' : '', at: logoAt(project) };
  store.projectsChanged();
  return project;
}

// The file /project-logo/<id> serves, or null: an upload in data/projects/<id>/, or an auto logo while it is still
// there and still inside the project's working folder.
export function logoFileOf(dir, project) {
  const l = project?.logo;
  if (l?.kind === 'upload' && l.file) return refFile(dir, project.id, l.file);
  if (l?.kind === 'auto' && l.path && project.cwd) {
    if (!inside(normDir(l.path), normDir(project.cwd))) return null;
    try { return fs.statSync(l.path).isFile() ? l.path : null; } catch { return null; }
  }
  return null;
}
