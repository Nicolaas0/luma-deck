// Map (reports/peta-website-di-projects.md, stage 1): the website map of a project, under its Map node in the Projects tree.
// A map is one JSON file, data/projects/<project id>/maps/<map id>.json. Stage 1 only reads, cleans, saves and deletes maps,
// and can load a hand-made sample, an invented helpdesk (server/sitemap-sample.json). The crawler (stage 2) and the agent
// session with the @peta export (stage 3) will write the same format.
//
// Format, version 1. Every fact carries `src`: 'seen' (the crawler saw it) or 'guessed' (an agent inferred it).
//   { v: 1, id, site, source, scannedAt (ms), sample?,
//     lanes:    [{ id, name }]                                   menu sections, top to bottom
//     pages:    [{ id, title, route, kind, lane, entry?, src, shot?,
//                  purpose: { text, src },
//                  forms:    [{ name, submit: { text, src }, fields: [{ label, name, type, required: true|false|null, options[], rule, to, src }] }],
//                  actions:  [{ label, to (page id), effect, src }],
//                  data:     [{ entity, mode: 'read'|'write', cols[], src }],
//                  api:      [{ text, src }], notes: [{ text, src }], findings: [{ title, text, src }] }]
//     links:    [{ from, to, kind: 'nav'|'submit'|'redirect'|'menu', src, label? }]
//     entities: [{ name, purpose: { text, src }, columns: [{ name, type, src }], stores: [{ text, src }] }] }
// A page of kind 'missing' is a link target that is not there (a dead link); links to it draw as dead.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAP_KINDS = ['list', 'form', 'detail', 'dashboard', 'login', 'wizard', 'chat', 'static', 'missing'];
export const LINK_KINDS = ['nav', 'submit', 'redirect', 'menu'];
const LIMIT = { pages: 400, links: 3000, lanes: 40, entities: 200, fields: 120, list: 60, text: 600, short: 120 };
const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sitemap-sample.json');
const ID_OK = /^[\w-]{1,80}$/;
const SHOT_OK = /^[\w.-]{1,80}\.(png|jpe?g|webp)$/i; // a page's screenshot: a bare file name, never a path

const str = (v, n = LIMIT.short) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : typeof v === 'number' ? String(v) : '');
const src = (v) => (v === 'seen' ? 'seen' : 'guessed');
const arr = (v, n = LIMIT.list) => (Array.isArray(v) ? v.slice(0, n) : []);
const slug = (s) => str(s, 200).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const fact = (v) => {
  if (typeof v === 'string') return v.trim() ? { text: str(v, LIMIT.text), src: 'guessed' } : null;
  const text = str(v?.text, LIMIT.text);
  return text ? { text, src: src(v.src) } : null;
};
const facts = (v) => arr(v).map(fact).filter(Boolean);

// Any JSON in, a clean map out: unknown kinds fall back, ids become unique, links to unknown pages are dropped, sizes are capped.
export function normalizeMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('A map is a JSON object');
  const site = str(raw.site) || 'Website';
  const lanes = [], laneIds = new Set();
  const addLane = (id, name) => { if (!id || laneIds.has(id) || lanes.length >= LIMIT.lanes) return; laneIds.add(id); lanes.push({ id, name: name || id }); };
  for (const l of arr(raw.lanes, LIMIT.lanes)) addLane(slug(l?.id || l?.name), str(l?.name) || str(l?.id));

  const pages = [], pageIds = new Set();
  for (const p of arr(raw.pages, LIMIT.pages)) {
    if (!p || typeof p !== 'object') continue;
    const title = str(p.title) || str(p.route) || 'Untitled';
    let id = slug(p.id || title) || 'page', n = 2;
    while (pageIds.has(id)) id = `${slug(p.id || title) || 'page'}-${n++}`;
    pageIds.add(id);
    let lane = slug(p.lane);
    if (!lane) lane = 'other';
    if (!laneIds.has(lane)) addLane(lane, lane === 'other' ? 'Other' : str(p.lane));
    if (!laneIds.has(lane)) lane = lanes[lanes.length - 1]?.id || 'other'; // past the lane cap: the last lane takes it
    const page = {
      id, title, route: str(p.route, 300), kind: MAP_KINDS.includes(p.kind) ? p.kind : 'static', lane, src: src(p.src),
      purpose: fact(p.purpose),
      forms: arr(p.forms, 20).filter((f) => f && typeof f === 'object').map((f) => ({
        name: str(f.name) || 'form', submit: fact(f.submit),
        fields: arr(f.fields, LIMIT.fields).filter((x) => x && typeof x === 'object').map((x) => ({
          label: str(x.label) || str(x.name) || '(no label)', name: str(x.name), type: str(x.type, 40) || 'text',
          required: x.required === true ? true : x.required === false ? false : null,
          options: arr(x.options, 40).map((o) => str(o)).filter(Boolean), rule: str(x.rule, 300), to: str(x.to), src: src(x.src),
        })),
      })),
      actions: arr(p.actions).filter((a) => a && typeof a === 'object' && str(a.label)).map((a) => ({ label: str(a.label), to: slug(a.to), effect: str(a.effect, 300), src: src(a.src) })),
      data: arr(p.data).filter((d) => d && str(d.entity)).map((d) => ({ entity: str(d.entity), mode: d.mode === 'write' ? 'write' : 'read', cols: arr(d.cols).map((c) => str(c)).filter(Boolean), src: src(d.src) })),
      api: facts(p.api), notes: facts(p.notes),
      findings: arr(p.findings).map((f) => { const title = str(f?.title, 300); return title ? { title, text: str(f.text, LIMIT.text), src: src(f.src) } : null; }).filter(Boolean),
    };
    if (p.entry === true) page.entry = true;
    if (typeof p.shot === 'string' && SHOT_OK.test(p.shot)) page.shot = p.shot;
    pages.push(page);
  }
  for (const p of pages) for (const a of p.actions) if (a.to && !pageIds.has(a.to)) a.to = '';

  const links = [], seen = new Set();
  for (const l of arr(raw.links, LIMIT.links)) {
    const from = slug(l?.from), to = slug(l?.to), kind = LINK_KINDS.includes(l?.kind) ? l.kind : 'nav';
    if (!pageIds.has(from) || !pageIds.has(to) || from === to) continue;
    const k = `${from}>${to}>${kind}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const link = { from, to, kind, src: src(l.src) };
    if (str(l.label)) link.label = str(l.label);
    links.push(link);
  }

  const entities = [], entNames = new Set();
  for (const e of arr(raw.entities, LIMIT.entities)) {
    const name = str(e?.name);
    if (!name || entNames.has(name)) continue;
    entNames.add(name);
    entities.push({
      name, purpose: fact(e.purpose),
      columns: arr(e.columns, LIMIT.fields).map((c) => { const n = str(c?.name); return n ? { name: n, type: str(c.type), src: src(c.src) } : null; }).filter(Boolean),
      stores: facts(e.stores),
    });
  }
  // an entity a page reads or writes but the list leaves out still gets a box
  for (const p of pages) for (const d of p.data) if (!entNames.has(d.entity) && entities.length < LIMIT.entities) { entNames.add(d.entity); entities.push({ name: d.entity, purpose: null, columns: [], stores: [] }); }

  const map = { v: 1, id: slug(raw.id || site) || 'map', site, source: str(raw.source, 300), scannedAt: Number(raw.scannedAt) || Date.now(), lanes, pages, links, entities };
  if (raw.sample === true) map.sample = true;
  return map;
}

// The one line the list and the tree show.
export function mapSummary(m) {
  const real = m.pages.filter((p) => p.kind !== 'missing');
  return {
    id: m.id, site: m.site, source: m.source, scannedAt: m.scannedAt, sample: !!m.sample,
    pages: real.length, entities: m.entities.length,
    findings: m.pages.reduce((n, p) => n + p.findings.length, 0) + (m.pages.length - real.length),
  };
}

const mapsDir = (root, pid) => {
  if (!ID_OK.test(pid)) throw new Error('Bad project id');
  return path.join(root, pid, 'maps');
};
const mapFile = (root, pid, id) => {
  if (!ID_OK.test(id)) throw new Error('Bad map id');
  return path.join(mapsDir(root, pid), id + '.json');
};
const cache = new Map(); // file -> { mtimeMs, map }
function load(file) {
  const st = fs.statSync(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.map;
  const map = normalizeMap(JSON.parse(fs.readFileSync(file, 'utf8')));
  cache.set(file, { mtimeMs: st.mtimeMs, map });
  return map;
}

// The maps of a project, newest scan first. A file that does not parse is listed with its error, not dropped silently.
export function listMaps(root, pid) {
  let names = [];
  try { names = fs.readdirSync(mapsDir(root, pid)).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const n of names) {
    const id = n.slice(0, -5);
    if (!ID_OK.test(id)) continue;
    try { out.push(mapSummary(load(path.join(mapsDir(root, pid), n)))); }
    catch (e) { out.push({ id, site: id, error: `Could not read ${n}: ${e.message}` }); }
  }
  return out.sort((a, b) => (b.scannedAt || 0) - (a.scannedAt || 0));
}

export function readMap(root, pid, id) {
  const file = mapFile(root, pid, id);
  if (!fs.existsSync(file)) throw new Error('No such map');
  return load(file);
}

// A page's screenshot sits next to its map: data/projects/<pid>/maps/<map id>/<shot>. A bad id or name throws (the route
// answers 400); a name that is fine but has no file is null (404).
export function shotFile(root, pid, id, name) {
  if (!ID_OK.test(id)) throw new Error('Bad map id');
  if (!SHOT_OK.test(name)) throw new Error('Bad file name');
  const file = path.join(mapsDir(root, pid), id, name);
  try { return fs.statSync(file).isFile() ? file : null; } catch { return null; }
}

export function saveMap(root, pid, raw) {
  const map = normalizeMap(raw);
  const file = mapFile(root, pid, map.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(map, null, 1));
  fs.renameSync(file + '.tmp', file);
  cache.delete(file);
  return mapSummary(map);
}

export function deleteMap(root, pid, id) {
  const file = mapFile(root, pid, id);
  try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  cache.delete(file);
  return { ok: true, maps: listMaps(root, pid) };
}

// Stage 1: the hand-made sample, written into the project like a real scan would be.
export function addSampleMap(root, pid) {
  return saveMap(root, pid, JSON.parse(fs.readFileSync(SAMPLE, 'utf8')));
}
