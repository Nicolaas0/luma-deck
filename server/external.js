// Watches the Claude Code transcripts on this machine (~/.claude/projects) so
// sessions that were not started from the console still show up on the monitor.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const TAIL_BYTES = 64 * 1024;
const HEAD_BYTES = 16 * 1024;

export function projectsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

// Every token a Claude Code session read or wrote (cached reads included), subagents included,
// counted from its transcript the same way the runner counts live: one API response is logged as
// several lines with the same message id, so each id keeps its largest numbers. Used to fill in
// sessions that ran before the console counted tokens. Null when the transcript is not found.
export function transcriptTokens(claudeSessionId) {
  if (!claudeSessionId) return null;
  const root = projectsDir();
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return null; }
  const files = [];
  for (const d of dirs) {
    const main = path.join(root, d, claudeSessionId + '.jsonl');
    if (!fs.existsSync(main)) continue;
    files.push(main);
    const subDir = path.join(root, d, claudeSessionId, 'subagents');
    try { for (const f of fs.readdirSync(subDir)) if (f.endsWith('.jsonl')) files.push(path.join(subDir, f)); } catch {}
  }
  if (!files.length) return null;
  const seen = new Map();
  for (const file of files) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const e of parseLines(text)) {
      const m = e.message;
      if (e.type !== 'assistant' || !m?.usage || !m.id) continue;
      const u = m.usage;
      const now = [u.input_tokens || 0, u.cache_creation_input_tokens || 0, u.cache_read_input_tokens || 0, u.output_tokens || 0];
      const was = seen.get(m.id);
      seen.set(m.id, was ? now.map((v, i) => Math.max(v, was[i])) : now);
    }
  }
  let total = 0;
  for (const v of seen.values()) total += v[0] + v[1] + v[2] + v[3];
  return total;
}

// Steps and context size of a Claude Code session, counted so: a step is one
// unique message.id of the main thread (sidechain lines left out), the context of a step is the input, cached-read and
// cache-write tokens of the first line with that id, and `ctx` is the latest step's. Each file is read on from where the
// last read stopped, so a session that grows costs only its new lines. Null when the transcript is not found.
const stepCache = new Map(); // file -> { offset, rest, ids, steps, ctx }
const fileOf = new Map(); // claude session id -> transcript path
function findTranscript(claudeSessionId) {
  const known = fileOf.get(claudeSessionId);
  if (known && fs.existsSync(known)) return known;
  const root = projectsDir();
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return null; }
  for (const d of dirs) {
    const main = path.join(root, d, claudeSessionId + '.jsonl');
    if (fs.existsSync(main)) { fileOf.set(claudeSessionId, main); return main; }
  }
  return null;
}
const stepReads = new Map(); // file -> the read in flight: two at once would count the same lines twice
export function transcriptSteps(claudeSessionId) {
  if (!claudeSessionId) return Promise.resolve(null);
  const file = findTranscript(claudeSessionId);
  if (!file) return Promise.resolve(null);
  if (!stepReads.has(file)) stepReads.set(file, readSteps(file).catch(() => null).finally(() => stepReads.delete(file)));
  return stepReads.get(file);
}
async function readSteps(file) {
  let c = stepCache.get(file);
  let size;
  try { size = (await fs.promises.stat(file)).size; } catch { return null; }
  if (!c || size < c.offset) { c = { offset: 0, rest: Buffer.alloc(0), ids: new Set(), steps: 0, ctx: 0 }; stepCache.set(file, c); }
  if (size > c.offset) {
    const fh = await fs.promises.open(file, 'r');
    try {
      const CHUNK = 4 * 1024 * 1024;
      while (c.offset < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - c.offset));
        const { bytesRead } = await fh.read(buf, 0, buf.length, c.offset);
        if (!bytesRead) break;
        c.offset += bytesRead;
        // Bytes, not text, are carried over: a chunk may end inside a character as well as inside a line.
        const all = c.rest.length ? Buffer.concat([c.rest, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
        const end = all.lastIndexOf(10);
        c.rest = Buffer.from(all.subarray(end + 1)); // a line still being written, or cut by the chunk
        if (end < 0) continue;
        for (const ln of all.subarray(0, end).toString('utf8').split('\n')) {
          if (!ln.includes('"assistant"')) continue;
          let o; try { o = JSON.parse(ln); } catch { continue; }
          if (o.isSidechain || o.type !== 'assistant' || !o.message?.id || c.ids.has(o.message.id)) continue;
          const u = o.message.usage || {};
          c.ids.add(o.message.id);
          c.steps++;
          c.ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        }
      }
    } finally { await fh.close(); }
  }
  return { steps: c.steps, ctx: c.ctx };
}

async function readSlice(file, start, length) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

function parseLines(text, has = '') {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{') || !line.includes(has)) continue;
    try { out.push(JSON.parse(line)); } catch {}
  }
  return out;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

// What the person typed: drop blocks the IDE or harness injected (<ide_selection>,
// <system-reminder>, <command-name> …) instead of dropping the whole message.
function promptText(content) {
  const parts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text) : [];
  return parts.map((t) => t.replace(/<([a-z_-]+)\b[^>]*>[\s\S]*?<\/\1>/gi, '').trim()).filter((t) => t && !t.startsWith('<')).join('\n').trim();
}

const FULL_SCAN_MAX = 64 * 1024 * 1024;
const isPrompt = (e) => e.type === 'user' && e.message && !e.isSidechain && !e.isMeta
  && !(Array.isArray(e.message.content) && e.message.content.some((b) => b && b.type === 'tool_result'));

// First and last typed prompt between two byte offsets. Prompts with pasted images are
// long lines that a fixed-size tail cuts in half, so this reads the whole range: the
// full file once, then only the bytes added since the last scan.
async function promptsIn(file, start, end) {
  if (end <= start || end - start > FULL_SCAN_MAX) return {};
  let first = null, last = null;
  for (const e of parseLines(await readSlice(file, start, end - start), '"user"')) {
    if (!isPrompt(e)) continue;
    const t = promptText(e.message.content);
    if (!t) continue;
    if (first === null) first = t;
    last = t;
  }
  return { first, last };
}

async function summarise(file, stat, prev) {
  const size = stat.size;
  const head = parseLines(await readSlice(file, 0, Math.min(HEAD_BYTES, size)));
  const tail = size > TAIL_BYTES ? parseLines(await readSlice(file, size - TAIL_BYTES, TAIL_BYTES)) : head.concat(parseLines(await readSlice(file, Math.min(HEAD_BYTES, size), size)));

  const info = {
    id: path.basename(file, '.jsonl'),
    file,
    cwd: null,
    model: null,
    title: null,
    lastPrompt: null,
    lastAssistant: null,
    lastTools: [],
    lastAt: stat.mtimeMs,
    entrypoint: null,
    version: null,
    customTitle: null,
    firstPrompt: null,
  };
  const grown = prev && size >= prev.size;
  const p = await promptsIn(file, grown ? prev.size : 0, size);
  // only the title uses it, and every change sends the whole list to the page: a brief can be 50 KB
  info.firstPrompt = ((grown ? prev.info.firstPrompt : null) ?? p.first)?.slice(0, 120) ?? null;
  info.lastPrompt = (p.last ?? (grown ? prev.info.lastPrompt : null))?.slice(0, 200) ?? null;
  if (grown) info.customTitle = prev.info.customTitle;
  for (const e of head) {
    if (e.type === 'custom-title' && e.customTitle) info.customTitle = e.customTitle;
    if (e.cwd && !info.cwd) info.cwd = e.cwd;
    if (e.entrypoint && !info.entrypoint) info.entrypoint = e.entrypoint;
    if (e.version && !info.version) info.version = e.version;
  }
  const tools = [];
  for (const e of tail) {
    if (e.type === 'custom-title' && e.customTitle) info.customTitle = e.customTitle;
    if (e.cwd) info.cwd = e.cwd;
    if (e.type === 'assistant' && e.message) {
      if (e.message.model) info.model = e.message.model;
      const content = e.message.content || [];
      for (const b of content) {
        if (b.type === 'text' && b.text && b.text.trim()) info.lastAssistant = b.text.trim().slice(0, 240);
        if (b.type === 'tool_use') tools.push(b.name);
      }
    }
    if (e.timestamp) {
      const ts = Date.parse(e.timestamp);
      if (ts) info.lastAt = Math.max(info.lastAt, ts);
    }
  }
  info.lastTools = tools.slice(-6);
  info.title = (info.customTitle || info.firstPrompt || '').slice(0, 120) || null;
  return info;
}

export class ExternalWatcher {
  constructor({ intervalMs = 5000, maxAgeMs = 24 * 3600 * 1000, onChange }) {
    this.intervalMs = intervalMs;
    this.maxAgeMs = maxAgeMs;
    this.onChange = onChange;
    this.sessions = [];
    this.cache = new Map(); // file -> { mtimeMs, size, info }
  }

  start() {
    this.scan();
    this.timer = setInterval(() => this.scan(), this.intervalMs);
  }

  // Off the main path: listing some 800 transcripts used to hold the server 0.1 to 0.4 s every five seconds.
  // A slow disk can make one scan outlast the interval, so a scan never starts while one is going.
  async scan() {
    if (this.scanning) return;
    this.scanning = true;
    try { await this.look(); } catch {} finally { this.scanning = false; }
  }

  async look() {
    const root = projectsDir();
    const dirs = (await fs.promises.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory());
    const now = Date.now();
    const found = [];
    let changed = false;
    for (const d of dirs) {
      const dir = path.join(root, d.name);
      let files = [];
      try { files = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
      const stats = await Promise.all(files.map((f) => fs.promises.stat(path.join(dir, f)).catch(() => null)));
      for (const [i, stat] of stats.entries()) {
        if (!stat || now - stat.mtimeMs > this.maxAgeMs || stat.size < 200) continue;
        const file = path.join(dir, files[i]);
        const cached = this.cache.get(file);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
          found.push(cached.info);
          continue;
        }
        try {
          const info = await summarise(file, stat, cached);
          info.project = d.name;
          this.cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, info });
          found.push(info);
          changed = true;
        } catch {}
      }
    }
    found.sort((a, b) => b.lastAt - a.lastAt);
    if (changed || found.length !== this.sessions.length) {
      this.sessions = found;
      this.onChange && this.onChange(found);
    }
  }
}
