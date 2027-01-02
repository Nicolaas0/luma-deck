// Runs a session on Gemini through `agy acp`.
//
// agy cuts any MCP call after 3 minutes and no keep-alive moves that (measured on 1.5.14, 22 Nov 2026), so
// unlike a Claude session a Gemini session never sits inside a tool while a human thinks:
//   - ask_reviewer, submit_for_review and wait_for_sessions return at once ("End your turn now");
//   - the turn ends, agy exits and the session waits with no process, for as long as it takes;
//   - the answer arrives as a new prompt after session/resume (SessionManager.deliver).
// The sentence is only an instruction, so it is also enforced: once a turn has queued something, a further
// tool call is refused and the turn cancelled.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullPrompt } from './classes.js';
import { snapshotBefore } from './handin.js';
import { AcpClient } from './gemini-acp.js';
import { openConsoleBridge } from './gemini-bridge.js';
import { modelConfig } from './gemini.js';
import { consoleServerFor } from './console-tools.js';
import { short } from './common.js';

// Word for word what passed the spike. A shorter "Queued in the review inbox." let the agent invent the answer.
export const QUEUED = 'Queued in the review inbox; the answer will arrive as your next message. End your turn now.';
export const QUEUED_WAIT = 'Waiting for those sessions; their results will arrive as your next message. End your turn now.';
const ALREADY = 'Not done: you already queued something in this turn. End your turn now; the answer will arrive as your next message.';

const WAITING = { review: 'waiting_review', question: 'waiting_answer' };
const NATIVE = {
  run_command: 'Bash', write_file: 'Write', write_to_file: 'Write', edit_file: 'Edit', replace_file_content: 'Edit', multi_replace_file_content: 'Edit',
  read_file: 'Read', view_file: 'Read', list_dir: 'LS', grep_search: 'Grep', find_by_name: 'Glob', search_web: 'WebSearch', read_url_content: 'WebFetch',
};
const BY_KIND = { execute: 'Bash', edit: 'Edit', move: 'Edit', read: 'Read', search: 'Grep', fetch: 'WebFetch' };
const EDITS = new Set(['Write', 'Edit']);
// All that plan mode lets through besides the console and MCP tools (which keep their own ask rules).
const READ_ONLY = new Set(['Read', 'LS', 'Grep', 'Glob', 'WebSearch', 'WebFetch']);

// agy's tool call in the names and input shapes the deck already knows (ask rules, transcript, office).
export function deckTool(call, servers) {
  const input = call.rawInput || call.args || {};
  const raw = String(call.name || '');
  const server = raw.startsWith('mcp_') ? [...servers].sort((a, b) => b.length - a.length).find((s) => raw.startsWith(`mcp_${s}_`)) : null;
  if (server) {
    const args = { ...input };
    delete args.toolSummary; // agy's own caption
    return { name: `mcp__${server}__${raw.slice(server.length + 5)}`, input: args, files: [] };
  }
  const files = [input.Path, input.TargetFile, input.AbsolutePath, ...(call.locations || []).map((l) => l.path)].filter((p) => typeof p === 'string' && p).map(plainPath);
  // as the shell command it amounts to, so "ask before deleting files" covers it
  if (call.kind === 'delete' && !NATIVE[raw]) return { name: 'Bash', input: { command: `rm ${files.join(' ') || call.title || ''}` }, files };
  const name = NATIVE[raw] || BY_KIND[call.kind] || raw || 'Tool';
  if (name === 'Bash') return { name, input: { command: String(input.CommandLine || input.command || call.title || ''), description: input.toolSummary }, files: [] };
  if (name === 'Read' || EDITS.has(name)) return { name, input: { ...input, file_path: files[0] || call.title }, files };
  if (name === 'Grep' || name === 'Glob') return { name, input: { pattern: input.Query || input.Pattern || call.title || '', path: input.SearchPath || input.SearchDirectory || files[0] }, files };
  if (name === 'WebSearch') return { name, input: { query: input.query || input.Query || call.title }, files: [] };
  if (name === 'WebFetch') return { name, input: { url: input.Url || input.url || call.title }, files: [] };
  return { name, input, files };
}

function plainPath(p) {
  if (/^file:/i.test(p)) { try { return fileURLToPath(p); } catch {} }
  return process.platform === 'win32' ? p.replace(/^\/([A-Za-z]:)/, '$1') : p;
}

function promptBlocks(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return content.map((b) => (b.type === 'image' ? { type: 'image', mimeType: b.source.media_type, data: b.source.data } : { type: 'text', text: b.text }));
}

export class GeminiRunner {
  constructor(manager, session, cfg, { outside, toolSummary, toolLabel }) {
    this.manager = manager;
    this.store = manager.store;
    this.session = session;
    this.cfg = cfg;
    this.outside = outside;
    this.toolSummary = toolSummary;
    this.toolLabel = toolLabel || ((name) => name); // the tool in plain words (server/runner.js)
    this.queuesReplies = true; // read by server/console-tools.js
    this.inbox = [];
    this.accepting = true;
    this.stopped = false;
    this.client = null;
    this.calls = new Map(); // tool calls of the turn being run
    this.parked = false;
    this.modelCalls = 0;
    this.text = '';
    this.lastText = '';
    this.problem = '';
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

  current() {
    return this.store.getSession(this.id);
  }

  // ---- what the manager calls

  // A message for a session with a process: the next prompt, once the turn being run has ended.
  send(message) {
    if (!this.accepting) return false;
    const msg = typeof message === 'string' ? { text: message, content: message, refs: [] } : message;
    this.logUser(msg);
    this.inbox.push({ content: msg.content, owed: msg.owed || [] });
    return true;
  }

  async interrupt() {
    this.interrupted = true;
    this.inbox.length = 0;
    this.manager.cancelPermissions(this.id);
    this.cancelTurn();
  }

  stop() {
    this.stopped = true;
    this.accepting = false;
    this.client?.kill();
  }

  // The deck is quitting. A turn that had already queued only had to end, so the session rests as waiting
  // instead of being stopped. False = it was mid-work: stop it like any other.
  suspend() {
    if (!this.parked) return false;
    this.suspended = true;
    this.stopped = true;
    this.accepting = false;
    const owed = this.current()?.owed || [];
    const wait = owed.find((o) => o.waitFor);
    if (wait) this.patch({ waitFor: wait.waitFor, owed: owed.filter((o) => o !== wait) });
    this.finish();
    this.client?.kill();
    return true;
  }

  // ---- what the console tools call

  // Returns the text the tool answers with. The review stays in the inbox after the process is gone.
  queueReview(review) {
    if (this.parked) return ALREADY;
    this.park();
    // A newer ask or hand-in (after the owner wrote to a waiting session) replaces the open one.
    this.manager.cancelOpenReviews(this.id);
    this.manager.openReview(this, review);
    return QUEUED;
  }

  queueWait(ids, minutes) {
    if (this.parked) return ALREADY;
    this.park();
    this.patch({ waitFor: { ids, deadline: Date.now() + (minutes || 240) * 60000 }, activity: `Waiting for ${ids.length} session(s)` });
    this.blocked = true; // gives its slot back, like a Claude session inside wait_for_sessions
    this.manager.pump();
    return QUEUED_WAIT;
  }

  park() {
    this.parked = true;
    this.allowedCalls = new Set(this.calls.keys()); // what was already under way
  }

  // ---- the run

  logUser(msg) {
    this.log(msg.refs?.length ? { kind: 'user', text: msg.text, refs: msg.refs.map(({ path: _p, ...rest }) => rest) } : { kind: 'user', text: msg.text });
  }

  async run(first, { resume, more = [] } = {}) {
    this.send(first);
    for (const m of more) this.send(m);
    this.patch({ status: 'starting', inTurn: true, activity: resume ? 'Resuming Antigravity' : 'Starting Antigravity', error: null, tool: null, liveCost: 0 });
    let sessionId = resume;
    let bridge = null;
    try {
      this.manager.gemini.assertReady(this.cfg.model);
      bridge = await openConsoleBridge(() => consoleServerFor(this.manager, this).instance);
      const mcpServers = [bridge.mcpServer, ...this.outsideServers()];
      this.servers = mcpServers.map((s) => s.name);
      // A message that comes in while agy closes opens it again.
      while (this.inbox.length && !this.stopped && !this.problem) {
        sessionId = await this.open(sessionId, mcpServers);
        while (this.inbox.length && !this.stopped && !this.problem) await this.turn(sessionId, this.inbox.shift());
        await this.client.close();
        this.client = null;
      }
    } catch (err) {
      if (!this.stopped) this.problem = String(err.message || err);
    }
    this.accepting = false;
    this.finish();
    this.client?.kill();
    bridge?.close();
    this.manager.runnerEnded(this);
  }

  async open(sessionId, mcpServers) {
    const cwd = path.resolve(this.session.cwd);
    this.client = new AcpClient({ cwd, onUpdate: (u) => this.onUpdate(u), onPermission: (p) => this.onPermission(p) });
    await this.client.initialize();
    let id = sessionId;
    // resume, not load: load replays every old tool call as if it ran again
    if (id) await this.client.request('session/resume', { sessionId: id, cwd, mcpServers }, 90000);
    else {
      id = (await this.client.request('session/new', { cwd, mcpServers }, 90000)).sessionId;
      // The rules go with the first prompt: agy takes no system prompt that is documented to survive a resume.
      this.rules = fullPrompt(this.cfg, this.session);
    }
    this.sessionId = id;
    // agy goes back to its default model on every open, so both are set every time.
    const { model, thought } = modelConfig(this.cfg.model, this.cfg.effort);
    await this.client.request('session/set_config_option', { sessionId: id, configId: 'model', value: model });
    if (thought) await this.client.request('session/set_config_option', { sessionId: id, configId: 'thought_level', value: thought });
    this.patch({ geminiSessionId: id, modelResolved: this.cfg.model });
    this.log({ kind: 'system', text: `Gemini session ${id} on ${this.cfg.model}, ${mcpServers.length} MCP server(s), permission mode ${this.cfg.permissionMode}` });
    return id;
  }

  outsideServers() {
    const out = [];
    const left = [...this.outside.missing];
    if (this.outside.chrome) left.push('claude-in-chrome (Claude sessions only)');
    for (const [name, s] of Object.entries(this.outside.servers)) {
      if (!s.command) left.push(`${name} (Antigravity takes only local servers)`);
      else out.push({ name, command: s.command, args: s.args || [], env: Object.entries(s.env || {}).map(([k, v]) => ({ name: k, value: String(v) })) });
    }
    if (left.length) this.log({ kind: 'status', text: `MCP servers left out: ${left.join(', ')}` });
    return out;
  }

  async turn(sessionId, { content, owed }) {
    this.owed = owed;
    this.calls.clear();
    this.allowedCalls = null;
    this.parked = false;
    this.blocked = false;
    this.cancelSent = false;
    this.interrupted = false;
    this.text = '';
    this.lastText = '';
    this.turnTokens = 0;
    this.tokenBase = Number(this.current()?.tokens) || 0;
    const blocks = promptBlocks(content);
    if (this.rules) {
      blocks.unshift({ type: 'text', text: `${this.rules}\n\n---\n\n` });
      this.rules = '';
    }
    this.patch({ status: 'running', activity: 'Thinking' });
    this.inPrompt = true;
    let result;
    try {
      result = await this.client.request('session/prompt', { sessionId, prompt: blocks }, 0);
      if (result.stopReason === 'end_turn' || this.parked) this.delivered();
    } finally {
      this.inPrompt = false;
      this.flushText();
    }
    if (result.usage?.totalTokens) this.patch({ tokens: this.tokenBase + result.usage.totalTokens }); // the real count replaces the estimate
    const reason = result.stopReason;
    const ok = !this.problem && (reason === 'end_turn' || (reason === 'cancelled' && (this.parked || this.interrupted)));
    if (!ok && !this.problem && !this.stopped) this.problem = `Antigravity ended the turn: ${reason}`;
    const text = this.problem || this.lastText || (this.interrupted ? 'Interrupted' : 'Turn ended');
    this.log({ kind: 'result', text: short(text, 2000), turns: this.modelCalls, ok });
    this.patch({ turns: (Number(this.current()?.turns) || 0) + this.modelCalls, lastResult: short(text, 1200), tool: null });
    this.countedCalls = (this.countedCalls || 0) + this.modelCalls;
    this.modelCalls = 0;
    this.manager.gemini.usageSoon?.(); // the turn used quota: read the limits again
  }

  // agy has what this turn was sent: it answered, or began to.
  delivered() {
    if (!this.owed?.length) return;
    const ids = this.owed;
    this.owed = [];
    this.patch({ owed: (this.current()?.owed || []).filter((o) => !ids.includes(o.id)) });
  }

  cancelTurn() {
    if (!this.inPrompt || this.cancelSent) return;
    this.cancelSent = true;
    this.client?.notify('session/cancel', { sessionId: this.sessionId });
  }

  // Where the session rests once its process is gone.
  finish() {
    // A session stopped and started again already has another runner: the status is that one's.
    if (!this.current() || this.manager.runners.get(this.id) !== this) return;
    // A decision agy never got goes back to the inbox. Not on Stop: then it is sent with the next message.
    if (!this.stopped || this.suspended) this.manager.reopenUndelivered(this.id);
    const s = this.current();
    const patch = { inTurn: false, tool: null };
    // Looked up by session: a permission asked meanwhile takes over pendingReviewId and then clears it.
    const open = this.store.reviews.find((r) => r.sessionId === this.id && r.status === 'pending' && WAITING[r.type]);
    const waiting = open && WAITING[open.type];
    if (open) patch.pendingReviewId = open.id;
    if (this.stopped && !this.suspended) Object.assign(patch, { status: 'stopped', activity: 'Stopped', waitFor: null });
    else if (this.problem) {
      this.log({ kind: 'error', text: this.problem });
      Object.assign(patch, { status: 'error', activity: 'Error', error: short(this.problem, 400), waitFor: null });
    } else if (waiting) Object.assign(patch, { status: waiting, activity: `Waiting for you: ${short(open.title, 100)}` });
    else if (s.waitFor && !this.interrupted) Object.assign(patch, { status: 'running', activity: `Waiting for ${s.waitFor.ids.length} session(s)` });
    else if (s.lastDecision === 'approved') Object.assign(patch, { status: 'done', activity: 'Approved and finished', waitFor: null });
    else if (s.lastDecision === 'rejected') Object.assign(patch, { status: 'rejected', activity: 'Rejected and stopped', waitFor: null });
    else Object.assign(patch, { status: 'idle', activity: 'Turn finished, waiting for you', waitFor: null });
    this.patch(patch);
  }

  // ---- what agy reports

  flushText() {
    const text = this.text.trim();
    this.text = '';
    if (!text) return;
    this.lastText = text;
    this.log({ kind: 'text', text });
  }

  onUpdate(u) {
    if (!this.inPrompt) return; // opening a session, or a timer of agy's firing after the turn
    if (u.toolCallId || u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk') this.delivered(); // only the agent's own doing counts
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') this.text += u.content.text;
    else if (u.sessionUpdate === 'usage_update') this.countModelCall(u.used);
    else if (u.toolCallId) this.onTool(u);
  }

  // One usage_update follows each model call; its context size is what that call read.
  countModelCall(used) {
    this.turnTokens += Number(used) || 0;
    this.patch({ tokens: this.tokenBase + this.turnTokens });
    this.modelCalls++;
    const max = Number(this.cfg.maxTurns) || 150;
    if ((this.countedCalls || 0) + this.modelCalls > max && !this.problem) {
      this.problem = `Ended: reached the limit of ${max} turns`;
      this.cancelTurn();
    }
  }

  onTool(u) {
    const id = u.toolCallId;
    const seen = this.calls.get(id);
    const call = { ...seen, ...u };
    this.calls.set(id, call);
    const tool = deckTool(call, this.servers);
    if ((EDITS.has(tool.name) || call.kind === 'delete') && !seen?.done) this.snapshot(tool.files);
    if (!seen) {
      this.flushText();
      const summary = this.toolSummary(tool.name, tool.input);
      this.log({ kind: 'tool', tool: tool.name, text: summary, toolUseId: id });
      const label = this.toolLabel(tool.name, tool.input, this.manager.mcp?.prettyTool(tool.name));
      this.patch({ activity: short(label, 160), tool: { name: tool.name, id, text: short(summary || '', 120), label: short(label, 140), t: Date.now() } });
      if (this.parked && !this.allowedCalls.has(id) && tool.name !== 'mcp__console__report_status') {
        this.log({ kind: 'status', text: `Turn ended by the deck: ${tool.name} was called after the session had queued and should wait` });
        this.cancelTurn();
      }
    }
    if ((u.status === 'completed' || u.status === 'failed') && !seen?.done) {
      call.done = true;
      const out = (u.content || []).map((c) => c.content?.text || '').join('\n') || u.rawOutput?.output || u.status;
      this.log({ kind: 'tool_result', text: short(out, 300), error: u.status === 'failed', toolUseId: id });
      // back to thinking, unless a console tool set its own words (server/runner.js does the same)
      const open = this.current()?.tool;
      if (open?.id === id) this.patch({ tool: null, ...(open.name.startsWith('mcp__console__') ? {} : { activity: 'Thinking' }) });
    }
  }

  snapshot(files) {
    for (const file of files) {
      try { snapshotBefore(this.store.dir, this.id, file, this.session.cwd); } catch (e) { this.log({ kind: 'status', text: `No before-copy of ${file}: ${e.message}` }); }
    }
  }

  async onPermission({ toolCall = {}, options = [] }) {
    const pick = (kind) => {
      const o = options.find((x) => x.kind === kind);
      return o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' };
    };
    const tool = deckTool({ ...this.calls.get(toolCall.toolCallId), ...toolCall }, this.servers);
    if (this.stopped || this.interrupted) return { outcome: 'cancelled' };
    if (tool.name === 'mcp__console__report_status') return pick('allow_once');
    if (this.parked) {
      this.cancelTurn();
      return pick('reject_once');
    }
    let refused = '';
    const mode = this.cfg.permissionMode;
    if (mode === 'plan' && !READ_ONLY.has(tool.name) && !tool.name.startsWith('mcp__')) refused = 'this session is in plan mode: it may read and search, but not change files or run commands';
    else if (!tool.name.startsWith('mcp__console__') && mode !== 'bypassPermissions') {
      const answer = await this.manager.permissionRequest(this, tool.name, tool.input, {});
      if (this.stopped || this.interrupted) return { outcome: 'cancelled' };
      if (answer.behavior !== 'allow') refused = answer.message;
    }
    // Two phases of a plan at work at once do not change the same file (server/phase-locks.js).
    if (!refused && (EDITS.has(tool.name) || toolCall.kind === 'delete')) for (const f of tool.files || []) refused ||= this.manager.locks.take(this.session, f, this.session.cwd);
    if (!refused) {
      if (EDITS.has(tool.name)) this.snapshot(tool.files);
      return pick('allow_once');
    }
    // After a refusal agy ends the turn without a word, so the reason goes in as the next prompt.
    this.log({ kind: 'status', text: `Not allowed: ${tool.name}, ${refused}` });
    this.inbox.push({ owed: [], content: `The deck did not allow ${tool.name} (${short(this.toolSummary(tool.name, tool.input), 160)}): ${refused}. Do not try the same call again. Continue another way, or ask the reviewer.` });
    return pick('reject_once');
  }
}
