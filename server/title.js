// A session started without a title gets one written from its brief: a single short Haiku call, no
// tools, no settings, nothing saved. Any failure returns '' and the caller keeps its fallback title.
import { query } from '@anthropic-ai/claude-agent-sdk';
import os from 'node:os';
import { claude } from './claude.js';

const TIMEOUT_MS = 45_000;
const SYSTEM = 'You write short titles for work sessions. Read the brief and answer with ONE title only: at most 8 words, in the same language as the brief, plain words, saying what the work is. No quotes, no markdown, no trailing full stop, no @tags, no explanation.';

export async function generateTitle(task) {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), TIMEOUT_MS);
  try {
    const q = query({
      prompt: `Write the title for this brief. Answer with the title only, no label.\n\n${String(task).slice(0, 3000)}`,
      options: { ...claude.options(), abortController, cwd: os.homedir(), model: 'haiku', maxTurns: 1, tools: [], settingSources: [], persistSession: false, systemPrompt: SYSTEM },
    });
    for await (const m of q) {
      if (m.type === 'result' && m.subtype === 'success') {
        const line = String(m.result || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
        return line.replace(/^(title|judul)\s*:\s*/i, '').replace(/^[#>*\-\s"'`]+|["'`*.\s]+$/g, '').slice(0, 80);
      }
    }
    return '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
    abortController.abort();
  }
}
