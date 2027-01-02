// Runs sessions: Claude ones through the Agent SDK (SessionRunner, below), Gemini ones through
// server/gemini-runner.js. One runner per session with a process; the SessionManager owns them, creates
// review items and resolves them.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { resolveConfig, fullPrompt, MODEL_PRICES, MODEL_CHOICES, EFFORTS, modelTier, isGemini } from './classes.js';
import { cleanRefs, checkRefTags, assignTags, knownTags, saveRefs, buildContent, removeRefs } from './refs.js';
import { checkSessionCodes, sessionBlock, withSessionBlock } from './sessionrefs.js';
import { CHROME_TOOLS, LOOK_TOOL, chromeAddress } from './eyes.js';
import { browserLabel } from './browser.js';
import { snapshotBefore, removeSessionCopies, inheritBefore } from './handin.js';
import { transcriptSteps } from './external.js';
import { noteRateLimit } from './usage.js';
import { generateTitle } from './title.js';
import { prependText } from './projectmaster.js';
import { activeMods, modsBlock, modsLog } from './mods.js';
import { detectLanguage, languageNote, startLanguage, appendText } from './language.js';
import { resolveProject, projectCard, projectFileBlock } from './projects.js';
import { LIVE, SETTLED, short } from './common.js';
import { parsePlan, phasesToStart, planFile, stillOn, worksPhase } from './plans.js';
import { PhaseLocks } from './phase-locks.js';
import { consoleServerFor, waitResult, nextStep } from './console-tools.js';
import { GeminiRunner } from './gemini-runner.js';
import { claude } from './claude.js';
import { CHAT_MODEL, CHAT_IDLE_MS, MAX_LIVE_CHATS, DELTA_EVERY, chatCard, chatConfig, CHAT_TOOL_KEYS, chatOptions, chatLanguageNote, chatTitle, chatToolsOf, webPages, writeChatBrief } from './chat.js';

const FINAL = new Set(['done', 'rejected', 'error', 'stopped', 'idle', 'detached']);

// How many sessions may work at once (settings.maxActiveSessions; 0 = no limit). The laptop has two
// cores, so more than a few claude.exe processes thinking together slows every one of them.
export const DEFAULT_MAX_ACTIVE = 3;
const STEPS_EVERY = 15_000; // the transcript is read at most this often while a turn runs (refreshSteps)

export function isLive(status) {
  return LIVE.has(status);
}

// --- outside MCP servers -------------------------------------------------------
// A session loads only the console server plus the outside servers its nakama names (cfg.mcpServers),
// taken from the user-level mcpServers in ~/.claude.json. Everything else (global servers, project
// .mcp.json, plugins) stays out (strictMcpConfig): each one costs a program per session and dozens of
// tool definitions on every turn. The file is large, so it is parsed again only when it changes.
// The name CHROME_MCP is not in that file: it is Claude Code's own Claude in Chrome server, turned on with the
// --chrome flag (buildOptions), which needs the Claude in Chrome extension in the owner's Chrome.
export const CHROME_MCP = 'claude-in-chrome';
let claudeJson = { mtime: 0, servers: {} };
function userMcpServers() {
  const file = path.join(os.homedir(), '.claude.json');
  try {
    const mtime = fs.statSync(file).mtimeMs;
    if (mtime !== claudeJson.mtime) claudeJson = { mtime, servers: JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers || {} };
  } catch { claudeJson = { mtime: 0, servers: {} }; }
  return claudeJson.servers;
}

export function outsideMcp(names) {
  const known = userMcpServers();
  const servers = {};
  const missing = [];
  let chrome = false;
  for (const n of names || []) {
    if (n === 'console') continue;
    if (n === CHROME_MCP) chrome = true;
    else if (known[n]) servers[n] = known[n];
    else missing.push(n);
  }
  return { servers, missing, chrome };
}

// --- small helpers -----------------------------------------------------------

function toolSummary(name, input) {
  if (!input || typeof input !== 'object') return short(input);
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return short(input.description ? `${input.description}: ${input.command}` : input.command, 220);
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return short(input.file_path || input.notebook_path, 200);
    case 'Grep':
      return short(`${input.pattern}${input.path ? ' in ' + input.path : ''}`, 200);
    case 'Glob':
      return short(`${input.pattern}${input.path ? ' in ' + input.path : ''}`, 200);
    case 'Agent':
    case 'Task':
      return short(`${input.subagent_type ? '[' + input.subagent_type + '] ' : ''}${input.description || input.prompt || ''}`, 220);
    case 'WebSearch':
      return short(input.query, 200);
    case 'WebFetch':
    case LOOK_TOOL:
      return short(input.url, 200);
    default:
      if (CHROME_TOOLS.includes(name)) return short(chromeAddress(input), 200);
      return short(input, 200);
  }
}

// An open tool in plain words, for the live tail and session.activity (design/live-tail-2026-12-18, design 2 "Label jenis"):
// never the raw command. The full command stays in the step rows (toolSummary). pretty = the MCP server's name for it.
const fileName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
const CONSOLE_LABEL = { ask_reviewer: 'Asking you', submit_for_review: 'Handing in', spawn_session: 'Starting a session', wait_for_sessions: 'Waiting for sessions', list_sessions: 'Checking sessions', list_nakama: 'Checking the crew', report_status: 'Updating its status', save_knowledge: 'Saving knowledge' };
function toolLabel(name, input, pretty) {
  const i = input && typeof input === 'object' ? input : {};
  const file = (verb, p) => `${verb} ${fileName(p) || 'a file'}`;
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return short(i.description || 'Running a command', 140);
    case 'Read': return file('Reading', i.file_path);
    case 'Write': return file('Writing', i.file_path);
    case 'Edit':
    case 'MultiEdit': return file('Editing', i.file_path);
    case 'NotebookEdit': return file('Editing', i.notebook_path);
    case 'Grep':
    case 'Glob':
      return short(`Searching for "${i.pattern || ''}"${fileName(i.path) ? ` in ${fileName(i.path)}` : ''}`, 140);
    case 'Agent':
    case 'Task':
      return short(`Handing to a ${i.subagent_type || 'subagent'}${i.description ? `: ${i.description}` : ''}`, 140);
    case 'WebSearch': return short(`Searching the web: ${i.query || ''}`, 140);
    case 'WebFetch': {
      let host = '';
      try { host = new URL(i.url).host; } catch { /* not a URL */ }
      return `Reading ${host || 'a web page'}`;
    }
    case LOOK_TOOL: return 'Looking at a web page';
    case 'TodoWrite': return 'Updating the plan';
    case 'ToolSearch': return 'Loading tools';
    default:
      if (browserLabel(name)) return browserLabel(name);
      if (String(name).startsWith('mcp__console__')) { const t = name.replace('mcp__console__', ''); return CONSOLE_LABEL[t] || t.replace(/_/g, ' '); }
      return pretty || String(name || 'a tool');
  }
}

// ---- which permission requests go to the inbox -----------------------------------
// By default nothing asks: sessions run everything, like the Claude extension. The owner turns a
// category back on in Settings > Permissions (settings.askBefore.<category> === true). Categories:
// deletes, git, remote, installs, system (shell commands), other (a tool that is not a file, shell
// or MCP tool, e.g. ExitPlanMode) and mcpRisky (see McpRegistry.askReason).
// An MCP server set to "Ask first" still asks. settings.autoAllowFiles === false asks for everything.
const FILE_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebSearch', 'WebFetch', 'TodoWrite', 'Agent', 'Task', 'Skill', 'ToolSearch']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const ASK_SHELL = [
  ['deletes', /(^|[\s;&|(`])(rm|rmdir|del|erase|unlink|shred)(\s|$)/i, 'deletes files'],
  ['deletes', /\b(Remove-Item|Clear-Content|Clear-RecycleBin)\b/i, 'deletes files'],
  ['git', /\bgit\s+(push|commit|reset|rebase|clean|restore|checkout|switch|stash|merge|tag|branch\s+-[dD])\b/i, 'changes git history'],
  ['remote', /(^|[\s;&|(`])(ssh|scp|sftp|ftp|rsync)(\s|$)/i, 'logs in to or copies files to another machine'],
  ['installs', /\b(npm|pnpm|yarn|npx|pip3?|winget|choco|scoop|brew|apt(-get)?)\s+(install|i|add|ci|remove|rm|uninstall|publish|update|upgrade)\b/i, 'installs or publishes packages'],
  ['system', /\b(taskkill|Stop-Process|Stop-Service|shutdown|Restart-Computer|setx|sudo|chown|icacls|Set-ExecutionPolicy|reg\s+(add|delete|import))\b|\bkill\s+-?\d/i, 'changes the system'],
  ['system', /\b(format|diskpart|mkfs)\b\s+[a-z]:?/i, 'changes the system'],
];

// Why a call must be asked about, or '' when it runs without asking. A category asks only when
// settings.askBefore[category] is exactly true.
export function askReason(toolName, input, settings = {}) {
  const on = settings?.askBefore || {};
  if (FILE_TOOLS.has(toolName)) return '';
  if (SHELL_TOOLS.has(toolName)) {
    const cmd = String(input?.command || '');
    for (const [cat, re, why] of ASK_SHELL) if (on[cat] === true && re.test(cmd)) return why;
    return '';
  }
  return on.other === true ? 'is not a file or shell tool' : '';
}

function blockText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
}

function makeInputStream() {
  const queue = [];
  let wake = null;
  let closed = false;
  return {
    push(message) {
      queue.push(message);
      if (wake) wake();
    },
    close() {
      closed = true;
      if (wake) wake();
    },
    get closed() {
      return closed;
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (queue.length) yield queue.shift();
        if (closed) return;
        await new Promise((resolve) => (wake = resolve));
        wake = null;
      }
    },
  };
}

// content is a string, or content blocks when the message carries images or other references.
function userMessage(content) {
  return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
}

// A message to a session: plain text, or { text, content, refs } built by SessionManager.withRefs.
function asMessage(m) {
  return typeof m === 'string' ? { text: m, content: m, refs: [] } : m;
}

function logUser(m) {
  return m.refs?.length ? { kind: 'user', text: m.text, refs: m.refs.map(({ path: _p, ...rest }) => rest) } : { kind: 'user', text: m.text };
}

// --- the runner -----------------------------------------------------------------

export class SessionRunner {
  constructor(manager, session, cfg) {
    this.manager = manager;
    this.store = manager.store;
    this.session = session;
    this.cfg = cfg; // resolved Class + Nakama settings, see resolveConfig
    this.input = null;
    this.query = null;
    this.abort = null;
    this.outside = outsideMcp(cfg.mcpServers);
  }

  get id() {
    return this.session.id;
  }

  patch(patch) {
    this.store.updateSession(this.id, patch);
  }

  log(entry) {
    return this.store.appendLog(this.id, entry);
  }

  buildOptions({ resume }) {
    const cfg = this.cfg;
    const session = this.session;
    const allowed = ['mcp__console__*', 'Agent'];
    if (cfg.allowedTools) {
      for (const t of String(cfg.allowedTools).split(',').map((s) => s.trim()).filter(Boolean)) allowed.push(t);
    }
    const subagentModel = cfg.subagentModel || 'sonnet';
    const deepModel = cfg.deepSubagentModel || 'opus';
    const options = {
      cwd: session.cwd,
      model: cfg.model || 'sonnet',
      permissionMode: cfg.permissionMode || 'acceptEdits',
      allowDangerouslySkipPermissions: cfg.permissionMode === 'bypassPermissions',
      maxTurns: Number(cfg.maxTurns) || 150,
      allowedTools: allowed,
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: fullPrompt(cfg, session),
      },
      agents: {
        worker: {
          description: `Default subagent for delegated work: searching, reading, implementing a well-specified piece, running checks. Runs on ${subagentModel}.`,
          prompt: 'You are a focused worker subagent. Do exactly the task you were given, in the existing conventions of the codebase, and report back concisely: what you did, what you found, what you could not do.',
          model: subagentModel,
        },
        thinker: {
          description: `Subagent for work that needs much consideration: architecture choices, tricky debugging, security-sensitive code, subtle trade-offs. Runs on ${deepModel}. Use sparingly.`,
          prompt: 'You are a deliberate senior engineer. Think the problem through, weigh the alternatives, verify your reasoning against the code, and report back with your conclusion, the evidence, and the options you rejected and why.',
          model: deepModel,
        },
      },
      strictMcpConfig: true,
      mcpServers: { console: consoleServerFor(this.manager, this), ...this.outside.servers, ...this.browserServer() },
      canUseTool: (toolName, input, opts) => this.manager.permissionRequest(this, toolName, input, opts),
      // A file that another phase of a plan is changing right now is refused (server/phase-locks.js). Else the first Write/Edit of a
      // file keeps a copy of it as it was, for the hand-in diff.
      hooks: {
        PreToolUse: [{
          matcher: 'Write|Edit|MultiEdit|NotebookEdit',
          hooks: [async (input) => {
            const ti = input.tool_input || {}, file = ti.file_path || ti.notebook_path, cwd = input.cwd || session.cwd;
            let taken = '';
            try { taken = this.manager.locks.take(session, file, cwd); } catch (e) { this.store.serverLog?.(`phase locks: ${e.message}`); }
            if (taken) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: taken } };
            try { snapshotBefore(this.store.dir, this.id, file, cwd); } catch {}
            return { continue: true };
          }],
        }],
      },
      ...claude.options(), // the environment and the binary (server/claude.js)
      stderr: (data) => {
        const line = claude.scrub(String(data)).trim(); // before it is cut short
        if (line && !/^\s*$/.test(line)) this.lastStderr = line.slice(-500);
      },
      includePartialMessages: false,
    };
    if (cfg.effort) options.effort = cfg.effort;
    if (this.outside.chrome) options.extraArgs = { chrome: null }; // Claude in Chrome tools, past strictMcpConfig
    if (resume) options.resume = resume;
    return options;
  }

  // The live browser (server/browser.js), for the auras the owner picked on its page.
  browserServer() {
    const b = this.manager.browser, s = this.session;
    if (!b || !(this.store.settings.browserAuras || []).includes(s.nakamaId)) return {};
    return { browser: b.toolServer({ who: { id: s.id, code: s.code, name: s.nakamaName || 'An aura', aura: s.nakamaId }, cwd: s.cwd, signal: () => this.abort?.signal }) };
  }

  // Start (or resume) the SDK query with the given first message.
  async run(first, { resume } = {}) {
    if (this.query) throw new Error('already running');
    const msg = asMessage(first);
    this.input = makeInputStream();
    this.abort = new AbortController();
    this.input.push(userMessage(msg.content));
    this.log(logUser(msg));
    this.liveCost = 0; this.liveTokens = 0; this.seenMsg = new Map(); this.pendCost = 0; this.lastCtx = 0;
    this.tokBase = Number(this.store.getSession(this.id)?.tokens) || 0;
    this.patch({ status: 'starting', activity: resume ? 'Resuming session' : 'Starting session', error: null, liveCost: 0, tool: null });
    const options = this.buildOptions({ resume });
    if (this.outside.missing.length) this.log({ kind: 'status', text: `MCP server not found in ~/.claude.json, left out: ${this.outside.missing.join(', ')}` });
    options.abortController = this.abort;
    let sawResult = false;
    try {
      this.query = query({ prompt: this.input, options });
      for await (const message of this.query) {
        if (message.type === 'result') sawResult = true;
        this.onMessage(claude.scrubValue(message));
      }
    } catch (err) {
      if (!this.abort.signal.aborted) {
        const text = claude.scrub(`${err.message || err}${this.lastStderr ? '\n' + this.lastStderr : ''}`);
        this.log({ kind: 'error', text });
        this.patch({ status: 'error', activity: 'Error', error: short(text, 400), tool: null });
      }
    } finally {
      this.query = null;
      this.input = null;
      const s = this.store.getSession(this.id);
      // a runner already replaced (a chat whose switches changed resumes at once in a new one) leaves the status to it
      const current = this.manager.runners.get(this.id);
      if (s && LIVE.has(s.status) && (!current || current === this)) {
        this.patch({ status: this.abort.signal.aborted ? 'stopped' : sawResult ? 'idle' : 'error', activity: this.abort.signal.aborted ? 'Stopped' : 'Turn ended', tool: null });
      }
      this.manager.runnerEnded(this);
    }
  }

  send(message) {
    if (!this.input || this.input.closed) return false;
    const msg = asMessage(message);
    this.input.push(userMessage(msg.content));
    this.log(logUser(msg));
    this.patch({ status: 'running', activity: 'Reading your message' });
    return true;
  }

  async interrupt() {
    if (this.query) {
      try { await this.query.interrupt(); } catch {}
    }
  }

  stop() {
    if (this.abort) this.abort.abort();
    if (this.input) this.input.close();
  }

  // End the input stream so the subprocess exits once the turn is done.
  release() {
    if (this.input) this.input.close();
  }

  // A running estimate of what the current turn costs, from token usage and list prices, so a
  // team budget can act before the turn ends. The result message replaces it with the real bill.
  // Tokens are counted here too: every token the session reads or writes (cached reads included),
  // subagents included, kept on the session across resumes so a token budget can be enforced.
  // One API response arrives as several messages with the same id whose usage can grow, so each
  // id keeps its largest numbers and only the growth is added.
  trackCost(m) {
    const msg = m.message;
    if (!msg?.usage || !msg.id) return;
    this.seenMsg ||= new Map();
    const u = msg.usage;
    const now = { i: u.input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0, o: u.output_tokens || 0 };
    const was = this.seenMsg.get(msg.id) || { i: 0, cw: 0, cr: 0, o: 0 };
    const d = { i: Math.max(0, now.i - was.i), cw: Math.max(0, now.cw - was.cw), cr: Math.max(0, now.cr - was.cr), o: Math.max(0, now.o - was.o) };
    this.seenMsg.set(msg.id, { i: Math.max(now.i, was.i), cw: Math.max(now.cw, was.cw), cr: Math.max(now.cr, was.cr), o: Math.max(now.o, was.o) });
    const tokens = d.i + d.cw + d.cr + d.o;
    // the context the main agent's latest step read, kept on the turn's result entry (the session map's context mark)
    if (!m.parent_tool_use_id) this.lastCtx = Math.max(now.i, was.i) + Math.max(now.cr, was.cr) + Math.max(now.cw, was.cw);
    if (!tokens) return;
    const p = MODEL_PRICES[modelTier(msg.model || this.cfg.model)];
    const cost = (d.i * p.in + d.cw * p.in * 1.25 + d.cr * p.in * 0.1 + d.o * p.out) / 1e6;
    this.liveCost = (this.liveCost || 0) + cost;
    this.pendCost = (this.pendCost || 0) + cost; // goes on the next text or tool entry as c (takeCost)
    this.liveTokens = (this.liveTokens || 0) + tokens;
    this.patch({ tokens: this.tokBase + this.liveTokens, ...(this.session.runId ? { liveCost: Math.round(this.liveCost * 10000) / 10000 } : {}) });
  }

  // The estimated cost of the model calls since the last entry that carried one: a step's c is what the call that made it cost
  // (list prices, like liveCost). A call with no text or tool (thinking only) passes its cost on to the next entry.
  takeCost() {
    const c = Math.round((this.pendCost || 0) * 10000) / 10000;
    this.pendCost = 0;
    return c > 0 ? { c } : {};
  }

  resultExtra() { return {}; } // more to log with a tool's result (ChatRunner: the web pages it brought back)

  onMessage(m) {
    const sub = !!m.parent_tool_use_id;
    switch (m.type) {
      case 'rate_limit_event': noteRateLimit(m.rate_limit_info); break;
      case 'system': {
        if (m.subtype === 'init') {
          this.patch({ claudeSessionId: m.session_id, status: 'running', activity: 'Thinking', modelResolved: m.model });
          this.log({ kind: 'system', text: `Session ${m.session_id} on ${m.model}, ${m.tools.length} tools, permission mode ${m.permissionMode}` });
          this.manager.mcp?.noteServers(m.mcp_servers); // a server we have not seen yet: read the list again
        } else if (m.subtype === 'task_started') {
          this.log({ kind: 'subagent', text: `Subagent started: ${m.description || m.task_id}`, sub: true });
        } else if (m.subtype === 'task_progress' && m.summary) {
          this.patch({ activity: `Subagent: ${short(m.summary, 120)}` });
        } else if (m.subtype === 'compact_boundary') {
          this.log({ kind: 'system', text: 'Context compacted' });
        }
        break;
      }
      case 'assistant': {
        this.trackCost(m);
        if (!sub) this.manager.refreshSteps(this.id, { soon: true });
        const content = m.message?.content || [];
        for (const b of content) {
          if (b.type === 'text' && b.text && b.text.trim()) {
            this.log({ kind: 'text', text: b.text, sub, agent: m.agent_id, ...this.takeCost() });
          } else if (b.type === 'tool_use') {
            const summary = toolSummary(b.name, b.input);
            this.log({ kind: 'tool', tool: b.name, text: summary, sub, agent: m.agent_id, toolUseId: b.id, ...this.takeCost() });
            if (!sub) {
              const label = toolLabel(b.name, b.input, this.manager.mcp?.prettyTool(b.name));
              // the open tool, so a page loaded mid-call knows it at once (cleared on its result); label + t feed the live tail
              this.patch({ activity: short(label, 160), tool: { name: b.name, id: b.id, text: short(summary || '', 120), label: short(label, 140), t: Date.now() } });
            }
          }
        }
        if (m.error) this.log({ kind: 'error', text: `API error: ${m.error}` });
        break;
      }
      case 'user': {
        const content = m.message?.content;
        if (Array.isArray(content)) {
          for (const b of content) {
            if (b.type === 'tool_result') {
              const text = blockText(b.content);
              this.log({ kind: 'tool_result', text: short(text, 300), error: !!b.is_error, sub, toolUseId: b.tool_use_id, ...this.resultExtra(b, text) });
              // back to thinking: the finished tool's words would read as if it still ran. A console tool keeps its words
              // (report_status sets them, the inbox ones say "Waiting for you").
              const open = !sub && this.store.getSession(this.id)?.tool;
              if (open?.id === b.tool_use_id) this.patch({ tool: null, ...(open.name.startsWith('mcp__console__') ? {} : { activity: 'Thinking' }) });
            }
          }
        }
        break;
      }
      case 'tool_progress': {
        if (!m.parent_tool_use_id) this.patch({ activity: short(`${this.store.getSession(this.id)?.tool?.label || m.tool_name} (${Math.round(m.elapsed_time_seconds)}s)`, 160) });
        break;
      }
      case 'result': {
        const text = m.subtype === 'success' ? m.result : `Ended: ${m.subtype}${m.errors ? ' ' + m.errors.join('; ') : ''}`;
        this.log({ kind: 'result', text: short(text, 2000), cost: m.total_cost_usd, turns: m.num_turns, ok: m.subtype === 'success', ...(this.lastCtx ? { ctx: this.lastCtx } : {}), ...this.takeCost() });
        const s = this.store.getSession(this.id);
        const decision = s?.lastDecision;
        let status = 'idle';
        let activity = 'Turn finished, waiting for you';
        if (m.subtype !== 'success') {
          status = 'error';
          activity = `Ended: ${m.subtype}`;
        } else if (decision === 'approved') {
          status = 'done';
          activity = 'Approved and finished';
        } else if (decision === 'rejected') {
          status = 'rejected';
          activity = 'Rejected and stopped';
        }
        // The bill replaces the cost estimate; tokens keep counting across turns.
        this.liveCost = 0;
        this.patch({ status, activity, liveCost: 0, tool: null, cost: m.total_cost_usd, turns: m.num_turns, lastResult: short(text, 1200), durationMs: m.duration_ms });
        if (status === 'done' || status === 'rejected' || status === 'error') this.release();
        this.manager.refreshSteps(this.id, { delay: 1500 }); // the transcript's last lines may land just after the result
        break;
      }
      default:
        break;
    }
  }
}

// --- Mode Tanya (server/chat.js) ---------------------------------------------------
// A chat runs lean: its own short prompt, no tools, no MCP, no settings. Its answer streams to the page as `delta`
// events ({ sessionId, from, text }: `text` goes at offset `from` of the answer being written; `think: true` for the
// thinking before it), at most every DELTA_EVERY ms; the whole answer still lands in the log as a `text` entry when it is done. The process stays open
// between messages and is released after CHAT_IDLE_MS of quiet (the next message resumes it).
export class ChatRunner extends SessionRunner {
  get chat() {
    return true;
  }

  // The pages a web step found or opened go with its result (webPages, server/chat.js): the sources under the answer.
  resultExtra(b, text) {
    const use = this.uses?.get(b.tool_use_id);
    this.uses?.delete(b.tool_use_id);
    const pages = use && !b.is_error ? webPages(use.name, use.input, text) : [];
    return pages.length ? { pages } : {};
  }

  // The switches ("Baca file", "Internet") are read from the session at every start: a change while the process lives
  // releases it (SessionManager.setChatTools, or send() below), and the next message resumes with the new tools.
  buildOptions({ resume }) {
    const s = this.store.getSession(this.id) || this.session;
    this.tools = chatToolsOf(s);
    const options = {
      ...chatOptions(this.cfg, { tools: this.tools, folder: s.cwd, photos: { dir: path.join(this.manager.refsDir, this.id), sessionId: this.id } }),
      ...claude.options(),
      stderr: (data) => {
        const line = claude.scrub(String(data)).trim();
        if (line) this.lastStderr = line.slice(-500);
      },
    };
    if (resume) options.resume = resume;
    return options;
  }

  onMessage(m) {
    if (m.type === 'stream_event') return void this.onStream(m.event);
    // init comes again with every message: logged once per process
    if (m.type === 'system' && m.subtype === 'init' && this.inited) return void this.patch({ status: 'running', activity: 'Thinking' });
    if (m.type === 'system' && m.subtype === 'init') this.inited = true;
    // logged: this round's words are in the log (super logs the text block). A message with only thinking or a tool call
    // (one comes per block) does not count, so Stop still keeps words written after it.
    if (m.type === 'assistant' && !m.parent_tool_use_id) { this.flushDelta(); if ((m.message?.content || []).some((b) => b.type === 'text' && b.text?.trim())) this.logged = true; }
    if (m.type === 'assistant') for (const b of m.message?.content || []) if (b.type === 'tool_use') (this.uses ||= new Map()).set(b.id, b);
    if (m.type === 'result' && this.cut) {
      // Stopped by the owner (interrupt): the chat waits for the next message, it did not fail. What was written stays.
      this.cut = false;
      this.flushDelta();
      if (!this.logged && this.answer?.trim()) this.log({ kind: 'text', text: this.answer, stopped: true, ...this.takeCost() });
      this.log({ kind: 'status', text: 'Answer stopped' });
      this.liveCost = 0;
      this.patch({ status: 'idle', activity: 'Stopped, waiting for you', liveCost: 0, tool: null, ...(m.total_cost_usd != null ? { cost: m.total_cost_usd } : {}), turns: m.num_turns || 0 });
    } else super.onMessage(m);
    if (m.type === 'result') {
      const task = this.manager.chatTitles?.get(this.id);
      if (task !== undefined) {
        this.manager.chatTitles.delete(this.id);
        generateTitle(task).then((t) => { if (t && this.store.getSession(this.id)) this.store.updateSession(this.id, { title: t }); });
      }
      this.quietSince = Date.now();
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => { if (!LIVE.has(this.store.getSession(this.id)?.status)) this.release(); }, CHAT_IDLE_MS);
      this.idleTimer.unref?.();
    }
  }

  // Sonnet thinks before it answers (adaptive thinking; neither effort nor `thinking: disabled` turns it off: 3 to 19 s
  // on a long ask, measured 20 Dec 2026). The thinking streams too, as `think: true` deltas, so the page can show it.
  onStream(ev) {
    if (!ev) return;
    if (ev.type === 'message_start') {
      this.answer = ''; this.sent = 0;
      this.thought = ''; this.thoughtSent = 0; this.thinking = false;
      this.logged = false;
    } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'text' && this.answer) {
      this.answer += '\n\n';
    } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
      if (!this.answer) this.patch({ activity: 'Answering' });
      this.answer = (this.answer || '') + ev.delta.text;
      this.deltaTimer ||= setTimeout(() => this.flushDelta(), DELTA_EVERY);
    } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'thinking_delta') {
      // the thinking text may come empty (only its signature is kept): the activity still says so
      if (!this.thinking) { this.thinking = true; this.patch({ activity: 'Thinking' }); }
      if (!ev.delta.thinking) return;
      this.thought = (this.thought || '') + ev.delta.thinking;
      this.deltaTimer ||= setTimeout(() => this.flushDelta(), DELTA_EVERY);
    } else if (ev.type === 'message_stop') {
      this.flushDelta();
    }
  }

  flushDelta() {
    clearTimeout(this.deltaTimer);
    this.deltaTimer = null;
    const thought = (this.thought || '').slice(this.thoughtSent || 0);
    if (thought) {
      this.store.emit('delta', { sessionId: this.id, think: true, from: this.thoughtSent || 0, text: thought });
      this.thoughtSent = (this.thoughtSent || 0) + thought.length;
    }
    const text = (this.answer || '').slice(this.sent || 0);
    if (text) {
      this.store.emit('delta', { sessionId: this.id, from: this.sent || 0, text });
      this.sent = (this.sent || 0) + text.length;
    }
  }

  send(message) {
    clearTimeout(this.idleTimer);
    this.quietSince = 0;
    // the switches changed while it answered: this process has the old tools, the message resumes in a new one
    if (this.toolsStale()) { this.release(); return false; }
    return super.send(message);
  }

  toolsStale() {
    const want = chatToolsOf(this.store.getSession(this.id));
    return !!this.tools && CHAT_TOOL_KEYS.some((k) => want[k] !== this.tools[k]);
  }

  async interrupt() {
    if (this.query && LIVE.has(this.store.getSession(this.id)?.status)) this.cut = true;
    return super.interrupt();
  }

  release() {
    clearTimeout(this.idleTimer);
    super.release();
  }

  // The deck is quitting: a chat waiting for the next message stays as it is (the next message resumes it), not "stopped".
  suspend() {
    if (LIVE.has(this.store.getSession(this.id)?.status)) return false;
    this.release();
    return true;
  }

  stop() {
    clearTimeout(this.idleTimer);
    super.stop();
  }
}

// --- the manager ----------------------------------------------------------------

export class SessionManager {
  constructor(store, gemini) {
    this.store = store;
    this.gemini = gemini; // this computer's Gemini connection (server/gemini.js)
    this.runners = new Map(); // session id -> runner
    this.pending = new Map(); // review id -> resolve
    this.locks = new PhaseLocks(store); // phases of plans side by side, never in the same file
    this.refsDir = path.join(store.dir, 'refs'); // <session id>/<tag>-<name>
    this.queue = []; // sessions waiting for a free slot, oldest first: { session, cfg, first, opts, held }
    this.beforeStart = null; // (session) => a promise a new session waits for, or null: what is new on the server (server/sync-auto.js)
    this._pumping = false;
    this.closing = false; // set by shutdown
    store.on('session', () => { this.pump(); this.checkWaitsSoon(); });
    store.on('session-deleted', () => this.checkWaitsSoon());
    store.on('settings', () => this.pump());
    // Gemini sessions in wait_for_sessions have no process: look for deadlines, and for what settled while the deck was off.
    this.checkWaitsSoon();
    setInterval(() => this.checkWaits(), 30000).unref();
  }

  // ---- the limit on sessions working at once
  // A session counts while it is starting or working. One that waits for the reviewer (hand-in,
  // question, permission), is idle, or sits in wait_for_sessions (runner.blocked) does not. A message
  // sent to a session that is still alive is never held back; the limit only gates starting a process.
  maxActive() {
    const v = this.store.settings.maxActiveSessions;
    const n = v === undefined || v === null || v === '' ? DEFAULT_MAX_ACTIVE : Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_MAX_ACTIVE;
  }

  activeCount() {
    let n = 0;
    for (const r of this.runners.values()) {
      if (r.blocked || r.chat) continue; // a chat is short and is never queued (startRunner)
      const st = this.store.getSession(r.id)?.status;
      if (st === 'starting' || st === 'running') n++;
    }
    return n;
  }

  // Start queued sessions while there is room, then tell the rest where they stand.
  pump() {
    // Shutdown stops sessions, which frees slots: no Gemini turn starts into that. What it was owed is saved (session.owed).
    if (this.closing) this.queue = this.queue.filter((e) => !isGemini(e.cfg.model));
    if (this._pumping || !this.queue.length) return;
    this._pumping = true;
    try {
      const max = this.maxActive();
      while (this.queue.length && (!max || this.activeCount() < max)) {
        const i = this.queue.findIndex((x) => !x.held); if (i < 0) break;
        const [e] = this.queue.splice(i, 1);
        const session = this.store.getSession(e.session.id);
        if (!session) continue;
        this.store.updateSession(session.id, { queued: false });
        this.launch(session, e.cfg, e.first, e.opts);
      }
      const max2 = this.maxActive();
      this.queue.filter((e) => !e.held).forEach((e, i) => {
        const activity = `Queued: ${i} ahead, ${max2} session${max2 === 1 ? '' : 's'} work at a time`;
        if (this.store.getSession(e.session.id)?.activity !== activity) this.store.updateSession(e.session.id, { queued: true, status: 'starting', activity });
      });
    } finally {
      this._pumping = false;
    }
  }

  // Checks and saves the references sent with a message and returns the message to run.
  // Tags count per kind across the session, so the brief's @image-1 stays @image-1 in every follow-up.
  withRefs(session, text, rawRefs, checkText = text) {
    const refs = cleanRefs(rawRefs);
    const { tags, counts } = assignTags(refs, session.refCounts);
    if (rawRefs != null) { checkRefTags(checkText, knownTags(counts)); checkSessionCodes(this.store, checkText); } // spawned briefs may use @ freely
    // @s-12 in the text: the message goes out with a card for that session (server/sessionrefs.js).
    // @proto (a handle of the session's project): with that file's card (server/projects.js). Handles never throw.
    const block = sessionBlock(this.store, text, session.id) + projectFileBlock(this.store.getProject(session.projectId), text);
    if (!refs.length) return { message: { text, content: withSessionBlock(text, block), refs: [] }, refCounts: null };
    const metas = saveRefs(path.join(this.refsDir, session.id), refs, tags);
    return { message: { text, content: withSessionBlock(buildContent(text, refs, metas), block), refs: metas }, refCounts: counts };
  }

  // ---- public API used by the HTTP layer

  listRunning() {
    return [...this.runners.keys()];
  }

  // lang and refCounts: only from continueInNew (a session going on from another keeps its language and its @tags).
  async createSession({ nakamaId, roleId, classId, teamId, runId, task, cwd, title, parentId, refs, projectId, model, effort, lang, baseCounts, fromChat, checkText = task }) {
    // A session run by a Team starts with its lead unless a member is named; the member's seat
    // sets the model for this team only.
    const team = teamId ? this.store.getTeam(teamId) : null;
    if (teamId && !team) throw new Error(`Unknown team: ${teamId}`);
    if (team && !nakamaId) nakamaId = team.leadId;
    // A session is always run by an aura. Older callers that pass a role or class id get
    // the first Nakama of that class.
    let nakama = nakamaId && this.store.getNakama(nakamaId);
    if (nakamaId && !nakama) throw new Error(`Unknown aura: ${nakamaId}`);
    if (!nakama) {
      const c = this.store.getClass(classId || roleId);
      if (!c) throw new Error('Pick an aura for this session');
      nakama = this.store.nakama.find((n) => n.classId === c.id);
      if (!nakama) throw new Error(`The ${c.name} class has no aura yet`);
    }
    const cls = this.store.getClass(nakama.classId);
    if (!cls) throw new Error(`${nakama.name} has no class`);
    if (!task || !task.trim()) throw new Error('Task is empty');
    const seat = team ? team.seats.find((x) => x.nakamaId === nakama.id) : null;
    if (team && !seat) throw new Error(`${nakama.name} is not on the ${team.name} team`);
    // model and effort: picked in the brief box, for this session only (in a team run: for the lead).
    if (model && !isGemini(model) && !MODEL_CHOICES.some((m) => m.id === model)) throw new Error(`Unknown model: ${model}`);
    if (effort && !EFFORTS.includes(effort)) throw new Error(`Unknown effort: ${effort}`);
    const seatOverride = model || effort ? { ...seat, ...(model ? { model } : {}), ...(effort ? { effort } : {}) } : seat;
    const config = resolveConfig(cls, nakama, seatOverride);
    if (isGemini(config.model)) this.gemini.assertReady(config.model);
    const id = randomUUID();
    // Checked before the session exists, so a bad reference never leaves an empty session behind.
    const cleaned = cleanRefs(refs);
    if (refs != null) { checkRefTags(checkText, knownTags(assignTags(cleaned, baseCounts || null).counts)); checkSessionCodes(this.store, checkText); }
    const parent = parentId ? this.store.getSession(parentId) : null;
    // Started from a chat's "Jadikan tugas" (Mode Tanya phase 3): the work session names the chat, the chat lists the session.
    // A chat that is gone by now is no reason to refuse the brief: the link is just left out.
    const chat = fromChat ? this.store.getSession(fromChat) : null;
    const fromChatId = chat?.kind === 'chat' ? chat.id : null;
    // Every session belongs to a project: the parent's, the one picked, or the folder's (server/projects.js).
    const project = resolveProject(this.store, { projectId, parent, cwd: cwd || this.store.settings.defaultCwd || process.cwd() });
    if (team) config.team = this.teamSnapshot(team, nakama.id, config.model);
    // The mods that ride along (server/mods.js): installed, on, and tied to this project or to none. Fixed at start.
    const mods = activeMods(nakama, this.store.mods, project);
    if (mods.length) config.mods = mods.map((m) => m.name);
    // The cap is fixed when the run starts; spawned sessions carry the lead's.
    const budget = budgetSnapshot(team, parent && parent.runId && parent.runId === runId ? parent : null);
    // Gemini bills no money, so a money cap would never stop such a run.
    if (budget.budgetUnit === 'usd' && budget.budgetUsd > 0 && (isGemini(config.model) || config.team.members.some((m) => isGemini(m.model)))) {
      throw new Error(`${team.name} has a budget in money, which cannot cap Antigravity. Set the team's budget in tokens, or keep every seat on Claude.`);
    }
    const session = this.store.addSession({
      id,
      teamId: team?.id || null,
      teamName: team?.name || null,
      teamColor: team?.color || null,
      runId: team ? runId || id : null,
      ...budget,
      title: (title && title.trim()) || short(task.trim().split('\n')[0], 80),
      nakamaId: nakama.id,
      nakamaName: nakama.name,
      nakamaColor: nakama.color || null,
      classId: cls.id,
      className: cls.name,
      roleName: nakama.name, // kept for older readers of sessions.json
      model: config.model,
      ...(isGemini(config.model) ? { provider: 'gemini' } : {}),
      config,
      projectId: project.id,
      cwd: cwd || project.cwd || this.store.settings.defaultCwd || process.cwd(),
      task,
      parentId: parentId || null,
      ...(fromChatId ? { fromChat: fromChatId } : {}),
      // The owner's language (server/language.js): a spawned session takes its parent's, not its brief's.
      lang: lang || startLanguage({ task, parent, lastKnown: this.lastOwnerLanguage() }),
      ...(baseCounts ? { refCounts: baseCounts } : {}),
      status: 'starting',
      activity: 'Queued',
      cost: 0,
      turns: 0,
      pendingReviewId: null,
      lastDecision: null,
    });
    const { message, refCounts } = this.withRefs(session, task.trim(), refs == null ? undefined : cleaned, checkText);
    if (refCounts) this.store.updateSession(id, { refCounts });
    // Every session starts with its Project card; an aura with mods for this project also gets their knowledge in
    // front of the task. The log keeps the task as typed; the first message is the only place they are sent
    // (a moved session gets the new card once more, see sendMessage).
    const card = projectCard(project, session);
    const knowledge = modsBlock(mods, this.store.projects);
    const head = [card, knowledge].filter(Boolean).join('\n\n---\n\n');
    if (head) message.content = prependText(message.content, `${head}\n\n---\n\n# Task\n\n`);
    message.content = withLanguage(message.content, session.lang);
    this.store.updateSession(id, { cardProjectId: project.id });
    if (fromChatId) {
      // touch, not update: the chat keeps its place in the list (it did not move, a task was made from it)
      this.store.touchSession(fromChatId, { tasks: [...new Set([...(chat.tasks || []), id])] });
      this.store.appendLog(id, { kind: 'status', text: `Brief from a chat with Luma: S-${chat.code}` });
    }
    const nf = project.files?.length || 0;
    this.store.appendLog(id, { kind: 'status', text: `Project card attached: ${project.name}, ${nf} file${nf === 1 ? '' : 's'}` });
    if (session.lang) this.store.appendLog(id, { kind: 'status', text: `Reply language: ${session.lang === 'id' ? 'Indonesian' : 'English'}${parent ? ', from the session that started it' : ''}` });
    for (const text of modsLog(nakama, this.store.mods, project, this.store.projects)) this.store.appendLog(id, { kind: 'status', text });
    this.startRunner(session, config, message);
    // No title given: the first line of a templated brief reads badly, so write one from the brief
    // and apply it when ready (the fallback above shows until then).
    // (Not for Gemini: the title is written by Claude, and that brief was not given to Claude.)
    if (!(title && title.trim()) && !isGemini(config.model)) {
      generateTitle(task).then((t) => { if (t && this.store.getSession(id)) this.store.updateSession(id, { title: t }); });
    }
    return this.store.getSession(id) || session;
  }

  // A chat of Mode Tanya (server/chat.js): kind 'chat', answered by "Luma", not by an aura. No team, no mods, no inbox.
  // read / web / chrome: the chat's switches "Baca file", "Internet" and "Chrome" (server/chat.js), off unless sent as true.
  async createChat({ task, cwd, projectId, refs, model, read, web, chrome }) {
    if (!task || !task.trim()) throw new Error('Write a question first');
    if (model && !MODEL_CHOICES.some((m) => m.id === model)) throw new Error(`Unknown model: ${model}`);
    const cleaned = cleanRefs(refs);
    if (refs != null) { checkRefTags(task, knownTags(assignTags(cleaned, null).counts)); checkSessionCodes(this.store, task); }
    const project = resolveProject(this.store, { projectId, cwd: cwd || this.store.settings.defaultCwd || process.cwd() });
    const config = chatConfig(model || CHAT_MODEL);
    const id = randomUUID();
    const session = this.store.addSession({
      id,
      kind: 'chat',
      teamId: null, teamName: null, teamColor: null, runId: null, budgetUnit: null, budgetUsd: 0, budgetTokens: 0,
      title: chatTitle(task),
      nakamaId: null, nakamaName: 'Luma', nakamaColor: null, classId: null, className: 'Tanya', roleName: 'Luma',
      model: config.model,
      config,
      chatTools: { read: read === true, web: web === true || chrome === true, chrome: chrome === true },
      projectId: project.id,
      cwd: cwd || project.cwd || this.store.settings.defaultCwd || process.cwd(),
      task,
      parentId: null,
      lang: startLanguage({ task, parent: null, lastKnown: this.lastOwnerLanguage() }),
      status: 'starting',
      activity: 'Starting',
      cost: 0,
      turns: 0,
      pendingReviewId: null,
      lastDecision: null,
    });
    const { message, refCounts } = this.withRefs(session, task.trim(), refs == null ? undefined : cleaned);
    if (refCounts) this.store.updateSession(id, { refCounts });
    const card = chatCard(project);
    if (card) message.content = prependText(message.content, `${card}\n\n---\n\n`);
    message.content = withLanguage(message.content, session.lang, true);
    this.store.updateSession(id, { cardProjectId: project.id });
    this.store.appendLog(id, { kind: 'status', text: `Chat with Luma, project ${project.name}` });
    // The title is written after the first answer (ChatRunner.onMessage): a second claude.exe starting beside the chat's
    // own would slow its first words on this two-core laptop.
    (this.chatTitles ||= new Map()).set(id, task);
    this.startRunner(session, config, message);
    return this.store.getSession(id) || session;
  }

  // A chat's switches changed (phase 5). The process has its tools from its start: one waiting for the next message is
  // released now, so that message resumes with the new tools; one still answering finishes first (ChatRunner.send).
  setChatTools(sessionId, set = {}) {
    const s = this.store.getSession(sessionId);
    if (!s) throw new Error('No such session');
    if (s.kind !== 'chat') throw new Error('Only a chat with Luma has these switches');
    const was = chatToolsOf(s);
    const next = Object.fromEntries(CHAT_TOOL_KEYS.map((k) => [k, typeof set[k] === 'boolean' ? set[k] : was[k]]));
    if (set.web === false) next.chrome = false; // Chrome goes with Internet
    if (next.chrome) next.web = true;
    if (CHAT_TOOL_KEYS.every((k) => next[k] === was[k])) return s;
    // touch, not update: a switch is no reason for the chat to jump to the top of the list
    this.store.touchSession(sessionId, { chatTools: next });
    const runner = this.runners.get(sessionId);
    if (runner?.chat && !LIVE.has(s.status) && runner.toolsStale()) runner.release();
    return this.store.getSession(sessionId);
  }

  // Jadikan tugas (Mode Tanya phase 3): the brief for a work session, written from the chat (server/chat.js). Nothing is
  // started or saved here: the Home composer gets the brief, and the session started from it carries fromChat.
  async chatBrief(sessionId) {
    const s = this.store.getSession(sessionId);
    if (!s) throw new Error('No such session');
    if (s.kind !== 'chat') throw new Error('Only a chat with Luma can be turned into a task');
    if (LIVE.has(s.status)) throw new Error('Luma is still answering. Wait for the answer, or stop it first.');
    const { brief, cost } = await writeChatBrief({ entries: this.store.getLog(sessionId), project: this.store.getProject(s.projectId), lang: s.lang, model: s.model || CHAT_MODEL });
    if (cost) this.store.touchSession(sessionId, { cost: (s.cost || 0) + cost });
    return { brief, projectId: s.projectId, cwd: s.cwd, fromChat: s.id };
  }

  // The settings a session resumes with: the snapshot taken when it started, or, for
  // sessions from before Nakama existed, its old role (now a Class).
  configFor(session) {
    // A snapshot from before 12 Nov 2026 has no MCP list: take the aura's current one, so a design session still resumes with FigCraft.
    if (session.config) {
      if (session.config.mcpServers !== undefined) return session.config;
      const n = session.nakamaId && this.store.getNakama(session.nakamaId);
      const c = n && this.store.getClass(n.classId);
      return { ...session.config, mcpServers: c ? resolveConfig(c, n).mcpServers : [] };
    }
    const cls = this.store.getClass(session.classId || session.roleId);
    return resolveConfig(cls || { name: session.roleName, model: session.model }, null);
  }

  // Starts the session now, or puts it in line when the limit is reached.
  // A chat starts at once, outside the limit: it is one short model call per message. At most MAX_LIVE_CHATS keep a
  // process open; to start another, the one quiet longest is released (its next message resumes it).
  startRunner(session, cfg, first, opts = {}) {
    if (cfg.chat) {
      const open = [...this.runners.values()].filter((r) => r.chat && r.id !== session.id && r.input && !r.input.closed);
      const quiet = open.filter((r) => r.quietSince).sort((a, b) => a.quietSince - b.quietSince);
      for (let n = open.length; n >= MAX_LIVE_CHATS && quiet.length; n--) quiet.shift().release();
      this.launch(session, cfg, first, opts);
      return;
    }
    const e = { session, cfg, first, opts, held: false }, wait = !opts.resume && this.beforeStart?.(session);
    this.queue.push(e);
    if (wait) {
      e.held = true;
      this.store.updateSession(session.id, { queued: true, activity: 'Getting what is new on your server' });
      wait.finally(() => { e.held = false; this.pump(); });
    }
    this.pump();
  }

  launch(session, cfg, first, opts = {}) {
    const runner = cfg.chat ? new ChatRunner(this, session, cfg) : isGemini(cfg.model)
      ? new GeminiRunner(this, session, cfg, { outside: outsideMcp(cfg.mcpServers), toolSummary, toolLabel })
      : new SessionRunner(this, session, cfg);
    this.runners.set(session.id, runner);
    runner.run(first, opts).catch((err) => {
      this.store.appendLog(session.id, { kind: 'error', text: String(err?.stack || err) });
      this.store.updateSession(session.id, { status: 'error', activity: 'Failed to start', error: short(String(err), 300), tool: null });
    });
    return runner;
  }

  runnerEnded(runner) {
    if (this.runners.get(runner.id) === runner) { this.runners.delete(runner.id); this.browser?.release(runner.id); }
    this.pump();
  }

  // Send a follow-up message. Resumes the session if the process ended.
  async sendMessage(sessionId, text, refs) {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error('No such session');
    if (!text) throw new Error('Write a message first');
    if (this.queue.some((e) => e.session.id === sessionId)) throw new Error('This session is waiting for a free slot and has not started yet');
    const runner = this.runners.get(sessionId);
    const live = runner && (runner.queuesReplies ? runner.accepting : runner.input && !runner.input.closed);
    if (!live && !resumeId(session)) throw new Error('Session never started; cannot resume');
    if (!live && session.provider === 'gemini') this.gemini.assertReady(session.model);
    const { message, refCounts } = this.withRefs(session, text, refs);
    if (refCounts) this.store.updateSession(sessionId, { refCounts });
    const chat = session.kind === 'chat';
    message.content = withLanguage(message.content, this.noteLanguage(session, text), chat);
    // What a stopped or failed Gemini run was still owed goes in front of the next message.
    if (!live && session.owed?.length) {
      message.owed = session.owed.map((o) => o.id);
      message.content = prependText(message.content, `${session.owed.map((o) => o.text).join('\n\n')}\n\n---\n\n# Message\n\n`);
    }
    // Moved to another project since its last card: this message carries the new project's card once.
    const project = this.store.getProject(session.projectId);
    if (project && session.cardProjectId !== session.projectId) {
      message.content = prependText(message.content, `${chat ? chatCard(project) : projectCard(project, session)}\n\n---\n\n# Message\n\n`);
      this.store.updateSession(sessionId, { cardProjectId: project.id });
      this.store.appendLog(sessionId, { kind: 'status', text: `Project card attached: ${project.name} (moved here)` });
    }
    if (runner && runner.send(message)) return { resumed: false };
    const cfg = this.configFor(session);
    this.store.updateSession(sessionId, { lastDecision: null });
    this.startRunner(session, cfg, message, { resume: resumeId(session) });
    return { resumed: true };
  }

  async interrupt(sessionId) {
    const runner = this.runners.get(sessionId);
    if (runner) return runner.interrupt();
    // A Gemini session in wait_for_sessions has no process: interrupting ends the wait.
    const session = this.store.getSession(sessionId);
    if (session?.waitFor && !this.queue.some((e) => e.session.id === sessionId)) this.store.updateSession(sessionId, { waitFor: null, status: 'idle', activity: 'Wait interrupted, waiting for you' });
  }

  stop(sessionId) {
    const runner = this.runners.get(sessionId);
    const session = this.store.getSession(sessionId);
    this.queue = this.queue.filter((e) => e.session.id !== sessionId);
    if (runner) runner.stop();
    for (const r of this.store.reviews) {
      if (r.sessionId === sessionId && r.status === 'pending') {
        this.store.updateReview(r.id, { status: 'cancelled', resolvedAt: Date.now() });
        const resolve = this.pending.get(r.id);
        if (resolve) {
          this.pending.delete(r.id);
          resolve({ decision: 'cancelled' });
        }
      }
    }
    if (session) this.store.updateSession(sessionId, { status: 'stopped', activity: 'Stopped by you', pendingReviewId: null, tool: null, ...(session.queued ? { queued: false } : {}), ...(session.provider === 'gemini' ? { waitFor: null, inTurn: false } : {}) });
  }

  // The deck is quitting.
  stopForShutdown(sessionId) {
    if (!this.runners.get(sessionId)?.suspend?.()) this.stop(sessionId);
  }

  deleteSession(sessionId) {
    this.stop(sessionId);
    this.store.deleteSession(sessionId);
    removeRefs(this.refsDir, sessionId);
    removeSessionCopies(this.store.dir, sessionId, this.store.reviews.filter((r) => r.sessionId === sessionId).map((r) => r.id));
  }

  // The human decided on a review item.
  // held: with changes requested, the questions the reviewer leaves open: no answer to them is built.
  async decide(reviewId, { decision, feedback, answers, newSession, held }) {
    const review = this.store.getReview(reviewId);
    if (!review) throw new Error('No such review');
    if (review.status !== 'pending') throw new Error('Already resolved');
    const open = decision === 'changes_requested' && Array.isArray(held) ? (review.questions || []).map((q) => q.id).filter((id) => held.includes(id)) : [];
    if (open.length) answers = Object.fromEntries(Object.entries(answers || {}).filter(([id]) => !open.includes(id)));
    const left = open.length ? { held: open } : {};
    // Changes requested, carried on in a new session of the same aura (a short context instead of the whole log).
    if (newSession && review.type === 'review' && decision === 'changes_requested') {
      return this.continueInNew(review.sessionId, { review, outcome: { decision, feedback: feedback || '', answers: answers || {}, ...left } });
    }
    const valid = {
      review: ['approved', 'changes_requested', 'rejected'],
      question: ['answered'],
      permission: ['allowed', 'denied'],
    }[review.type];
    if (!valid.includes(decision)) throw new Error(`Decision "${decision}" not valid for a ${review.type}`);
    const outcome = { decision, feedback: feedback || '', answers: answers || {}, ...left };
    const asked = this.store.getSession(review.sessionId);
    // A Gemini answer starts a process: say so now if it cannot, while the item is still open in the inbox.
    if (asked?.provider === 'gemini' && !this.pending.has(reviewId) && !this.runners.has(asked.id)) this.gemini.assertReady(asked.model);
    // Feedback is the owner's own words: it may change the language. The live tool reads it back (console-tools.js).
    const lang = asked && review.type !== 'permission' ? this.noteLanguage(asked, outcome.feedback) : null;
    this.store.updateReview(reviewId, { status: 'resolved', outcome, resolvedAt: Date.now() });
    const session = this.store.getSession(review.sessionId);
    const patch = { pendingReviewId: null, status: 'running', activity: 'Reading your decision' };
    if (review.type === 'review') patch.lastDecision = decision;
    if (session) this.store.updateSession(session.id, patch);
    this.store.appendLog(review.sessionId, { kind: 'decision', text: describeOutcome(review, outcome) });

    const resolve = this.pending.get(reviewId);
    if (resolve) {
      this.pending.delete(reviewId);
      resolve(outcome);
      return { delivered: 'tool' };
    }
    // Gemini never holds a tool open: the decision is the session's next message.
    if (session?.provider === 'gemini') {
      return { delivered: this.deliver(session, withLanguage(`Reviewer decision on "${review.title}": ${describeOutcome(review, outcome)}\n\n${nextStep(outcome, review.questions)}`, lang), { reviewId: review.id }) };
    }
    // No live tool call (server restarted). Resume the session with the decision as a message.
    if (session && session.claudeSessionId && !this.runners.has(session.id)) {
      const cfg = this.configFor(session);
      const text = withLanguage(`Reviewer decision on "${review.title}": ${describeOutcome(review, outcome)}\n\n${nextStep(outcome, review.questions)}`, lang);
      this.startRunner(session, cfg, text, { resume: session.claudeSessionId });
      return { delivered: 'resume' };
    }
    return { delivered: 'none' };
  }

  // ---- going on in a new session (16 Dec 2026)
  // Every model step reads the whole conversation again, so a long session costs more per step than a short one doing the
  // same work. Here the work goes on in a new session of the same aura, with the same folder, project, parent, team, model
  // and language, whose brief is a short handover (handoverText). The old session stops; its log stays.
  // Two ways in: a hand-in's "changes requested" with the box ticked (`review` and `outcome` given, the review still
  // pending), or a follow-up written in a finished session (`text` and `refs`).
  async continueInNew(sessionId, { review, outcome, text, refs } = {}) {
    const old = this.store.getSession(sessionId);
    if (!old) throw new Error('No such session');
    if (!review && !text) throw new Error('Write a message first');
    if (!review && !SETTLED.has(old.status)) throw new Error('This session is still working. Send the message into it, or wait until it finishes.');
    if (old.nakamaId && !this.store.getNakama(old.nakamaId)) throw new Error(`${old.nakamaName || 'That aura'} was deleted, so the work cannot go on with them`);
    const last = review || this.store.reviews.find((r) => r.sessionId === old.id && r.type === 'review');
    const cfg = old.config || {};
    const team = old.teamId && this.store.getTeam(old.teamId) ? old.teamId : null;
    // Made first: if it fails, nothing has changed and the hand-in is still open.
    const made = await this.createSession({
      nakamaId: old.nakamaId || undefined, classId: old.classId || old.roleId, teamId: team || undefined, runId: team ? old.runId : undefined,
      task: handoverText(this, old, last, review ? outcome : last?.outcome, text), title: old.title, cwd: old.cwd, parentId: old.parentId || undefined, projectId: old.projectId,
      model: cfg.model && (isGemini(cfg.model) || MODEL_CHOICES.some((m) => m.id === cfg.model)) ? cfg.model : undefined,
      effort: EFFORTS.includes(cfg.effort) ? cfg.effort : undefined,
      lang: old.lang || undefined, baseCounts: old.refCounts || undefined, refs: refs == null ? undefined : refs, checkText: text || '',
    });
    this.store.updateSession(made.id, { continuedFrom: old.id });
    // The hand-in diff of the new session starts from where the old one started, so the reviewer still sees the whole work.
    inheritBefore(this.store.dir, old.id, made.id);
    const parent = old.parentId && this.store.getSession(old.parentId);
    if (parent) this.store.touchSession(parent.id, { childIds: (parent.childIds || []).concat(made.id) });
    this.store.appendLog(made.id, { kind: 'status', text: `Handover from S-${old.code}: the brief, the last hand-in and your decision` });

    if (review) {
      this.store.updateReview(review.id, { status: 'resolved', outcome: { ...outcome, continuedIn: made.id }, resolvedAt: Date.now() });
      this.store.appendLog(old.id, { kind: 'decision', text: `${describeOutcome(review, outcome)} | Continued in a new session: S-${made.code}` });
    } else {
      this.store.appendLog(old.id, { kind: 'status', text: `Follow-up sent to a new session: S-${made.code}` });
    }
    // A tool call still waiting for this decision is dropped, not answered: the old session stops here.
    const resolve = review && this.pending.get(review.id);
    if (resolve) this.pending.delete(review.id);
    if (this.runners.has(old.id) || LIVE.has(old.status)) this.stop(old.id);
    resolve?.({ decision: 'cancelled' });
    const after = this.store.getSession(old.id);
    this.store.updateSession(old.id, {
      continuedIn: made.id, pendingReviewId: null, activity: `Continued in S-${made.code}`,
      ...(review ? { lastDecision: outcome.decision } : {}),
      ...(after && LIVE.has(after.status) ? { status: 'stopped' } : {}),
    });
    return { delivered: 'new-session', sessionId: made.id, code: made.code };
  }

  // ---- the next phases of a plan (20 Dec 2026, server/plans.js)
  // The reviewer clicks "Start phase N" or "Start 2 phases together": for each a new session of the nakama who worked the plan
  // last, in the plan's folder, whose brief points at the plan file and carries the last hand-in. Nothing is stopped.
  // `from`: the session the button sat in, used when the plan names no session that still exists.
  // `phases`: the indexes the button showed; none (an older page) means the first that can start. One that cannot start any more, or
  // that another plan's session is in the way of (server/phase-locks.js), is left out and named in `skipped`.
  // One click at a time: the second of two quick clicks sees the sessions of the first.
  startPhases(req) {
    const run = (this._phaseStart || Promise.resolve()).then(() => this.startPhasesNow(req));
    this._phaseStart = run.catch(() => {});
    return run;
  }

  async startPhasesNow({ dir, file, from, phases }) {
    const f = planFile(dir, file);
    const plan = parsePlan(fs.readFileSync(f, 'utf8'), dir);
    if (!plan.phases.length) throw new Error('This plan has no phases yet');
    if (plan.current < 0) throw new Error('Every phase of this plan is done');
    const live = new Map(); // phase index -> the session working it
    for (const s of this.store.sessions) if (stillOn(s)) plan.phases.forEach((p, i) => { if (!live.has(i) && worksPhase(s, f, p)) live.set(i, s); });
    const can = phasesToStart(plan, new Set(live.keys()));
    const asked = Array.isArray(phases) && phases.length ? [...new Set(phases.map(Number))].filter((i) => plan.phases[i]) : [can[0] ?? plan.current];
    const picks = [], skipped = [];
    for (const i of asked) {
      const why = this.phaseHeld(plan, i, live, picks, can) || this.locks.inTheWay(dir, plan.phases[i].files);
      if (why) skipped.push({ n: plan.phases[i].n, why }); else picks.push(i);
    }
    if (!picks.length) throw new Error(skipped[0]?.why || 'That phase is not in the plan any more');
    const started = [];
    for (const i of picks) {
      try { started.push(await this.startPhase({ f, plan, phase: plan.phases[i], from, beside: [...live.keys(), ...picks.filter((j) => j !== i)].map((j) => plan.phases[j]) })); } catch (e) {
        if (!started.length) throw e;
        skipped.push({ n: plan.phases[i].n, why: e.message });
      }
    }
    return { ...started[0], started, skipped };
  }

  // Why phase `i` cannot start beside what runs (`live`) and what starts with it (`picks`), or ''.
  phaseHeld(plan, i, live, picks, can) {
    const p = plan.phases[i], name = (j) => `phase ${plan.phases[j].n}${live.has(j) ? ` (S-${live.get(j).code})` : ''}`;
    if (live.has(i)) return `Phase ${p.n} is already running in S-${live.get(i).code}`;
    if (p.status === 'done') return `Phase ${p.n} is done`;
    if (!picks.length && !live.size && can.includes(i)) return '';
    const wait = p.needs.find((j) => plan.phases[j].status !== 'done' || live.has(j));
    if (wait !== undefined) return `Phase ${p.n} can start once ${name(wait)} has finished`;
    const meet = [...live.keys(), ...picks].find((j) => !p.apart.includes(j));
    if (meet === undefined) return '';
    return p.files && plan.phases[meet].files ? `Phase ${p.n} and ${name(meet)} change the same files` : `Phase ${p.n} cannot run beside ${name(meet)}: the plan does not say which files they change`;
  }

  async startPhase({ f, plan, phase, from, beside }) {
    const same = (s) => s.plan?.file && path.resolve(s.plan.file).toLowerCase() === f.toLowerCase();
    const byCode = new Map(this.store.sessions.map((s) => [s.code, s]));
    // The plan's sessions, oldest first: named in the file, or started for it by this button.
    const mine = new Set();
    for (const p of plan.phases) for (const c of p.sessions) if (byCode.has(c)) mine.add(byCode.get(c));
    for (const s of this.store.sessions) if (same(s)) mine.add(s);
    const ordered = [...mine].sort((a, b) => (a.code || 0) - (b.code || 0));
    const fromS = from && this.store.getSession(from);
    const prev = [...ordered].reverse().find((s) => s.nakamaId && this.store.getNakama(s.nakamaId)) || (fromS?.nakamaId && this.store.getNakama(fromS.nakamaId) ? fromS : null);
    if (!prev) throw new Error('No session of this plan is left to take the work on. Start a session with a brief that names the plan.');
    const last = [...ordered].reverse().find((s) => this.store.reviews.some((r) => r.sessionId === s.id && r.type === 'review'));
    const review = last && [...this.store.reviews].reverse().find((r) => r.sessionId === last.id && r.type === 'review');
    const cfg = prev.config || {};
    const made = await this.createSession({
      nakamaId: prev.nakamaId, title: short(`${plan.title}: ${phase.name}`, 80), cwd: path.dirname(path.dirname(f)), projectId: prev.projectId,
      task: phaseBrief(f, plan, phase, last, review, beside),
      model: cfg.model && (isGemini(cfg.model) || MODEL_CHOICES.some((m) => m.id === cfg.model)) ? cfg.model : undefined,
      effort: EFFORTS.includes(cfg.effort) ? cfg.effort : undefined,
      lang: prev.lang || undefined,
    });
    this.store.updateSession(made.id, { plan: { file: f, phase: phase.n, name: phase.name, title: plan.title } });
    this.store.appendLog(made.id, { kind: 'status', text: `Plan ${path.basename(f)}, phase ${phase.n}: ${phase.name}` });
    if (fromS) this.store.appendLog(fromS.id, { kind: 'status', text: `Phase ${phase.n} of ${path.basename(f)} started in S-${made.code}` });
    return { sessionId: made.id, code: made.code, n: phase.n };
  }

  // Steps and context size (server/external.js transcriptSteps) for the long-session mark. Read while a turn runs at most
  // every STEPS_EVERY ms (`soon`), at the end of a turn, when the page opens a session, and once for recent sessions at start.
  // Set without touching updatedAt, so an old session read later keeps its place in the list.
  refreshSteps(sessionId, { soon = false, delay = 0 } = {}) {
    const s = this.store.getSession(sessionId);
    if (!s?.claudeSessionId || s.provider === 'gemini') return Promise.resolve(null);
    this.stepsAt ||= new Map();
    if (soon && Date.now() - (this.stepsAt.get(sessionId) || 0) < STEPS_EVERY) return Promise.resolve(null);
    this.stepsAt.set(sessionId, Date.now());
    const read = () => transcriptSteps(s.claudeSessionId).then((r) => {
      const cur = this.store.getSession(sessionId);
      if (r && cur && (cur.steps !== r.steps || cur.ctx !== r.ctx)) this.store.touchSession(sessionId, { steps: r.steps, ctx: r.ctx });
      return r;
    });
    return delay ? new Promise((ok) => setTimeout(() => ok(read()), delay)) : read();
  }

  // ---- used by runners and tools

  // The owner wrote `text` in this session: keep its language when it shows one, and return the session's language.
  noteLanguage(session, text) {
    const said = detectLanguage(text);
    if (said && said !== session.lang) {
      this.store.updateSession(session.id, { lang: said });
      this.store.appendLog(session.id, { kind: 'status', text: `Reply language: ${said === 'id' ? 'Indonesian' : 'English'}` });
    }
    return said || session.lang || null;
  }

  // The language of the owner's latest session, for a new task too short to show one ("lanjut", a screenshot).
  lastOwnerLanguage() {
    let best = null;
    for (const s of this.store.sessions) if (s.lang && !s.parentId && (!best || (s.updatedAt || 0) > (best.updatedAt || 0))) best = s;
    return best?.lang || null;
  }

  // Who gets a spawned task. A named Nakama wins. With only a class, the member whose
  // focus shares the most words with the brief is picked; ties go to whoever is running
  // the fewest sessions, then to the order in the crew list.
  // What a team session knows about its lineup, frozen at start like the rest of the config.
  teamSnapshot(team, selfId, selfModel) {
    const members = team.seats.map((seat) => {
      const n = this.store.getNakama(seat.nakamaId);
      if (!n) return null;
      const c = this.store.getClass(n.classId);
      return { id: n.id, name: n.name, className: c?.name || '', focus: n.focus || '', model: n.id === selfId && selfModel ? selfModel : resolveConfig(c, n, seat).model, isLead: n.id === team.leadId };
    }).filter(Boolean);
    return { id: team.id, name: team.name, motto: team.motto || '', budgetUnit: team.budgetUnit === 'tokens' ? 'tokens' : 'usd', budgetUsd: team.budgetUsd || 0, budgetTokens: team.budgetTokens || 0, isLead: selfId === team.leadId, members };
  }

  // Who may get work in a team run: only the lineup.
  inTeam(team, n) {
    return !team || team.seats.some((x) => x.nakamaId === n.id);
  }

  pickNakama({ nakama, className, text, team }) {
    const store = this.store;
    const lineup = team ? store.nakama.filter((n) => this.inTeam(team, n)) : store.nakama;
    if (nakama) {
      const n = store.getNakama(nakama);
      if (!n) throw new Error(`No aura called "${nakama}". ${team ? 'Team' : 'Crew'}: ${lineup.map((x) => x.name).join(', ')}`);
      if (!this.inTeam(team, n)) throw new Error(`${n.name} is not on the ${team.name} team. Pick from: ${lineup.map((x) => x.name).join(', ')}`);
      return { nakama: n, why: '' };
    }
    if (!className) throw new Error('Name an aura or a class (see list_nakama)');
    const cls = store.getClass(className);
    if (!cls) throw new Error(`No class called "${className}". Classes: ${store.classes.map((c) => c.name).join(', ')}`);
    const members = lineup.filter((n) => n.classId === cls.id);
    if (!members.length) throw new Error(team ? `No ${cls.name} on the ${team.name} team. Pick from: ${lineup.map((x) => x.name).join(', ')}` : `The ${cls.name} class has no aura yet`);
    const STOP = new Set(['and', 'the', 'for', 'with', 'from', 'into', 'that', 'this', 'are', 'its', 'how', 'what', 'all', 'dan', 'yang', 'untuk', 'dengan', 'atau']);
    const words = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9À-ɏ]+/).filter((w) => w.length > 2 && !STOP.has(w)));
    const brief = words(text);
    const scored = members.map((n, i) => {
      const hits = [...words(n.focus)].filter((w) => brief.has(w));
      const running = store.sessions.filter((s) => s.nakamaId === n.id && LIVE.has(s.status)).length;
      return { n, hits, running, i };
    });
    scored.sort((a, b) => b.hits.length - a.hits.length || a.running - b.running || a.i - b.i);
    const best = scored[0];
    const why = members.length === 1 ? `only ${cls.name}` : best.hits.length ? `focus matches: ${best.hits.slice(0, 4).join(', ')}` : `no focus matched; least busy ${cls.name}`;
    return { nakama: best.n, why };
  }

  // ---- Gemini sessions: they wait without a process

  // The next message of the session: after the turn being run, with the start it is queued for, or by resuming it.
  // source: { reviewId } of a decision, or { waitFor } of a wait. Saved as session.owed before anything is started,
  // until agy has taken it (GeminiRunner.delivered), so a failed resume or a restart cannot lose it.
  deliver(session, text, source) {
    const earlier = session.owed || [];
    const item = { id: randomUUID(), text, ...source };
    this.store.updateSession(session.id, { owed: [...earlier, item] });
    const message = { text, content: text, refs: [], owed: [item.id] };
    if (this.runners.get(session.id)?.send(message)) return 'message';
    const queued = this.queue.find((e) => e.session.id === session.id);
    if (queued) {
      (queued.opts.more ||= []).push(message);
      return 'message';
    }
    if (!resumeId(session)) {
      this.reopenUndelivered(session.id);
      this.store.updateSession(session.id, { status: 'error', activity: 'Error', error: 'This Antigravity session never started, so the answer could not be sent' });
      return 'none';
    }
    if (earlier.length) {
      message.content = [...earlier.map((o) => o.text), text].join('\n\n');
      message.owed.push(...earlier.map((o) => o.id));
    }
    this.startRunner(session, this.configFor(session), message, { resume: resumeId(session) });
    return 'resume';
  }

  // Decisions that never reached agy are put back in the inbox, to be answered again. A wait's result stays
  // owed and goes out with the next message (putting the wait back would retry a failing resume for ever).
  reopenUndelivered(sessionId) {
    const session = this.store.getSession(sessionId);
    // (A permission cannot be asked again, its call is gone: that decision stays owed.)
    const back = (session?.owed || []).filter((o) => o.reviewId && this.store.getReview(o.reviewId)?.type !== 'permission');
    if (!back.length) return;
    this.store.updateSession(sessionId, { owed: session.owed.filter((o) => !back.includes(o)), lastDecision: null });
    for (const o of back) {
      const review = this.store.reopenReview(o.reviewId);
      if (!review) continue;
      this.store.updateSession(sessionId, { pendingReviewId: review.id });
      this.store.appendLog(sessionId, { kind: 'status', text: `Back in the inbox, the answer did not reach Antigravity: ${review.title}` });
    }
  }

  checkWaitsSoon() {
    this._waitTimer ||= setTimeout(() => { this._waitTimer = null; this.checkWaits(); }, 500);
  }

  checkWaits() {
    if (this.closing) return;
    for (const s of this.store.sessions) {
      if (!s.waitFor) continue;
      const { ids, deadline } = s.waitFor;
      const rows = ids.map((id) => this.store.getSession(id)).filter(Boolean);
      const settled = rows.every((x) => SETTLED.has(x.status));
      if (!settled && Date.now() <= deadline) continue;
      const gone = ids.filter((id) => !this.store.getSession(id));
      try { this.gemini.assertReady(s.model); } catch { continue; } // disconnected: the result keeps until it connects again
      const head = !settled ? 'Timed out waiting for the sessions. Current state' : rows.length ? 'The sessions you waited for have finished' : 'None of the sessions you waited for exists any more, so none of them finished';
      const deleted = gone.length ? `\nDeleted by the reviewer, with no result: ${gone.join(', ')}. Do not count their work as done.` : '';
      const text = `${head}:\n${waitResult(this.store, ids)}${deleted}\n\nContinue according to the console protocol.`;
      const waitFor = s.waitFor;
      this.store.updateSession(s.id, { waitFor: null });
      this.deliver(s, text, { waitFor });
    }
  }

  // Questions and hand-ins that a newer one replaces.
  cancelOpenReviews(sessionId) {
    for (const r of this.store.reviews) {
      if (r.sessionId === sessionId && r.status === 'pending' && r.type !== 'permission') this.store.updateReview(r.id, { status: 'cancelled', resolvedAt: Date.now() });
    }
  }

  cancelPermissions(sessionId) {
    for (const r of this.store.reviews) {
      if (r.sessionId !== sessionId || r.status !== 'pending' || r.type !== 'permission') continue;
      this.store.updateReview(r.id, { status: 'cancelled', resolvedAt: Date.now() });
      this.pending.get(r.id)?.({ decision: 'cancelled' });
      this.pending.delete(r.id);
      this.store.updateSession(sessionId, { pendingReviewId: null });
    }
  }

  // Puts an item in the inbox and the session in waiting. waitForReview also waits for the decision.
  openReview(runner, review) {
    const stored = this.store.addReview({ ...review, sessionId: runner.id, sessionTitle: runner.session.title, roleName: runner.cfg.name, nakamaId: runner.cfg.nakamaId, nakamaName: runner.cfg.nakamaId ? runner.cfg.name : null, nakamaColor: runner.cfg.color, className: runner.cfg.className });
    const statusByType = { review: 'waiting_review', question: 'waiting_answer', permission: 'waiting_permission' };
    runner.patch({ status: statusByType[review.type], activity: `Waiting for you: ${short(review.title, 100)}`, pendingReviewId: stored.id });
    runner.log({ kind: 'review', text: `${review.type === 'review' ? 'Handed in' : review.type === 'question' ? 'Asked' : 'Permission requested'}: ${review.title}`, reviewId: stored.id });
    return stored;
  }

  async waitForReview(runner, review) {
    const stored = this.openReview(runner, review);
    return new Promise((resolve) => this.pending.set(stored.id, resolve));
  }

  async permissionRequest(runner, toolName, input, opts) {
    // Nothing asks by default. What asks is chosen in Settings > Permissions (settings.askBefore, see
    // askReason) plus MCP servers set to "Ask first" (McpRegistry.askReason).
    // settings.autoAllowFiles = false is a hidden switch that asks for everything.
    const isMcp = toolName.startsWith('mcp__');
    const why = isMcp ? (this.mcp ? this.mcp.askReason(toolName, this.store.settings) : '') : askReason(toolName, input, this.store.settings);
    if (this.store.settings.autoAllowFiles !== false && !why) {
      return { behavior: 'allow', updatedInput: input };
    }
    const named = (isMcp && this.mcp?.prettyTool(toolName)) || toolName;
    const outcome = await this.waitForReview(runner, {
      type: 'permission',
      title: `${named}: ${toolSummary(toolName, input)}`,
      summary: `The session wants to run ${named}${why && this.store.settings.autoAllowFiles !== false ? ` (asked because it ${why})` : ''}.${opts?.decisionReason ? ' ' + opts.decisionReason : ''}`,
      tool: toolName,
      input,
      agentId: opts?.agentID || null,
    });
    if (outcome.decision === 'allowed') return { behavior: 'allow', updatedInput: input };
    return { behavior: 'deny', message: outcome.feedback || (outcome.decision === 'cancelled' ? 'Session stopped' : 'Denied by the reviewer') };
  }

}

function resumeId(session) {
  return session.provider === 'gemini' ? session.geminiSessionId : session.claudeSessionId;
}

// The cap is fixed when a run starts; spawned sessions carry the lead's.
function budgetSnapshot(team, parent) {
  if (!team) return { budgetUnit: null, budgetUsd: 0, budgetTokens: 0 };
  const src = parent || team;
  return { budgetUnit: src.budgetUnit === 'tokens' ? 'tokens' : 'usd', budgetUsd: Number(src.budgetUsd) || 0, budgetTokens: Number(src.budgetTokens) || 0 };
}

// The owner's language, said at the end of a message so it is the last thing the model reads.
function withLanguage(content, lang, chat = false) {
  const note = chat ? chatLanguageNote(lang) : languageNote(lang);
  return note ? appendText(content, `\n\n---\n\n${note}`) : content;
}

function describeOutcome(review, outcome) {
  const parts = [outcome.decision.replace('_', ' ')];
  const qs = review.questions || [];
  for (const q of qs) {
    const a = outcome.answers?.[q.id];
    if (a === undefined || a === '' || (Array.isArray(a) && !a.length)) continue;
    const ids = Array.isArray(a) ? a : [a];
    const labels = q.kind === 'open' ? [String(a)] : ids.map((id) => q.options?.find((o) => o.id === id)?.label || id);
    parts.push(`${q.text} → ${labels.join(', ')}`);
  }
  for (const q of qs) if (outcome.held?.includes(q.id)) parts.push(`${q.text} → not decided yet, do not build it`);
  if (outcome.feedback) parts.push(`Feedback: ${outcome.feedback}`);
  return parts.join(' | ');
}

// The brief of a plan's next phase (startPhase): where the plan is, which phase, and the last hand-in before it. Short on
// purpose: the plan file holds the goal and what is done. In English, like every brief.
// `beside`: the phases at work at the same time.
function phaseBrief(file, plan, phase, last, review, beside = []) {
  const size = { small: ' (small)', medium: ' (medium)', big: ' (big: split it into smaller phases in the plan first)' }[phase.size] || '';
  const out = [
    '# Plan phase',
    '',
    `Work phase ${phase.n} "${phase.name}"${size} of the plan "${plan.title}": ${file}`,
    '',
    `Read the plan first: the goal, what earlier phases ticked and your checklist (${phase.total} item${phase.total === 1 ? '' : 's'}, ${phase.done} done) are in it. Earlier phases were done in other sessions; their logs stay in Luma and you do not need them. Read a file before you change it.`,
    '',
    `Add your session code to the "Session:" (or "Sesi:") line under the phase heading, tick each item as soon as it is done, and hand in when the phase is done. Do not start the next phase.`,
  ];
  if (beside.length) {
    out.push('', '## At work at the same time', '', ...beside.map((p) => `- Phase ${p.n} "${p.name}": ${p.files?.length ? p.files.map((x) => `\`${x || '.'}\``).join(', ') : 'changes no files'}`), '',
      'Those files are not yours: the rules for phases side by side are in your plan rules.');
  }
  const open = plan.phases.filter((p) => p !== phase && p.status !== 'done' && !beside.includes(p));
  const bare = open.filter((p) => !p.after || !p.files);
  if (open.length > 1 && bare.length) {
    out.push('', `Phase${bare.length === 1 ? '' : 's'} ${bare.map((p) => p.n).join(', ')} of this plan do not say yet what they wait for or which files they change, so they can only run one after another. Before you hand in, add the "After:" and "Files:" lines under each of them (format in your plan rules), from what you saw in the code.`);
  }
  if (review) {
    out.push('', `## Last hand-in of this plan: S-${last.code} "${review.title}"`, '', String(review.summary || '').trim());
    if (review.changes?.length) out.push('', 'Changes:', ...review.changes.slice(0, 30).map((c) => `- ${c.action} ${c.path}${c.note ? `: ${c.note}` : ''}`));
    if (review.outcome) out.push('', `Reviewer's decision: ${describeOutcome(review, review.outcome)}`);
  }
  return out.join('\n');
}

// The brief of a session that goes on from `old` (continueInNew): the original brief, the references it can still open,
// the last hand-in, the reviewer's decision and, for a follow-up, the new message. Short on purpose: the old log is not
// carried over. In English, like every brief; the owner's language rides along as the session's lang.
function handoverText(manager, old, review, outcome, text) {
  const store = manager.store;
  // The first session of a chain holds the brief as the owner wrote it; a handover would nest inside the next one.
  const chain = [old];
  for (let s = old; s.continuedFrom && chain.length < 50;) { s = store.getSession(s.continuedFrom); if (!s) break; chain.unshift(s); }
  const brief = String(chain[0].task || old.task || '').trim();
  const out = [
    `# Handover`,
    '',
    `This continues the work of session S-${old.code} "${old.title}", which stopped so the work goes on with a short context. Its log stays in Luma; you do not need it. What you need is below. The files on disk are as that session left them: read a file before you change it again.`,
    '', '## Original brief', '', brief || '(none kept)',
  ];
  // Saved references (images, files, notes) by path; links, paths and folders as the messages gave them.
  const refs = new Map();
  for (const s of chain) {
    const dir = path.join(manager.refsDir, s.id);
    try { for (const f of fs.readdirSync(dir)) { const m = f.match(/^((?:image|file|note)-\d+)/); if (m && !refs.has(m[1])) refs.set(m[1], `saved at ${path.join(dir, f)}`); } } catch {}
    for (const e of store.getLog(s.id)) {
      for (const r of e.kind === 'user' ? e.refs || [] : []) {
        if (refs.has(r.tag)) continue;
        if (r.kind === 'link') refs.set(r.tag, r.url);
        else if (r.kind === 'path' || r.kind === 'folder') refs.set(r.tag, `${r.target} (a ${r.kind === 'folder' ? 'folder' : 'path'} on this computer)`);
      }
    }
  }
  if (refs.size) out.push('', '## References from the earlier messages', '', 'Open what you need with Read.', ...[...refs].map(([tag, where]) => `- @${tag}  ${where}`));
  if (review) {
    out.push('', `## Last hand-in: "${review.title}"`, '', String(review.summary || '').trim());
    if (review.changes?.length) out.push('', 'Changes:', ...review.changes.map((c) => `- ${c.action} ${c.path}${c.note ? `: ${c.note}` : ''}`));
    if (review.verification) out.push('', `Verification: ${String(review.verification).trim()}`);
    if (outcome) out.push('', "## The reviewer's decision", '', ...describeOutcome(review, outcome).split(' | ').map((p, i) => (i ? `- ${p}` : `Decision: ${p}`)));
  } else if (old.lastResult) {
    out.push('', "## That session's last answer", '', String(old.lastResult).trim());
  }
  if (text) {
    out.push('', '## New message from the reviewer', '', text, '', '## Now', '', 'Do what the new message asks, keeping to the brief. Hand in with submit_for_review when done.');
  } else {
    out.push('', '## Now', '', 'Apply the feedback and answers above, then hand in again with submit_for_review. List every file this work changed, the earlier session\'s too: the reviewer\'s diff covers both sessions.');
  }
  return out.join('\n');
}
