// The console MCP server a session talks to: report_status, ask_reviewer, submit_for_review,
// list_nakama, spawn_session, list_sessions, wait_for_sessions and save_knowledge. One server per runner.
import { tool, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig, fmtTokens, NAKAMA_COLORS } from './classes.js';
import { freezeHandin } from './handin.js';
import { LIVE, SETTLED, short } from './common.js';
import { INLINE_ITEM } from './projectmaster.js';
import { activeMods, addModItems, createMod, getMod, modsBlock, NAME_MAX } from './mods.js';
import { wrongLanguage, rewriteAsk, languageNote } from './language.js';

// Sent back twice at most in a row, then let through, so an aura that cannot switch never loops.
const LANGUAGE_RETRIES = 2;

// --- zod shapes for the console tools ----------------------------------------

const optionSchema = z.object({
  id: z.string().describe('short id, e.g. "a"'),
  label: z.string().describe('short label shown on the radio/checkbox'),
  detail: z.string().optional().describe('one line on what this option means or costs'),
});

const questionSchema = z.object({
  id: z.string().describe('short id, e.g. "q1"'),
  text: z.string().describe('the question'),
  kind: z.enum(['single', 'multi', 'open']).describe('single = radio buttons, multi = checkboxes, open = free text'),
  options: z.array(optionSchema).optional().describe('2 to 5 options for single/multi'),
  recommended: z.array(z.string()).optional().describe('option ids you recommend. Required unless the question is genuinely open-ended'),
  rationale: z.string().optional().describe('why you recommend that, or why there is no recommendation'),
});

const changeSchema = z.object({
  path: z.string(),
  action: z.enum(['added', 'modified', 'deleted', 'renamed']),
  note: z.string().optional(),
  main: z.boolean().optional().describe('true for a file the reviewer should open and read: the report, page, PDF, Word or Excel file, film this work is about. The inbox shows it at the top with a preview and Download. Leave it out for code and side files'),
  option: z.string().optional().describe('when this file is one of the versions to choose from in a question of this hand-in: that option\'s id. The reviewer opens it from the version'),
});

const visualSchema = z.object({
  path: z.string().describe('image file (png, jpg, gif, webp, svg), relative to the working directory or absolute'),
  caption: z.string().optional().describe('what the reviewer is looking at: screen, state, width, e.g. "Details open, 1280x680"'),
  before: z.string().optional().describe('only for a fix of something that already existed: path of the before shot of the same screen, shown as a before/after slider. Never the same before on several options'),
  option: z.string().optional().describe('when the image shows one option of a question in this hand-in: that option\'s id. The reviewer picks the option from the image'),
  baseline: z.boolean().optional().describe('true for the one "current state" image that options are compared against; shown once, not as an option'),
});

function handinStats(h) {
  const text = h.files.filter((f) => f.kind === 'text' && !f.backupOnly);
  return { files: text.length, added: text.reduce((a, f) => a + (f.added || 0), 0), removed: text.reduce((a, f) => a + (f.removed || 0), 0), images: h.visuals.length };
}

// One in-process MCP server per runner, so each tool call knows its session.
export function consoleServerFor(manager, runner) {
  // A Gemini session cannot block in a tool (server/gemini-runner.js): its tools queue and return at once.
  const queues = !!runner.queuesReplies;
  const reply = (text) => ({ content: [{ type: 'text', text }] });
  const ownerLanguage = () => manager.store.getSession(runner.id)?.lang || null;
  // A hand-in or question in the other language goes back to be rewritten (server/language.js).
  let languageRetries = 0;
  const languageGate = (toolName, text) => {
    const lang = ownerLanguage();
    if (!wrongLanguage(text, lang) || languageRetries >= LANGUAGE_RETRIES) { languageRetries = 0; return null; }
    languageRetries++;
    runner.log({ kind: 'status', text: `Sent back: ${toolName} not in ${lang === 'id' ? 'Indonesian' : 'English'}` });
    return { ...reply(rewriteAsk(lang, toolName)), isError: true };
  };
  // The answer carries the owner's language, so an aura keeps it while it works on the feedback.
  const answer = (outcome, questions) => {
    const note = languageNote(ownerLanguage());
    return { content: [{ type: 'text', text: JSON.stringify(outcomeForModel(outcome, questions), null, 2) + (note ? `\n\n${note}` : '') }] };
  };
  const reportStatus = tool(
    'report_status',
    'Tell the reviewer what phase you are in. One short line. Call it whenever you move on to something new.',
    { status: z.string().describe('one short line, e.g. "Running the test suite"') },
    async ({ status }) => {
      runner.patch({ activity: short(status, 160) });
      runner.log({ kind: 'status', text: status });
      return { content: [{ type: 'text', text: 'ok' }] };
    },
    { annotations: { readOnlyHint: true }, alwaysLoad: true }
  );

  const askReviewer = tool(
    'ask_reviewer',
    'Ask the human reviewer to choose a direction or clarify an unknown before you continue. ' + (queues ? 'Returns at once; end your turn after calling it, the answer arrives as your next message.' : 'Blocks until they answer.') + ' Give a recommendation for every single/multi question unless it is genuinely open-ended.',
    {
      title: z.string().describe('what the decision is about, in a few words'),
      context: z.string().describe('what you found and why you need to ask, in the owner\'s language: the answer in one line; when there is more than a few things to say, short "Label:" lines each followed by 1-4 short bullets; plain words, no long paragraphs'),
      questions: z.array(questionSchema).min(1),
    },
    async ({ title, context, questions }) => {
      const back = languageGate('ask_reviewer', [title, context, questionText(questions)].join('\n'));
      if (back) return back;
      if (queues) return reply(runner.queueReview({ type: 'question', title, summary: context, questions }));
      const outcome = await manager.waitForReview(runner, { type: 'question', title, summary: context, questions });
      return answer(outcome, questions);
    },
    { alwaysLoad: true }
  );

  const submitForReview = tool(
    'submit_for_review',
    'Hand finished work to the human reviewer. ' + (queues ? 'Returns at once; end your turn after calling it, the decision arrives as your next message.' : 'Blocks until they approve, request changes or reject.') + ' You must call this at the end of every piece of work.',
    {
      title: z.string(),
      summary: z.string().describe('in the owner\'s language: the answer in one line, then at most 3 short points, then any risk or not-done item in its own "Label:" group, each bullet "**what**, why, Akibat/Impact: ...", a risk may start with [tinggi]/[sedang]. Put one to three key phrases in **bold**. The inbox shows only that much at first; details go in verification. Plain words, no long paragraphs. Markdown allowed.'),
      changes: z.array(changeSchema).describe('one row per file created, changed or deleted'),
      verification: z.string().describe('what you ran or checked and the outcome'),
      visuals: z.array(visualSchema).optional().describe('images the reviewer should look at. Three kinds: a fix (after shot with before), options (one baseline image plus one image per option, each with option set to the option id) or a result (just the image)'),
      questions: z.array(questionSchema).optional().describe('next-step decisions for the reviewer'),
      restart: z.enum(['page', 'server', 'app']).optional().describe('only when you changed Luma itself and it needs a restart to take effect: "page" when only ui/ changed, "server" when server/ changed, "app" when electron/ or package.json changed (the highest that applies). The reviewer gets a Restart button on the hand-in. Leave it out otherwise.'),
    },
    async ({ title, summary, changes, verification, visuals, questions, restart }) => {
      const back = languageGate('submit_for_review', [title, summary, verification, questionText(questions)].join('\n'));
      if (back) return back;
      const review = { id: randomUUID(), type: 'review', title, summary, changes, verification, visuals: visuals || [], questions: questions || [], ...(restart ? { restart } : {}) };
      // Diffs and images are frozen now, so the reviewer sees what was handed in even if files move on.
      try { const h = freezeHandin({ dataDir: manager.store.dir, review, sessionId: runner.id, cwd: runner.session.cwd }); review.stats = handinStats(h); } catch (e) { review.freezeError = String(e.message || e); }
      if (queues) return reply(runner.queueReview(review));
      const outcome = await manager.waitForReview(runner, review);
      return answer(outcome, questions || []);
    },
    { alwaysLoad: true }
  );

  const listNakama = tool(
    'list_nakama',
    'List the crew: every aura with its class, focus, model and how many sessions it is running now. Use it to pick who gets a task before spawn_session.',
    {},
    async () => {
      const store = manager.store;
      const team = runner.session.teamId ? store.getTeam(runner.session.teamId) : null;
      const lineup = store.nakama.filter((n) => manager.inTeam(team, n));
      const crew = lineup.map((n) => {
        const cls = store.getClass(n.classId);
        const seat = team?.seats.find((x) => x.nakamaId === n.id);
        const cfg = resolveConfig(cls, n, seat);
        return { name: n.name, class: cls?.name || null, focus: n.focus || 'General', model: cfg.model, worker_subagent: cfg.subagentModel, ...(team ? { lead: n.id === team.leadId } : {}), running_sessions: store.sessions.filter((s) => s.nakamaId === n.id && LIVE.has(s.status)).length };
      });
      const classes = store.classes.map((c) => ({ class: c.name, does: c.description, members: lineup.filter((n) => n.classId === c.id).map((n) => n.name) })).filter((c) => c.members.length);
      const out = { crew, classes };
      if (team) {
        const b = runBudget(store, runner.session);
        out.team = { name: team.name, only_these_members_can_be_spawned: true, budget_unit: b.unit === 'tokens' ? 'tokens' : 'USD', budget: b.cap ? b.fmt(b.cap) : 'no cap', spent: b.fmt(b.spent), left: b.cap ? b.fmt(Math.max(0, b.cap - b.spent)) : 'no cap' };
      }
      return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
    },
    { annotations: { readOnlyHint: true }, alwaysLoad: true }
  );

  const spawnSession = tool(
    'spawn_session',
    'Start a console session for an aura with a brief. Name the aura (see list_nakama), or give only a class and the console picks the member whose focus best fits the brief. Returns the session id and who got it. The new session hands its own work to the reviewer inbox. A Nakama may run several sessions at once. The new session belongs to your project and starts with the same Project card.',
    {
      nakama: z.string().optional().describe('name of the aura to give the task to, e.g. "Zib"'),
      class: z.string().optional().describe('class name when no particular aura is wanted, e.g. Implementer, Architect, Reviewer, Researcher'),
      role: z.string().optional().describe('older name for class'),
      title: z.string().describe('short title for the session list'),
      brief: z.string().describe('complete brief: goal, files, constraints, how to verify, what done looks like'),
      cwd: z.string().optional().describe('working directory; defaults to yours'),
    },
    async ({ nakama, class: className, role, title, brief, cwd }) => {
      try {
        const team = runner.session.teamId ? manager.store.getTeam(runner.session.teamId) : null;
        if (runner.session.teamId && !team) throw new Error("This run's team was deleted, so no more sessions can be spawned for it.");
        if (team) {
          const b = runBudget(manager.store, runner.session);
          if (b.cap && b.spent >= b.cap) {
            runner.log({ kind: 'status', text: `Budget reached: ${b.fmt(b.spent)} of ${b.fmt(b.cap)}` });
            throw new Error(`The run budget is used up (${b.fmt(b.spent)} of ${b.fmt(b.cap)}). No more sessions. Finish with what you have and hand in, saying what is left undone.`);
          }
        }
        const pick = manager.pickNakama({ nakama, className: className || role, text: `${title}\n${brief}`, team });
        const child = await manager.createSession({ nakamaId: pick.nakama.id, teamId: team?.id, runId: runner.session.runId, task: brief, title, cwd: cwd || runner.session.cwd, parentId: runner.id });
        runner.log({ kind: 'spawn', text: `Spawned ${child.nakamaName} (${child.className}) on "${child.title}"${pick.why ? ` · ${pick.why}` : ''}`, childId: child.id });
        const current = manager.store.getSession(runner.id);
        runner.patch({ childIds: (current?.childIds || []).concat(child.id) });
        return { content: [{ type: 'text', text: JSON.stringify({ session_id: child.id, nakama: child.nakamaName, class: child.className, title: child.title, project: manager.store.getProject(child.projectId)?.name || null, picked_because: pick.why || 'named' }) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: String(err.message || err) }], isError: true };
      }
    },
    { alwaysLoad: true }
  );

  const listSessions = tool(
    'list_sessions',
    'List console sessions and their status: your children (default), every session of your project, or all.',
    { scope: z.enum(['children', 'project', 'all']).optional() },
    async ({ scope }) => {
      const mine = manager.store.getSession(runner.id)?.projectId;
      const keep = scope === 'all' ? () => true : scope === 'project' ? (s) => !!mine && s.projectId === mine : (s) => s.parentId === runner.id;
      const rows = manager.store.sessions.filter(keep).map((s) => publicSession(s, manager.store));
      return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }] };
    },
    { annotations: { readOnlyHint: true }, alwaysLoad: true }
  );

  const waitForSessions = tool(
    'wait_for_sessions',
    queues
      ? "Wait until the given sessions have finished (approved, rejected, errored or stopped) or are idle waiting for a follow-up. Returns at once; end your turn after calling it, each one's final state and last hand-in summary arrive as your next message."
      : "Block until the given sessions have finished (approved, rejected, errored or stopped) or are idle waiting for a follow-up. Returns each one's final state and last hand-in summary.",
    { session_ids: z.array(z.string()).min(1), timeout_minutes: z.number().optional().describe('give up after this many minutes (default 240)') },
    async ({ session_ids, timeout_minutes }) => {
      const deadline = Date.now() + (timeout_minutes || 240) * 60 * 1000;
      if (queues) {
        const known = session_ids.map((id) => manager.store.getSession(id)).filter((s) => s && s.id !== runner.id);
        if (!known.length) return { ...reply('None of those ids is another session. Use the session_id that spawn_session returned.'), isError: true };
        if (known.every((s) => SETTLED.has(s.status))) return reply(waitResult(manager.store, session_ids));
        return reply(runner.queueWait(known.map((s) => s.id), timeout_minutes));
      }
      runner.patch({ activity: `Waiting for ${session_ids.length} session(s)` });
      // waiting costs no CPU: give the slot back so the sessions it waits for can start (else a full house would never finish)
      runner.blocked = true;
      manager.pump();
      try {
        for (;;) {
          const rows = session_ids.map((id) => manager.store.getSession(id)).filter(Boolean);
          if (rows.length && rows.every((s) => SETTLED.has(s.status))) {
            return reply(waitResult(manager.store, session_ids));
          }
          if (Date.now() > deadline) {
            return { content: [{ type: 'text', text: 'Timed out. Current state: ' + JSON.stringify(rows.map((s) => publicSession(s, manager.store))) }] };
          }
          await new Promise((r) => setTimeout(r, 3000));
        }
      } finally {
        runner.blocked = false;
      }
    },
    { alwaysLoad: true }
  );

  // /learn (ui/commands.js): what a session researched goes into its own nakama's mod for the project (server/mods.js),
  // and only from a hand-in the reviewer approved, so the reviewer has seen every word before it rides along in later sessions.
  const saveKnowledge = tool(
    'save_knowledge',
    `Add what you learned to your own knowledge (your mod for this project), so every later session of yours in this project starts with it. Call it only after the reviewer approved the hand-in that listed these files in changes, and once per hand-in. note_path: the short note (Markdown, at most ${INLINE_ITEM.toLocaleString('en')} characters), put as text into your later first messages. report_path (optional): the full report, given by path to open when a task needs it.`,
    {
      name: z.string().describe('short title of what was learned, e.g. "Stock valuation basics"'),
      note_path: z.string().describe('the note file, relative to the working directory or absolute; must be in the approved hand-in'),
      report_path: z.string().optional().describe('the full report file; must be in the approved hand-in'),
    },
    async ({ name, note_path, report_path }) => {
      try {
        const store = manager.store;
        const nakama = runner.cfg.nakamaId ? store.getNakama(runner.cfg.nakamaId) : null;
        if (!nakama) throw new Error('This session runs no aura, so there is no knowledge to add to.');
        const last = store.reviews.find((r) => r.sessionId === runner.id && r.type === 'review');
        if (last?.outcome?.decision !== 'approved') throw new Error('Nothing approved yet. Hand in the note (and report) with submit_for_review, and save only after the reviewer approves.');
        if (last.knowledgeSaved) throw new Error('Knowledge from this hand-in is already saved. Hand in again to save something new.');
        const abs = (p) => path.resolve(runner.session.cwd || '.', String(p).trim());
        const key = (p) => (process.platform === 'win32' ? abs(p).toLowerCase() : abs(p));
        const approved = new Set((last.changes || []).filter((c) => c.action !== 'deleted').map((c) => key(c.path)));
        for (const p of [note_path, report_path].filter(Boolean)) {
          if (!approved.has(key(p))) throw new Error(`${p} is not in the changes of the approved hand-in. Save only files the reviewer saw.`);
        }
        let text;
        try { text = fs.readFileSync(abs(note_path), 'utf8').trim(); } catch { throw new Error(`Cannot read ${note_path}.`); }
        if (!text) throw new Error(`${note_path} is empty.`);
        if (text.length > INLINE_ITEM) throw new Error(`The note is ${text.length.toLocaleString('en')} characters; the limit is ${INLINE_ITEM.toLocaleString('en')}. Shorten it, hand in again, then save.`);
        if (report_path && !fs.existsSync(abs(report_path))) throw new Error(`Cannot find ${report_path}.`);
        const title = String(name || '').trim() || 'Learned';
        const refs = [{ kind: 'note', name: title, text }, ...(report_path ? [{ kind: 'path', target: abs(report_path) }] : [])];
        // Into a mod (server/mods.js): the aura's first switched-on mod tied to this session's project; with none, a new
        // mod named after the project, tied to it and installed. Never into a mod for all projects: what was learned here
        // is about this project.
        const project = store.getProject(runner.session.projectId);
        const slot = (nakama.mods || []).find((s) => s.on && store.mods.some((m) => m.id === s.modId && project && m.projectId === project.id));
        let mod = slot ? getMod(store, slot.modId) : null;
        if (!mod) {
          const base = (project?.name || `Knowledge ${nakama.name}`).slice(0, NAME_MAX - 3).trim();
          let name = base;
          for (let i = 2; store.mods.some((m) => m.name.toLowerCase() === name.toLowerCase()); i++) name = `${base} ${i}`;
          mod = createMod(store, { name, projectId: project?.id || null }, { colors: NAKAMA_COLORS, installOn: nakama });
        }
        const before = new Set((mod.items || []).map((m) => m.tag));
        addModItems(store, manager.refsDir, mod.id, refs);
        store.updateReview(last.id, { knowledgeSaved: Date.now() });
        const added = mod.items.filter((m) => !before.has(m.tag));
        const note = added.find((m) => m.kind === 'note');
        // The mods block has a budget; past it a note is given by path instead of as text.
        const inline = !!note && modsBlock(activeMods(nakama, store.mods, project), store.projects).includes(`- [${note.tag}]  note "${note.name}":\n`);
        runner.log({ kind: 'status', text: `Knowledge saved to the mod ${mod.name} of ${nakama.name}: ${title}` });
        return reply(JSON.stringify({
          saved_to: `mod "${mod.name}" (${mod.projectId ? `project ${project?.name}` : 'all projects'}), installed on ${nakama.name}`,
          items: added.map((m) => ({ tag: m.tag, kind: m.kind, name: m.name || m.target })),
          note_goes_in_as: inline ? 'text in the first message of your later sessions of this project' : 'a path only: the mods budget is full; ask the reviewer to remove old items in Crew > Mods',
        }, null, 2));
      } catch (err) {
        return { ...reply(String(err.message || err)), isError: true };
      }
    },
    { alwaysLoad: true }
  );

  return createSdkMcpServer({
    name: 'console',
    version: '1.0.0',
    instructions: 'Tools for talking to the human reviewer and to other console sessions.',
    tools: [reportStatus, askReviewer, submitForReview, listNakama, spawnSession, listSessions, waitForSessions, saveKnowledge],
    alwaysLoad: true,
  });
}

// What wait_for_sessions answers with; for a Gemini session it is sent later, as a message.
export function waitResult(store, ids) {
  const rows = ids.map((id) => store.getSession(id)).filter(Boolean);
  return JSON.stringify(rows.map((s) => ({ ...publicSession(s, store), last_result: s.lastResult, last_hand_in: lastHandIn(store, s.id) })), null, 2);
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// Spent so far in a team run, in the unit the team chose. Money: billed cost of finished turns plus
// the estimate of turns still going. Tokens: every token read or written by the lead and every
// session it spawned, cached reads included.
function runBudget(store, session) {
  const run = store.sessions.filter((s) => s.runId && s.runId === session.runId);
  if (session.budgetUnit === 'tokens') {
    const spent = run.reduce((a, s) => a + (Number(s.tokens) || 0), 0);
    return { unit: 'tokens', cap: Number(session.budgetTokens) || 0, spent, fmt: fmtTokens };
  }
  const spent = run.reduce((a, s) => a + (Number(s.cost) || 0) + (Number(s.liveCost) || 0), 0);
  return { unit: 'usd', cap: Number(session.budgetUsd) || 0, spent, fmt: (n) => `$${round2(n).toFixed(2)}` };
}

function publicSession(s, store) {
  return { session_id: s.id, code: s.code ? `S-${s.code}` : undefined, title: s.title, nakama: s.nakamaName || s.roleName, class: s.className || s.roleName, project: store.getProject(s.projectId)?.name || null, status: s.status, activity: s.activity, last_decision: s.lastDecision, cost_usd: s.cost, turns: s.turns, ...(s.continuedIn ? { continued_in: s.continuedIn } : {}) };
}

function lastHandIn(store, sessionId) {
  const r = store.reviews.find((x) => x.sessionId === sessionId && x.type === 'review');
  if (!r) return null;
  return { title: r.title, summary: r.summary, changes: r.changes, verification: r.verification, decision: r.outcome?.decision || r.status, feedback: r.outcome?.feedback || '' };
}

function questionText(questions) {
  return (questions || []).map((q) => [q.text, q.rationale, ...(q.options || []).map((o) => `${o.label} ${o.detail || ''}`)].join('\n')).join('\n');
}

function outcomeForModel(outcome, questions) {
  const answers = {};
  for (const q of questions || []) {
    const a = outcome.answers?.[q.id];
    if (a === undefined) continue;
    if (q.kind === 'open') answers[q.id] = { question: q.text, answer: a };
    else {
      const ids = Array.isArray(a) ? a : [a];
      const labels = ids.map((id) => q.options?.find((o) => o.id === id)?.label || id);
      answers[q.id] = { question: q.text, chosen: ids, chosen_labels: labels };
    }
  }
  const open = (questions || []).filter((q) => outcome.held?.includes(q.id)).map((q) => q.text);
  return { decision: outcome.decision, feedback: outcome.feedback || '', answers, ...(open.length ? { not_decided: open } : {}), next: nextStep(outcome, questions) };
}

// What the nakama does with a decision, sent with every answer (20 Dec 2026, S-720). An approve with picks or feedback
// used to end the session ("approved: closing note and stop"), so the owner's picks were never built unless they wrote
// again. Now approve with picks builds them at once, in the same session, and hands in the result.
export function nextStep(outcome, questions) {
  const picked = (questions || []).some((q) => {
    const a = outcome.answers?.[q.id];
    return !(a === undefined || a === null || a === '' || (Array.isArray(a) && !a.length));
  });
  const fb = !!String(outcome.feedback || '').trim();
  switch (outcome.decision) {
    case 'approved':
      if (!picked && !fb) return 'Approved. Write a one-paragraph closing note and stop.';
      return `Approved, with ${[picked && 'picked options', fb && 'feedback'].filter(Boolean).join(' and ')}. Do not stop and do not wait for another message: build what ${picked && fb ? 'they ask' : picked ? 'the picked options ask' : 'the feedback asks'} for now, in this session, check it, then hand the result in with submit_for_review. Stop with a closing note only when nothing picked asks for work (for example "leave it as is") and the feedback asks for nothing. Starting the next phase of a plan is the one exception: that phase runs in its own session, so say so in the closing note and stop.`;
    case 'changes_requested':
      // The reviewer says per question whether the pick is built now or stays open (1 Jan 2027, outcome.held).
      return `Nothing is approved yet. Apply the feedback${picked ? ' and the picked options in the answers' : ''} now, check, then call submit_for_review again. ${outcome.held?.length ? 'The questions listed as not decided are still open: do not build any of their options, your recommended one included, and ask them again in the next hand-in if they still matter. ' : ''}Start the next summary with what you did about the feedback, point by point.`;
    case 'rejected':
      return 'Stop working. Do not undo anything unless the feedback asks for it.';
    case 'answered':
      return 'Go on with the work using these answers.';
    default:
      return 'Continue according to the console protocol.';
  }
}
