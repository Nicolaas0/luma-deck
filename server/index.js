#!/usr/bin/env node
// HTTP + SSE server for Luma. No framework: node:http only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store, lean, leanReview } from './store.js';
import { SessionManager } from './runner.js';
import { ExternalWatcher, transcriptTokens } from './external.js';
import { refFile, removeRefs, IMAGE_TYPES } from './refs.js';
import { readHandin, handinAsset, resolveHandinPath, sessionChanges, mainFiles } from './handin.js';
import { officeView, OFFICE } from './office-view.js';
import { pickFolder } from './pick-folder.js';
import { isFolder } from './foldercard.js';
import { listFolder, openInCode, openPath, revealPath } from './explorer.js';
import { planDownload, sendDownload } from './download.js';
import { LanViewer, findCloudflared } from './lan-viewer.js';
import { PageView } from './page-view.js';
import { LiveBrowser } from './browser.js';
import { ServerWatch, fillCommand, lumaAddress } from './server-watch.js';
import { ProjectSync } from './sync.js';
import { AutoSync } from './sync-auto.js';
import { FarSessions } from './far-sessions.js';
import { ExtensionLink, extensionState, extensionSend } from './extension.js';
import { generateTitle } from './title.js';
import { planUsage, onUsage, forgetUsage } from './usage.js';
import { McpRegistry } from './mcp.js';
import { GeminiConnection } from './gemini.js';
import { claude, loginCommand } from './claude.js';
import { Updater, UPDATE_EXIT } from './updater.js';
import { DiscordPresence, cleanDiscord } from './discord.js';
import { finishOnboarding, cleanUserName, pickStart } from './onboarding.js';
import { createMod, updateMod, deleteMod, addModItems, removeModItem, setNakamaMods } from './mods.js';
import { gitInfo, readScripts, defaultScript, DevServers } from './devtools.js';
import { listMaps, readMap, deleteMap, addSampleMap, shotFile } from './sitemap.js';
import { listPlans, planIndex, PlanWatcher, dirKey, PLANS_DIR } from './plans.js';
import { sanitiseProject, addProjectFiles, editProjectFile, orderProjectFiles, removeProjectFile, addFolder, orderFolders, renameFolder, removeFolder, autoLogo, setProjectLogo, clearProjectLogo, logoFileOf } from './projects.js';
import { MODEL_CHOICES, PERMISSION_MODES, EFFORTS, NAKAMA_COLORS, OVERRIDABLE, SEAT_FIELDS, MODEL_PRICES, TEAM_PRESETS, TEAM_TAGS, cleanTeamTag, TOKEN_MIX } from './classes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const UI_DIR = path.join(ROOT, 'ui');
const DATA_DIR = process.env.AGENT_CONSOLE_DATA || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 4310;
const PROJECTS_DIR = path.join(DATA_DIR, 'projects'); // <project id>/<tag>-<name>: images, notes and files saved with a project
const REMOTE_HOST = (process.env.LUMA_TAILSCALE_HOST || '').trim().toLowerCase(); // opened from the owner's other devices: see isRemote below
const IN_TEMP = !path.relative(os.tmpdir(), DATA_DIR).startsWith('..') && !path.isAbsolute(path.relative(os.tmpdir(), DATA_DIR)); // a tool's copy of the data
const BOOT = Date.now(); // changes with every start, so a page can tell the new server from the old one

// The folder the deck was started from becomes the working directory for new sessions.
// npm sets INIT_CWD to where `npm start` / `npm --prefix … start` was typed; `luma` (npm link) uses process.cwd().
// A subfolder is lifted to its repo root (nearest .git). Started inside the deck itself: nothing to detect.
function repoRoot(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return dir;
  }
}
function launchFolder() {
  const dir = repoRoot(path.resolve(process.env.LUMA_CWD || process.env.INIT_CWD || process.cwd()));
  const rel = path.relative(ROOT, dir);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) ? null : dir;
}
const LAUNCHED = launchFolder();

const store = new Store(DATA_DIR);
if (LAUNCHED) store.setSettings({ defaultCwd: LAUNCHED });
else if (!store.settings.defaultCwd) store.setSettings({ defaultCwd: path.resolve(ROOT, '..') });
claude.open(DATA_DIR); // before anything below starts a Claude process
store.scrub = (text) => claude.scrub(text);
setTimeout(() => claude.check().catch((e) => console.error('claude check', e.message)), 1000); // auth status only
const gemini = new GeminiConnection(DATA_DIR);
const manager = new SessionManager(store, gemini);
setTimeout(() => gemini.check().catch((e) => console.error('gemini check', e)), 1000); // agy --version only
// Saves wait up to a second (counters up to 15 s) before they are written: whatever is still waiting goes to disk on exit.
process.on('exit', () => store.flushSync());
store.monitorLoop(() => manager.listRunning().length);
// MCP servers the sessions reach, with logos for the transcript and Settings (server/mcp.js)
const mcp = new McpRegistry(DATA_DIR, { cwd: () => store.settings.defaultCwd || os.homedir(), onChange: (m) => broadcast('mcp', m) });
manager.mcp = mcp;
// The live browser (server/browser.js): its state goes to every page, its pictures only to a page that watches (/api/browser/stream)
const browser = new LiveBrowser();
manager.browser = browser;
const browserState = () => ({ ...browser.public(), auras: store.settings.browserAuras || [] });
browser.on('change', () => broadcast('browser', browserState()));
setTimeout(() => { if (Date.now() - (mcp.state.scannedAt || 0) > 12 * 3600e3) mcp.scan().catch(() => {}); }, 4000);

// Sessions from before tokens were counted get their total from the Claude Code transcript.
// Set in place so updatedAt (and the list order) stays as it was.
let filled = 0;
for (const s of store.sessions) {
  if (s.tokens != null || !s.claudeSessionId) continue;
  const n = transcriptTokens(s.claudeSessionId);
  if (n != null) { s.tokens = n; filled++; }
}
if (filled) store.save('sessions');

// Steps and context size of the sessions of the last 14 days that do not have them yet, newest first, one transcript at a
// time once the deck is up. Older ones are read when they are opened.
setTimeout(async () => {
  const since = Date.now() - 14 * 864e5;
  for (const s of store.sessions.filter((x) => x.steps == null && x.claudeSessionId && x.provider !== 'gemini' && (x.updatedAt || 0) > since)) {
    if (manager.closing) return;
    await manager.refreshSteps(s.id).catch(() => {});
  }
}, 8000).unref();

// Sessions started before titles were written still carry the first line of the brief ('## Change').
// Write a real title for each finished one, one at a time, in place so the list order stays as it was.
(async () => {
  const fallback = (s) => { const l = String(s.task || '').trim().split('\n')[0]; return s.title === (l.length > 80 ? l.slice(0, 79) + '…' : l); };
  for (const s of [...store.sessions]) {
    if (s.provider === 'gemini' || !['done', 'error', 'stopped', 'detached'].includes(s.status) || !fallback(s)) continue;
    const t = await generateTitle(s.task);
    if (t && store.getSession(s.id)) { s.title = t; store.save('sessions'); store.emit('session', s); }
  }
})();

// ---- SSE fan-out --------------------------------------------------------------
const clients = new Set();
function broadcast(type, data) {
  const payload = `event: ${type}\ndata: ${claude.scrub(JSON.stringify(data))}\n\n`;
  for (const res of clients) res.write(payload);
}
// A session is sent in its light form (no brief, prompts or last answer: the page never shows them), and at most
// every SESSION_EVERY ms per session. A burst of counter updates becomes one message with the latest state.
const SESSION_EVERY = 250;
const sentAt = new Map(); // session id -> when the page last got it
const waiting = new Map(); // session id -> timer of the message that is due
function sendSession(s) { sentAt.set(s.id, Date.now()); broadcast('session', lean(s)); }
store.on('session', (s) => {
  const wait = SESSION_EVERY - (Date.now() - (sentAt.get(s.id) || 0));
  if (wait <= 0) return void sendSession(s);
  if (waiting.has(s.id)) return;
  waiting.set(s.id, setTimeout(() => { waiting.delete(s.id); const cur = store.getSession(s.id); if (cur) sendSession(cur); }, wait));
});
onUsage((u) => broadcast('usage', u));
gemini.on('change', (g) => broadcast('gemini', g));
gemini.on('usage', (u) => broadcast('gemini-usage', u));
claude.on('change', (c) => broadcast('claude', c));
claude.on('route', () => { forgetUsage(); planUsage({ force: true }); }); // a key and a login have different numbers
store.on('session-deleted', (id) => { clearTimeout(waiting.get(id)); waiting.delete(id); sentAt.delete(id); broadcast('session-deleted', { id }); });
store.on('review', (r) => broadcast('review', r));
store.on('classes', (list) => broadcast('classes', list));
store.on('nakama', (list) => broadcast('nakama', list));
store.on('teams', (list) => broadcast('teams', list));
store.on('projects', (list) => broadcast('projects', list));
store.on('mods', (list) => broadcast('mods', list));
store.on('settings', (settings) => broadcast('settings', settings));
store.on('log', (e) => broadcast('log', e));
store.on('delta', (d) => broadcast('delta', d)); // a chat's answer as it is written (ChatRunner in runner.js)
// Dev servers started from a project's Dev node (server/devtools.js): their state, not their output, goes out as it changes.
const devServers = new DevServers();
devServers.on('change', (d) => broadcast('dev', d));
const updater = new Updater(ROOT, { port: PORT }); // a newer release of Luma itself: the footer's Update button
updater.on('change', (u) => broadcast('update', u));
updater.start();
// The owner's Discord profile (server/discord.js). The tools run on a copy of the settings in the temp folder: those stay off it.
const discord = new DiscordPresence(store, { scrub: (t) => claude.scrub(t), offline: IN_TEMP });
discord.on('change', (d) => broadcast('discord', d));
// The Server page (server/server-watch.js): only on the owner's own computer, and never from a tool's copy unless ssh is played by a script.
const HERE = !!REMOTE_HOST && (process.platform === 'linux' || !!process.env.LUMA_SSH_FAKE); // Luma on a server: it watches that server itself
const serverWatch = (REMOTE_HOST && !HERE) || (IN_TEMP && !process.env.LUMA_SSH_FAKE) ? null : new ServerWatch(DATA_DIR, { local: HERE, host: () => store.settings.serverHost || '', fake: process.env.LUMA_SSH_FAKE });
if (serverWatch) {
  serverWatch.on('change', (s) => broadcast('server', s));
  setTimeout(() => serverWatch.start(), 3000);
  process.on('exit', () => serverWatch.stop());
}
// Sync all projects (server/sync.js): this computer and that server, so not in the Luma that runs on the server.
const addProject = (body) => { const out = store.upsertProject(sanitiseProject({ ...body, id: undefined })); autoLogo(store, out, { dir: PROJECTS_DIR }); return out; };
const projectSync = serverWatch && !serverWatch.local ? new ProjectSync(store, { dataDir: DATA_DIR, watch: serverWatch, addProject, root: ROOT }) : null;
projectSync?.on('change', (s) => broadcast('sync', s));
// Plans (server/plans.js): a file in a watched plans/ folder changed; the page reads that folder again.
const planWatch = new PlanWatcher((dir) => broadcast('plans', { dir: dirKey(dir) }));
process.on('exit', () => devServers.stopAll());

const external = new ExternalWatcher({ onChange: (sessions) => broadcast('external', annotateExternal(sessions)) });
external.start();
// Auto sync (server/sync-auto.js): when the projects that have it on are synced by themselves.
const autoSync = projectSync && new AutoSync(projectSync, { outside: () => annotateExternal(external.sessions).filter((e) => e.active && !e.managedId).map((e) => e.cwd), log: (l) => store.serverLog(l) });
if (autoSync) {
  autoSync.on('change', (s) => broadcast('auto-sync', s));
  autoSync.on('say', (list) => broadcast('auto-sync-say', list)); // a notification
  manager.beforeStart = (s) => autoSync.before(s);
  setTimeout(() => autoSync.start(), 2000); // before the connection of serverWatch is there
}
// The sessions of the Luma on that server, in the session list here (server/far-sessions.js): to look at only.
const farSessions = projectSync && new FarSessions(projectSync, autoSync, { dataDir: DATA_DIR });
if (farSessions) { farSessions.on('change', (f) => broadcast('far-sessions', f)); setTimeout(() => farSessions.start(), 2000); }

function annotateExternal(list) {
  const managed = new Map(store.sessions.filter((s) => s.claudeSessionId).map((s) => [s.claudeSessionId, s]));
  return list.map((e) => ({ ...e, managedId: managed.get(e.id)?.id || null, active: Date.now() - e.lastAt < 120000 }));
}

// ---- helpers --------------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

// Nakama icons: every image in ui/nakama-icons/ can be picked, so dropping in a new file is enough.
const ICON_DIR = path.join(UI_DIR, 'nakama-icons');
const ICON_RE = /^[\w.-]+\.(svg|png|webp|jpe?g)$/i;
function listIcons() {
  try { return fs.readdirSync(ICON_DIR).filter((f) => ICON_RE.test(f) && !f.startsWith('_')).sort(); } catch { return []; }
}

function send(res, status, body, type = 'application/json') {
  const data = type.startsWith('application/json') ? claude.scrub(JSON.stringify(body)) : body;
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      // References carry images and files as base64, so a message can be large.
      if (data.length > 60e6) { reject(new Error('Too much attached at once (over about 40 MB)')); req.destroy(); }
    });
    req.on('end', () => {
      // Not the parser's own message: it quotes what was sent, which can be a pasted key.
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('The request is not valid JSON')); }
    });
    req.on('error', reject);
  });
}

// ---- the guard: every request passes it before any route ---------------------------------
// Host: this computer by name, so a site whose name was pointed at 127.0.0.1 (DNS rebinding) gets nothing.
// A route that serves user data or acts also refuses every other site and every other localhost port.
// Electron's main process, the launcher, the CLI hand-over and the tools send neither Sec-Fetch-Site nor Origin.
// The page's own files hold no user data, so a link to the deck from anywhere still opens it.
// A route with user data outside /api/ has to be added to GUARDED.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/i;
// Luma on a server, opened from the owner's own devices: `tailscale serve` passes https://<name>.ts.net on to this port. Off
// unless both are set. Tailscale writes the login itself, removes one that a visitor sends, and sends none for Funnel (the
// public internet), so only that one account gets in, and only through that one name.
const REMOTE_USER = (process.env.LUMA_TAILSCALE_USER || '').trim().toLowerCase();
const isRemote = (req) => !!REMOTE_HOST && !!REMOTE_USER && (req.headers.host || '').toLowerCase() === REMOTE_HOST;
const GUARDED = /^\/(api|refs|project-files|mcp-logos|project-logo)(\/|$)/;
function allowed(req, pathname) {
  const { host = '', origin, 'sec-fetch-site': site } = req.headers;
  const remote = isRemote(req);
  if (remote ? String(req.headers['tailscale-user-login'] || '').toLowerCase() !== REMOTE_USER : !LOCAL_HOST.test(host)) return false;
  if (!GUARDED.test(pathname)) return true;
  if (site) return site === 'same-origin' || site === 'none'; // none: typed, a bookmark, the desktop app's own window
  return !origin || origin === `${remote ? 'https' : 'http'}://${host}`;
}

function serveStatic(res, urlPath) {
  // Only the deck may frame the page: inside another site's frame a click would act here as the owner, and pass the guard.
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.normalize(path.join(UI_DIR, rel));
  if (!file.startsWith(UI_DIR)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

// ---- files the agents point at in their replies -----------------------------------------
// A reply links a report or a screenshot: [x.md](reports/x.md), ![shot](file:///C:/.../shot.png).
// Only files inside a session's folder, the default folder, or Claude's own temp and config
// folders (scratchpads) are served; anything else is a 403.
const FILE_TYPES = {
  ...MIME,
  '.gif': 'image/gif', '.pdf': 'application/pdf', '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.markdown': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
};
const TEXTISH = /\.(txt|csv|tsv|log|ya?ml|xml|ts|tsx|jsx|mjs|cjs|py|sql|sh|ps1|toml|ini|ndjson|jsonl)$/i;
const sameCase = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;
function fileRoots() {
  const roots = new Set([store.settings.defaultCwd, path.join(os.tmpdir(), 'claude'), path.join(os.homedir(), '.claude')]);
  for (const s of store.sessions) if (s.cwd) roots.add(s.cwd);
  // Project folders and the paths and folders a project points at, which may sit outside every session folder.
  for (const p of store.projects) {
    if (p.cwd) roots.add(p.cwd);
    for (const f of p.files || []) if ((f.kind === 'path' || f.kind === 'folder') && f.target && path.isAbsolute(f.target)) roots.add(f.target);
  }
  return [...roots].filter(Boolean).map((r) => sameCase(path.resolve(r)));
}
function resolveLinked(raw, cwd) {
  let p = String(raw || '').trim();
  if (!p) return null;
  if (/^file:/i.test(p)) { try { p = fileURLToPath(p); } catch { return null; } }
  else { try { p = decodeURIComponent(p); } catch {} }
  // Git Bash style /c/Users/... → C:/Users/...
  if (process.platform === 'win32') p = p.replace(/^\/([a-zA-Z])\//, '$1:/');
  // Handed-in paths may be relative to a folder above the session's (see resolveHandinPath).
  return resolveHandinPath(cwd || store.settings.defaultCwd || ROOT, p);
}
function serveLinkedFile(res, url, range) {
  const file = resolveLinked(url.searchParams.get('path'), url.searchParams.get('cwd'));
  if (!file) return send(res, 400, { error: 'No file given' });
  const f = sameCase(file);
  if (!fileRoots().some((r) => f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) return send(res, 403, { error: 'That file is outside the folders the deck can open' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: `Not found: ${file}` });
    const ext = path.extname(file).toLowerCase();
    const type = FILE_TYPES[ext] || (TEXTISH.test(ext) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-File-Path': encodeURIComponent(file) };
    // An HTML page or SVG opened from here runs in a sandbox, so its scripts cannot call the deck's API.
    if (/^(text\/html|image\/svg)/.test(type)) headers['Content-Security-Policy'] = 'sandbox allow-scripts allow-popups';
    // A film or a sound is asked for in pieces, so that it can be wound forward.
    const part = /^(video|audio)\//.test(type) && /^bytes=(\d+)-(\d*)$/.exec(range || '');
    if (part && Number(part[1]) < st.size) {
      const start = Number(part[1]), end = Math.min(part[2] ? Number(part[2]) : st.size - 1, st.size - 1);
      if (end >= start) { res.writeHead(206, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 }); return fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res); }
    }
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}

// A linked file that the deck cannot show itself (an HTML page with its own assets, a PDF…) opens in the
// computer's own app, or its folder shows in Explorer. Same folders as /api/file; only document-like
// types are opened, anything else (.exe, .bat…) is only revealed, never run.
const OPENABLE = /\.(md|markdown|png|jpe?g|gif|webp|svg|pdf|html?|json|txt|csv|tsv|log|docx|xlsx|pptx|mp4|webm|mov|mp3|wav|m4a|ogg)$/i;
function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
async function openLinked(req, res) {
  const body = await readJson(req);
  const file = resolveLinked(body.path, body.cwd);
  if (!file) return send(res, 400, { error: 'No file given' });
  const f = sameCase(file);
  if (!fileRoots().some((r) => f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) return send(res, 403, { error: 'That file is outside the folders the deck can open' });
  fs.stat(file, (err, st) => {
    if (err) return send(res, 404, { error: `Not found: ${file}` });
    const reveal = !!body.reveal || (st.isFile() && !OPENABLE.test(file));
    let cmd, args;
    if (process.platform === 'win32') {
      cmd = 'explorer.exe';
      args = reveal && st.isFile() ? [`/select,${file}`] : [file]; // a folder is opened itself; a file is opened or selected
    } else if (process.platform === 'darwin') {
      cmd = 'open'; args = reveal && st.isFile() ? ['-R', file] : [file];
    } else {
      cmd = 'xdg-open'; args = [reveal && st.isFile() ? path.dirname(file) : file];
    }
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', () => {});
      child.unref();
    } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
    send(res, 200, { ok: true, path: file, revealed: reveal });
  });
}

// "Open together" (server/lan-viewer.js): an HTML page opens in Chrome here and on every viewer on the same Wi-Fi.
// Same folders as /api/file. The Wi-Fi server starts on the first share and stops with the deck or on Stop.
// online: "Open over the internet", the same viewer through a Cloudflare quick tunnel, which must not outlive the deck;
// each page there has a link of its own, so several can be open at once.
const lan = new LanViewer();
process.on('exit', () => lan.closeTunnel());
// A css, image or font a shared page loads from outside its own folder: only from the deck's folders, never its own data.
lan.mayServe = (file) => { const f = sameCase(file), inDir = (r) => f.startsWith(r.endsWith(path.sep) ? r : r + path.sep); return fileRoots().some(inDir) && ![DATA_DIR, path.join(ROOT, 'data')].some((d) => inDir(sameCase(path.resolve(d)))); };
// "What's new" in the viewer: the newest approved hand-ins (up to 5) that changed a file inside the shared folder,
// newest first. Only their titles go out (never the summary or the owner's feedback); waiting or rejected ones are not shown.
lan.noteFor = (dir) => {
  const root = sameCase(path.resolve(dir)) + path.sep;
  const out = [];
  for (const r of store.reviews) {
    if (r.type !== 'review' || r.outcome?.decision !== 'approved' || !r.changes?.length) continue;
    const cwd = store.getSession(r.sessionId)?.cwd || store.settings.defaultCwd || '';
    if (r.changes.some((c) => c?.path && sameCase(path.resolve(cwd, c.path)).startsWith(root))) out.push({ id: r.id, title: r.title || 'Update', at: r.resolvedAt || r.createdAt || 0 });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 5);
};
// What `tailscale serve` passes on, asked anew each time: an address added while Luma runs counts at once.
const servedByTailscale = () => new Promise((yes) => {
  if (process.env.LUMA_SSH_FAKE) return fs.readFile(path.join(path.dirname(process.env.LUMA_SSH_FAKE), 'serve.json'), 'utf8', (_, t) => yes(t || ''));
  execFile('tailscale', ['serve', 'status', '--json'], { timeout: 5000, windowsHide: true }, (_, out) => yes(out || ''));
});
const PAGES_PORT = Number(process.env.LUMA_PAGES_PORT) || PORT + 1;
// The HTML viewer inside Luma (server/page-view.js): the page runs on an address of its own, on this computer only, or for the
// owner's own devices when Luma runs on a server.
const pageView = new PageView({
  deckPort: PORT, roots: fileRoots, saved: PROJECTS_DIR, closed: [DATA_DIR, path.join(ROOT, 'data')],
  folders: () => [...new Set([store.settings.defaultCwd, ...store.projects.map((p) => p.cwd), ...store.sessions.map((s) => s.cwd)])],
  away: REMOTE_HOST && REMOTE_USER ? { host: REMOTE_HOST, user: REMOTE_USER, port: PAGES_PORT, door: async () => lumaAddress(await servedByTailscale(), PAGES_PORT) } : null,
});
function openPage(body, remote) {
  const file = resolveLinked(body.path, body.cwd);
  if (!file) throw new Error('No file given');
  return pageView.open(file, remote);
}
// The Chrome extension (server/extension.js): its pairing code, shown in Settings.
const extension = new ExtensionLink(DATA_DIR, path.join(ROOT, 'chrome-extension'));
async function shareOnLan(body) {
  const file = resolveLinked(body.path, body.cwd);
  if (!file) throw new Error('No file given');
  if (!/\.html?$/i.test(file)) throw new Error('Only an HTML page can be opened together');
  const f = sameCase(file);
  if (!fileRoots().some((r) => f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) throw new Error('That file is outside the folders the deck can open');
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`Not found: ${file}`);
  const shared = await lan.share(file, { online: !!body.online });
  const { via } = body.here === false ? {} : openPath(file);
  return { ...shared, via };
}

function listDirs(dir) {
  const out = [];
  try {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules') out.push(d.name);
    }
  } catch {}
  return out.sort((a, b) => a.localeCompare(b));
}

// ---- routes ------------------------------------------------------------------------
const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
}

// plan limits (5-hour and weekly), read without a model call; cached for a minute
route('GET', '/api/usage', () => planUsage());
route('POST', '/api/usage/refresh', () => planUsage({ force: true }));
// The computer's memory, for the footer. macOS counts its file cache as used, so there the number says nothing: none is sent.
route('GET', '/api/memory', () => (process.platform === 'darwin' ? {} : { total: os.totalmem(), free: os.freemem() }));
route('POST', '/api/page-view', ({ body, remote }) => openPage(body, remote));
route('GET', '/api/page-view/:id', ({ params }) => pageView.state(params.id));
// A Word, Excel, PowerPoint or CSV file as plain HTML for the inbox (server/office-view.js). Same folders as /api/file.
route('POST', '/api/office-view', ({ body }) => {
  const file = resolveLinked(body.path, body.cwd), f = file && sameCase(file);
  if (!file || !OFFICE.test(file)) throw new Error('This kind of file cannot be shown here');
  if (!fileRoots().some((r) => f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) throw new Error('That file is outside the folders the deck can open');
  return officeView(file);
});
route('GET', '/api/lan-view', () => lan.status());
route('POST', '/api/lan-view', ({ body }) => shareOnLan(body));
route('POST', '/api/lan-view/stop', () => lan.stopWifi());
route('POST', '/api/lan-view/offline', ({ body }) => lan.offline(body?.id)); // one page, or all of them
route('GET', '/api/extension', () => extension.public());
route('POST', '/api/extension/renew', () => extension.renew());
route('GET', '/api/mcp', () => mcp.public());
// The live browser: the owner's own hands on it. Which auras may use it counts from their next session or message on.
route('POST', '/api/browser/go', async ({ body }) => { await browser.go(body.url, body.lane); return browserState(); });
route('POST', '/api/browser/act', async ({ body }) => { await browser.act(body.do, body.lane, body.tab); return browserState(); });
route('POST', '/api/browser/size', async ({ body }) => { await browser.setSize(body.size, body.lane); return browserState(); });
route('POST', '/api/browser/control', ({ body }) => { browser.control(body.on === true, body.lane); return browserState(); });
route('POST', '/api/browser/input', ({ body }) => browser.input(body.events, body.lane));
route('PUT', '/api/browser/auras', ({ body }) => {
  store.setSettings({ browserAuras: [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))].filter((id) => store.getNakama(id)) });
  broadcast('browser', browserState());
  return browserState();
});
// The Server page: which server, its log, and the terminal in it.
const watched = () => { if (!serverWatch) throw new Error('There is no Server page here'); return serverWatch; };
route('PUT', '/api/server', ({ body }) => {
  const w = watched(), host = String(body.host || '');
  if (host && !w.hosts().includes(host)) throw new Error('That server is not in your SSH config');
  if (host !== w.host) { store.setSettings({ serverHost: host }); w.changed(); } // the same one again only reads the SSH config: its terminal stays
  return w.public();
});
route('POST', '/api/server/clear', () => watched().clearAlerts());
route('GET', '/api/server/log', ({ query }) => watched().log(query.get('unit')));
route('POST', '/api/server/term', ({ body }) => watched().openTerm(body));
route('POST', '/api/server/term/type', ({ body }) => watched().type(body.text));
// { text }: a command from a message. { file, cwd }: a file to fill in, only where the terminal is on the computer the file is on.
route('POST', '/api/server/term/paste', ({ body }) => {
  const w = watched();
  if (!body.file) return w.paste(body.text, body);
  if (!w.local) throw new Error('That file is not on the server');
  const file = path.isAbsolute(body.file) && fs.existsSync(body.file) ? path.resolve(body.file) : resolveLinked(body.file, body.cwd);
  if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`Not found: ${body.file}`);
  return w.paste(fillCommand(file), body);
});
route('POST', '/api/server/term/size', ({ body }) => watched().sizeTerm(body));
route('POST', '/api/server/term/close', () => watched().closeTerm());
const syncing = () => { if (!projectSync) throw new Error('Projects are synced from the Luma on your own computer'); return projectSync; };
route('GET', '/api/sync', () => syncing().public(true));
route('GET', '/api/sync/file', ({ query }) => syncing().file(query.get('key'), query.get('name')));
route('POST', '/api/sync/check', () => syncing().check());
route('POST', '/api/sync/pull', ({ body }) => syncing().pull(body.keys, body.picks));
route('POST', '/api/sync/undo', ({ body }) => syncing().undo(body?.id));
route('POST', '/api/sync/close', () => { const out = syncing().closed(); autoSync.tick(); return out; }); // the merge screen was shut
route('GET', '/api/sync/auto', () => syncing() && autoSync.view());
route('POST', '/api/sync/auto', ({ body }) => syncing() && autoSync.set(body.id, !!body.on));
route('POST', '/api/sync/join', ({ body }) => syncing() && autoSync.join(String(body.key || ''), !!body.yes)); // a project that is only on the server
route('POST', '/api/mcp/scan', () => mcp.scan());
route('POST', '/api/mcp/logo', ({ body }) => mcp.setCustomLogo(body.name, body.data));
route('POST', '/api/mcp/logo/fetch', ({ body }) => mcp.fetchLogo(body.name));
route('POST', '/api/mcp/logo/reset', ({ body }) => mcp.resetLogo(body.name));
route('PUT', '/api/mcp/label', ({ body }) => mcp.setLabel(body.name, body.label));
route('PUT', '/api/mcp/ask', ({ body }) => mcp.setAskFirst(body.name, body.ask));
route('GET', '/api/gemini', () => gemini.public());
route('POST', '/api/gemini/check', () => gemini.check());
// Connecting can wait on a browser sign-in, so it answers at once and the result comes over /api/events.
route('POST', '/api/gemini/connect', ({ body }) => {
  if (body.accept !== true) throw new Error('Read and accept the account risk first');
  gemini.connect({ accept: true }).then(() => manager.checkWaitsSoon(), (e) => console.error('gemini connect', e));
  return gemini.public();
});
route('POST', '/api/gemini/cancel', () => gemini.cancel());
route('POST', '/api/gemini/disconnect', () => gemini.disconnect());
// Antigravity's own limits (agy -p "/usage": no model turn). Read at most once a minute, and after Gemini turns.
route('GET', '/api/gemini/usage', () => gemini.usage());
route('POST', '/api/gemini/usage/refresh', () => gemini.usage({ force: true }));
// Claude (server/claude.js): the login Claude Code already has, or a key pasted here. No route starts a login.
route('GET', '/api/claude', () => claude.public());
route('POST', '/api/claude/check', () => claude.check());
route('POST', '/api/claude/key', ({ body }) => claude.connectKey(body?.key));
route('POST', '/api/claude/cancel', () => claude.cancel());
route('DELETE', '/api/claude/key', () => claude.removeKey());
route('POST', '/api/onboarding/finish', ({ body }) => finishOnboarding({ store, claude, gemini }, body));
route('GET', '/api/state', () => ({
  boot: BOOT,
  classes: store.classes,
  nakama: store.nakama,
  teams: store.teams,
  projects: store.projects,
  mods: store.mods,
  sessions: store.sessions.map(lean),
  reviews: store.reviews.map(leanReview),
  settings: store.settings,
  external: annotateExternal(external.sessions),
  mcp: mcp.public(),
  gemini: gemini.public(),
  claude: claude.public(),
  dev: devServers.list(),
  update: updater.public(),
  browser: browserState(),
  server: serverWatch?.public() || null,
  sync: projectSync?.public() || null,
  autoSync: autoSync?.public() || null,
  farSessions: farSessions?.public() || null,
  discord: discord.public(),
  meta: { models: MODEL_CHOICES, permissionModes: PERMISSION_MODES, efforts: EFFORTS, colors: NAKAMA_COLORS, icons: listIcons(), prices: MODEL_PRICES, presets: TEAM_PRESETS, teamTags: TEAM_TAGS, tokenMix: TOKEN_MIX, running: manager.listRunning(), claudeLogin: loginCommand(), folderDialog: process.platform === 'win32', cloudflared: !!findCloudflared() },
}));

// Opening a session also reads its steps and context size (the long-session mark) when they are not known or may have grown.
route('GET', '/api/sessions/:id/log', ({ params }) => { manager.refreshSteps(params.id, { soon: true }).catch(() => {}); return store.getLog(params.id); });

route('POST', '/api/sessions', async ({ body }) => manager.createSession(body));
route('POST', '/api/chats', async ({ body }) => manager.createChat(body)); // Mode Tanya; replies, Stop and delete use the session routes
route('POST', '/api/chats/:id/brief', async ({ params }) => manager.chatBrief(params.id)); // Jadikan tugas: the brief for the Home composer
route('PUT', '/api/chats/:id/tools', ({ params, body }) => manager.setChatTools(params.id, body || {})); // the "Baca file" and "Internet" switches
route('POST', '/api/sessions/:id/message', async ({ params, body }) => manager.sendMessage(params.id, String(body.text || '').trim(), body.refs));
// A follow-up that goes on in a new session of the same aura, with a short handover (runner.js continueInNew).
route('POST', '/api/sessions/:id/continue', async ({ params, body }) => manager.continueInNew(params.id, { text: String(body.text || '').trim(), refs: body.refs }));
route('POST', '/api/sessions/:id/interrupt', async ({ params }) => { await manager.interrupt(params.id); return { ok: true }; });
route('POST', '/api/sessions/:id/stop', ({ params }) => { manager.stop(params.id); return { ok: true }; });
route('DELETE', '/api/sessions/:id', ({ params }) => { manager.deleteSession(params.id); return { ok: true }; });

// The whole of what /api/state sends light (store.js leanReview): one item opened in the inbox, or all of an opened session.
route('GET', '/api/reviews/:id', ({ params }) => { const r = store.getReview(params.id); if (!r) throw new Error('No such item'); return r; });
route('GET', '/api/sessions/:id/reviews', ({ params }) => store.reviews.filter((r) => r.sessionId === params.id));
route('POST', '/api/reviews/:id/decide', ({ params, body }) => manager.decide(params.id, body));
// Diffs and images of a hand-in: frozen at hand-in time, or worked out from the files now for older ones.
route('GET', '/api/reviews/:id/handin', ({ params }) => {
  const review = store.getReview(params.id);
  if (!review || review.type !== 'review') throw new Error('No such hand-in');
  const cwd = store.getSession(review.sessionId)?.cwd || store.settings.defaultCwd;
  const h = readHandin({ dataDir: DATA_DIR, review, cwd });
  return { ...h, mains: mainFiles({ review, files: h.files, cwd }) };
});

route('POST', '/api/classes', ({ body }) => store.upsertClass(sanitiseClass(body)));
route('PUT', '/api/classes/:id', ({ params, body }) => store.upsertClass(sanitiseClass({ mcpServers: store.getClass(params.id)?.mcpServers, ...body, id: params.id })));
route('DELETE', '/api/classes/:id', ({ params }) => { store.deleteClass(params.id); return { ok: true }; });

route('POST', '/api/nakama', ({ body }) => store.upsertNakama(sanitiseNakama(body)));
// The edit forms know nothing of the MCP list (no screen for it yet), so an edit keeps the one already set.
route('PUT', '/api/nakama/:id', ({ params, body }) => {
  const kept = store.getNakama(params.id)?.overrides?.mcpServers;
  const overrides = kept !== undefined && body.overrides?.mcpServers === undefined ? { ...body.overrides, mcpServers: kept } : body.overrides;
  return store.upsertNakama(sanitiseNakama({ ...body, overrides, id: params.id }));
});
// A deleted nakama's mods stay in the library (server/mods.js): another aura may have them installed.
route('DELETE', '/api/nakama/:id', ({ params }) => { store.deleteNakama(params.id); return { ok: true }; });
const nakamaOr404 = (id) => { const n = store.getNakama(id); if (!n) throw new Error('No such nakama'); return n; };
// Mods (server/mods.js): the library comes with /api/state and the `mods` event; items save at once, not with a form.
// Which mods an aura has, in order and on or off: the whole list at once.
route('PUT', '/api/nakama/:id/mods', ({ params, body }) => setNakamaMods(store, nakamaOr404(params.id), body.mods));
route('POST', '/api/mods', ({ body }) => createMod(store, body, { colors: NAKAMA_COLORS, installOn: body.installOn ? nakamaOr404(body.installOn) : null }));
route('PUT', '/api/mods/:id', ({ params, body }) => updateMod(store, params.id, body, { colors: NAKAMA_COLORS }));
route('DELETE', '/api/mods/:id', ({ params }) => deleteMod(store, manager.refsDir, params.id));
route('POST', '/api/mods/:id/items', ({ params, body }) => addModItems(store, manager.refsDir, params.id, body.refs));
route('DELETE', '/api/mods/:id/items/:tag', ({ params }) => removeModItem(store, params.id, params.tag));

route('POST', '/api/teams', ({ body }) => store.upsertTeam(sanitiseTeam(body)));
route('PUT', '/api/teams/:id', ({ params, body }) => store.upsertTeam(sanitiseTeam({ ...body, id: params.id })));
route('DELETE', '/api/teams/:id', ({ params }) => { store.deleteTeam(params.id); return { ok: true }; });

// Projects (server/projects.js). The list comes with /api/state and the `projects` event; files save at once, not with the form.
const projectOr404 = (id) => { const p = store.projects.find((x) => x.id === id); if (!p) throw new Error('No such project'); return p; };
// A new project and a changed working folder look for a logo there (v2 2.2; an upload or the owner's Initials stay).
route('POST', '/api/projects', ({ body }) => addProject(body));
route('PUT', '/api/projects/:id', ({ params, body }) => {
  const was = projectOr404(params.id).cwd || '';
  const out = store.upsertProject(sanitiseProject({ ...body, id: params.id }));
  if ((out.cwd || '') !== was) autoLogo(store, out, { dir: PROJECTS_DIR });
  return out;
});
route('DELETE', '/api/projects/:id', ({ params, query }) => {
  const out = store.deleteProject(params.id, query.get('moveTo'));
  removeRefs(PROJECTS_DIR, params.id); // its saved images, notes and uploaded logo; repo files are never touched
  devServers.stop(params.id);
  return out;
});
// Dev (server/devtools.js): git read only, and one `npm run <script>` per project. The folder is always the project's own.
route('GET', '/api/projects/:id/dev', async ({ params }) => {
  const p = projectOr404(params.id), pkg = readScripts(p.cwd);
  return { git: await gitInfo(p.cwd), ...pkg, defaultScript: defaultScript(pkg.scripts), server: devServers.public(p.id) };
});
route('GET', '/api/projects/:id/dev/log', ({ params, query }) => devServers.log(projectOr404(params.id).id, query.get('after')));
route('POST', '/api/projects/:id/dev/start', ({ params, body }) => {
  const p = projectOr404(params.id);
  // the deck's own scripts would start a second deck on the same port and data
  if (p.cwd && path.resolve(p.cwd).toLowerCase() === ROOT.toLowerCase()) throw new Error('This is Luma\'s own folder; its scripts would start a second deck. Run them from a terminal.');
  return devServers.start(p.id, p.cwd, body.script);
});
route('POST', '/api/projects/:id/dev/stop', ({ params }) => devServers.stop(projectOr404(params.id).id));
route('DELETE', '/api/projects/:id/dev', ({ params }) => devServers.clear(projectOr404(params.id).id));
// Plans (server/plans.js): the checklists in <folder>/plans, read only. Asking also watches the folder (the `plans` event).
function plansOf(dir) {
  if (!dir) return { dir: '', plans: [] };
  planWatch.watch(dir);
  return { dir: dirKey(dir), plans: listPlans(dir) };
}
const sessionOr404 = (id) => { const s = store.getSession(id); if (!s) throw new Error('No such session'); return s; };
// The files a session changed so far, with lines added and removed: Files in the session sidebar (ui/js/session-steps.js).
route('GET', '/api/sessions/:id/changes', ({ params }) => ({ files: sessionChanges({ dataDir: DATA_DIR, session: sessionOr404(params.id), reviews: store.reviews, skip: [os.tmpdir(), path.join(os.homedir(), '.claude')] }) }));
route('GET', '/api/sessions/:id/plans', ({ params }) => plansOf(sessionOr404(params.id).cwd));
route('GET', '/api/projects/:id/plans', ({ params }) => plansOf(projectOr404(params.id).cwd));
// Every plan in the folders sessions ran in, without the checklists: the session list groups by it (ui/js/plan-groups.js). A folder that
// has plans is watched, so a ticked item or a new phase reaches the list.
route('GET', '/api/plans', () => {
  const dirs = new Map(store.sessions.filter((s) => s.cwd).map((s) => [dirKey(s.cwd), s.cwd]));
  const has = [...dirs.values()].filter((d) => fs.existsSync(path.join(d, PLANS_DIR)));
  for (const d of has) planWatch.watch(d);
  return { plans: planIndex(has) };
});
route('POST', '/api/plans/next', async ({ body }) => {
  const from = body.sessionId ? sessionOr404(body.sessionId) : null;
  const dir = from ? from.cwd : projectOr404(body.projectId).cwd;
  return manager.startPhases({ dir, file: body.file, from: from?.id, phases: body.phases });
});
// Map (server/sitemap.js): website maps kept under data/projects/<id>/maps; stage 1 loads a hand-made sample, no crawler yet.
route('GET', '/api/projects/:id/maps', ({ params }) => ({ maps: listMaps(PROJECTS_DIR, projectOr404(params.id).id) }));
route('POST', '/api/projects/:id/maps/sample', ({ params }) => { const pid = projectOr404(params.id).id; return { map: addSampleMap(PROJECTS_DIR, pid), maps: listMaps(PROJECTS_DIR, pid) }; });
route('GET', '/api/projects/:id/maps/:map', ({ params }) => readMap(PROJECTS_DIR, projectOr404(params.id).id, params.map));
route('DELETE', '/api/projects/:id/maps/:map', ({ params }) => deleteMap(PROJECTS_DIR, projectOr404(params.id).id, params.map));
route('POST', '/api/projects/:id/files', ({ params, body }) => addProjectFiles(store, PROJECTS_DIR, projectOr404(params.id), { refs: body.refs, slot: body.slot, line: body.line, folder: body.folder }));
route('PUT', '/api/projects/:id/files', ({ params, body }) => orderProjectFiles(store, projectOr404(params.id), body.order));
route('PUT', '/api/projects/:id/files/:tag', ({ params, body }) => editProjectFile(store, projectOr404(params.id), params.tag, { slot: body.slot, handle: body.handle, line: body.line, folder: body.folder, before: body.before }));
route('DELETE', '/api/projects/:id/files/:tag', ({ params }) => removeProjectFile(store, projectOr404(params.id), params.tag));
// Sub-folders (v2 section 4): one level, names only; nothing on disk is made or moved.
route('POST', '/api/projects/:id/folders', ({ params, body }) => addFolder(store, projectOr404(params.id), body.name));
route('PUT', '/api/projects/:id/folders', ({ params, body }) => orderFolders(store, projectOr404(params.id), body.order));
route('PUT', '/api/projects/:id/folders/:name', ({ params, body }) => renameFolder(store, projectOr404(params.id), params.name, body.name));
route('DELETE', '/api/projects/:id/folders/:name', ({ params }) => removeFolder(store, projectOr404(params.id), params.name));
// The logo (v2 section 2): served from /project-logo/<id>?v=<at> whatever its kind.
route('POST', '/api/projects/:id/logo', ({ params, body }) => setProjectLogo(store, PROJECTS_DIR, projectOr404(params.id), body.data));
route('DELETE', '/api/projects/:id/logo', ({ params }) => clearProjectLogo(store, PROJECTS_DIR, projectOr404(params.id), { owner: true }));
route('POST', '/api/projects/:id/logo/find', ({ params }) => { const p = projectOr404(params.id); const found = autoLogo(store, p, { force: true, dir: PROJECTS_DIR }); return { ...p, found }; });
route('PUT', '/api/sessions/:id/project', ({ params, body }) => store.moveSession(params.id, String(body.projectId || '')));

route('PUT', '/api/settings', ({ body }) => {
  const { onboarded, ...patch } = body || {}; // only finishing setup sets onboarded
  if (patch.userName !== undefined) patch.userName = cleanUserName(patch.userName);
  if (patch.discord !== undefined) patch.discord = cleanDiscord(patch.discord);
  store.setSettings(patch);
  return store.settings;
});

// The New session form's Browse… and the Folder reference button: a Windows folder dialog on this machine.
// Optional body.title and body.ok set the dialog's title and OK label. Returns { path } or { path: null } when cancelled.
route('POST', '/api/pick-folder', async ({ body }) => ({ path: await pickFolder(path.resolve(pickStart(store.settings, body.start, os.homedir())), { title: body.title, ok: body.ok }) }));

// A pasted path: is it a folder (tagged @folder-N), another path, or missing? Body { targets: [string] }
// (up to 20), answer { kinds: ['folder' | 'path' | 'missing'] } in the same order. Paths are taken as
// given; one that is not absolute is not resolved against the server's folder and counts as missing.
route('POST', '/api/path-info', ({ body }) => {
  const targets = body.targets;
  if (!Array.isArray(targets)) throw new Error('targets must be a list');
  if (targets.length > 20) throw new Error('Up to 20 paths at a time');
  return { kinds: targets.map((t) => {
    const p = String(t ?? '').trim();
    if (!p || /[\r\n\0]/.test(p) || !path.isAbsolute(p)) return 'missing';
    return isFolder(p) ? 'folder' : fs.existsSync(p) ? 'path' : 'missing';
  }) };
});

// The launcher's --stop (npm run stop): end running sessions the same way Ctrl+C does, then exit.
route('POST', '/api/shutdown', () => { setTimeout(shutdown, 50); return { ok: true }; });

// Restart button on a hand-in. Sessions are not stopped: like a crash, they come back as detached
// (Server restarted. Resume to continue.) and a pending review still resumes its session when decided.
// Under the desktop app (LUMA_SUPERVISED) the app starts the next server when this one exits with 75;
// otherwise this process starts its own replacement, which waits for the port (LUMA_RESTARTED).
route('POST', '/api/restart', () => { setTimeout(restart, 150); return { ok: true, boot: BOOT }; });

// Updating Luma (server/updater.js). prepare answers at once and goes on in the background, its phases come over /api/events.
// apply ends this server like Restart does (sessions come back as detached); launcher/apply-update.cjs swaps the files and opens Luma.
route('GET', '/api/update', () => updater.public());
route('POST', '/api/update/check', () => updater.check());
route('POST', '/api/update/prepare', () => {
  if (!updater.state.available) throw new Error('Luma is up to date.');
  updater.prepare();
  return updater.public();
});
route('POST', '/api/update/apply', async () => {
  const app = !!process.env.LUMA_SUPERVISED;
  await updater.apply({ app, waitPid: app ? process.ppid : process.pid, dataDir: DATA_DIR });
  setTimeout(() => { devServers.stopAll(); process.exit(app ? UPDATE_EXIT : 0); }, 300);
  return { ok: true, boot: BOOT };
});

route('GET', '/api/browse', ({ query }) => {
  const dir = query.get('path') || store.settings.defaultCwd;
  const abs = path.resolve(dir);
  return { path: abs, parent: path.dirname(abs), dirs: listDirs(abs), exists: fs.existsSync(abs) };
});

function sanitiseClass(r) {
  const out = {
    id: r.id,
    name: String(r.name || '').trim(),
    description: String(r.description || ''),
    model: String(r.model || 'sonnet'),
    subagentModel: String(r.subagentModel || 'sonnet'),
    deepSubagentModel: String(r.deepSubagentModel || 'opus'),
    effort: EFFORTS.includes(r.effort) ? r.effort : '',
    permissionMode: PERMISSION_MODES.includes(r.permissionMode) ? r.permissionMode : 'acceptEdits',
    maxTurns: Number(r.maxTurns) || 150,
    allowedTools: String(r.allowedTools || ''),
    mcpServers: String(r.mcpServers || ''),
    systemPrompt: String(r.systemPrompt || ''),
  };
  if (!out.name) throw new Error('A class needs a name');
  return out;
}

// Overrides keep only what was set; an empty value means "from the class".
function sanitiseNakama(n) {
  const overrides = {};
  for (const k of OVERRIDABLE) {
    const v = n.overrides?.[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'maxTurns') { if (Number(v) > 0) overrides[k] = Number(v); continue; }
    if (k === 'effort' && !EFFORTS.includes(v)) continue;
    if (k === 'permissionMode' && !PERMISSION_MODES.includes(v)) continue;
    overrides[k] = String(v);
  }
  const out = {
    id: n.id,
    name: String(n.name || '').trim(),
    classId: String(n.classId || ''),
    focus: String(n.focus || '').trim(),
    color: /^#[0-9a-fA-F]{6}$/.test(n.color || '') ? n.color : NAKAMA_COLORS[0],
    icon: ICON_RE.test(n.icon || '') && listIcons().includes(n.icon) ? n.icon : '',
    systemPrompt: String(n.systemPrompt || ''),
    tone: String(n.tone || '').trim().slice(0, 800),
    overrides,
    // The line it says when picked on the New session page (UI only, never in a prompt). Same rule: only when sent.
    ...(n.greeting !== undefined ? { greeting: String(n.greeting || '').replace(/\s+/g, ' ').trim().slice(0, 80) } : {}),
  };
  if (!out.name) throw new Error('A nakama needs a name');
  if (out.name.length > 40) throw new Error('Keep the name under 40 characters');
  return out;
}

// A seat keeps only the settings it sets; empty means the aura's own.
function sanitiseTeam(t) {
  const seen = new Set();
  const seats = [];
  for (const s of Array.isArray(t.seats) ? t.seats : []) {
    const id = String(s?.nakamaId || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const seat = { nakamaId: id };
    for (const k of SEAT_FIELDS) {
      const v = String(s[k] ?? '').trim();
      if (!v) continue;
      if (k === 'effort' && !EFFORTS.includes(v)) continue;
      seat[k] = v;
    }
    seats.push(seat);
  }
  const out = {
    id: t.id,
    name: String(t.name || '').trim(),
    motto: String(t.motto || '').trim().slice(0, 120),
    color: /^#[0-9a-fA-F]{6}$/.test(t.color || '') ? t.color : NAKAMA_COLORS[0],
    tag: cleanTeamTag(t.tag), // Research (normal, high) or Tasks (low, normal, high); null = no tag
    // Two ways to cap a run; only the chosen unit is enforced, the other is kept for when you switch back.
    budgetUnit: t.budgetUnit === "usd" ? "usd" : "tokens",
    budgetUsd: Math.max(0, Math.round((Number(t.budgetUsd) || 0) * 100) / 100),
    budgetTokens: Math.max(0, Math.round(Number(t.budgetTokens) || 0)),
    leadId: String(t.leadId || seats[0]?.nakamaId || ''),
    seats,
  };
  if (!out.name) throw new Error('A team needs a name');
  if (out.name.length > 40) throw new Error('Keep the name under 40 characters');
  if (!seats.length) throw new Error('Put at least one aura in the lineup');
  return out;
}

// ---- server --------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
    decodeURIComponent(url.pathname); // the routes decode parts of it, and a throw out here would end the server
  } catch { return send(res, 400, { error: 'bad address' }); }
  if (!allowed(req, url.pathname)) return send(res, 403, { error: 'forbidden' });
  // The Chrome extension: its own two routes, behind the pairing code (server/extension.js).
  if (url.pathname.startsWith('/ext/')) {
    if (!extension.allowed(req)) return send(res, 403, { error: 'Wrong or missing pairing code. Copy it again from Luma, Settings, Chrome extension.' });
    try {
      if (url.pathname === '/ext/state' && req.method === 'GET') return send(res, 200, extensionState(store, UI_DIR, gemini, manager.lastOwnerLanguage()));
      if (url.pathname === '/ext/send' && req.method === 'POST') return send(res, 200, await extensionSend(store, manager, await readBody(req)));
    } catch (e) { return send(res, 400, { error: String(e.message || e) }); }
    return send(res, 404, { error: 'not found' });
  }
  if (url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('event: hello\ndata: {}\n\n');
    // the first scan may end between the page's /api/state and this stream
    if (external.sessions.length) res.write(`event: external\ndata: ${claude.scrub(JSON.stringify(annotateExternal(external.sessions)))}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (url.pathname === '/api/browser/stream' && req.method === 'GET') { // the live browser's pictures, as long as the page is open
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('event: hello\ndata: {}\n\n');
    return browser.watch(res, url.searchParams.get('lane') || ''); // one screen, or all of them small
  }
  if (url.pathname === '/api/server/stream' && req.method === 'GET' && serverWatch) { // its numbers and its terminal, as long as the page shows
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    return serverWatch.watch(res, { id: url.searchParams.get('id') || '', from: Number(url.searchParams.get('from')) || 0 });
  }
  // Saved references, shown as thumbnails and opened from the transcript; and the images, notes and files saved with a project.
  const rm = /^\/(refs|project-files)\/([\w-]+)\/([^/]+)$/.exec(url.pathname);
  if (rm && req.method === 'GET') {
    const file = refFile(rm[1] === 'refs' ? manager.refsDir : PROJECTS_DIR, rm[2], decodeURIComponent(rm[3]));
    if (!file) return send(res, 404, { error: 'not found' });
    const ext = path.extname(file).toLowerCase();
    const type = Object.entries(IMAGE_TYPES).find(([, e]) => e === ext || (ext === '.jpeg' && e === '.jpg'))?.[0] || (/\.(md|txt|csv|json|log|ya?ml|xml|js|ts|css|html?|py|sql)$/i.test(ext) ? 'text/plain; charset=utf-8' : ext === '.pdf' ? 'application/pdf' : 'application/octet-stream');
    return fs.readFile(file, (err, data) => (err ? send(res, 404, { error: 'not found' }) : send(res, 200, data, type)));
  }
  if (url.pathname === '/api/file' && req.method === 'GET') return serveLinkedFile(res, url, req.headers.range);
  if (url.pathname === '/api/open-file' && req.method === 'POST') return openLinked(req, res);
  // Download (server/download.js): anything the Explorer panel can list. check=1 only says what would come, or why not.
  if (url.pathname === '/api/download' && req.method === 'GET') {
    try {
      const raw = url.searchParams.get('path') || '', file = path.isAbsolute(raw) && fs.existsSync(raw) ? path.resolve(raw) : resolveLinked(raw, url.searchParams.get('cwd'));
      if (!file) throw new Error('No file given');
      const plan = await planDownload(file, { withFolder: url.searchParams.has('folder'), mayServe: lan.mayServe });
      if (url.searchParams.has('check')) return send(res, 200, { name: plan.name, bytes: plan.bytes, files: plan.files?.length, skipped: plan.skipped });
      return await sendDownload(res, plan);
    } catch (e) { return send(res, 400, { error: String(e.message || e) }); }
  }
  // The Explorer panel (server/explorer.js): list a folder, open a path (HTML in Chrome, the rest in its own app), open it
  // in VS Code, show it in Explorer.
  if (/^\/api\/(list-folder|open-code|open-path|reveal)$/.test(url.pathname)) {
    try {
      if (url.pathname === '/api/list-folder' && req.method === 'GET') return send(res, 200, await listFolder(url.searchParams.get('path') || store.settings.defaultCwd));
      if (req.method === 'POST') { const body = await readJson(req); const act = { '/api/open-code': openInCode, '/api/open-path': openPath }[url.pathname] || revealPath; return send(res, 200, act(body.path)); }
    } catch (e) { return send(res, 400, { error: String(e.message || e) }); }
  }
  // MCP server logos (data/mcp-logos)
  const ml = /^\/mcp-logos\/([^/]+)$/.exec(url.pathname);
  if (ml && req.method === 'GET') {
    const file = mcp.logoFile(decodeURIComponent(ml[1]));
    if (!file) return send(res, 404, { error: 'not found' });
    const headers = { 'Content-Type': FILE_TYPES[path.extname(file).toLowerCase()] || (/\.ico$/i.test(file) ? 'image/x-icon' : 'application/octet-stream'), 'Cache-Control': 'private, max-age=31536000' };
    if (/\.svg$/i.test(file)) headers['Content-Security-Policy'] = 'sandbox';
    res.writeHead(200, headers);
    return fs.createReadStream(file).pipe(res);
  }
  // Project logos (server/projects.js logoFileOf): an upload in data/projects/<id>/, or the file found in the project's
  // working folder while it is still there. The page asks for /project-logo/<id>?v=<logo.at>: an upload's name carries
  // `at`, so its cache is long; a repo file can change under the same `at`, so it is revalidated (Last-Modified / 304).
  const pl = /^\/project-logo\/([\w-]+)$/.exec(url.pathname);
  if (pl && req.method === 'GET') {
    const project = store.projects.find((p) => p.id === pl[1]);
    const file = logoFileOf(PROJECTS_DIR, project);
    if (!file) return send(res, 404, { error: 'not found' });
    const headers = { 'Content-Type': FILE_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=31536000', 'X-Content-Type-Options': 'nosniff' };
    if (/\.svg$/i.test(file)) headers['Content-Security-Policy'] = 'sandbox';
    if (project.logo.kind === 'auto') {
      let mtime = 0; try { mtime = Math.floor(fs.statSync(file).mtimeMs / 1000) * 1000; } catch { return send(res, 404, { error: 'not found' }); }
      headers['Cache-Control'] = 'no-cache';
      headers['Last-Modified'] = new Date(mtime).toUTCString();
      const since = Date.parse(req.headers['if-modified-since'] || '');
      if (!Number.isNaN(since) && mtime <= since) { res.writeHead(304, headers); return res.end(); }
    }
    res.writeHead(200, headers);
    return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }
  // Images frozen with a hand-in.
  const hm = /^\/api\/reviews\/([\w-]+)\/asset\/([^/]+)$/.exec(url.pathname);
  if (hm && req.method === 'GET') {
    const file = handinAsset(DATA_DIR, hm[1], decodeURIComponent(hm[2]));
    if (!file) return send(res, 404, { error: 'not found' });
    const headers = { 'Content-Type': FILE_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' };
    if (/\.svg$/i.test(file)) headers['Content-Security-Policy'] = 'sandbox';
    res.writeHead(200, headers);
    return fs.createReadStream(file).pipe(res);
  }
  // A map page's screenshot (server/sitemap.js shotFile). The page asks with ?v=<scannedAt>, so a new scan is a new address.
  const ms = /^\/api\/projects\/([^/]+)\/maps\/([^/]+)\/shot\/([^/]+)$/.exec(url.pathname);
  if (ms && req.method === 'GET') {
    let file;
    try {
      const [pid, mid, name] = ms.slice(1).map(decodeURIComponent);
      if (!store.projects.some((p) => p.id === pid)) return send(res, 404, { error: 'No such project' });
      file = shotFile(PROJECTS_DIR, pid, mid, name);
    } catch (e) { return send(res, 400, { error: String(e.message || e) }); }
    if (!file) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': FILE_TYPES[path.extname(file).toLowerCase()], 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'X-File-Path': encodeURIComponent(file) });
    return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }
  if (!url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = url.pathname.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    try {
      const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req);
      const result = await r.handler({ params, body, query: url.searchParams, remote: isRemote(req) });
      return send(res, 200, result ?? { ok: true });
    } catch (err) {
      return send(res, 400, { error: String(err.message || err) });
    }
  }
  send(res, 404, { error: 'not found' });
});

// Already running (started from another repo earlier): hand this folder to that deck and leave.
let retries = 0;
server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  // A restart's replacement can start a moment before the old server has let go of the port: wait for it.
  if (process.env.LUMA_RESTARTED && retries++ < 40) return void setTimeout(() => server.listen(PORT, '127.0.0.1'), 250);
  if (!LAUNCHED) { console.error(`Port ${PORT} is in use. Luma may already be running at http://localhost:${PORT}`); process.exit(1); }
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ defaultCwd: LAUNCHED }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    console.log(`Luma is already running at http://localhost:${PORT}`);
    console.log(`New sessions now start in ${LAUNCHED}`);
    process.exit(0);
  } catch (e) {
    console.error(`Port ${PORT} is in use by something that is not Luma (${e.message}).`);
    process.exit(1);
  }
});

server.on('listening', () => {
  console.log(`Luma  http://localhost:${PORT}`);
  if (REMOTE_HOST && REMOTE_USER) console.log(`also: https://${REMOTE_HOST} for ${REMOTE_USER}, through Tailscale`);
  else if (REMOTE_HOST || REMOTE_USER) console.log('Tailscale is off: set both LUMA_TAILSCALE_HOST and LUMA_TAILSCALE_USER.');
  console.log(`data: ${DATA_DIR}`);
  console.log(`new sessions start in: ${store.settings.defaultCwd}${LAUNCHED ? ' (the folder you started from)' : ' (last used)'}`);
});
server.listen(PORT, '127.0.0.1');

function restart() {
  const supervised = !!process.env.LUMA_SUPERVISED;
  // The replacement starts only once this process is gone, so two servers never write the data files together.
  if (!supervised) process.once('exit', () => {
    const env = { ...process.env, LUMA_RESTARTED: '1' };
    delete env.INIT_CWD; delete env.LUMA_CWD; // like the launcher: keep the last folder used
    const out = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
    fs.writeSync(out, `\n---- ${new Date().toISOString()} restarted from the review inbox\n`);
    spawn(process.execPath, [fileURLToPath(import.meta.url)], { cwd: ROOT, env, detached: true, windowsHide: true, stdio: ['ignore', out, out] }).unref();
  });
  setTimeout(() => process.exit(supervised ? 75 : 0), 300);
}

function shutdown() {
  gemini.cancel();
  claude.cancel();
  manager.closing = true;
  devServers.stopAll();
  browser.close().catch(() => {});
  farSessions?.stop();
  serverWatch?.stop();
  for (const id of manager.listRunning()) manager.stopForShutdown(id);
  store.flushSync();
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', shutdown);
