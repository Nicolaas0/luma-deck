// Session codes: every session has a short code (S-12). Writing @s-12 in a brief or a message points
// that session at another one: the message goes out with a card for it (who, status, the brief, the
// last hand-in, where its full log is), so the new session knows what was done there.
import path from 'node:path';

const CODE_RE = /(^|[\s([{"'`])@s-(\d{1,4})(?![\w-]|\.\w)/gi;
const MAX_CODES = 5;       // sessions pointed at per message
const MAX_BRIEF = 1500;    // characters of the brief kept per session
const MAX_SUMMARY = 2500;  // characters of the last hand-in summary

// The codes a text points at, as numbers, in order of first use.
export function sessionCodes(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(CODE_RE)) out.add(Number(m[2]));
  return [...out];
}

// Every @s-n in the text must be a session. Throws with a plain message.
export function checkSessionCodes(store, text) {
  const codes = sessionCodes(text);
  const missing = codes.filter((c) => !store.sessions.some((s) => s.code === c));
  if (missing.length) throw new Error(`${missing.map((c) => '@s-' + c).join(', ')} ${missing.length > 1 ? 'are' : 'is'} not a session`);
  if (codes.length > MAX_CODES) throw new Error(`Point at up to ${MAX_CODES} sessions per message`);
}

const cut = (text, n) => {
  const t = String(text || '').trim();
  return t.length > n ? t.slice(0, n) + ' ...(cut; read the log for the rest)' : t;
};

// The card for one session, as text for the agent.
function card(store, s) {
  const lines = [
    `@s-${s.code}  "${s.title}"`,
    `Run by ${s.nakamaName || s.roleName || 'an aura'}${s.className ? ` (${s.className})` : ''}, status ${s.status}, in ${s.cwd || 'unknown folder'}. Session id ${s.id}.`,
    `Brief:\n${cut(s.task, MAX_BRIEF)}`,
  ];
  const r = store.reviews.find((x) => x.sessionId === s.id && x.type === 'review');
  if (r) {
    lines.push(`Last hand-in "${r.title}" (${r.outcome?.decision || r.status}):\n${cut(r.summary, MAX_SUMMARY)}`);
    if (r.changes?.length) lines.push(`Files it changed: ${r.changes.map((c) => c.path).join(', ')}`);
    if (r.verification) lines.push(`How it was checked: ${cut(r.verification, 600)}`);
  } else if (s.lastResult) {
    lines.push(`Last result:\n${cut(s.lastResult, MAX_SUMMARY)}`);
  }
  lines.push(`Full log (one JSON entry per line; open it with Read only if you need more): ${path.join(store.logDir, s.id + '.ndjson')}`);
  return lines.join('\n');
}

// The text to add after a message that names sessions; '' when it names none.
// Unknown codes are skipped here: checkSessionCodes refuses them before a user's message is sent.
export function sessionBlock(store, text, selfId) {
  const cards = sessionCodes(text).slice(0, MAX_CODES)
    .map((c) => store.sessions.find((s) => s.code === c))
    .filter((s) => s && s.id !== selfId)
    .map((s) => card(store, s));
  if (!cards.length) return '';
  return `\n\n---\nSessions this message points at, by code (@s-12 and so on). They are other sessions in this console, read-only context; nothing here has to be redone.\n\n${cards.join('\n\n')}`;
}

// A message's content with the block added: the text alone, or the first block of a list.
export function withSessionBlock(content, block) {
  if (!block) return content;
  if (typeof content === 'string') return content + block;
  return content.map((b, i) => (i === 0 && b.type === 'text' ? { ...b, text: b.text + block } : b));
}
