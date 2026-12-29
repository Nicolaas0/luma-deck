// The HTML viewer's page server: an .html file clicked in Luma runs live inside it (ui/js/pageview.js), in a frame.
// The page must work as in a browser (scripts, localStorage, files beside it) and must not reach the deck, so it is not
// served from the deck's address but from a small server of its own: 127.0.0.1 only, started by the first page opened,
// ended with the deck. Every page has its own host, http://<random id>.localhost:<port>/ (browsers send *.localhost to
// this computer), so it has its own origin: apart from the deck and from the other pages. The id is the lock.
// Read only (GET/HEAD). "/" is the page's project folder, so ../design/x.png from a report works. Never served: dot files,
// types a page does not load, anything outside fileRoots(), a link that leads out of the folder, and the deck's own data
// folder (it holds the extension's pairing code, with which a page could start sessions).
// Nothing here shares: no other device can reach it. "Open together" is server/lan-viewer.js.
// Away: Luma runs on a server and is opened from the owner's other devices, where *.localhost would be that device. Then a page
// has the address https://<this Luma's name>:<other port>/<random id>/, which `tailscale serve` passes on to a second listener
// here (127.0.0.1, a fixed port). Another port is another origin, so it is as far from the deck as above. Only the owner's
// Tailscale account gets in, as with the deck itself (allowed() in server/index.js), and the id is still needed. Pages opened
// this way do share one origin with each other, so also their localStorage.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { TYPES as BASE_TYPES } from './lan-viewer.js';

const TYPES = {
  ...BASE_TYPES, '.avif': 'image/avif', '.bmp': 'image/bmp', '.wasm': 'application/wasm', '.map': 'application/json; charset=utf-8',
  '.xml': 'text/xml; charset=utf-8', '.geojson': 'application/json; charset=utf-8', '.tsv': 'text/plain; charset=utf-8',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.vtt': 'text/vtt; charset=utf-8', '.eot': 'application/vnd.ms-fontobject', '.glb': 'model/gltf-binary',
};
const HTML = /\.html?$/i;
const bare = (host) => String(host || '').toLowerCase().replace(/:\d+$/, '');
const MAX_PAGES = 40, MAX_SEEN = 500;
const fold = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;
const inside = (dir, p) => { const d = fold(path.resolve(dir)), f = fold(path.resolve(p)); return f === d || f.startsWith(d.endsWith(path.sep) ? d : d + path.sep); };

// Runs at the end of each page. It tells the viewer that the page is up, passes Esc on when the page itself made nothing
// of it (no change to the page, no preventDefault, no open dialog), reloads when asked while keeping the scroll places,
// and sends a plain link to another site to a tab of its own, since most sites refuse to show inside a frame.
function inPage() {
  document.currentScript?.remove();
  if (top === self) return;
  const KEY = '__luma_scroll';
  const say = (luma) => top.postMessage({ luma, at: location.pathname }, '*');
  const hook = (w) => { try {
    w.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      const doc = w.document, where = () => w.location.href + location.href, was = where();
      if (doc.fullscreenElement || doc.querySelector('dialog[open], :popover-open')) return;
      const field = !!e.target.closest?.('input, textarea, select, [contenteditable]');
      let n = 0;
      // classList.remove('open') on something that was not open writes the same value again: that is not a change
      const count = (l) => { n += l.filter((r) => r.type !== 'attributes' || r.target.getAttributeNS(r.attributeNamespace, r.attributeName) !== r.oldValue).length; };
      const mo = new MutationObserver(count);
      // A frame inside may hand Esc to the page around it with a message, which lands a moment later: watch both, wait for it.
      for (const x of new Set([doc, document])) mo.observe(x, { subtree: true, childList: true, attributeOldValue: true, characterData: true });
      setTimeout(() => { count(mo.takeRecords()); mo.disconnect(); if (!n && !e.defaultPrevented && where() === was) say(field ? 'field' : 'esc'); }, doc === document ? 0 : 60);
    }, true);
  } catch {} }; // a frame of another origin
  hook(self);
  if (parent !== top) return;
  const nested = (f) => { if (f.tagName === 'IFRAME' && (!f.src || /^(about|blob):/.test(f.src))) hook(f.contentWindow); }; // srcdoc and blob frames do not carry this script
  document.querySelectorAll('iframe').forEach(nested);
  addEventListener('load', (e) => { if (e.target?.tagName) nested(e.target); }, true);
  addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button || a.target || a.hasAttribute('download') || !/^https?:$/.test(a.protocol) || a.origin === location.origin) return;
    e.preventDefault(); open(a.href, '_blank', 'noopener');
  });
  const at = (el) => { const p = []; for (; el && el !== document.documentElement; el = el.parentElement) p.unshift([...el.parentElement.children].indexOf(el)); return p; };
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.luma !== 'reload') return;
    try { sessionStorage.setItem(KEY, JSON.stringify([...document.querySelectorAll('*')].filter((x) => x.scrollTop > 0 || x.scrollLeft > 0).slice(0, 40).map((x) => [at(x), x.scrollTop, x.scrollLeft]))); } catch {}
    location.reload();
  });
  let kept; try { kept = JSON.parse(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); } catch {}
  if (kept) {
    const back = () => { for (const [p, y, x] of kept) { const el = p.reduce((n, i) => n?.children[i], document.documentElement); if (el) { el.scrollTop = y; el.scrollLeft = x; } } };
    back(); addEventListener('load', back);
  }
  say('up');
}
const IN_PAGE = Buffer.from(`\n<script>(${inPage.toString()})()</script>\n`);

export class PageView {
  // roots(): the folders the deck may open. folders(): session and project folders, for the "/" of a page.
  // closed: never served. saved: files saved with a project; a page from there is served alone, without its neighbours.
  // away: null, or { host: the name Luma is opened with, user: the one account, port: for the second listener, door(): resolves to
  // the https address that is passed on to that port, '' when there is none }.
  constructor({ roots, folders, closed, saved, deckPort, away = null }) {
    Object.assign(this, { roots, folders, closed, saved, deckPort, away });
    this.port = 0; this.starting = null; this.startingAway = null;
    this.pages = new Map(); // id -> { id, file, base, solo, away, seen: file -> modified time as served, rev }
  }

  start() {
    return this.starting ||= this.listen(0, false).then((port) => { this.port = port; }).catch((e) => { this.starting = null; throw e; });
  }
  startAway() { return this.startingAway ||= this.listen(this.away.port, true).catch((e) => { this.startingAway = null; throw new Error(e.code === 'EADDRINUSE' ? `Port ${this.away.port}, which the pages need, is in use on the server` : e.message); }); }
  listen(port, away) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handle(req, res, away).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => { server.on('error', () => {}); resolve(server.address().port); });
    });
  }

  // What "/" is for a page: its repo, else the nearest session or project folder around it. Not a folder as wide as the
  // home folder, and for Claude's own folders only the page's own.
  baseFor(file) {
    const own = path.dirname(file), roots = this.roots();
    const ok = (d) => !inside(d, os.homedir()) && roots.some((r) => inside(r, d));
    if ([path.join(os.homedir(), '.claude'), os.tmpdir()].some((d) => inside(d, file))) return own;
    for (let d = own; path.dirname(d) !== d && ok(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return d;
    return this.folders().filter((d) => d && inside(d, file) && ok(d)).sort((a, b) => b.length - a.length)[0] || own;
  }

  // file: an absolute path. The same file keeps its address while the deck runs, so its localStorage is still there.
  async open(file, away = false) {
    if (!HTML.test(file)) throw new Error('Only an HTML page opens in this viewer');
    const solo = inside(this.saved, file);
    if (!solo && (!this.roots().some((r) => inside(r, file)) || this.closed.some((d) => inside(d, file)))) throw new Error('That file is outside the folders the deck can open');
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`Not found: ${file}`);
    let door = '';
    if (away) {
      door = await this.away.door();
      if (!door) throw new Error(`No address for pages yet: tailscale serve --bg --https=8450 http://127.0.0.1:${this.away.port}`);
      await this.startAway();
    } else await this.start();
    let base = solo ? path.dirname(file) : this.baseFor(file);
    if (path.relative(base, file).split(path.sep).some((s) => s.startsWith('.'))) base = path.dirname(file); // a page in a dot folder: only that folder
    let page = [...this.pages.values()].find((p) => p.file === file && p.base === base && p.away === away);
    if (page) this.pages.delete(page.id); // back in at the end: the oldest go first
    else page = { id: crypto.randomBytes(16).toString('hex'), file, base, solo, away, seen: new Map(), rev: 0 };
    this.pages.set(page.id, page);
    if (this.pages.size > MAX_PAGES) this.pages.delete(this.pages.keys().next().value);
    const origin = away ? door : `http://${page.id}.localhost:${this.port}`, root = away ? `${origin}/${page.id}/` : `${origin}/`;
    return { id: page.id, origin, root, url: `${root}${path.relative(base, file).split(path.sep).map(encodeURIComponent).join('/')}`, file, base, solo, rev: page.rev };
  }

  // The open viewer asks every moment: rev goes up when a file the page has loaded was saved since.
  async state(id) {
    const page = this.pages.get(id);
    if (!page) throw new Error('This page is no longer open');
    let changed = false;
    await Promise.all([...page.seen].map(async ([f, was]) => {
      const st = await fs.promises.stat(f).catch(() => null); // gone for a moment while it is being saved: wait for it
      if (st && st.mtimeMs !== was && page.seen.get(f) === was) { page.seen.set(f, st.mtimeMs); changed = true; }
    }));
    if (changed) page.rev += 1;
    return { rev: page.rev };
  }

  async handle(req, res, away) {
    const head = {
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', // the id does not go out to a CDN
      'Content-Security-Policy': `frame-ancestors 'self' ${away ? `https://${this.away.host}` : `http://localhost:${this.deckPort} http://127.0.0.1:${this.deckPort}`}`,
    };
    const no = (status, text) => { res.writeHead(status, { ...head, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(req.method === 'HEAD' ? undefined : text); };
    let id;
    if (away) {
      if (bare(req.headers.host) !== bare(this.away.host)) return no(404, 'Not found');
      if (String(req.headers['tailscale-user-login'] || '').toLowerCase() !== this.away.user) return no(403, 'Not allowed');
      id = /^\/([0-9a-f]{32})\//.exec(req.url)?.[1];
    } else { const host = /^([0-9a-f]{32})\.localhost:(\d+)$/.exec(req.headers.host || ''); id = host && Number(host[2]) === this.port && host[1]; }
    const page = id && this.pages.get(id);
    if (!page || page.away !== away) return no(404, away ? 'This page is no longer open. Open it again from Luma.' : 'Not found');
    if (req.method !== 'GET' && req.method !== 'HEAD') return no(405, 'Read only');
    if (req.headers['sec-fetch-dest'] === 'serviceworker') return no(403, 'Not allowed');
    let parts;
    try { parts = new URL(req.url, 'http://x').pathname.split('/').slice(away ? 2 : 1).map(decodeURIComponent); } catch { return no(400, 'Bad address'); }
    if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html';
    const missing = () => no(404, `Not found: ${parts.join('/')}`);
    if (parts.some((s) => !s || s.startsWith('.') || /[\\/:\0]/.test(s))) return missing();
    const file = path.join(page.base, ...parts), ext = path.extname(file).toLowerCase(), type = TYPES[ext];
    if (!type || (page.solo ? fold(file) !== fold(page.file) : !this.roots().some((r) => inside(r, file)))) return missing();
    // The real path decides too: a link or a short name (GIT~1) must not lead out of the folder or into a dot folder.
    let real, st;
    try {
      const base = await fs.promises.realpath(page.base);
      real = await fs.promises.realpath(file);
      if (!inside(base, real) || path.relative(base, real).split(path.sep).some((s) => s.startsWith('.'))) return missing();
      if (!page.solo) for (const d of this.closed) if (inside(d, real) || inside(await fs.promises.realpath(d).catch(() => d), real)) return missing();
      st = await fs.promises.stat(real);
    } catch { return missing(); }
    if (!st.isFile()) return missing();
    if (page.seen.size < MAX_SEEN || page.seen.has(file)) page.seen.set(file, st.mtimeMs);

    if (HTML.test(ext)) {
      let data = await fs.promises.readFile(real);
      const utf16 = (data[0] === 0xFF && data[1] === 0xFE) || (data[0] === 0xFE && data[1] === 0xFF);
      const named = /<meta[^>]+charset/i.test(data.subarray(0, 2048).toString('latin1')); // the page says it itself
      if (!utf16) data = Buffer.concat([data, IN_PAGE]);
      res.writeHead(200, { ...head, 'Content-Type': named ? 'text/html' : type, 'Content-Length': data.length, 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : data);
    }
    const etag = `"${st.mtimeMs.toString(36)}-${st.size.toString(36)}"`;
    Object.assign(head, { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: etag });
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
  }
}
