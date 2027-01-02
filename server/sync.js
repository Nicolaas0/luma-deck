// Sync all projects (ui/js/sync.js): this computer and the Luma on the owner's server, brought to one and the same version.
//
// 1. Two ways (owner, 29 Dec 2026). What only one side changed goes to the other; what both changed is merged by line
//    (server/merge.js), and where both changed the same lines the owner picks.
// 2. check() compares and changes no project. pull(keys, picks) then does the projects the owner ticked, on both sides.
// 3. A project is the same one when its folder has the same name on both sides, or else when the project has the same name. One
//    that is only on the server is offered as new: its folder is made next to the others and the project is added.
// 4. What changed is told by data/sync/<folder>.txt: size, time and name of each file as both sides had it last. ambil-hasil.ps1
//    (the owner's Desktop icon) reads and writes the same file. The text of those files is in data/sync/base/<folder>/, which is
//    what a merge starts from; a file without it is compared with the same file elsewhere, else the owner picks.
// 5. A file only here goes along when it was made since the last sync; older ones stay (backups). A file deleted on one side is
//    named and stays on the other: nothing is ever deleted by a sync.
// 6. A file that changed after the check is left alone. What is replaced is kept in data/sync/undo/, for Undo on both sides: a week of
//    syncs, newest first in list.json.
// 7. auto(ids) does all of it without the page, for the projects that have it on (data/sync/auto.json, off unless turned on): what
//    needs a choice is held, what a session is still working on waits, the rest goes. It stops to ask before it replaces very many
//    files, and Undo turns it off. When it runs: server/sync-auto.js.
// 8. One thing at a time on both sides: a check, a sync, an Undo and an auto sync wait for each other (turn).
// It goes over the SSH connection of the Server page (server/server-watch.js), and works as the user Luma runs as there, not as root.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { carry } from './server-watch.js';
import { SKIP } from './download.js';
import { MAX_TEXT, merge, sides, textOf, view } from './merge.js';
import { half, inHand, whoChanged } from './sync-who.js';

const LIST_MAX = 400;      // names per session sent to the page
const SPOT_MAX = 200;      // choices per project; past that its files are picked as a whole
const MERGE_MAX = 60 * 1024 * 1024;
const LOOK_MAX = 20 * 1024 * 1024, IMAGE_MAX = 4 * 1024 * 1024; // files fetched to be looked at, and one picture
const TELL_MS = 250;
const UNDO_DAYS = 7, UNDO_MAX = 500 * 1024 * 1024; // how long a sync can be taken back, and what the old versions may take; the last one always can
const BRAKE = 500;         // an auto sync that would replace more files than this does nothing and says so
const LOOKING_MS = 15 * 60_000; // the merge screen was used this short ago, and not closed: an auto sync leaves its projects alone
const HALF_MS = 14 * 86400_000; // a session still at work first edited its files at most this long ago
const WIN = process.platform === 'win32';
const BAD_WIN = /[<>:"\\|?*\x00-\x1f]|[ .]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i; // names Windows cannot save
const NOT_TEXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|pdf|zip|gz|7z|rar|woff2?|ttf|otf|eot|mp[34]|webm|mov|wav|ogg|xlsx?|docx?|pptx?|exe|dll|db|sqlite)$/i;

const WHERE = `cd /; d=$(systemctl show -p WorkingDirectory --value luma 2>/dev/null); u=$(systemctl show -p User --value luma 2>/dev/null)
[ -f "$d/data/projects.json" ] || { echo 'There is no Luma on this server' >&2; exit 3; }
printf '%s\\0%s\\0' "$u" "$d"; cat "$d/data/projects.json"`;
const LIST = `while IFS= read -r d; do
  [ -d "$d" ] && cd "$d" || continue
  printf 'P%s\\0' "$d"
  find . \\( -name .git -o -name node_modules \\) -prune -o -type f -printf 'F%s\\t%T@\\t%P\\0'
done`;
const SUMS = 'xargs -0 -r sha256sum -z -- || true';
const IMAGE = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', avif: 'avif', bmp: 'bmp', svg: 'svg+xml', ico: 'x-icon' };
const quote = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const TAR = (dir) => `cd ${quote(dir)} && tar --format=posix --quoting-style=literal --null --verbatim-files-from -czf - -T -`;
const WORK = (dir, since) => `cd ${quote(dir)} && { cat sessions.json && printf '\\0' && cat reviews.json && printf '\\0' && find before -name index.json -newermt @${Math.floor(since / 1000)} -exec sh -c 'for f; do printf "%s\\0" "$f"; cat "$f"; printf "\\0"; done' _ {} + 2>/dev/null || true; } | gzip -1c`;
// Everything arrives in a folder of its own first. A file is replaced only while it still is as the check saw it (size and second);
// "list" says per file: put or delete, its number in the folder, what it must be now ("- -": not there), its name.
const APPLY = (dir, data) => `cd ${quote(dir)} || exit 3
t=$(mktemp -d ${quote(data + '/.sync-XXXXXX')}) || exit 4; trap 'rm -rf "$t"' EXIT
tar -xzf - -C "$t" && [ -f "$t/list" ] || { echo 'The files did not arrive whole' >&2; exit 4; }
T=$(printf '\\t')
while IFS="$T" read -r op i size sec name; do
  f="./$name"; now=$(find "$f" -maxdepth 0 -type f -printf '%s %Ts' 2>/dev/null)
  if [ -z "$now" ]; then if [ -e "$f" ] || [ -L "$f" ]; then now='?'; else now='- -'; fi; fi
  if [ "$now" != "$size $sec" ]; then printf 'X%s\\0' "$i"; continue; fi
  if [ "$op" = D ]; then rm -f "$f"
  elif [ "$now" = '- -' ]; then mkdir -p "$(dirname "$f")" && chmod 644 "$t/$i" && mv -fT "$t/$i" "$f"
  else chmod --reference="$f" "$t/$i" && mv -fT "$t/$i" "$f"; fi 2>/dev/null && printf 'K%s\\0' "$i" || printf 'E%s\\0' "$i"
done < "$t/list"`;

const same = (a, b) => a.size === b.size && Math.abs(a.time - b.time) < 2;
const inside = (child, parent) => { const r = path.relative(parent, child); return !r || (!r.startsWith('..') && !path.isAbsolute(r)); };
const hash = (buf) => createHash('sha256').update(buf).digest('hex');
const sha = async (file) => { const h = createHash('sha256'); await pipeline(fs.createReadStream(file), h); return h.digest('hex'); };
async function each(list, n, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await f(list[i++]); })); }
const low = (s) => String(s || '').trim().toLowerCase();
const keyOf = (name) => (WIN ? name.toLowerCase() : name);
const statOf = async (file) => { const st = await fs.promises.stat(file).catch(() => null); return st && { size: st.size, time: st.mtimeMs / 1000, dir: !st.isFile() }; };
const json = (file, no) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return no; } };
const CHANGED = (where) => `Changed on ${where} while this was going on`;
const why = (e) => (['EPERM', 'EBUSY', 'EACCES'].includes(e.code) ? 'Open in another program' : ['EEXIST', 'ENOTDIR', 'EISDIR'].includes(e.code) ? 'Something else here has that name' : e.message);

// Every file under dir that `known` does not have, with its size and times. Links are not followed.
async function onlyHere(dir, known) {
  const out = [];
  const walk = async (d, rel) => {
    const list = await fs.promises.readdir(d, { withFileTypes: true }).catch(() => []);
    await Promise.all(list.map(async (e) => {
      if (SKIP.test(e.name)) return;
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) return walk(path.join(d, e.name), name);
      if (!e.isFile() || known.has(keyOf(name)) || /[\t\r\n]/.test(name)) return;
      const st = await fs.promises.stat(path.join(d, e.name)).catch(() => null);
      if (st) out.push({ name, size: st.size, time: st.mtimeMs / 1000, born: st.birthtimeMs || 0 });
    }));
  };
  await walk(dir, '');
  return out;
}
// Puts a file in place with its time; over a mount point the rename is a copy.
async function place(from, to, time) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  await fs.promises.rename(from, to).catch(async (e) => { if (e.code !== 'EXDEV') throw e; await fs.promises.copyFile(from, to); });
  await fs.promises.utimes(to, time, time);
}

export class ProjectSync extends EventEmitter {
  // addProject: ({ name, color, about, cwd }) makes the project here. root: Luma's own folder, never written to.
  // main: the one the page shows, for an auto sync that runs beside it.
  constructor(store, { dataDir, watch, addProject, root, main = null }) {
    super();
    Object.assign(this, { store, watch, addProject, root, dataDir, dir: path.join(dataDir, 'sync'), main: main || this });
    this.phase = 'idle'; this.error = ''; this.at = 0; this.list = []; this.only = [];
    if (main) return;
    this.line = Promise.resolve(); this.lookedAt = this.shutAt = 0;
    try { this.oldUndo(); } catch (e) { console.error('sync undo', e.message); }
    this.past = json(path.join(this.dir, 'undo', 'list.json'), []); // the syncs Undo can take back, the newest first
  }
  // f runs when everything before it is done.
  turn(f) { const m = this.main, p = m.line.then(f); m.line = p.catch(() => {}); return p; }
  get busy() { return ['checking', 'pulling', 'undoing'].includes(this.phase); }

  // files: with the names, the sessions and the choices, for an answer; the events that go to every page leave them out.
  public(files = false) {
    const last = this.main.past[0];
    return {
      phase: this.phase, error: this.error, at: this.at, host: this.watch.host, only: this.only,
      undo: last ? { id: last.id, at: last.at, names: last.projects.map((p) => p.name) } : null,
      ...(files ? { history: this.main.past.map((u) => ({ id: u.id, at: u.at, auto: u.auto, projects: u.projects.map((p) => ({ id: p.id, name: p.name, count: p.count })) })) } : {}),
      projects: this.list.map((p) => ({
        key: p.key, id: p.id, name: p.name, color: p.color, isNew: p.isNew, path: p.dest, up: p.up, down: p.down, both: p.both, bytes: p.bytes, total: p.total,
        choose: p.spots.length, stay: p.stay, gone: { here: p.gone.here.length, there: p.gone.there.length }, working: p.working,
        state: p.state, got: p.got, done: p.done, error: p.error, failed: p.failed.slice(0, 50), failedCount: p.failed.length, skipped: p.skipped.length,
        ...(files ? { changes: p.changes, spots: p.spots, goneNames: { here: p.gone.here.slice(0, 50), there: p.gone.there.slice(0, 50) } } : {}),
      })),
    };
  }
  tell() { this.toldAt = Date.now(); this.emit('change', this.public()); }

  // One command on the server. input goes to its stdin, text or a function that writes to it; out is a function that takes its
  // stdout, else the text comes back.
  async run(script, { input = '', user = '', out = null } = {}) {
    const as = user ? `cd /; s=$(echo ${Buffer.from(script).toString('base64')} | base64 -d); if [ "$(id -u)" = 0 ]; then exec runuser -u ${user} -- sh -c "$s"; else exec sh -c "$s"; fi` : script;
    const child = this.watch.ssh(['-T', this.watch.host, carry(as)]);
    let err = ''; const got = [];
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (s) => { err = (err + s).slice(-200_000); });
    child.stdin.on('error', () => {});
    const code = new Promise((yes, no) => { child.on('error', (e) => no(new Error(e.code === 'ENOENT' ? 'ssh is not installed on this computer' : e.message))); child.on('close', yes); });
    code.catch(() => {});
    const said = () => err.trim().split(/\r?\n/).pop();
    if (typeof input !== 'function') child.stdin.end(input);
    if (!out) child.stdout.on('data', (b) => got.push(b));
    try { await Promise.all([typeof input === 'function' && input(child.stdin), out && out(child.stdout)]); }
    catch (e) { child.kill(); const c = await code; throw c === 255 || (c && !out) ? new Error(said() || 'The connection was lost') : e; }
    const c = await code;
    if (c === 255 || (c && !out)) throw new Error(said() || 'The server did not answer');
    return { text: Buffer.concat(got).toString('utf8'), err, code: c };
  }
  async unzipped(script) { const got = []; await this.run(script, { user: this.user, out: (stdout) => pipeline(stdout, zlib.createGunzip(), async (all) => { for await (const b of all) got.push(b); }) }); return Buffer.concat(got).toString('utf8'); }
  count(p) { return new Transform({ transform: (b, _, cb) => { p.got = Math.min(p.total, p.got + b.length); if (Date.now() - this.toldAt > TELL_MS) this.tell(); cb(null, b); } }); }
  tar(args, cwd) {
    const x = spawn(WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar', args, { cwd, windowsHide: true });
    let said = ''; x.stderr.on('data', (b) => { said = (said + b).slice(-2000); });
    x.end = new Promise((yes, no) => { x.on('error', no); x.on('close', (c) => (c ? no(new Error(`The files could not be packed: ${said.trim().split(/\r?\n/).pop() || c}`)) : yes())); });
    x.end.catch(() => {});
    return x;
  }
  // Files of a project on the server, into a folder here. Gives a test for one that was being saved just then.
  async fetch(p, names, tmp) {
    if (!names.length) return () => false;
    const { err } = await this.run(TAR(p.dir), { user: this.user, input: names.map((n) => n + '\0').join(''), out: async (stdout) => {
      const x = this.tar(['-xf', '-'], tmp); x.stdout.resume();
      // tar must be gone before its folder can be deleted, also when the connection dropped
      try { await Promise.all([pipeline(stdout, zlib.createGunzip(), this.count(p), x.stdin), x.end]); } catch (e) { x.stdin.destroy(); await x.end.catch(() => {}); throw e; }
    } });
    const said = err.split(/\r?\n/);
    return (n) => said.some((l) => l.startsWith(`tar: ${n}: `));
  }
  // Puts and deletes files of a project on the server. jobs: [{ op, name, from, time, now }], now: what must be there still. Marks
  // each job: 'K' done, 'X' it changed there, 'E' it could not.
  async send(p, jobs, tmp) {
    if (!jobs.length) return;
    const dir = path.join(tmp, 'out'); await fs.promises.mkdir(dir, { recursive: true });
    await each(jobs.map((j, i) => [j, String(i)]), 8, async ([j, i]) => { if (j.op === 'P') { await fs.promises.copyFile(j.from, path.join(dir, i)); await fs.promises.utimes(path.join(dir, i), j.time, j.time); } });
    await fs.promises.writeFile(path.join(dir, 'list'), jobs.map((j, i) => [j.op, i, ...(j.now ? [j.now.size, Math.floor(j.now.time)] : ['-', '-']), j.name].join('\t') + '\n').join(''));
    await fs.promises.writeFile(path.join(tmp, 'names'), ['list', ...jobs.flatMap((j, i) => (j.op === 'P' ? [i] : []))].join('\n') + '\n');
    const { text } = await this.run(APPLY(p.dir, this.data), { user: this.user, input: async (stdin) => {
      const x = this.tar(['-cf', '-', '-T', path.join(tmp, 'names')], dir); x.stdin.end();
      try { await Promise.all([pipeline(x.stdout, this.count(p), zlib.createGzip(), stdin), x.end]); } catch (e) { x.kill(); await x.end.catch(() => {}); throw e; }
    } });
    for (const l of text.split('\0')) if (l) jobs[Number(l.slice(1))].got = l[0];
  }

  // ---- what both sides had last ------------------------------------------------------------------------------------------
  recordFile(dest) { return path.join(this.dir, `${path.basename(dest)}.txt`); }
  readRecord(dest) {
    const out = new Map(); let text = '';
    try { text = fs.readFileSync(this.recordFile(dest), 'utf8').replace(/^\uFEFF/, ''); } catch {}
    for (const l of text.split(/\r?\n/)) { const m = /^(\d+)\t([\d.]+)\t(.+)$/.exec(l); if (m) out.set(m[3], { size: Number(m[1]), time: Number(m[2]) }); }
    return out;
  }
  save(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); }
  writeRecord(dest, rec) { this.save(this.recordFile(dest), [...rec].map(([n, v]) => `${v.size}\t${v.time}\t${n}\n`).join('')); }
  baseDir(dest) { return path.join(this.dir, 'base', path.basename(dest)); }
  // { since, files: { name: [size, time, sha256] } }. since: when the last sync looked; before this file existed, the record's own time.
  readBase(dest) {
    const b = json(path.join(this.baseDir(dest), 'index.json'), null); if (b) return b;
    let since = 0; try { since = fs.statSync(this.recordFile(dest)).mtimeMs; } catch {}
    return { since, files: {} };
  }
  baseOf(p, name) {
    const r = p.rec.get(name), b = p.base.files[name];
    return r && b && same(r, { size: b[0], time: b[1] }) ? b[2] : '';
  }
  baseText(p, name) { const id = this.baseOf(p, name); try { return id ? zlib.gunzipSync(fs.readFileSync(path.join(this.baseDir(p.dest), `${id}.gz`))) : null; } catch { return null; } }
  // Files that are now the same on both sides: into the record, and their text next to it. names: [{ name, size, time }], as here.
  // Another sync may have written both since p was compared, so they are read again.
  async remember(p, names, since) {
    p.rec = this.readRecord(p.dest); for (const n of p.lost) p.rec.delete(n);
    p.base = this.readBase(p.dest);
    const dir = this.baseDir(p.dest); await fs.promises.mkdir(dir, { recursive: true });
    const have = new Set(await fs.promises.readdir(dir));
    for (const f of names) p.rec.set(f.name, { size: f.size, time: f.time });
    await each(names.filter((f) => f.size <= MAX_TEXT && !NOT_TEXT.test(f.name) && !this.baseOf(p, f.name)), 8, async (f) => {
      const file = path.join(p.dest, f.name), buf = await fs.promises.readFile(file).catch(() => null), st = buf && await statOf(file);
      if (!st || !same(st, f) || textOf(buf) === null) return void delete p.base.files[f.name];
      const id = hash(buf), blob = path.join(dir, `${id}.gz`);
      if (!have.has(`${id}.gz`)) { have.add(`${id}.gz`); await fs.promises.writeFile(blob, zlib.gzipSync(buf)); }
      p.base.files[f.name] = [f.size, f.time, id];
    });
    p.base.since = since || p.base.since || this.at || Date.now();
    this.writeRecord(p.dest, p.rec); this.save(path.join(dir, 'index.json'), JSON.stringify(p.base));
    // texts that neither the record nor Undo needs any more
    const used = new Set([...Object.values(p.base.files).map((x) => x[2]), ...this.main.past.flatMap((u) => u.projects.filter((x) => x.dest === p.dest).flatMap((x) => x.texts))].map((id) => `${id}.gz`));
    for (const f of have) if (f.endsWith('.gz') && !used.has(f)) await fs.promises.rm(path.join(dir, f), { force: true });
  }

  // ---- what is new, and where --------------------------------------------------------------------------------------------
  async check() {
    if (this.busy) throw new Error('A sync is already going on');
    if (!this.watch.host) throw new Error('Pick your server on the Server page first');
    this.phase = 'checking'; this.error = ''; this.list = []; this.only = []; this.tell();
    await new Promise((seen) => {
      this.saving = this.turn(async () => {
        const at = Date.now();
        try { await this.compare(); this.phase = 'ready'; this.at = at; this.lookedAt = this.shutAt > at ? 0 : at; } catch (e) { this.phase = 'error'; this.error = e.message; }
        seen();
        // what is the same on both sides is a base for a later merge
        if (this.phase === 'ready') for (const p of this.list) if (!p.isNew) await this.remember(p, p.equal, 0).catch(() => {});
      });
    });
    this.tell();
    return this.public(true);
  }

  // The projects of the server, each with the one here it is the same as. own: also Luma's own folder. -> { list, mine, used }
  pairs(text, own = false) {
    let theirs; try { theirs = JSON.parse(text); } catch { throw new Error('The project list on the server cannot be read'); }
    theirs = (Array.isArray(theirs) ? theirs : theirs.projects || []).filter((p) => p?.cwd?.startsWith('/') && !/[\r\n]/.test(p.cwd));
    const mine = this.store.projects.filter((p) => p.cwd), used = new Set(), list = [];
    const folder = (p) => low(path.win32.basename(p.cwd.replace(/[\\/]+$/, ''))); // takes / as well
    for (const t of theirs) {
      const dir = t.cwd.replace(/\/+$/, ''), base = path.posix.basename(dir);
      if (!base || list.some((x) => x.dir === dir)) continue;
      const hit = mine.find((p) => !used.has(p.id) && folder(p) === low(base)) || mine.find((p) => !used.has(p.id) && low(p.name) === low(t.name));
      if (hit) used.add(hit.id);
      list.push({ key: String(t.id), dir, folder: base, id: hit?.id || '', name: hit?.name || String(t.name || base).slice(0, 40), color: hit?.color || t.color || '', about: String(t.about || ''), isNew: !hit, dest: hit ? path.resolve(hit.cwd) : '' });
    }
    // a new one goes where most of the others are
    const homes = {}; for (const p of list.some((x) => x.id) ? list.filter((x) => x.id).map((x) => x.dest) : mine.map((p) => path.resolve(p.cwd))) homes[path.dirname(p)] = (homes[path.dirname(p)] || 0) + 1;
    const place = Object.entries(homes).sort((a, b) => b[1] - a[1])[0]?.[0] || os.homedir();
    for (const p of list) if (p.isNew) p.dest = path.join(place, p.folder);
    return { list: list.filter((p) => !(p.isNew && WIN && BAD_WIN.test(p.folder)) && (own || !this.isOwn(p.dest))), mine, used };
  }
  isOwn(dir) { return inside(path.resolve(dir), this.root) || inside(this.root, path.resolve(dir)); } // Luma's own folder is never synced
  // ids: only these projects of this computer, for an auto sync: it also has to know what is being worked on. 'new:<key>': one that is only on the server.
  async compare(ids = null) {
    const [user, home, ...rest] = (await this.run(WHERE)).text.split('\0');
    this.user = /^[a-z_][\w-]*$/i.test(user) ? user : ''; this.data = `${home}/data`;
    const { list, mine, used } = this.pairs(rest.join('\0'));
    const fine = list.filter((p) => !ids || ids.includes(p.isNew ? `new:${p.key}` : p.id));
    this.only = mine.filter((p) => !used.has(p.id)).map((p) => p.name);

    const files = new Map(); let now = null;
    if (fine.length) for (const l of (await this.run(LIST, { user: this.user, input: fine.map((p) => p.dir + '\n').join('') })).text.split('\0')) {
      if (l[0] === 'P') files.set(l.slice(1), now = []);
      else if (l[0] === 'F' && now) { const [size, time, ...name] = l.slice(1).split('\t'); now.push({ name: name.join('\t'), size: Number(size), time: Number(time) }); }
    }
    const out = fine.filter((p) => files.has(p.dir)).map((p) => ({ ...p, all: files.get(p.dir), items: [], equal: [], stamp: [], lost: [], held: 0, skipped: [], failed: [], gone: { here: [], there: [] }, spots: [], changes: [], working: [], seen: new Map(), by: new Map(), stay: 0, state: '', got: 0, total: 0, done: 0, error: '' }));
    const ask = []; // the same size there and here, or as last time: the content decides
    for (const p of out) {
      p.rec = this.readRecord(p.dest); p.base = this.readBase(p.dest); p.since = p.base.since; p.diff = [];
      const seen = new Set();
      p.all = p.all.filter((f) => {
        const parts = f.name.split('/'), k = keyOf(f.name);
        if (parts.some((x) => SKIP.test(x))) return false;
        const twice = seen.has(k); seen.add(k);
        if (twice || parts.some((x) => !x || x === '..' || (WIN && BAD_WIN.test(x))) || /[\t\r\n]/.test(f.name)) { p.skipped.push(f.name); return false; }
        return true;
      });
      await each(p.all, 32, async (f) => {
        const st = await statOf(path.join(p.dest, f.name)), r = p.rec.get(f.name), far = { size: f.size, time: f.time };
        if (st?.dir) return void p.items.push({ name: f.name, kind: 'down', far, here: null });
        if (!st) return void (r ? p.gone.here.push(f.name) : p.items.push({ name: f.name, kind: 'down', far, here: null }));
        const d = { name: f.name, far, here: st, r, moved: { here: !r || !same(r, st), there: !r || !same(r, far) } };
        if (same(far, st)) return void p.equal.push({ name: f.name, ...st });
        d.id = this.baseOf(p, f.name); p.diff.push(d);
        if (far.size === st.size || (d.id && d.moved.there && far.size === r.size)) ask.push({ p, d });
      });
      if (!p.isNew) for (const f of await onlyHere(p.dest, seen)) {
        if (p.rec.has(f.name)) p.gone.there.push(f.name);
        else if (p.since && (f.time * 1000 > p.since || f.born > p.since)) p.items.push({ name: f.name, kind: 'up', far: null, here: { size: f.size, time: f.time } });
        else p.stay++;
      }
      for (const n of p.rec.keys()) if (!seen.has(keyOf(n)) && !p.gone.there.includes(n)) { p.rec.delete(n); p.lost.push(n); } // gone on both sides
    }
    const sums = new Map(ask.length ? (await this.run(SUMS, { user: this.user, input: ask.map(({ p, d }) => `${p.dir}/${d.name}\0`).join('') })).text.split('\0').filter(Boolean).map((l) => [l.slice(66), l.slice(0, 64)]) : []);
    // the sessions there are asked for meanwhile; without them the sync goes on, it only cannot say who
    const old = out.filter((p) => !p.isNew), from = old.length ? Math.min(...old.map((p) => p.since || 0)) : 0;
    const work = out.length ? this.unzipped(WORK(this.data, ids ? Math.min(from, Date.now() - HALF_MS) : from)).catch(() => '') : '';
    await each(out, 3, (p) => this.sort(p, sums));
    await this.who(out, from, await work);
    this.list = out.sort((a, b) => !a.items.length - !b.items.length || a.isNew - b.isNew || a.name.localeCompare(b.name, 'en'));
  }

  // The files that differ: up, down, or both; the last are merged as far as that goes.
  async sort(p, sums) {
    const both = [];
    await each(p.diff, 8, async (d) => {
      const there = sums.get(`${p.dir}/${d.name}`) || '';
      if (d.far.size === d.here.size || (d.id && d.here.size === d.r.size)) {
        const here = await sha(path.join(p.dest, d.name)).catch(() => '');
        if (here && here === there) return void p.stamp.push(d); // only the time differs
        if (d.id && here === d.id) d.moved.here = false;
      }
      if (d.id && there === d.id) d.moved.there = false;
      const item = { name: d.name, far: d.far, here: d.here, r: d.r };
      if (d.moved.here && d.moved.there) both.push(item); else p.items.push(Object.assign(item, { kind: d.moved.here ? 'up' : 'down' }));
    });
    let left = MERGE_MAX; const text = [], base = new Map(), names = new Set(), tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'luma-sync-'));
    try {
      for (const f of both) if (f.far.size <= MAX_TEXT && f.here.size <= MAX_TEXT && !NOT_TEXT.test(f.name) && (left -= f.far.size) > 0) { text.push(f); names.add(f.name); }
      // no text from last time: a file with the same name and the exact size it had then, untouched since, is a copy of it
      const old = text.filter((f) => f.r && !this.baseOf(p, f.name)), bySize = new Map(old.map((f) => [`${path.posix.basename(f.name)} ${f.r.size}`, f]));
      if (old.length) {
        const still = (n, v) => { const r = p.rec.get(n), k = r && `${path.posix.basename(n)} ${v.size}`; return r && same(r, v) && bySize.has(k) ? k : ''; };
        for (const f of p.items) if (f.kind !== 'up' && f.here) { const k = still(f.name, f.here); if (k) base.set(k, path.join(p.dest, f.name)); }
        for (const f of p.equal) { const k = still(f.name, f); if (k) base.set(k, path.join(p.dest, f.name)); }
        for (const f of p.items) if (f.kind === 'up' && f.far) { const k = still(f.name, f.far); if (k && !base.has(k)) { base.set(k, path.join(tmp, f.name)); names.add(f.name); } }
      }
      await this.fetch(p, [...names], tmp);
      const read = (f) => fs.promises.readFile(f).catch(() => null), spots = new Map();
      for (const f of both) {
        let m = null; const file = path.join(p.dest, f.name);
        if (text.includes(f)) {
          const [here, there] = await Promise.all([read(file), read(path.join(tmp, f.name))]);
          if (there) p.seen.set(f.name, there);
          if (here && there && there.length === f.far.size && here.length === f.here.size) {
            const from = f.r && (this.baseText(p, f.name) || await read(base.get(`${path.posix.basename(f.name)} ${f.r.size}`) || ''));
            m = merge(f.name, from, here, there);
            if (m && spots.size + m.spots.length > SPOT_MAX) m = null;
            if (m && !m.spots.length) { const made = m.make({}); if (made.equals(here)) { p.items.push({ ...f, kind: 'up' }); continue; } if (made.equals(there)) { p.items.push({ ...f, kind: 'down' }); continue; } }
          }
        }
        const list = m ? m.spots.map((x) => ({ id: x.id })) : [{ id: createHash('sha1').update(JSON.stringify([f.name, f.here, f.far])).digest('hex').slice(0, 16), whole: true, here: f.here, there: f.far }];
        for (const s of list) { const had = spots.get(s.id); if (had) { if (!had.files.includes(f.name)) had.files.push(f.name); } else spots.set(s.id, { ...s, files: [f.name] }); }
        p.items.push({ ...f, kind: 'both', make: m?.make || null, parts: m?.list || null, ids: [...new Set(list.map((s) => s.id))] });
      }
      p.spots = [...spots.values()];
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
    p.items.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    const n = (k) => p.items.filter((f) => f.kind === k).length; p.up = n('up'); p.down = n('down'); p.both = n('both');
    p.bytes = p.items.reduce((a, f) => a + (f.kind === 'up' ? f.here.size : f.far.size), 0);
    p.diff = null;
  }

  // Which session made each change, on either side.
  async who(list, from, text) {
    const news = list.filter((p) => p.items.length || p.stamp.length); if (!news.length) return;
    const far = { sessions: [], reviews: [], before: new Map() }, here = { sessions: this.store.sessions || [], reviews: this.store.reviews || [], before: new Map() };
    try {
      const [s, r, ...b] = text.split('\0');
      far.sessions = JSON.parse(s); far.reviews = JSON.parse(r); this.saw = true;
      for (let i = 0; i + 1 < b.length; i += 2) try { far.before.set(b[i].split('/')[1], Object.values(JSON.parse(b[i + 1]))); } catch {}
    } catch {}
    for (const s of here.sessions) if (half(s) || (s.updatedAt >= from && news.some((p) => s.cwd && inside(path.resolve(s.cwd), p.dest)))) here.before.set(s.id, Object.values(json(path.join(this.dataDir, 'before', s.id, 'index.json'), {})));
    for (const p of news) {
      const groups = new Map(), by = new Map();
      p.inHand = [inHand({ ...here, dir: p.dest, win: WIN }), inHand({ ...far, dir: p.dir, win: false })];
      for (const side of ['here', 'there']) {
        const files = p.items.filter((f) => f.kind === 'both' || f.kind === (side === 'here' ? 'up' : 'down'));
        const w = whoChanged({ ...(side === 'here' ? here : far), dir: side === 'here' ? p.dest : p.dir, since: p.since || 0, files: files.map((f) => ({ name: f.name, time: (side === 'here' ? f.here : f.far).time })), win: side === 'here' && WIN });
        p.working.push(...w.working.map((s) => ({ ...s, side })));
        for (const f of files) {
          const hits = w.of.get(f.name);
          by.set(`${side} ${f.name}`, hits.map((h) => h.key)); p.by.set(`${side} ${f.name}`, hits.map((h) => ({ ...w.sessions.get(h.key), sure: h.sure, note: h.note })));
          for (const h of hits.length ? hits : [{ key: '', sure: true, note: '' }]) {
            const k = `${side} ${h.key}`; let g = groups.get(k);
            if (!g) groups.set(k, g = { key: k, side, session: w.sessions.get(h.key) || null, files: [] });
            g.files.push({ name: f.name, isNew: side === 'here' ? !f.far : !f.here, both: f.kind === 'both', sure: h.sure, note: h.note });
          }
        }
        for (const s of p.spots) s[`${side}By`] = [...new Set(s.files.flatMap((n) => by.get(`${side} ${n}`) || []))].map((k) => w.sessions.get(k)).map(({ id, code, title }) => ({ id, code, title }));
      }
      p.changes = [...groups.values()].sort((a, b) => !a.session - !b.session || b.files.length - a.files.length).map((g) => ({ ...g, count: g.files.length, files: g.files.sort((a, b) => !!b.note - !!a.note || a.name.localeCompare(b.name, 'en')).slice(0, LIST_MAX) }));
    }
  }

  // ---- looking at one file -----------------------------------------------------------------------------------------------
  // Both versions, for the page: what stays, what goes and what is still to be picked. Nothing changes.
  async file(key, name) {
    const p = this.list.find((x) => x.key === key), f = this.phase === 'ready' && p?.items.find((x) => x.name === name);
    if (!f) throw new Error('Check for changes first');
    this.lookedAt = Date.now();
    const out = { name, kind: f.kind, whole: f.kind === 'both' && !f.make ? f.ids[0] : '', here: f.here && { size: f.here.size, time: f.here.time }, there: f.far && { size: f.far.size, time: f.far.time }, by: { here: p.by.get(`here ${name}`) || [], there: p.by.get(`there ${name}`) || [] }, blocks: null, images: null, why: '' };
    if (f.parts) return { ...out, blocks: view(f.parts) };
    const type = IMAGE[path.extname(name).slice(1).toLowerCase()], sizes = [f.here, f.far].filter(Boolean).map((x) => x.size);
    if (!type && NOT_TEXT.test(name)) return { ...out, why: 'Not a text file, so its content is not shown' };
    if (Math.max(...sizes) > (type ? IMAGE_MAX : MAX_TEXT)) return { ...out, why: 'Too large to show here' };
    const [here, there] = await Promise.all([f.here && this.mine(p, f), f.far && this.theirs(p, f)]);
    if ((f.here && !here) || (f.far && !there)) throw new Error('This file changed after the check. Close this and check again');
    if (type) { const url = (b) => b && `data:image/${type};base64,${b.toString('base64')}`; return { ...out, images: { here: url(here), there: url(there) } }; }
    const list = sides(here, there, f.kind === 'both' ? '' : f.kind === 'up' ? 'here' : 'there', out.whole);
    if (!list) return { ...out, why: 'Not a text file, so its content is not shown' };
    return list.some((x) => x.here) ? { ...out, blocks: view(list) } : { ...out, why: 'The text is the same, only the line ends differ' };
  }
  async mine(p, f) { const file = path.join(p.dest, f.name), st = await statOf(file); return st && same(st, f.here) ? fs.promises.readFile(file).catch(() => null) : null; }
  // The first look brings every changed text along, so the next ones need no connection.
  async theirs(p, f) {
    const old = !p.seen.has(f.name) && f.kind === 'up' && this.baseText(p, f.name);
    if (old && old.length === f.far.size) return old; // not touched there since the last sync, so that is what it is
    const text = (x) => x.far && x.far.size <= MAX_TEXT && !NOT_TEXT.test(x.name);
    if (text(f) && !p.seen.has(f.name)) {
      let left = LOOK_MAX;
      p.look ||= this.bringSeen(p, p.items.filter((x) => text(x) && !p.seen.has(x.name) && (left -= x.far.size) > 0)).catch((e) => { p.look = null; throw e; });
      await p.look;
    }
    if (!p.seen.has(f.name)) await this.bringSeen(p, [f]);
    return p.seen.get(f.name) || null;
  }
  async bringSeen(p, files) {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'luma-sync-'));
    try {
      await this.fetch({ dir: p.dir, total: 0, got: 0 }, files.map((f) => f.name), tmp);
      await each(files, 8, async (f) => { const b = await fs.promises.readFile(path.join(tmp, f.name)).catch(() => null); if (b?.length === f.far.size) p.seen.set(f.name, b); });
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
  }

  // ---- doing it ----------------------------------------------------------------------------------------------------------
  // picks: { project key: { spot id: 'here' | 'there' | 'both' } }
  pull(keys, picks = {}) {
    if (this.busy) throw new Error('A sync is already going on');
    if (this.phase !== 'ready') throw new Error('Check for changes first');
    const list = this.list.filter((p) => Array.isArray(keys) && keys.includes(p.key) && (p.items.length || p.isNew));
    if (!list.length) throw new Error('Pick at least one project');
    for (const p of list) {
      p.picks = picks?.[p.key] || {};
      if (p.spots.some((s) => !(s.whole ? ['here', 'there'] : ['here', 'there', 'both']).includes(p.picks[s.id]))) throw new Error(`Choose what stays in ${p.name} first`);
      for (const f of p.items) if (f.kind === 'both' && f.make) try { f.made = f.make(p.picks); } catch (e) { throw new Error(`${f.name}: ${e.message}`); }
    }
    this.phase = 'pulling'; for (const p of list) p.state = 'wait'; for (const p of this.list) p.seen.clear();
    this.tell();
    this.job = this.turn(async () => {
      const run = this.newUndo(false);
      for (const p of list) {
        p.state = 'pull'; this.tell();
        try { await this.bring(p, run); p.state = 'done'; } catch (e) { p.state = 'error'; p.error = e.message; }
        this.tell();
      }
      await this.pruneUndo();
      this.phase = 'done'; this.tell();
    });
    return this.public(true);
  }

  // ---- by itself ---------------------------------------------------------------------------------------------------------
  // { project id: { on, at, why } }, why: 'undo' when an Undo turned it off.
  autoAll() { return json(path.join(this.dir, 'auto.json'), {}); }
  setAuto(id, on, why = '') { this.save(path.join(this.dir, 'auto.json'), JSON.stringify({ ...this.autoAll(), [id]: { on: !!on, at: Date.now(), why } })); }

  // Syncs these projects as far as no choice is needed. part: the ones where sessions are still at work, of which only what a finished
  // session made goes. -> per project { id, name, state, done, held, later, waits, over, failed, error }, held: files that need a choice, later:
  // files still being worked on (waits: by which sessions), state: 'done', 'same' (nothing to do), 'off', 'open' (the owner has it on the merge screen), 'brake'
  // (over: files it would replace), 'error'. asks, stays: the names of the held ones and of those still being worked on.
  auto(ids, { brake = BRAKE, part = [] } = {}) {
    return this.turn(async () => {
      const on = this.autoAll(), say = (id, state, more) => ({ id, name: this.store.projects.find((p) => p.id === id)?.name || '', state, done: 0, held: 0, later: 0, waits: [], over: 0, failed: [], error: '', asks: [], stays: [], ...more });
      const seen = this.phase === 'ready' && Date.now() - this.lookedAt < LOOKING_MS ? this.list.filter((p) => p.items.length).map((p) => p.id) : [];
      const go = ids.filter((id) => on[id]?.on && !seen.includes(id)), out = new Map(ids.map((id) => [id, say(id, !on[id]?.on ? 'off' : 'open')]));
      if (!go.length) return [...out.values()];
      const me = new ProjectSync(this.store, { dataDir: this.dataDir, watch: this.watch, addProject: this.addProject, root: this.root, main: this });
      try {
        if (!this.watch.host) throw new Error('Pick your server on the Server page first');
        me.at = Date.now(); await me.compare(go);
        if (!me.saw && me.list.some((p) => p.items.length)) throw new Error('The sessions on the server cannot be read');
      } catch (e) { for (const id of go) out.set(id, say(id, 'error', { error: e.message })); return [...out.values()]; }
      for (const id of go) out.set(id, say(id, 'error', { error: 'Not found on both sides' }));
      const run = this.newUndo(true);
      for (const p of me.list) {
        p.picks = {}; p.wait = new Set(p.items.filter((f) => p.inHand.some((h) => h.has(f.name)) || (part.includes(p.id) && !me.finished(p, f))).map((f) => f.name));
        p.stamp = p.stamp.filter((f) => !p.inHand.some((h) => h.has(f.name)));
        const asks = p.items.filter((f) => f.kind === 'both' && f.ids.length && !p.wait.has(f.name)).map((f) => f.name), stays = [...p.wait]; p.held = asks.length;
        for (const f of p.items) if (f.kind === 'both' && f.make && !f.ids.length) f.made = f.make({});
        const waits = p.wait.size ? ['here', 'there'].flatMap((side, i) => p.inHand[i].ids.map((id) => `${side} ${id}`)) : [];
        const move = p.items.filter((f) => !me.holds(p, f)), over = move.filter((f) => f.far && f.here).length;
        if (over > brake) { out.set(p.id, say(p.id, 'brake', { over, held: p.held, later: p.wait.size, waits })); continue; }
        try {
          if (move.length || p.stamp.length) await me.bring(p, run);
          await me.remember(p, p.equal, move.length ? 0 : this.sinceOf(p, me.at));
          out.set(p.id, say(p.id, move.length ? 'done' : 'same', { asks, stays, done: p.done, held: p.held, later: p.wait.size, waits, failed: p.failed }));
        } catch (e) { out.set(p.id, say(p.id, 'error', { error: e.message, held: p.held, later: p.wait.size })); }
      }
      await this.pruneUndo();
      if (run.projects.length) this.tell(); // there is a newer one to undo
      return [...out.values()];
    });
  }
  // A project that is only on the server, made here with its files and synced by itself from then on. -> its id here
  join(key) {
    return this.turn(async () => {
      if (!this.watch.host) throw new Error('Pick your server on the Server page first');
      const me = new ProjectSync(this.store, { dataDir: this.dataDir, watch: this.watch, addProject: this.addProject, root: this.root, main: this });
      me.at = Date.now(); await me.compare([`new:${key}`]);
      const p = me.list[0]; if (!p) throw new Error('This project is no longer on the server, or already here');
      p.picks = {}; for (const f of p.items) if (f.kind === 'both' && f.make && !f.ids.length) f.made = f.make({}); // its folder may be here already, without a project
      await me.bring(p, this.newUndo(true));
      this.setAuto(p.id, true);
      return p.id;
    });
  }
  // On every side that changed it, by a session that is over, and not saved again since.
  finished(p, f) { return (f.kind === 'both' ? ['here', 'there'] : [f.kind === 'up' ? 'here' : 'there']).every((side) => (p.by.get(`${side} ${f.name}`) || []).some((s) => !s.half && (side === 'here' ? f.here : f.far).time * 1000 <= s.at + 2000)); }
  closed() { this.lookedAt = 0; this.shutAt = Date.now(); return { ok: true }; } // the merge screen is shut, maybe while it still looked
  holds(p, f) { return !!p.wait?.has(f.name) || f.kind === 'both' && f.ids.some((id) => !p.picks[id]); }
  // From when on a file that is only here counts as new. Not moved on while something stayed behind: it must still be seen, and named
  // with its session, next time.
  sinceOf(p, at) { return (p.failed.length || p.held || p.wait?.size) && p.since ? p.since : at; }

  // run: the sync it belongs to, for Undo. A file with an open choice is left as it is.
  async bring(p, run) {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'luma-sync-')), old = path.join(tmp, 'in'), made = path.join(tmp, 'made'), stamp = Math.floor(Date.now() / 1000);
    const at = (f) => path.join(p.dest, f.name), fail = (f, w) => { f.bad = true; p.failed.push({ name: f.name, why: w }); };
    try {
      await fs.promises.mkdir(old); await fs.promises.mkdir(made);
      const items = p.items.filter((f) => !this.holds(p, f)).map((f) => ({ ...f, way: f.kind !== 'both' || f.made ? f.kind : p.picks[f.ids[0]] === 'here' ? 'up' : 'down' })), get = items.filter((f) => f.far);
      const outBytes = items.reduce((a, f) => a + (f.way === 'up' ? f.here.size : f.way === 'both' ? f.made.length : 0), 0);
      p.total = get.reduce((a, f) => a + f.far.size, 0) + outBytes;
      // all of it lands in a temp folder first: a connection that drops leaves the project as it was
      const busy = await this.fetch(p, get.map((f) => f.name), old);
      for (const [i, f] of items.entries()) {
        const st = f.far && await fs.promises.lstat(path.join(old, f.name)).catch(() => null), now = await statOf(at(f));
        if (f.far && !st?.isFile()) { fail(f, 'No longer on the server'); continue; }
        if (f.far && (busy(f.name) || !same(f.far, { size: st.size, time: st.mtimeMs / 1000 }))) { fail(f, CHANGED('the server')); continue; }
        if (now?.dir) { fail(f, 'Something else here has that name'); continue; }
        if (f.here ? !now || !same(f.here, now) : now) { fail(f, CHANGED('this computer')); continue; }
        if (f.way === 'both') { f.from = path.join(made, String(i)); await fs.promises.writeFile(f.from, f.made); f.next = { size: f.made.length, time: stamp }; }
        else { f.from = f.way === 'up' ? at(f) : path.join(old, f.name); f.next = f.way === 'up' ? f.here : f.far; }
      }
      const go = items.filter((f) => !f.bad);
      const undo = !p.isNew && go.length ? await this.keepUndo(p, go, old, run) : null;
      const jobs = go.filter((f) => f.way !== 'down').map((f) => ({ op: 'P', name: f.name, from: f.from, time: f.next.time, now: f.far, f }));
      try { await this.send(p, jobs, tmp); } catch (e) { throw new Error(`${e.message}. Check again to see how far it came`); }
      for (const j of jobs) if (j.got !== 'K') fail(j.f, j.got === 'X' ? CHANGED('the server') : 'Could not be saved on the server');
      const good = [], landed = new Set(jobs.filter((j) => j.got === 'K').map((j) => j.name)), came = new Set();
      for (const f of go) {
        if (f.bad) continue;
        try {
          if (f.way !== 'up') {
            const now = await statOf(at(f)); if (f.here ? !now || !same(f.here, now) : now) throw new Error(CHANGED('this computer'));
            await place(f.from, at(f), f.next.time); came.add(f.name);
          }
          good.push({ name: f.name, ...f.next }); p.done++;
        } catch (e) { fail(f, why(e)); }
      }
      for (const f of p.stamp) { await fs.promises.utimes(at(f), f.far.time, f.far.time).then(() => good.push({ name: f.name, ...f.far }), () => {}); }
      if (undo) { // only what really changed can be taken back
        for (const x of undo.files) { if (!landed.has(x.name)) delete x.there; if (!came.has(x.name)) delete x.here; }
        undo.files = undo.files.map((x) => (x.here || x.there ? x : { name: x.name })); this.save(path.join(this.undoDir(run.id, p.dest), 'undo.json'), JSON.stringify(undo));
      }
      // one that did not come along must still count as new next time
      if (p.isNew) { await fs.promises.mkdir(p.dest, { recursive: true }); p.id = this.addProject({ name: p.name, color: p.color, about: p.about, cwd: p.dest }).id; }
      await this.remember(p, good, this.sinceOf(p, this.at));
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
  }

  // ---- taking it back ----------------------------------------------------------------------------------------------------
  // undo/list.json names the syncs: [{ id, at, auto, host, user, data, bytes, projects }]. In undo/<id>/<folder>/ per project undo.json:
  // what each file was (on a side that got another version), what the sync made of it, and what the record and the base said of it
  // before (was). The old versions lie next to it, h<n> from here and t<n> from the server.
  undoDir(id, dest) { return path.join(this.dir, 'undo', id, path.basename(dest)); }
  savePast() { this.save(path.join(this.dir, 'undo', 'list.json'), JSON.stringify(this.main.past)); }
  newUndo(auto) { let at = Date.now(); while (this.main.past.some((u) => u.id === `u${at}`)) at++; return { id: `u${at}`, at, auto, host: this.watch.host, user: '', data: '', bytes: 0, projects: [] }; }
  async dropUndo(list) {
    const m = this.main; m.past = m.past.filter((u) => !list.includes(u)); this.savePast();
    for (const u of list) await fs.promises.rm(path.join(this.dir, 'undo', u.id), { recursive: true, force: true }).catch(() => {});
  }
  async pruneUndo() {
    let sum = 0; const old = Date.now() - UNDO_DAYS * 86400_000;
    const drop = this.main.past.filter((u, i) => { sum += u.bytes; return i > 0 && (u.at < old || sum > UNDO_MAX); });
    if (drop.length) await this.dropUndo(drop);
  }
  // Before 1 Jan 2027 only the last sync was kept: last.json, and per project the whole record.
  oldUndo() {
    const dir = path.join(this.dir, 'undo'), file = path.join(dir, 'last.json'), last = json(file, null); if (!last) return;
    const u = { ...last, id: `u${last.at}`, auto: false, bytes: 0, projects: [] };
    for (const p of last.projects) {
      const from = path.join(dir, path.basename(p.dest)), to = path.join(dir, u.id, path.basename(p.dest)), x = json(path.join(from, 'undo.json'), null) || json(path.join(to, 'undo.json'), null); if (!x) continue;
      if (x.record) { const rec = new Map(x.record); x.was = this.wasOf(x.files, rec, x.base); x.since = x.base.since || 0; delete x.record; delete x.base; this.save(path.join(fs.existsSync(from) ? from : to, 'undo.json'), JSON.stringify(x)); }
      if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
      for (const n of fs.readdirSync(to)) if (n !== 'undo.json') u.bytes += fs.statSync(path.join(to, n)).size;
      u.projects.push({ ...p, count: x.files.filter((f) => f.here || f.there).length, texts: this.textsOf(x.was) });
    }
    if (u.projects.length) this.save(path.join(dir, 'list.json'), JSON.stringify([u]));
    fs.rmSync(file);
  }
  wasOf(files, rec, base) { return Object.fromEntries(files.map((f) => [f.name, [rec.get(f.name) || null, base.files[f.name] || null]])); }
  textsOf(was) { return [...new Set(Object.values(was).map(([, b]) => b?.[2]).filter(Boolean))]; }
  async keepUndo(p, items, old, run) {
    const dir = this.undoDir(run.id, p.dest); await fs.promises.mkdir(dir, { recursive: true });
    const files = [];
    for (const [i, f] of items.entries()) {
      const x = { name: f.name, next: f.next };
      if (f.way !== 'up') { x.here = f.here || 'none'; if (f.here) { await fs.promises.copyFile(path.join(p.dest, f.name), path.join(dir, `h${i}`)); run.bytes += f.here.size; } }
      if (f.way !== 'down') { x.there = f.far || 'none'; if (f.far) { await fs.promises.copyFile(path.join(old, f.name), path.join(dir, `t${i}`)); run.bytes += f.far.size; } }
      files.push(x);
    }
    const base = this.readBase(p.dest), undo = { dir: p.dir, dest: p.dest, files, was: this.wasOf(files, this.readRecord(p.dest), base), since: base.since || 0 };
    this.save(path.join(dir, 'undo.json'), JSON.stringify(undo));
    run.projects.push({ key: p.key, id: p.id, name: p.name, color: p.color, dest: p.dest, count: files.length, texts: this.textsOf(undo.was) });
    Object.assign(run, { user: this.user, data: this.data });
    if (!this.main.past.includes(run)) this.main.past.unshift(run);
    this.savePast();
    return undo;
  }

  // id: which one, else the last. An older one leaves what a later sync or somebody changed since.
  undo(id = '') {
    if (this.busy) throw new Error('A sync is already going on');
    const last = id ? this.past.find((u) => u.id === id) : this.past[0]; if (!last) throw new Error('There is no sync to undo');
    if (last.host !== this.watch.host) throw new Error(`That sync was with ${last.host}. Pick it on the Server page first`);
    this.error = ''; this.only = [];
    const on = this.autoAll(); for (const p of last.projects) if (on[p.id]?.on) this.setAuto(p.id, false, 'undo'); // else the next one would do it all again
    this.list = last.projects.map((p) => ({ ...p, isNew: false, up: 0, down: 0, both: 0, bytes: 0, total: 0, got: 0, done: 0, stay: 0, items: [], spots: [], changes: [], working: [], skipped: [], failed: [], gone: { here: [], there: [] }, state: 'wait', error: '' }));
    this.phase = 'undoing'; this.tell();
    this.job = this.turn(async () => {
      this.user = last.user; this.data = last.data;
      for (const p of this.list) {
        p.state = 'pull'; this.tell();
        try { await this.back(p, last.id); p.state = 'done'; } catch (e) { p.state = 'error'; p.error = e.message; }
        this.tell();
      }
      if (this.list.every((p) => p.state === 'done')) await this.dropUndo([last]);
      this.phase = 'undone'; this.tell();
    });
    return this.public(true);
  }
  async back(p, id) {
    const dir = this.undoDir(id, p.dest), u = json(path.join(dir, 'undo.json'), null); if (!u) throw new Error('The old versions are gone');
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'luma-sync-')), missed = new Set(), done = new Set();
    try {
      const jobs = u.files.map((f, i) => ({ f, i })).filter(({ f }) => f.there).map(({ f, i }) => (f.there === 'none' ? { op: 'D', name: f.name, now: f.next } : { op: 'P', name: f.name, from: path.join(dir, `t${i}`), time: f.there.time, now: f.next }));
      p.total = jobs.reduce((a, j) => a + (j.op === 'P' ? fs.statSync(j.from).size : 0), 0);
      await this.send({ ...p, dir: u.dir }, jobs, tmp);
      for (const j of jobs) (j.got === 'K' ? done : missed).add(j.name);
      for (const [i, f] of u.files.entries()) {
        if (!f.here) continue;
        const to = path.join(p.dest, f.name), now = await statOf(to);
        if (!now || !same(now, f.next)) { missed.add(f.name); continue; }
        try {
          if (f.here === 'none') await fs.promises.rm(to);
          else { const from = path.join(tmp, `h${i}`); await fs.promises.copyFile(path.join(dir, `h${i}`), from); await place(from, to, f.here.time); }
          done.add(f.name);
        } catch (e) { p.failed.push({ name: f.name, why: why(e) }); missed.delete(f.name); }
      }
      for (const n of missed) p.failed.push({ name: n, why: 'Changed after the sync, left as it is' });
      p.done = [...done].filter((n) => !missed.has(n)).length;
      // only what went back is as it was before; what later syncs did with other files stays known
      const rec = this.readRecord(p.dest), base = this.readBase(p.dest);
      for (const n of done) { const [r, b] = u.was[n] || []; if (r) rec.set(n, r); else rec.delete(n); if (b) base.files[n] = b; else delete base.files[n]; }
      base.since = Math.min(base.since || 0, u.since);
      this.writeRecord(p.dest, rec); this.save(path.join(this.baseDir(p.dest), 'index.json'), JSON.stringify(base));
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
  }
}
