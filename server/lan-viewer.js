// "Open together": an HTML page opened from the deck also shows on phones and laptops on the same Wi-Fi.
// A small server of its own, apart from the deck's (which stays on 127.0.0.1). It starts on the first share and
// ends with the deck or on Stop. Each link is a room under a random code of its own: http://<wifi ip>:<port>/<code>/.
// The Wi-Fi has one room: its viewer shows the page shared last, switches when another is shared and reloads when its
// folder changes. Read only: a room serves its page's own folder (for its css, js and images), plus the exact css, js,
// images and fonts the page itself loads from beside that folder (outsideFiles), and nothing else; no dot files.
// "Open over the internet": the same server, reached through a Cloudflare quick tunnel (cloudflared must be installed;
// no account, no monthly quota, https://<random>.trycloudflare.com, a new address on every start). The tunnel starts on
// the first such share and ends when the last page is stopped or with the deck. Several pages can be on the internet at
// once: one tunnel, one address, and a room (so a code) for each page. A code opens its own page only. They do share one
// origin, so also one localStorage in the visitor's browser. Quick tunnels do not carry Server-Sent
// Events, so the viewer also asks /state every 2 seconds; on the Wi-Fi the events still arrive at once.
// "Download offline copy" (viewer bar): /zip/<id> is the shared page's folder as a .zip (no dot files, no
// node_modules), built when asked and kept until a file changes; it opens from disk without the link.
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const TYPES = { // also used by server/page-view.js
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
};
const SKIP_ADAPTER = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|vbox|loopback|bluetooth|tailscale|zerotier|hamachi/i;
const PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

// The address another device on the same network reaches this computer by: Wi-Fi first, then any private LAN address.
export function lanAddress() {
  const all = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && !SKIP_ADAPTER.test(name)) all.push({ name, ip: a.address });
  }
  const score = (x) => (/wi-?fi|wlan|wireless/i.test(x.name) ? 0 : 2) + (PRIVATE.test(x.ip) ? 0 : 1);
  all.sort((a, b) => score(a) - score(b));
  return all.find((x) => !x.ip.startsWith('169.254.'))?.ip || null;
}

// cloudflared.exe: the usual install places first, since a deck started before the install has an old PATH.
export function findCloudflared() {
  const env = process.env, exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const spots = [
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'cloudflared', exe),
    env.ProgramFiles && path.join(env.ProgramFiles, 'cloudflared', exe),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exe),
    ...(env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe)),
  ].filter(Boolean);
  return spots.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
}

// cloudflared's own error, in words the owner can act on.
function tunnelError(msg) {
  if (msg === 'ENOENT') return 'cloudflared is not installed. Install it once: winget install --id Cloudflare.cloudflared';
  if (/failed to request quick tunnel|failed to unmarshal quick tunnel|429|Too Many Requests/i.test(msg)) return 'Cloudflare did not give a link right now. Check the internet and try again in a minute';
  if (/no such host|dial tcp|i\/o timeout|network is unreachable/i.test(msg)) return 'Could not reach Cloudflare. Check the internet and try again';
  return msg.split('\n').map((s) => s.trim()).filter(Boolean).pop() || 'cloudflared failed to start';
}

// A .zip of a folder, in memory. Same rules as serving: no dot files or folders, no node_modules.
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) {
  if (zlib.crc32) return zlib.crc32(buf) >>> 0;
  let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0;
}
const ZIP_MAX_FILES = 3000, ZIP_MAX_BYTES = 150 * 1024 * 1024;
function listForZip(dir, out = [], total = { bytes: 0 }) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listForZip(full, out, total);
    else if (e.isFile()) {
      const st = fs.statSync(full);
      out.push({ full, st }); total.bytes += st.size;
      if (out.length > ZIP_MAX_FILES || total.bytes > ZIP_MAX_BYTES) throw new Error('This folder is too big for an offline copy');
    }
  }
  return out;
}
// base: the folder the names start from; outside: files the page loads from beside its folder; extra: one text file to add.
function buildZip(dir, base, outside, folder, extra) {
  const files = [...listForZip(dir), ...[...outside].map((full) => ({ full, st: fs.statSync(full) }))];
  const entries = files.map(({ full, st }) => ({ name: `${folder}/${path.relative(base, full).split(path.sep).join('/')}`, data: fs.readFileSync(full), mtime: st.mtime }));
  if (extra) entries.push({ name: `${folder}/${extra.name}`, data: Buffer.from(extra.text, 'utf8'), mtime: new Date() });
  const parts = [], central = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8'), crc = crc32(e.data), comp = zlib.deflateRawSync(e.data, { level: 6 });
    const d = e.mtime, time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    parts.push(lh, name, comp); central.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// The files a page loads from outside its own folder (../../tokens.css, and the fonts that css asks for): named in a tag of
// the page or in a css file it links, there on disk, and of a kind that only dresses a page. mayServe: the deck's own say.
const DRESS = /\.(css|m?js|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|otf)$/i;
export function outsideFiles(page, mayServe) {
  const dir = path.dirname(page), out = new Set(), done = new Set(), todo = [page];
  while (todo.length && done.size < 100) {
    const from = todo.pop(); if (done.has(from)) continue; done.add(from);
    let text; try { text = fs.readFileSync(from, 'utf8'); } catch { continue; }
    const refs = from === page ? text.matchAll(/<(?:link|script|img|source)\b[^>]*?\s(?:href|src)\s*=\s*["']([^"']+)["']/gi) : text.matchAll(/(?:url\(\s*|@import\s+)["']?([^"')\s;]+)/gi);
    for (const [, ref] of refs) {
      if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(ref)) continue;
      let file; try { file = path.resolve(path.dirname(from), decodeURIComponent(ref.replace(/[?#].*$/, ''))); } catch { continue; }
      if (!DRESS.test(file)) continue;
      if (!file.startsWith(dir + path.sep)) {
        if (!mayServe(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
        out.add(file);
      }
      if (/\.css$/i.test(file)) todo.push(file);
    }
  }
  return out;
}
const sameCase = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;
const newCode = () => crypto.randomBytes(12).toString('base64url');

// The Luma Deck mark (ui/favicon-20.svg) for the viewer's floating button; read once, inlined so the viewer is one file.
const LOGO = (() => {
  try { return fs.readFileSync(new URL('../ui/favicon-20.svg', import.meta.url), 'utf8').replace(/<title>[\s\S]*?<\/title>/, '').replace('<svg ', '<svg aria-hidden="true" '); }
  catch { return ''; }
})();

// The viewer: the shared page fills the whole window. A small floating Luma Deck button (like Next.js' dev indicator)
// carries the state dot; pressed, it opens a small panel with the page, its state and Download offline copy.
// Design E "News when it changes" (owner pick, 10 Dec; viewer-float-2026-12-10), round 2 (owner:
// "just a tidy summary of what changed, no icons"): one card, a plain list "What changed" (approved hand-in titles
// with their time, plus files saved since, marked "Edited, not reviewed yet"), the version, and Download. When the
// folder changes the page reloads by itself and the card opens with a flag "Just updated" ("Update approved" when a
// hand-in is approved); it closes after 12 s. The browser keeps which version it last downloaded; newer rows are bright.
// Drag the button to any corner; the corner is kept in this browser. Colours are Luma Deck's: ink and lime.
const VIEWER = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
  *{box-sizing:border-box} html,body{margin:0;height:100%;background:#f6f5f1;font:14px/1.4 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#0a1217}
  iframe{display:block;width:100%;height:100%;border:0;background:#fff}
  .wait{height:100%;display:grid;place-items:center;padding:24px;text-align:center;color:#54595d}
  [hidden]{display:none!important}
  .lv{position:fixed;z-index:2147483000;--g:16px;--ink:#0a1217;--ink3:#1b252c;--lime:#cdfe00;--err:#ff6b6b;--t2:rgba(255,255,255,.78);--t3:rgba(255,255,255,.55);--hair:rgba(255,255,255,.1)}
  .lv[data-c^="t"]{top:var(--g)} .lv[data-c^="b"]{bottom:var(--g)} .lv[data-c$="l"]{left:var(--g)} .lv[data-c$="r"]{right:var(--g)}
  .lv-btn{position:relative;display:grid;place-items:center;width:36px;height:36px;padding:0;border:1px solid rgba(255,255,255,.14);border-radius:50%;
    background:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.25),0 10px 26px rgba(10,18,23,.32);cursor:pointer;touch-action:none;
    transition:transform 150ms cubic-bezier(.16,1,.3,1)}
  .lv-btn:hover{transform:scale(1.06)} .lv-btn:active{transform:scale(.94)}
  .lv-btn:focus-visible{outline:2px solid var(--lime);outline-offset:2px}
  .lv-btn svg{width:18px;height:18px;image-rendering:pixelated}
  .lv.drag .lv-btn{cursor:grabbing;transition:none;transform:scale(1.06)}
  .lv-dot{position:absolute;top:-1px;right:-1px;width:10px;height:10px;border-radius:50%;background:#85898b;box-shadow:0 0 0 2px var(--ink)}
  .lv[data-s="live"] .lv-dot{background:var(--lime)} .lv[data-s="bad"] .lv-dot{background:var(--err)}
  .lv[data-s="wait"] .lv-dot{animation:lv-blink 1.4s ease-in-out infinite}
  @keyframes lv-blink{50%{opacity:.35}}
  /* one card: the panel. Opened by a press, or by itself on a change (with a flag), then it closes after 12 s */
  .lv-card{position:absolute;width:320px;max-width:calc(100vw - 32px);border-radius:14px;background:var(--ink);color:#fff;border:1px solid var(--hair);
    box-shadow:0 1px 2px rgba(0,0,0,.25),0 16px 40px rgba(10,18,23,.35);font-size:13px;line-height:1.45;animation:lv-in 220ms cubic-bezier(.16,1,.3,1)}
  @keyframes lv-in{from{opacity:0;transform:translateY(6px) scale(.98)}}
  .lv[data-c^="b"] .lv-card{bottom:calc(100% + 10px)} .lv[data-c^="t"] .lv-card{top:calc(100% + 10px)}
  .lv[data-c$="l"] .lv-card{left:0} .lv[data-c$="r"] .lv-card{right:0}
  .lv-top{padding:14px 16px 12px;border-bottom:1px solid var(--hair)}
  .lv-flag{display:inline-block;margin-bottom:8px;padding:2px 8px;border-radius:999px;background:var(--lime);color:var(--ink);font-size:11px;font-weight:600}
  .lv-row1{display:flex;align-items:baseline;gap:10px}
  .lv-row1 b{flex:1;min-width:0;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .lv-live{font-size:12px;font-weight:500;color:var(--t3)} .lv[data-s="live"] .lv-live{color:var(--lime)} .lv[data-s="bad"] .lv-live{color:var(--err)}
  .lv-sub{margin-top:2px;font-size:12px;color:var(--t3)}
  .lv-body{padding:12px 16px 2px}
  .lv-h{margin:0 0 4px;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--t3)}
  .lv-list{list-style:none;margin:0;padding:0;max-height:260px;overflow:auto}
  .lv-list li{display:flex;gap:12px;padding:8px 0;border-top:1px solid var(--hair)} .lv-list li:first-child{border-top:0}
  .lv-list .tx{flex:1;min-width:0;color:var(--t2)} .lv-list .tm{flex:none;font-size:12px;color:var(--t3);font-variant-numeric:tabular-nums}
  .lv-list li.new .tx{color:#fff}
  .lv-list .files{display:block;margin-top:2px;font:12px/1.5 "Geist Mono",ui-monospace,Consolas,monospace;color:var(--t3);word-break:break-all}
  .lv-empty{padding:2px 0 8px;color:var(--t3)}
  .lv-foot{display:flex;align-items:center;gap:6px;padding:12px 12px 12px 16px;border-top:1px solid var(--hair);margin-top:8px}
  .lv-copy{flex:1;min-width:0;font-size:12px;color:var(--t3)}
  .lv-b{display:inline-flex;align-items:center;height:30px;padding:0 14px;border-radius:999px;border:0;font-family:inherit;font-weight:600;font-size:12px;line-height:1;cursor:pointer;text-decoration:none;white-space:nowrap}
  .lv-b.lime{background:var(--lime);color:var(--ink)} .lv-b.ghost{background:transparent;color:var(--t2);padding:0 10px} .lv-b.ghost:hover{color:#fff}
  .lv-b:focus-visible{outline:2px solid var(--lime);outline-offset:2px}
  @media (prefers-reduced-motion:reduce){.lv-btn,.lv-card{transition:none;animation:none}.lv-dot{animation:none!important}}
</style></head><body>
<div class="wait" id="wait">Waiting for the computer to share a page.</div>
<iframe id="page" hidden title="Shared page"></iframe>
<div class="lv" id="lv" data-c="br" data-s="wait">
  <div class="lv-card" id="lv-pop" role="dialog" aria-label="Luma viewer" hidden>
    <div class="lv-top">
      <span class="lv-flag" id="flag" hidden></span>
      <div class="lv-row1"><b id="name">Luma viewer</b><span class="lv-live" id="st">Connecting…</span></div>
      <div class="lv-sub" id="sub"></div>
    </div>
    <div class="lv-body">
      <p class="lv-h">What changed</p>
      <ul class="lv-list" id="list"></ul>
      <div class="lv-empty" id="empty">No approved updates yet.</div>
    </div>
    <div class="lv-foot">
      <span class="lv-copy" id="copy"></span>
      <button class="lv-b ghost" id="close" type="button">Close</button>
      <a class="lv-b lime" id="dl" download hidden>Download</a>
    </div>
  </div>
  <button class="lv-btn" id="lv-btn" type="button" aria-label="Luma viewer: page, status and download" aria-expanded="false" aria-controls="lv-pop">${LOGO}<span class="lv-dot"></span></button>
</div>
<script>
  const page = document.getElementById('page'), wait = document.getElementById('wait'), st = document.getElementById('st'), nm = document.getElementById('name'), dl = document.getElementById('dl');
  const lv = document.getElementById('lv'), btn = document.getElementById('lv-btn'), pop = document.getElementById('lv-pop');
  const vid = Math.random().toString(36).slice(2, 10);
  let at = '', rev = -1, stopped = false, fails = 0;
  const state = (s, text) => { lv.dataset.s = s; st.textContent = text; btn.title = 'Luma viewer: ' + text + '. Drag to move it to another corner.'; };
  const live = (on) => { if (stopped) return; state(on ? 'live' : 'wait', on ? 'Live' : 'Reconnecting…'); };
  const stop = () => { stopped = true; es.close(); clearInterval(timer); state('bad', 'Stopped. Ask for a new link'); };
  const show = (s) => {
    nm.textContent = s.name; document.title = s.name;
    if (s.src === at) return;
    at = s.src; page.src = s.src; page.hidden = false; wait.hidden = true;
    dl.href = 'zip/' + s.src.split('/')[1]; dl.hidden = false;
  };
  // What changed: the newest approved hand-ins for this folder (titles only, newest first), plus files saved after the
  // newest of them ("Edited, not reviewed yet"). The browser keeps which version it last downloaded, per shared folder
  // and page (the link's address changes, the folder does not); rows newer than that copy are bright.
  let ver = null, folder = '', hideT = null, updates = [], topId, chg = null;
  const $ = (id) => document.getElementById(id);
  const copyKey = () => 'lumaViewerCopy:' + folder + '/' + nm.textContent;
  const mine = () => { try { return localStorage.getItem(copyKey()); } catch { return null; } };
  const mineMs = () => { const m = mine(); return m ? new Date(m.replace(' ', 'T')).getTime() + 59999 : 0; };
  const clock = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, '0'); const t = p(d.getHours()) + ':' + p(d.getMinutes());
    return d.toDateString() === new Date().toDateString() ? t : d.getDate() + ' ' + d.toLocaleString('en-GB', { month: 'short' }) + ' ' + t; };
  function render() {
    $('sub').textContent = ver ? 'Version ' + ver.short : '';
    const rows = [];
    if (chg && (!updates[0] || chg.at > updates[0].at)) rows.push({ files: chg.files.join(', ') + (chg.more ? ' +' + chg.more + ' more' : ''), at: chg.at });
    for (const u of updates) rows.push({ title: u.title, at: u.at });
    const list = $('list'), since = mineMs(); list.textContent = '';
    for (const r of rows) {
      const li = document.createElement('li'); if (since && r.at > since) li.className = 'new';
      const tx = document.createElement('span'); tx.className = 'tx';
      if (r.files) { tx.textContent = 'Edited, not reviewed yet'; const f = document.createElement('span'); f.className = 'files'; f.textContent = r.files; tx.appendChild(f); }
      else tx.textContent = r.title;
      const tm = document.createElement('span'); tm.className = 'tm'; tm.textContent = clock(r.at);
      li.append(tx, tm); list.appendChild(li);
    }
    $('empty').hidden = rows.length > 0;
    const m = mine(), fresh = m && ver && m >= ver.full; // "YYYY-MM-DD HH:MM" sorts as text
    $('copy').textContent = !m ? 'No offline copy yet' : fresh ? 'Your copy is up to date' : 'Your copy: ' + clock(mineMs() - 59999);
    $('dl').textContent = m && !fresh ? 'Download new copy' : 'Download';
  }
  // A change (kind 'change': the page reloads by itself) or a new approval (kind 'approved': nothing reloads) opens the
  // card by itself with a flag; it closes after 12 s unless the pointer is on it.
  function changed(kind) {
    render();
    $('flag').textContent = kind === 'approved' ? 'Update approved' : 'Just updated'; $('flag').hidden = false;
    pop.hidden = false; btn.setAttribute('aria-expanded', true);
    clearTimeout(hideT); hideT = setTimeout(() => open(false), 12000);
  }
  pop.addEventListener('pointerenter', () => clearTimeout(hideT));
  pop.addEventListener('pointerleave', () => { if (!$('flag').hidden) { clearTimeout(hideT); hideT = setTimeout(() => open(false), 12000); } });
  $('close').onclick = () => open(false);
  dl.addEventListener('click', () => { if (ver) try { localStorage.setItem(copyKey(), ver.full); } catch {} setTimeout(() => { render(); open(false); }, 50); });
  // The floating button: a press opens the panel; a drag moves it, and it settles in the nearest corner.
  const KEY = 'lumaViewerCorner';
  try { const c = localStorage.getItem(KEY); if (/^[tb][lr]$/.test(c || '')) lv.dataset.c = c; } catch {}
  const open = (on) => { clearTimeout(hideT); if (on) render(); $('flag').hidden = true; pop.hidden = !on; btn.setAttribute('aria-expanded', on); };
  let down = null;
  btn.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, moved: false }; btn.setPointerCapture(e.pointerId); });
  btn.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!down.moved && Math.hypot(dx, dy) < 6) return;
    down.moved = true; lv.classList.add('drag'); open(false);
    lv.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  });
  btn.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = down.moved; down = null; lv.classList.remove('drag'); lv.style.transform = '';
    if (!moved) return open(pop.hidden);
    const c = (e.clientY < innerHeight / 2 ? 't' : 'b') + (e.clientX < innerWidth / 2 ? 'l' : 'r');
    lv.dataset.c = c; try { localStorage.setItem(KEY, c); } catch {}
  });
  btn.addEventListener('pointercancel', () => { down = null; lv.classList.remove('drag'); lv.style.transform = ''; });
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(pop.hidden); } });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { open(false); btn.focus(); } });
  // A click in the shared page goes to the frame, so this window loses focus: close the panel then.
  addEventListener('blur', () => open(false));
  addEventListener('pointerdown', (e) => { if (!lv.contains(e.target)) open(false); });
  const reload = () => { try { page.contentWindow.location.reload(); } catch { page.src = at; } };
  // Events: at once on the Wi-Fi. Through a Cloudflare tunnel they never arrive, so /state is asked every 2 seconds too.
  const es = new EventSource('events?vid=' + vid);
  es.onopen = () => live(true);
  es.addEventListener('stop', stop);
  es.addEventListener('show', (e) => show(JSON.parse(e.data)));
  es.addEventListener('reload', (e) => { const r = JSON.parse(e.data).rev; if (r > rev) { rev = r; reload(); poll().then(() => changed('change')); } });
  async function poll() {
    try {
      const res = await fetch('state?vid=' + vid, { cache: 'no-store' });
      if (res.status === 404) return stop();
      const s = await res.json(); fails = 0; live(true);
      if (s.src) show(s);
      folder = s.dir || '';
      // The version the button will give: the time of the newest file, the same time as in the .zip's name.
      if (s.ver) { ver = { short: s.ver, full: s.verFull }; dl.title = 'Version: last change ' + s.verFull; }
      updates = s.updates || []; chg = s.changed || null;
      if (!pop.hidden) render();
      const top = updates[0] ? updates[0].id : null;
      if (rev >= 0 && s.rev > rev && s.src === at) { rev = s.rev; reload(); changed('change'); }
      // a hand-in for this folder was approved since the page opened
      else if (topId !== undefined && top && top !== topId) changed('approved');
      topId = top;
      rev = Math.max(rev, s.rev);
    } catch { if (++fails > 1) live(false); }
  }
  const timer = setInterval(poll, 2000); poll();
  // Closing the page: the deck stops counting this viewer now instead of after a minute.
  addEventListener('pagehide', () => { try { fetch('state?vid=' + vid + '&bye=1', { keepalive: true, cache: 'no-store' }); } catch {} });
</script></body></html>`;

// One link: its code, the page it shows, who is watching, and the watch on the page's folder.
// online: a room on the internet, one per page. Else the one Wi-Fi room, which follows the page shared last.
class Room {
  constructor(host, online) {
    this.host = host; this.online = online; this.code = newCode();
    this.clients = new Set(); this.shares = new Map(); this.current = null; this.watcher = null; this.timer = null;
    this.rev = 0; this.seen = new Map(); // rev: one more on each reload; seen: viewer id -> { at, net } of its last /state ask
    // "What's new": the newest approved hand-in for the folder (host.noteFor); changed is the files saved in the last
    // change (from the folder watch).
    this.noteCache = null; this.pending = new Set(); this.changed = null; this.ver = null;
  }

  // The newest approved hand-ins for the shared folder (a list, newest first), asked of the deck at most every 5 seconds.
  latest() {
    const dir = this.current?.dir;
    if (!dir || typeof this.host.noteFor !== 'function') return [];
    if (this.noteCache && this.noteCache.dir === dir && Date.now() - this.noteCache.t < 5000) return this.noteCache.v;
    let v = []; try { v = this.host.noteFor(dir) || []; } catch {}
    this.noteCache = { dir, t: Date.now(), v };
    return v;
  }

  // Viewers: one per open viewer page (a tab, not a person), whether it listens to events (Wi-Fi) or asks /state
  // (tunnel), counted once. net: it came through Cloudflare (Cloudflare adds a cf-ray header). A tab in the background
  // asks only about once a minute (Chrome slows its timers), so a viewer counts for 70 s after its last ask, or until
  // its page closes (the viewer says bye).
  viewers() {
    const by = new Map();
    for (const c of this.clients) by.set(c.vid, c.net);
    const now = Date.now();
    for (const [vid, s] of this.seen) { if (now - s.at < 70000) by.set(vid, by.get(vid) || s.net); else this.seen.delete(vid); }
    const net = [...by.values()].filter(Boolean).length;
    return { viewers: by.size, viewersNet: net, viewersWifi: by.size - net };
  }

  // The page this room shows from now on. "/" is the page's folder, or the nearest folder that also holds what the page
  // loads from outside it, so that its ../../ still leads there.
  show(file) {
    const dir = path.dirname(file), id = this.host.next++;
    let extra = outsideFiles(file, this.host.mayServe), base = dir;
    for (const f of extra) while (!f.startsWith(base.endsWith(path.sep) ? base : base + path.sep)) base = path.dirname(base);
    let rel = path.relative(base, file).split(path.sep);
    if (rel.some((s) => s.startsWith('.'))) { extra = new Set(); base = dir; rel = [path.basename(file)]; } // under a dot folder: only its own folder
    const share = { id, file, dir, base, extra, name: path.basename(file), src: `f/${id}/${rel.map(encodeURIComponent).join('/')}` };
    this.shares.set(id, share);
    if (this.shares.size > 20) this.shares.delete(this.shares.keys().next().value); // old pages a viewer may still hold
    this.current = share;
    this.ver = this.host.version(dir);
    this.pending.clear(); this.changed = null; this.noteCache = null;
    this.watch(dir);
    this.emit('show', { name: share.name, src: share.src });
  }

  close() {
    this.emit('stop', {});
    for (const c of this.clients) c.end();
    this.clients.clear(); this.seen.clear(); this.shares.clear();
    this.watcher?.close(); this.watcher = null; clearTimeout(this.timer);
  }

  // A save in the page's folder reloads every viewer, a moment after the last change.
  // Windows also reports a file that was only read (its last-access time moves when a viewer loads it), so a file
  // counts as changed only when its modified time is new, or it appeared or went away. Nothing really changed: no reload.
  watch(dir) {
    this.watcher?.close(); this.watcher = null;
    const known = new Map(); // relative path -> modified time, as of the share
    try { for (const f of listForZip(dir)) known.set(path.relative(dir, f.full).split(path.sep).join('/'), f.st.mtimeMs); } catch {}
    const onChange = (_, name) => {
      if (name && /(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(name)) return;
      if (!name || /(^|[\\/])\./.test(name)) return;
      this.pending.add(String(name).split(path.sep).join('/'));
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        // The files of this change, for "What's new": folders are left out; a deleted file stays.
        const files = [...this.pending].filter((f) => {
          let st; try { st = fs.statSync(path.join(dir, f)); } catch { return known.delete(f); }
          if (st.isDirectory()) return false;
          const was = known.get(f); known.set(f, st.mtimeMs);
          return was !== st.mtimeMs;
        }).sort();
        this.pending.clear();
        if (!files.length) return;
        this.ver = this.host.version(dir);
        const share = this.current; // the page may load other files from outside now; its address stays
        share.extra = new Set([...outsideFiles(share.file, this.host.mayServe)].filter((f) => f.startsWith(share.base + path.sep)));
        this.rev += 1;
        this.changed = { at: Date.now(), files, rev: this.rev };
        this.emit('reload', { rev: this.rev });
      }, 300);
    };
    try { this.watcher = fs.watch(dir, { recursive: true }, onChange); }
    catch { try { this.watcher = fs.watch(dir, onChange); } catch {} }
    this.watcher?.on('error', () => {});
  }

  emit(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(msg);
  }
}

export class LanViewer {
  constructor() {
    this.server = null; this.port = 0; this.ip = null; this.starting = null;
    this.wifi = null; this.sites = []; this.next = 1; // wifi: the Wi-Fi room; sites: the rooms on the internet, oldest first
    this.tunnel = null; this.publicUrl = null; this.opening = null; this.zips = new Map();
    this.health = null; this.fails = 0; this.checker = null; this.lost = false; // the internet link, asked from outside every 20 s
    // Set by the deck (server/index.js): noteFor(dir) returns the newest approved hand-ins for the folder ("What's new");
    // mayServe(file) says whether a file outside the page's folder may go out at all.
    this.noteFor = null; this.mayServe = () => false;
  }

  rooms() { return [this.wifi, ...this.sites].filter(Boolean); }

  // The internet link as an owner reads it: live (answered from outside), checking (no answer yet), down (no answer
  // twice in a row), lost (cloudflared stopped by itself), or null (not shared on the internet).
  internet() {
    if (!this.publicUrl) return this.lost ? 'lost' : null;
    if (this.health?.ok) return 'live';
    return this.fails >= 2 ? 'down' : 'checking';
  }

  // One link, as the deck shows it.
  view(room) {
    const c = room.current;
    return { id: c.id, file: c.file, name: c.name, folder: path.basename(c.dir), ...room.viewers(),
      url: this.ip ? `http://${this.ip}:${this.port}/${room.code}/` : null, publicUrl: room.online && this.publicUrl ? `${this.publicUrl}/${room.code}/` : null };
  }
  status() {
    if (!this.server) return { running: false, internet: this.lost ? 'lost' : null, sites: [], wifi: null };
    const sites = this.sites.map((r) => this.view(r)), wifi = this.wifi && this.view(this.wifi);
    const sum = (k) => [wifi, ...sites].reduce((n, v) => n + (v ? v[k] : 0), 0);
    return { running: true, sites, wifi, viewers: sum('viewers'), viewersNet: sum('viewersNet'), viewersWifi: sum('viewersWifi'),
      internet: this.internet(), checkedAt: this.health?.at || null, checkMs: this.health?.ok ? this.health.ms : null };
  }

  // Asks the public link for /state, as a viewer elsewhere would, every 20 seconds (first after 3: a new address
  // takes a moment to be known). It sends no viewer id, so it is not counted as a viewer.
  startCheck() {
    this.stopCheck();
    const check = async () => {
      if (!this.publicUrl || !this.sites.length) return;
      const t0 = Date.now();
      try {
        const res = await fetch(`${this.publicUrl}/${this.sites[0].code}/state`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(String(res.status));
        this.health = { ok: true, at: Date.now(), ms: Date.now() - t0 }; this.fails = 0;
      } catch { this.fails += 1; this.health = { ok: this.health?.ok && this.fails < 2, at: Date.now(), ms: null }; }
    };
    const first = setTimeout(check, 3000);
    this.checker = { first, every: setInterval(check, 20000) };
  }
  stopCheck() {
    if (this.checker) { clearTimeout(this.checker.first); clearInterval(this.checker.every); }
    this.checker = null; this.health = null; this.fails = 0;
  }

  start() {
    if (this.server) return Promise.resolve();
    return this.starting ||= (async () => {
      this.ip = lanAddress();
      const server = http.createServer((req, res) => this.handle(req, res));
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '0.0.0.0', () => { server.off('error', reject); resolve(); }); });
      server.on('error', (e) => console.error('lan viewer', e.message));
      this.server = server; this.port = server.address().port;
    })().finally(() => { this.starting = null; });
  }

  // The Cloudflare quick tunnel to this server. Resolves once cloudflared prints its https://….trycloudflare.com address.
  // --edge-ip-version auto: cloudflared's default is IPv4 only, and a Wi-Fi can have IPv6 internet without IPv4.
  online() {
    if (this.publicUrl) return Promise.resolve();
    if (this.opening) return this.opening;
    this.opening = new Promise((resolve, reject) => {
      let child, log = '', done = false; // log: the tail of cloudflared's output, for its own error
      const fail = (msg) => { if (done) return; done = true; clearTimeout(t); try { child?.kill(); } catch {} if (this.tunnel === child) this.tunnel = null; reject(new Error(tunnelError(msg))); };
      const t = setTimeout(() => fail('Cloudflare did not give a link within 30 seconds. Check the internet and try again'), 30000);
      const exe = findCloudflared();
      if (!exe) return fail('ENOENT');
      try { child = spawn(exe, ['tunnel', '--no-autoupdate', '--edge-ip-version', 'auto', '--url', `http://127.0.0.1:${this.port}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { return fail(e.message); }
      this.tunnel = child;
      child.on('error', (e) => fail(e.code === 'ENOENT' ? 'ENOENT' : e.message));
      child.on('exit', (code) => {
        if (this.tunnel === child) { // it stopped by itself (Stop internet clears this.tunnel first)
          if (this.publicUrl) { this.lost = true; console.log('Open over the internet: cloudflared stopped, the link is down'); }
          this.tunnel = null; this.publicUrl = null; this.stopCheck();
        }
        const errs = log.split('\n').filter((l) => /\bERR\b|error|failed/i.test(l)).map((l) => l.replace(/^\S+\s+ERR\s+/, '')).join('\n');
        fail(errs || `cloudflared stopped (exit code ${code})`);
      });
      const read = (d) => {
        log = (log + d).slice(-6000);
        const m = !done && String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (!m) return;
        done = true; clearTimeout(t);
        this.publicUrl = m[0]; this.lost = false;
        console.log(`Open over the internet: ${this.publicUrl}`);
        this.startCheck();
        resolve();
      };
      child.stdout.on('data', read); child.stderr.on('data', read);
    }).finally(() => { this.opening = null; });
    return this.opening;
  }

  // Ends the tunnel, at once (also called as the deck exits).
  closeTunnel() {
    const child = this.tunnel;
    this.tunnel = null; this.publicUrl = null; this.lost = false; this.stopCheck();
    try { child?.kill(); } catch {}
  }

  // Stops one page on the internet (id), or all of them. Its code is gone for good, so the old link stays dead. The
  // tunnel ends with the last one; the Wi-Fi room is not touched.
  offline(id) {
    const out = id == null ? this.sites : this.sites.filter((r) => r.current.id === id);
    this.sites = this.sites.filter((r) => !out.includes(r));
    for (const r of out) r.close();
    if (!this.sites.length) this.closeTunnel();
    return this.rest();
  }
  // Stops the Wi-Fi link; pages on the internet stay.
  stopWifi() { this.wifi?.close(); this.wifi = null; return this.rest(); }
  // Nothing shared any more, and no tunnel on its way: the server ends too.
  rest() {
    if (this.server && !this.rooms().length && !this.opening) {
      this.server.close(); this.server.closeAllConnections?.();
      this.server = null; this.zips.clear();
    }
    return this.status();
  }

  // file: an absolute, already checked path to an .html file. online: through Cloudflare, on a link of its own (the same
  // link when that page is already there). Else on the Wi-Fi link. Returns the status, with this link's own view on top.
  async share(file, { online = false } = {}) {
    await this.start();
    if (online) { try { await this.online(); } catch (e) { this.rest(); throw e; } }
    else {
      this.ip ||= lanAddress();
      if (!this.ip) { this.rest(); throw new Error('This computer is not on a Wi-Fi or local network'); }
    }
    let room = online ? this.sites.find((r) => sameCase(r.current.file) === sameCase(file)) : this.wifi;
    if (!room) { room = new Room(this, online); if (online) this.sites.push(room); else this.wifi = room; }
    if (!online || !room.current) room.show(file);
    return { ...this.status(), ...this.view(room) };
  }

  handle(req, res) {
    const no = (status = 404) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(status === 404 ? 'Not found' : 'Not allowed'); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return no(405);
    let parts, vid;
    try { const u = new URL(req.url, 'http://x'); parts = u.pathname.split('/').slice(1).map(decodeURIComponent); vid = (u.searchParams.get('vid') || '').slice(0, 16); } catch { return no(); }
    const room = this.rooms().find((r) => r.code === parts[0]);
    if (!room) return no();
    const [, kind, id, ...rest] = parts;
    if (parts.length === 1) { res.writeHead(301, { Location: `/${room.code}/` }); return res.end(); }
    if (kind === '' && parts.length === 2) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(VIEWER('Luma viewer'));
    }
    if (kind === 'events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      if (room.current) res.write(`event: show\ndata: ${JSON.stringify({ name: room.current.name, src: room.current.src })}\n\n`);
      res.vid = vid || crypto.randomBytes(4).toString('hex');
      res.net = !!req.headers['cf-ray'];
      room.clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); room.clients.delete(res); });
      return;
    }
    // The same news as the events, asked for (the tunnel does not carry events).
    if (kind === 'state' && parts.length === 2) {
      const bye = new URL(req.url, 'http://x').searchParams.has('bye');
      if (vid && bye) { room.seen.delete(vid); for (const c of room.clients) if (c.vid === vid) { room.clients.delete(c); c.end(); } }
      else if (vid) room.seen.set(vid, { at: Date.now(), net: !!req.headers['cf-ray'] });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ name: room.current?.name || null, src: room.current?.src || null, rev: room.rev, ver: room.ver?.short || null, verFull: room.ver?.full || null,
        dir: room.current ? path.basename(room.current.dir) : null,
        updates: room.latest(), changed: room.changed ? { at: room.changed.at, files: room.changed.files.slice(0, 6), more: Math.max(0, room.changed.files.length - 6) } : null }));
    }
    if (kind === 'zip' && parts.length === 3) return this.sendZip(room.shares.get(Number(id)), req, res, no);
    if (kind !== 'f') return no();
    const share = room.shares.get(Number(id));
    if (!share || !rest.length || rest.some((s) => !s || s.startsWith('.') || /[\\/:\0]/.test(s))) return no();
    const file = path.join(share.base, ...rest);
    if (!file.startsWith(share.dir + path.sep) && !share.extra.has(file)) return no();
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return no();
      // Asked again on every load, but an unchanged file is not sent again, and text goes compressed:
      // through the tunnel this computer's upload is the slow part.
      const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const lastMod = new Date(Math.floor(st.mtimeMs / 1000) * 1000).toUTCString();
      const head = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Last-Modified': lastMod, Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
      const since = Date.parse(req.headers['if-modified-since'] || '');
      if (since && since >= Date.parse(lastMod)) { res.writeHead(304, head); return res.end(); }
      const gzip = /^(text\/|application\/json|image\/svg)/.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      if (gzip) head['Content-Encoding'] = 'gzip'; else head['Content-Length'] = st.size;
      res.writeHead(200, head);
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file).on('error', () => res.destroy());
      (gzip ? stream.pipe(zlib.createGzip({ level: 6 })) : stream).pipe(res);
    });
  }

  // The shared folder's version for the viewer's button: local time of its newest file, worked out on share and after
  // each save (not on every /state ask). short: 14:30 today, else 9 Dec 14:30; full: 2026-12-10 14:30. null if too big.
  version(dir) {
    try {
      const d = new Date(Math.max(0, ...listForZip(dir).map((f) => f.st.mtimeMs)));
      const p2 = (n) => String(n).padStart(2, '0');
      const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
      const today = d.toDateString() === new Date().toDateString();
      return { short: today ? hm : `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${hm}`, full: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${hm}` };
    } catch { return null; }
  }

  // "Download offline copy": the shared page's folder as a .zip, rebuilt only when a file in it changed.
  // Its name carries the version: the local date and time of the newest file (page-2026-12-10-1430.zip), so two
  // downloads with no change between them have the same name, and a newer one sorts after.
  sendZip(share, req, res, no) {
    if (!share) return no();
    const { id, dir, base, extra } = share;
    let zip, folder;
    try {
      const files = listForZip(dir);
      const newest = new Date(Math.max(0, ...files.map((f) => f.st.mtimeMs)));
      const p2 = (n) => String(n).padStart(2, '0');
      const stamp = `${newest.getFullYear()}-${p2(newest.getMonth() + 1)}-${p2(newest.getDate())}-${p2(newest.getHours())}${p2(newest.getMinutes())}`;
      folder = `${path.basename(dir).replace(/[^\w.-]+/g, '-') || 'page'}-${stamp}`;
      const key = `${folder}|${files.length}|${newest.getTime()}`;
      const hit = this.zips.get(id);
      if (hit?.key === key) zip = hit.buf;
      else {
        const page = path.relative(base, share.file).split(path.sep).join('/');
        const when = `${stamp.slice(0, 10)} ${stamp.slice(11, 13)}:${stamp.slice(13)}`;
        zip = buildZip(dir, base, extra, folder, { name: 'README-OFFLINE.txt', text: `Offline copy of ${page}\r\nVersion: last change ${when} (downloaded ${new Date().toLocaleString('en-GB')})\r\n\r\n1. Unzip this folder.\r\n2. Double-click ${page} (Chrome or Edge).\r\n\r\nNo server and no internet needed. This copy does not update itself.\r\nA newer version: open the link again and press "Download offline copy".\r\n` });
        this.zips.set(id, { key, buf: zip });
        if (this.zips.size > 3) this.zips.delete(this.zips.keys().next().value);
      }
    } catch (e) {
      res.writeHead(e.message.includes('too big') ? 413 : 500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(e.message);
    }
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${folder}.zip"` });
    if (req.method === 'HEAD') return res.end();
    res.end(zip);
  }
}
