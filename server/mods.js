// Mods (reports/knowledge-mods-concept-2026-11-27.md, phase 1).
//
// A mod is a named pack of knowledge: a short about, and items (files, images, notes, links, paths, folders, the same
// kinds the project master box took). Mods live in one library (data/mods.json, their files in data/refs/mod-<id>/) and
// are installed on nakama (nakama.mods = [{ modId, on }], in order). A mod may be tied to one project: then it only rides
// along in sessions of that project. Before 18 Dec 2026 the knowledge sat on the nakama itself (projectName,
// projectAbout, projectContext, projectCounts); migrateKnowledge turns each into one mod at start.
//
// What reaches a session: the mods installed on its nakama, switched on, and tied to its project or to none. Their
// knowledge goes into the first message under "# Mods" (modsBlock), sharing one text budget; MODS_PROMPT (classes.js)
// joins the system prompt only when at least one mod rides along.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { cleanRefs, assignTags, saveRefs, removeRefs } from './refs.js';
import { describe, INLINE_TOTAL } from './projectmaster.js';

export const NAME_MAX = 40;
export const ABOUT_MAX = 600;
export const refDirOfMod = (id) => 'mod-' + id;
const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---- which mods ride along ---------------------------------------------------------------------
// Every installed mod of a nakama with why it does or does not ride along in a session of `project`.
export function sortMods(nakama, mods, project) {
  const attached = [], skipped = [];
  for (const slot of nakama?.mods || []) {
    const m = mods.find((x) => x.id === slot.modId);
    if (!m) continue;
    if (!slot.on) skipped.push({ mod: m, why: 'off' });
    else if (m.projectId && m.projectId !== project?.id) skipped.push({ mod: m, why: 'project' });
    else attached.push(m);
  }
  return { attached, skipped };
}
export const activeMods = (nakama, mods, project) => sortMods(nakama, mods, project).attached;

const scopeOf = (m, projects) => (m.projectId ? `project ${projects.find((p) => p.id === m.projectId)?.name || 'not found'}` : 'all projects');

// The block put in front of the task in a session's first message. Empty when no mod rides along. One budget for all
// mods, in install order: a mod that finds it spent still names its items, by path.
export function modsBlock(attached, projects = []) {
  if (!attached.length) return '';
  const lines = ['# Mods', '', `You carry ${attached.length === 1 ? 'one mod' : `${attached.length} mods`}: knowledge the owner packed for you. Judge the task below against ${attached.length === 1 ? 'it' : 'them'} before you start, as your mod rules say.`];
  let room = INLINE_TOTAL;
  for (const m of attached) {
    lines.push('', `## Mod: ${m.name} (${scopeOf(m, projects)})`);
    if (m.about) lines.push(`About: ${m.about}`);
    if (m.items?.length) {
      lines.push('Items (files are saved on disk; open the ones the task needs with Read):');
      for (const it of m.items) { const d = describe(it, room); room -= d.used; lines.push(d.text); }
    }
  }
  return lines.join('\n');
}

// The two status lines a session's log gets ("Mods attached: ...", "Mods skipped: ...").
export function modsLog(nakama, mods, project, projects = []) {
  const { attached, skipped } = sortMods(nakama, mods, project);
  const n = (m) => `${m.items?.length || 0} item${m.items?.length === 1 ? '' : 's'}`;
  const out = [];
  if (attached.length) out.push(`Mods attached: ${attached.map((m) => `${m.name} (${n(m)})`).join(', ')}`);
  if (skipped.length) out.push(`Mods skipped: ${skipped.map(({ mod, why }) => `${mod.name} (${why === 'off' ? 'switched off' : `${scopeOf(mod, projects)}, this session is ${project?.name || 'in no project'}`})`).join(', ')}`);
  return out;
}

// ---- the library (data/mods.json) --------------------------------------------------------------
function changed(store) { store.save('mods'); store.emit('mods', store.mods); }
function nakamaChanged(store) { store.save('nakama'); store.emit('nakama', store.nakama); }

export function getMod(store, id) {
  const m = store.mods.find((x) => x.id === id);
  if (!m) throw new Error('No such mod');
  return m;
}

// The fields the mod form edits. Left out of the body: kept as they are.
export function sanitiseMod(body, projects, colors) {
  const out = {};
  if (body.name !== undefined) {
    out.name = oneLine(body.name, 200);
    if (!out.name) throw new Error('A mod needs a name');
    if (out.name.length > NAME_MAX) throw new Error(`Keep the name under ${NAME_MAX} characters`);
  }
  if (body.about !== undefined) out.about = oneLine(body.about, ABOUT_MAX);
  if (body.projectId !== undefined) {
    out.projectId = body.projectId ? String(body.projectId) : null;
    if (out.projectId && !projects.some((p) => p.id === out.projectId)) throw new Error('No such project');
  }
  if (body.color !== undefined && colors.includes(body.color)) out.color = body.color;
  return out;
}

export function createMod(store, body, { colors = [], installOn } = {}) {
  const fields = sanitiseMod({ name: body.name || 'New mod', about: body.about || '', projectId: body.projectId ?? null, color: body.color }, store.projects, colors);
  const clash = store.mods.find((x) => x.name.toLowerCase() === fields.name.toLowerCase());
  if (clash) throw new Error(`There is already a mod called ${clash.name}`);
  const used = new Set(store.mods.map((m) => m.color));
  const at = Date.now();
  const mod = { id: randomUUID(), name: fields.name, color: fields.color || colors.find((c) => !used.has(c)) || colors[0] || '#3e4a50', about: fields.about, projectId: fields.projectId, items: [], counts: {}, createdAt: at, updatedAt: at };
  store.mods.push(mod);
  changed(store);
  if (installOn) installMod(store, installOn, mod.id);
  return mod;
}

export function updateMod(store, id, body, { colors = [] } = {}) {
  const mod = getMod(store, id);
  const fields = sanitiseMod(body, store.projects, colors);
  if (fields.name) {
    const clash = store.mods.find((x) => x.id !== id && x.name.toLowerCase() === fields.name.toLowerCase());
    if (clash) throw new Error(`There is already a mod called ${clash.name}`);
  }
  Object.assign(mod, fields, { updatedAt: Date.now() });
  changed(store);
  return mod;
}

// Gone from the library, from every nakama that had it installed, and its saved files with it.
export function deleteMod(store, refsRoot, id) {
  const mod = getMod(store, id);
  store.mods = store.mods.filter((m) => m !== mod);
  let touched = false;
  for (const n of store.nakama) {
    if (!(n.mods || []).some((s) => s.modId === id)) continue;
    n.mods = n.mods.filter((s) => s.modId !== id);
    touched = true;
  }
  removeRefs(refsRoot, refDirOfMod(id));
  changed(store);
  if (touched) nakamaChanged(store);
  return { ok: true };
}

export function addModItems(store, refsRoot, id, rawRefs) {
  const mod = getMod(store, id);
  const refs = cleanRefs(rawRefs);
  if (!refs.length) throw new Error('Nothing to add');
  const { tags, counts } = assignTags(refs, mod.counts);
  const metas = saveRefs(path.join(refsRoot, refDirOfMod(mod.id)), refs, tags);
  metas.forEach((m, i) => { if (refs[i].text != null) m.text = true; m.addedAt = Date.now(); });
  mod.items = [...(mod.items || []), ...metas];
  mod.counts = counts;
  mod.updatedAt = Date.now();
  changed(store);
  return mod;
}

export function removeModItem(store, id, tag) {
  const mod = getMod(store, id);
  const it = (mod.items || []).find((x) => x.tag === tag);
  if (!it) throw new Error('No such item');
  mod.items = mod.items.filter((x) => x !== it);
  if (it.path) { try { fs.unlinkSync(it.path); } catch {} }
  mod.updatedAt = Date.now();
  changed(store);
  return mod;
}

// ---- installing on a nakama ---------------------------------------------------------------------
export function installMod(store, nakama, modId) {
  getMod(store, modId);
  if (!(nakama.mods || []).some((s) => s.modId === modId)) nakama.mods = [...(nakama.mods || []), { modId, on: true }];
  nakamaChanged(store);
  return nakama;
}

// The whole list at once (install, remove, switch, order): [{ modId, on }]. Unknown mods and repeats are dropped.
export function setNakamaMods(store, nakama, list) {
  if (!Array.isArray(list)) throw new Error('Send the list of mods');
  const seen = new Set(), out = [];
  for (const s of list) {
    const modId = String(s?.modId || '');
    if (!modId || seen.has(modId) || !store.mods.some((m) => m.id === modId)) continue;
    seen.add(modId);
    out.push({ modId, on: s.on !== false });
  }
  nakama.mods = out;
  nakamaChanged(store);
  return nakama;
}

// ---- moving the old knowledge (once, at start) ----------------------------------------------------
const OLD_FIELDS = ['projectName', 'projectAbout', 'projectContext', 'projectCounts'];
const hasOld = (n) => OLD_FIELDS.some((k) => n[k] !== undefined);
// A project name alone (Gerry carried "Shop" with no items) is no knowledge: it only made the nakama a project master.
const carriesSomething = (n) => (n.projectContext || []).length || String(n.projectAbout || '').trim();

// The files of an item move with its folder: rename the folder, or copy it when Windows holds a file open. On a failed
// copy the items keep their old paths, which still open; the log says so.
function moveFolder(from, to) {
  if (!fs.existsSync(from)) return 'none';
  if (fs.existsSync(to)) return 'kept'; // a run that stopped half way: the copy is there already
  try { fs.renameSync(from, to); return 'moved'; } catch {}
  try { fs.cpSync(from, to, { recursive: true }); try { fs.rmSync(from, { recursive: true, force: true }); } catch {} return 'copied'; } catch { return 'failed'; }
}

// Each nakama that carried knowledge gets one mod with it, installed and on; the old fields go. The mod is tied to the
// project of the same name, or to none (all projects) so nothing changes quietly. The mod id comes from the nakama id,
// so a run that stopped between the two writes makes the same mod again instead of a second one. Returns the lines for
// server.log; [] when there was nothing to move.
export function migrateKnowledge({ nakama, mods, projects, refsRoot, colors = [] }) {
  const lines = [];
  // The nakama with the most items gets the plain name; another with the same project name gets "Shop · Gerry".
  const order = [...nakama].sort((a, b) => (b.projectContext?.length || 0) - (a.projectContext?.length || 0));
  for (const n of order) {
    if (!hasOld(n)) continue;
    if (carriesSomething(n)) {
      const id = 'from-' + n.id;
      const taken = (s) => mods.some((m) => m.id !== id && m.name.toLowerCase() === s.toLowerCase());
      const base = oneLine(n.projectName, NAME_MAX) || oneLine(`Knowledge ${n.name}`, NAME_MAX);
      let name = taken(base) ? oneLine(`${base} · ${n.name}`, NAME_MAX) : base;
      for (let i = 2; taken(name); i++) name = `${base.slice(0, NAME_MAX - 3)} ${i}`;
      const project = projects.find((p) => p.name.toLowerCase() === String(n.projectName || '').trim().toLowerCase());
      const from = path.join(refsRoot, 'nakama-' + n.id), to = path.join(refsRoot, refDirOfMod(id));
      const how = moveFolder(from, to);
      const moved = how === 'moved' || how === 'copied' || how === 'kept';
      const items = (n.projectContext || []).map((it) => (moved && it.file ? { ...it, path: path.join(to, it.file) } : { ...it }));
      const at = Date.now();
      const mod = { id, name, color: n.color && colors.includes(n.color) ? n.color : colors[mods.length % (colors.length || 1)] || '#3e4a50', about: oneLine(n.projectAbout, ABOUT_MAX), projectId: project?.id || null, items, counts: { ...(n.projectCounts || {}) }, createdAt: at, updatedAt: at };
      const i = mods.findIndex((m) => m.id === id);
      if (i >= 0) mods[i] = mod; else mods.push(mod);
      if (!(n.mods || []).some((s) => s.modId === id)) n.mods = [...(n.mods || []), { modId: id, on: true }];
      lines.push(`mods: moved the knowledge of ${n.name} into mod "${name}" (${items.length} items, ${project ? `project ${project.name}` : 'all projects'}${how === 'failed' ? '; files left in place, could not move the folder' : ''})`);
    } else {
      // A name or counts only, nothing to carry: the old folder goes with the fields when it is empty (never a file).
      try { fs.rmdirSync(path.join(refsRoot, 'nakama-' + n.id)); } catch {}
      if (String(n.projectName || '').trim()) lines.push(`mods: ${n.name} carried only the project name "${n.projectName}" and no knowledge; no mod made`);
    }
    for (const k of OLD_FIELDS) delete n[k];
  }
  return lines;
}
