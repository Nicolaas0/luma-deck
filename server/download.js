// Download (ui/js/download.js): a file as it is, a folder as a .zip made while it goes out, so a big one never sits in
// memory. withFolder, for an HTML page: the page's folder, plus the files it loads from beside it (outsideFiles).
// Left out of every zip: node_modules, .git, links, and what holds a secret (.env, .ssh, Claude's login).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { outsideFiles } from './lan-viewer.js';

export const SKIP = /^(\.git|node_modules|\.ssh|\.credentials\.json|\.env(?!\.(example|sample|template)$)(\..*)?)$/i;
const MAX_FILES = 60000, MAX_BYTES = 3.5 * 1024 ** 3; // the plain zip format ends at 65,535 files and 4 GB

async function walk(dir, out) {
  let list;
  try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { throw new Error(e.code === 'EACCES' || e.code === 'EPERM' ? `No access to ${dir}` : String(e.message || e)); }
  for (const e of list) {
    const full = path.join(dir, e.name);
    if (SKIP.test(e.name)) { out.skipped.add(/^\.env/i.test(e.name) ? '.env' : e.name); continue; }
    if (e.isDirectory()) await walk(full, out);
    else if (e.isFile()) await add(full, out);
  }
  return out;
}
async function add(full, out) {
  const st = await fs.promises.stat(full).catch(() => null);
  if (!st) return; // gone since the folder was read
  out.files.push({ full, mtime: st.mtime }); out.bytes += st.size;
  if (out.files.length > MAX_FILES || out.bytes > MAX_BYTES) throw new Error('This folder is too big for one zip. Download the folders inside it one by one');
}

// What a download will be: { name, file, bytes } for a file, { name, root, files, bytes, skipped } for a zip. Throws in words for the owner.
export async function planDownload(target, { withFolder = false, mayServe = () => false } = {}) {
  const st = await fs.promises.stat(target).catch(() => null);
  if (!st) throw new Error(`Not found: ${target}`);
  if (st.isFile() && !withFolder) return { name: path.basename(target), file: target, bytes: st.size };
  if (!st.isDirectory() && !st.isFile()) throw new Error('Only a file or a folder can be downloaded');
  const dir = st.isFile() ? path.dirname(target) : target;
  const out = await walk(dir, { files: [], bytes: 0, skipped: new Set() });
  // Names start at the folder, or at the nearest one that also holds what the page loads from outside it: its ../ still works.
  let base = dir;
  if (st.isFile()) for (const f of outsideFiles(target, mayServe)) {
    if (path.relative(dir, f).split(path.sep)[0] !== '..') continue;
    while (!f.startsWith(base.endsWith(path.sep) ? base : base + path.sep)) base = path.dirname(base);
    await add(f, out);
  }
  if (!out.files.length) throw new Error('There is nothing in this folder to download');
  const root = path.basename(base) || 'files';
  const files = out.files.map((f) => ({ ...f, name: `${root}/${path.relative(base, f.full).split(path.sep).join('/')}` }));
  return { name: `${path.basename(dir) || 'files'}.zip`, files, bytes: out.bytes, skipped: [...out.skipped] };
}

// Each file: header, its bytes packed, then its sizes (known only now); the list of all of them comes last.
async function* zipOf(files) {
  const central = []; let at = 0;
  for (const f of files) {
    let fh; try { fh = await fs.promises.open(f.full); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    const name = Buffer.from(f.name, 'utf8'), d = f.mtime, start = at;
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); lh.writeUInt16LE(8, 8); // utf-8 name, sizes after the data; deflate
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt16LE(name.length, 26);
    yield lh; yield name; at += 30 + name.length;
    let crc = 0, size = 0, packed = 0;
    const out = zlib.createDeflateRaw({ level: 6 });
    const read = pipeline(fh.createReadStream(), async function* (src) { for await (const c of src) { crc = zlib.crc32(c, crc); size += c.length; yield c; } }, out);
    read.catch(() => {}); // told below, or the visitor left
    for await (const c of out) { packed += c.length; yield c; }
    await read;
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(packed, 8); dd.writeUInt32LE(size, 12);
    yield dd; at += packed + 16;
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); lh.copy(ch, 6, 4, 14); // version, flags, method, time, date
    ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(packed, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(start, 42);
    central.push(ch, name);
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22), n = central.length / 2;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  yield cd; yield end;
}

export function sendDownload(res, plan) {
  const plain = plan.name.replace(/[^\x20-\x7e]|["\\%]/g, '_'), real = encodeURIComponent(plan.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const headers = { 'Content-Type': plan.file ? 'application/octet-stream' : 'application/zip', 'Content-Disposition': `attachment; filename="${plain}"; filename*=UTF-8''${real}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  res.writeHead(200, headers);
  // Something wrong on the way cuts the connection, so the browser says the download failed instead of keeping half of it.
  return pipeline(plan.file ? fs.createReadStream(plan.file) : Readable.from(zipOf(plan.files), { objectMode: false }), res).catch(() => res.destroy());
}
