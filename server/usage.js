// Plan usage: how much of the claude.ai plan's 5-hour and weekly windows is used, the numbers behind
// Claude Code's /usage. Read by starting the CLI with no prompt and asking it over the control channel,
// so no model is called and no tokens are spent. The SDK marks this call experimental, so every failure
// turns into { available: false } and the UI simply hides the gauges.
// Running sessions also report rate_limit_event messages; those nudge the cached numbers between reads.
import { query } from '@anthropic-ai/claude-agent-sdk';
import os from 'node:os';
import { claude } from './claude.js';

const FRESH_MS = 60_000;
const TIMEOUT_MS = 30_000;
// After a read with no numbers (Claude's usage service can answer 429 with a retry-after of ~10 minutes),
// timed reads wait this long; reading again inside the window may keep the 429 going. The refresh button still reads.
const BACKOFF_MS = 10 * 60_000;
let quietUntil = 0;
let cache = null;   // { at, available, plan, fiveHour, week, models: [{ name, percent, resetsAt }], error? }
let inflight = null;
let listener = null;
let route = 0; // goes up when the saved key changes: numbers read on the other route are not kept

const win = (w) => (w ? { percent: w.utilization ?? w.percent ?? null, resetsAt: w.resets_at || null } : null);

async function read() {
  let release;
  const never = { [Symbol.asyncIterator]() { return { next: () => new Promise((r) => { release = r; }) }; } };
  const abortController = new AbortController();
  const q = query({ prompt: never, options: { ...claude.options(), abortController, cwd: os.homedir(), settingSources: [] } });
  const timer = setTimeout(() => abortController.abort(), TIMEOUT_MS);
  try {
    const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    const rl = u?.rate_limits;
    if (!u?.rate_limits_available || !rl) return { at: Date.now(), available: false, plan: u?.subscription_type || null };
    // per-model weekly rows (e.g. Fable) come as scoped "limits" rows
    const models = (Array.isArray(rl.limits) ? rl.limits : [])
      .filter((r) => r.kind === 'weekly_scoped' && r.scope?.model?.display_name)
      .map((r) => ({ name: r.scope.model.display_name, percent: r.percent ?? null, resetsAt: r.resets_at || null, active: !!r.is_active }));
    return { at: Date.now(), available: true, plan: u.subscription_type || null, fiveHour: win(rl.five_hour), week: win(rl.seven_day), models };
  } finally {
    clearTimeout(timer);
    abortController.abort();
    release?.({ done: true, value: undefined });
  }
}

export function onUsage(fn) { listener = fn; }

export async function planUsage({ force = false } = {}) {
  if (!force && cache && (Date.now() - cache.at < FRESH_MS || Date.now() < quietUntil)) return cache;
  if (!inflight) {
    const from = route;
    const reading = read()
      .catch((e) => ({ at: Date.now(), available: false, error: claude.scrub(String(e?.message || e)).slice(0, 200) }))
      .then((u) => {
        if (from !== route) return u;
        quietUntil = u.available ? 0 : Date.now() + BACKOFF_MS;
        cache = u.available || !cache?.available ? u : { ...cache, at: Date.now(), stale: true };
        listener?.(cache);
        return cache;
      })
      .finally(() => { if (inflight === reading) inflight = null; });
    inflight = reading;
  }
  return inflight;
}

// The saved key changed: a plan's numbers are not the key's, and the other way round.
export function forgetUsage() {
  route++;
  quietUntil = 0;
  cache = null;
  inflight = null;
}

// From a running session: { status, rateLimitType, utilization, resetsAt } as the SDK reports it.
export function noteRateLimit(info) {
  if (!info || !cache?.available) return;
  const key = info.rateLimitType === 'five_hour' ? 'fiveHour' : info.rateLimitType === 'seven_day' ? 'week' : null;
  if (!key || info.utilization == null) return;
  const pct = info.utilization <= 1 ? Math.round(info.utilization * 100) : Math.round(info.utilization);
  cache = { ...cache, [key]: { percent: pct, resetsAt: info.resetsAt ? new Date(info.resetsAt * 1000).toISOString() : cache[key]?.resetsAt } };
  listener?.(cache);
}
