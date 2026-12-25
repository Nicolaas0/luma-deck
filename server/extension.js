// The Chrome extension (chrome-extension/): a screenshot and a prompt from the browser start a session, or go to one
// as a follow-up. It reaches the deck under /ext/ only, with the pairing code from Settings in the X-Luma-Key header.
// The code lives in data/extension.json, never in settings (settings go to every page over /api/events).
// A web page cannot send that header without a CORS preflight, and /ext/ answers none, so only the extension gets in.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { MODEL_CHOICES, MODEL_PRICES, modelTier, resolveConfig } from './classes.js';

const OPEN_STATUSES = new Set(['running', 'idle', 'done', 'stopped', 'error', 'detached', 'cancelled']);

export class ExtensionLink {
  constructor(dataDir, folder) {
    this.file = path.join(dataDir, 'extension.json');
    this.folder = folder; // where "Load unpacked" points
    try { this.key = JSON.parse(fs.readFileSync(this.file, 'utf8')).key || ''; } catch { this.key = ''; }
    if (!/^[\w-]{20,}$/.test(this.key)) this.renew();
  }

  renew() {
    this.key = randomBytes(18).toString('base64url');
    fs.writeFileSync(this.file, JSON.stringify({ key: this.key }, null, 2));
    return this.public();
  }

  public() { return { key: this.key, folder: this.folder }; }

  // The extension's own origin (chrome-extension://…) or none; any other origin is a web page.
  allowed(req) {
    const { origin } = req.headers;
    if (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return false;
    const sent = Buffer.from(String(req.headers['x-luma-key'] || ''));
    const want = Buffer.from(this.key);
    return sent.length === want.length && timingSafeEqual(sent, want);
  }
}

// The deck's own pictures as data: URLs, so the box draws them without asking the page for anything.
// Only plain file names from ui/nakama-icons and ui/logos; cached, they do not change while the deck runs.
const pictures = new Map();
function picture(dir, name) {
  if (!/^[\w.-]+\.svg$/i.test(name || '')) return null;
  const file = path.join(dir, name);
  if (!pictures.has(file)) {
    let url = null;
    try { url = `data:image/svg+xml;base64,${fs.readFileSync(file).toString('base64')}`; } catch {}
    pictures.set(file, url);
  }
  return pictures.get(file);
}

// Smartest and most quota first, matching ui/js/gemini.js.
function geminiRank(id) {
  const fam = /orchestrator/.test(id) ? 2 : /-neon/.test(id) ? 0 : /-carbon/.test(id) ? 1 : /-hydrogen/.test(id) ? 3 : 4;
  const sub = fam === 2 ? (/-neon$/.test(id) ? 0 : /-argon$/.test(id) ? 2 : 1)
    : ['xhigh', 'high', 'medium', 'low'].indexOf((/-(xhigh|high|medium|low)$/.exec(id) || [])[1]);
  return fam * 10 + (sub < 0 ? 9 : sub);
}

function extensionModels(gemini) {
  const claude = (m) => {
    const tier = modelTier(m.id);
    const p = MODEL_PRICES[tier] || MODEL_PRICES.sonnet;
    const pinned = m.id.startsWith('claude-');
    const ver = (/\(alias, Claude \S+ (.+)\)/.exec(m.label) || [])[1];
    return {
      id: m.id,
      label: pinned ? m.id : ver ? `${p.label} ${ver}` : p.label,
      group: pinned ? 'Pinned' : 'Claude',
      provider: 'claude',
      tier,
      meta: pinned ? 'pinned' : `$${p.in} in · $${p.out} out`,
    };
  };
  const alias = MODEL_CHOICES.filter((m) => !m.id.startsWith('claude-')).map(claude);
  const pinned = MODEL_CHOICES.filter((m) => m.id.startsWith('claude-')).map(claude);
  const g = gemini?.public?.();
  const antigravity = g?.connected
    ? [...(g.models || [])]
      .sort((a, b) => geminiRank(a.id) - geminiRank(b.id))
      .map((m) => ({
        id: m.id,
        label: String(m.label || m.id).replace(/\s*\(([^)]+)\)$/, ' · $1'),
        group: 'Antigravity',
        provider: 'gemini',
        tier: 'gemini',
        meta: 'quota',
      }))
    : [];
  return [...alias, ...antigravity, ...pinned];
}

// What the extension's box needs: who can take a new session, which projects, recent sessions to send to,
// available models for override, and the deck's look (logo, accent colour) so the box matches it.
export function extensionState(store, uiDir, gemini = null, lang = null) {
  const classes = new Map(store.classes.map((c) => [c.id, c]));
  const nakama = new Map(store.nakama.map((n) => [n.id, n]));
  const icon = (n) => (n?.icon ? picture(path.join(uiDir, 'nakama-icons'), n.icon) : null);
  const logo = /^[\w-]+$/.test(store.settings.logo || '') ? store.settings.logo : 'sudut';
  const logos = path.join(uiDir, 'logos');
  const providersDir = path.join(logos, 'providers');
  const weekAgo = Date.now() - 7 * 86400e3;
  return {
    look: {
      accent: /^#[0-9a-f]{6}$/i.test(store.settings.accent || '') ? store.settings.accent : null,
      logoId: logo, // sudut, the Luma logo, the box draws itself: its mark without the tile, as the title bar does
      logo: picture(logos, `${logo}-20.svg`) || picture(logos, `${logo}.svg`) || picture(logos, 'sudut.svg'),
      providers: {
        claude: picture(providersDir, 'claude.svg'),
        gemini: picture(providersDir, 'antigravity.svg'),
      },
    },
    nakama: store.nakama.map((n) => {
      const c = classes.get(n.classId);
      return { id: n.id, name: n.name, className: c?.name || '', color: n.color || null, icon: icon(n), model: resolveConfig(c, n).model };
    }),
    models: extensionModels(gemini),
    projects: store.projects.map((p) => ({ id: p.id, name: p.name, color: p.color || null })),
    lang, // the owner's language, for the brief a hierarchy scan starts with
    lastProjectId: store.settings.lastProjectId || null,
    lastNakamaId: store.settings.lastNakamaId || null,
    sessions: store.sessions
      .filter((s) => OPEN_STATUSES.has(s.status) && (s.updatedAt || 0) > weekAgo)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 30)
      .map((s) => ({ id: s.id, code: s.code || null, title: s.title, nakamaName: s.nakamaName, nakamaColor: s.nakamaColor || null, icon: icon(nakama.get(s.nakamaId)), status: s.status, updatedAt: s.updatedAt || 0 })),
  };
}

// Body: { mode: 'new' | 'message', nakamaId, projectId, sessionId, model, prompt, image: { mime, data }, page: { url, title },
// scan (the fixes and measurements of a hierarchy scan, as text), more (its other pictures: [{ mime, data, name }]) }.
export async function extensionSend(store, manager, body) {
  const prompt = String(body.prompt || '').trim();
  if (!prompt) throw new Error('Write a prompt first');
  const page = body.page || {};
  const url = /^https?:\/\/\S+$/i.test(String(page.url || '')) ? String(page.url) : '';
  const title = String(page.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const refs = [];
  if (body.image?.data) refs.push({ kind: 'image', mime: String(body.image.mime || 'image/png'), data: body.image.data, name: String(body.image.name || 'chrome-screenshot.png') });
  for (const m of (Array.isArray(body.more) ? body.more : []).slice(0, 8)) if (m?.data) refs.push({ kind: 'image', mime: String(m.mime || 'image/png'), data: m.data, name: String(m.name || 'chrome-screenshot.png') });
  const scan = String(body.scan || '').trim().slice(0, 60_000);
  if (scan) refs.push({ kind: 'note', name: 'Visual hierarchy scan', text: scan });
  if (url) refs.push({ kind: 'link', url, name: title });
  const from = url ? `\n\n(Sent from Chrome${title ? `: ${title}` : ''}, ${url}. The screenshot and the page link are attached.)` : '';
  const text = prompt + from;
  if (body.mode === 'message') {
    if (!store.getSession(String(body.sessionId || ''))) throw new Error('That session is gone; pick another');
    const out = await manager.sendMessage(String(body.sessionId), text, refs);
    return { ok: true, sessionId: body.sessionId, ...out };
  }
  const model = body.model ? String(body.model).trim() : '';
  const s = await manager.createSession({
    nakamaId: String(body.nakamaId || ''),
    projectId: body.projectId ? String(body.projectId) : undefined,
    ...(model ? { model } : {}),
    task: text,
    refs,
  });
  return { ok: true, sessionId: s.id, title: s.title };
}
