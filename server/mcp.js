// MCP servers the sessions can reach, each with a logo, so the transcript can show which tool ran.
// The list is read the way a session would see it: the CLI is started with no prompt (no model call,
// no tokens) in the default folder and asked for its MCP server status. Logos are found once and kept
// in data/mcp-logos: a local app's icon from its .exe, a known product icon for claude.ai connectors,
// else the server's own /favicon.ico. A logo the owner uploads wins and is never replaced.
import { query } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { claude } from './claude.js';

const TIMEOUT_MS = 45_000;
const MAX_LOGO = 1024 * 1024;
const IMG_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico' };
// claude.ai connectors and well-known hosts: the product's own icon
const G = (p) => `https://www.gstatic.com/images/branding/product/2x/${p}_2020q4_48dp.png`;
const KNOWN = [
  [/^docsmcp\.googleapis\.com$/i, G('docs')],
  [/^sheetsmcp\.googleapis\.com$/i, G('sheets')],
  [/^slidesmcp\.googleapis\.com$/i, G('slides')],
  [/^drivemcp\.googleapis\.com$/i, G('drive')],
  [/^gmail.*\.googleapis\.com$/i, G('gmail')],
  [/^calendar.*\.googleapis\.com$/i, G('calendar')],
  [/^api\.anthropic\.com$/i, 'https://claude.ai/images/claude_app_icon.png'],
];

// tool names that delete or share: trash_file, delete_page, share_file, send_message, publish …
const RISKY_TOOL = /(^|[_-])(delete|trash|remove|destroy|drop|purge|wipe|share|unshare|publish|send|transfer|revoke)([_-]|$)/i;
// "claude.ai Google Docs" -> "mcp__claude_ai_Google_Docs__", the prefix of that server's tool names
export const toolPrefix = (name) => `mcp__${String(name).replace(/[^a-zA-Z0-9_-]/g, '_')}__`;
const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'server';
// a readable name: the server's own title, else its name without the "claude.ai " lead
const titleOf = (s) => s.serverInfo?.title || String(s.name).replace(/^claude\.ai\s+/i, '');

export class McpRegistry {
  constructor(dataDir, { cwd = () => process.cwd(), onChange = () => {} } = {}) {
    this.file = path.join(dataDir, 'mcp.json');
    this.logoDir = path.join(dataDir, 'mcp-logos');
    this.cwd = cwd;
    this.onChange = onChange;
    this.scanning = null;
    try { this.state = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.state = { scannedAt: 0, servers: [] }; }
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2));
    this.onChange(this.public());
  }
  public() {
    return { scannedAt: this.state.scannedAt, scanning: !!this.scanning, error: this.state.error || null, servers: this.state.servers.map((s) => ({ ...s, logoUrl: s.logo ? `/mcp-logos/${encodeURIComponent(s.logo)}?v=${s.logoAt || 0}` : null })) };
  }
  find(name) { return this.state.servers.find((s) => s.name === name); }
  // The server that owns a tool name, if any.
  forTool(tool) { return this.state.servers.find((s) => String(tool).startsWith(s.prefix)); }
  // Whether an MCP tool call should wait for the owner. '' lets it through. MCP tools run without
  // asking, except a server set to "Ask first" in Settings and, only when the owner turned on
  // "MCP delete or share" in Settings > Permissions (askBefore.mcpRisky), a tool whose name says it
  // deletes or shares.
  askReason(tool, settings = {}) {
    const s = this.forTool(tool);
    if (s?.askFirst) return 'is set to ask first in Settings';
    const name = s ? tool.slice(s.prefix.length) : String(tool).replace(/^mcp__.+?__/, '');
    if (settings?.askBefore?.mcpRisky === true && RISKY_TOOL.test(name)) return 'can delete or share something outside this machine';
    return '';
  }
  setAskFirst(name, on) {
    const s = this.find(name);
    if (!s) throw new Error('No such server');
    s.askFirst = !!on;
    this.save();
    return this.public();
  }
  // For the activity line: "FigCraft: create node" instead of "mcp__figcraft__create_node".
  prettyTool(tool) {
    const s = this.forTool(tool);
    return s ? `${s.label || s.title}: ${tool.slice(s.prefix.length).replace(/_/g, ' ')}` : null;
  }

  // A session started with servers we do not know: read the list again.
  noteServers(list) {
    if (!Array.isArray(list)) return;
    const unknown = list.some((x) => x?.name && x.name !== 'console' && x.name !== 'browser' && !this.find(x.name));
    if (unknown) this.scan().catch(() => {});
  }

  scan() {
    if (this.scanning) return this.scanning;
    this.scanning = this.read()
      .then(async (list) => {
        const seen = new Set();
        for (const x of list) {
          if (x.name === 'console') continue;
          seen.add(x.name);
          const old = this.find(x.name);
          const next = {
            name: x.name, title: titleOf(x), label: old?.label || '', status: x.status, scope: x.scope || x.source || '',
            type: x.config?.type || '', url: x.config?.url || '', command: x.config?.command || '',
            tools: x.tools?.length || 0, version: x.serverInfo?.version || '', error: x.error ? String(x.error).slice(0, 200) : '',
            prefix: toolPrefix(x.name), logo: old?.logo || '', logoFrom: old?.logoFrom || '', logoAt: old?.logoAt || 0, askFirst: !!old?.askFirst,
          };
          if (old) Object.assign(old, next); else this.state.servers.push(next);
        }
        for (const s of this.state.servers) if (!seen.has(s.name)) s.status = 'gone'; // kept, so old transcripts keep their logo
        this.state.scannedAt = Date.now();
        delete this.state.error;
        this.save();
        for (const s of this.state.servers) if (!s.logo && s.status !== 'gone') await this.fetchLogo(s.name).catch(() => {});
        return this.public();
      })
      .catch((e) => { this.state.error = claude.scrub(String(e?.message || e)).slice(0, 200); this.save(); return this.public(); })
      .finally(() => { this.scanning = null; this.onChange(this.public()); });
    this.onChange(this.public());
    return this.scanning;
  }

  async read() {
    let release;
    const never = { [Symbol.asyncIterator]() { return { next: () => new Promise((r) => { release = r; }) }; } };
    const abortController = new AbortController();
    const q = query({ prompt: never, options: { ...claude.options(), abortController, cwd: this.cwd() } });
    const timer = setTimeout(() => abortController.abort(), TIMEOUT_MS);
    try {
      // servers connect in the background: ask until none is pending, for up to ~12 s
      let list = [];
      for (let i = 0; i < 12; i++) {
        list = await q.mcpServerStatus();
        if (!list.some((s) => s.status === 'pending')) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      return list;
    } finally {
      clearTimeout(timer);
      abortController.abort();
      release?.({ done: true, value: undefined });
    }
  }

  // ---- logos -------------------------------------------------------------------------------------
  writeLogo(s, buf, ext, from) {
    fs.mkdirSync(this.logoDir, { recursive: true });
    if (s.logo) { try { fs.rmSync(path.join(this.logoDir, s.logo), { force: true }); } catch {} }
    const file = `${slug(s.name)}${ext}`;
    fs.writeFileSync(path.join(this.logoDir, file), buf);
    Object.assign(s, { logo: file, logoFrom: from, logoAt: Date.now() });
    this.save();
  }
  async fetchLogo(name) {
    const s = this.find(name);
    if (!s) throw new Error('No such server');
    if (s.logoFrom === 'custom') return this.public();
    if (s.type === 'stdio' && /\.exe$/i.test(s.command)) {
      const png = await exeIcon(s.command);
      if (png) { this.writeLogo(s, png, '.png', 'app'); return this.public(); }
    }
    if (s.url) {
      let host = '', origin = '';
      try { const u = new URL(s.url); host = u.hostname; origin = u.origin; } catch {}
      const known = KNOWN.find(([re]) => re.test(host))?.[1];
      for (const src of [known, origin && `${origin}/favicon.ico`].filter(Boolean)) {
        const got = await fetchImage(src);
        if (got) { this.writeLogo(s, got.buf, got.ext, 'web'); return this.public(); }
      }
    }
    return this.public();
  }
  setCustomLogo(name, dataUrl) {
    const s = this.find(name);
    if (!s) throw new Error('No such server');
    const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(String(dataUrl || ''));
    if (!m || !IMG_EXT[m[1]]) throw new Error('Use a PNG, JPEG, GIF, WebP, SVG or ICO image');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_LOGO) throw new Error('The logo is over 1 MB');
    this.writeLogo(s, buf, IMG_EXT[m[1]], 'custom');
    return this.public();
  }
  async resetLogo(name) {
    const s = this.find(name);
    if (!s) throw new Error('No such server');
    if (s.logo) { try { fs.rmSync(path.join(this.logoDir, s.logo), { force: true }); } catch {} }
    Object.assign(s, { logo: '', logoFrom: '', logoAt: 0 });
    this.save();
    return this.fetchLogo(name);
  }
  setLabel(name, label) {
    const s = this.find(name);
    if (!s) throw new Error('No such server');
    s.label = String(label || '').trim().slice(0, 40);
    this.save();
    return this.public();
  }
  logoFile(file) {
    const f = path.normalize(path.join(this.logoDir, path.basename(String(file))));
    return f.startsWith(this.logoDir + path.sep) && fs.existsSync(f) ? f : null;
  }
}

async function fetchImage(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'LumaDeck/1.0' }, signal: AbortSignal.timeout(8000) });
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!r.ok || !IMG_EXT[type]) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length && buf.length <= MAX_LOGO ? { buf, ext: IMG_EXT[type] } : null;
  } catch { return null; }
}

// A Windows app's icon as PNG. A "-cli" helper usually carries no icon of its own, so the app beside
// it ("figcraft.exe" next to "figcraft-cli.exe") is asked first.
function exeIcon(command) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const dir = path.dirname(command), base = path.basename(command, '.exe');
  const tries = [path.join(dir, base.replace(/[-_]?cli$/i, '') + '.exe'), command].filter((p, i, a) => a.indexOf(p) === i && fs.existsSync(p));
  if (!tries.length) return Promise.resolve(null);
  const ps = `Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Icon]::ExtractAssociatedIcon($args[0]); $b=$i.ToBitmap(); $m=New-Object IO.MemoryStream; $b.Save($m,[System.Drawing.Imaging.ImageFormat]::Png); [Convert]::ToBase64String($m.ToArray())`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `& {${ps}}`, tries[0]], { timeout: 15000, windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      try { const buf = Buffer.from(String(out).trim(), 'base64'); resolve(buf.length > 100 ? buf : null); } catch { resolve(null); }
    });
  });
}
