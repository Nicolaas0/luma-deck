// Small things the runner and the console tools both use.

export const LIVE = new Set(['starting', 'running', 'waiting_review', 'waiting_answer', 'waiting_permission']);

// A session in one of these is over, as far as wait_for_sessions is concerned.
export const SETTLED = new Set(['done', 'rejected', 'error', 'stopped', 'idle', 'detached']);

export function short(value, n = 160) {
  const s = typeof value === 'string' ? value : JSON.stringify(value) || '';
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
