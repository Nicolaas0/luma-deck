// Luma for Chrome: the icon (or Alt+Shift+S) shoots the visible part of the tab and opens the box (content.js) on the page.
// Only this worker talks to Luma: a content script would be held to the page's CORS rules, the worker is not
// (host_permissions). Luma answers only with the pairing code from its Settings (server/extension.js).

const DEFAULTS = { port: 4310, key: '' };
const conf = async () => ({ ...DEFAULTS, ...(await chrome.storage.local.get(['port', 'key'])) });

async function luma(method, route, body) {
  const { port, key } = await conf();
  if (!key) throw new Error('Paste the pairing code from Luma first (Settings, Chrome extension).');
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Luma-Key': key },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Luma is not answering on port ${port}. Is it open?`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Luma said ${res.status}`), { status: res.status });
  return data;
}

// Luma's typeface for the box, as base64: handed over as bytes, it needs no web-accessible file and no page's font rule stops it.
async function typeface() {
  const bytes = new Uint8Array(await (await fetch(chrome.runtime.getURL('fonts/Geist-Variable.woff2'))).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

function flag(tabId, text) {
  chrome.action.setBadgeBackgroundColor({ color: '#b3261e', tabId });
  chrome.action.setBadgeText({ text, tabId });
  setTimeout(() => chrome.action.setBadgeText({ text: '', tabId }), 4000);
}

chrome.action.onClicked.addListener(async (tab) => {
  let shot;
  try {
    shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    return flag(tab.id, '!'); // chrome:// pages, the Web Store and the like cannot be shot
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['scan.js', 'scan-fix.js', 'scan-view.js', 'content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'luma-open', shot, page: { url: tab.url, title: tab.title } });
  } catch {
    flag(tab.id, '!');
  }
});

// More shots of the same tab, for the hierarchy scan: one, or one for each screen of a full page (i of n, counted on the icon).
// Chrome allows two a second, so they keep their distance, and a refused one is tried once more.
let lastShot = 0;
async function shootAgain(tab, i = 0, n = 1) {
  const { active } = await chrome.tabs.get(tab.id); // sender.tab is how it was when the message left
  if (!active) throw new Error('The tab is not in front.');
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const shoot = () => { lastShot = Date.now(); return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }); };
  await pause(Math.max(0, lastShot + 520 - Date.now()));
  if (n > 1) { chrome.action.setBadgeBackgroundColor({ color: '#3f3f46', tabId: tab.id }); chrome.action.setBadgeText({ text: `${i + 1}/${n}`, tabId: tab.id }); }
  try { try { return await shoot(); } catch { await pause(700); return await shoot(); } } finally { if (n > 1 && i === n - 1) chrome.action.setBadgeText({ text: '', tabId: tab.id }); }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const run = async () => {
    if (msg.type === 'luma-conf') return conf();
    if (msg.type === 'luma-save-conf') {
      const port = Math.max(1, Math.min(65535, Number(msg.port) || DEFAULTS.port));
      await chrome.storage.local.set({ port, key: String(msg.key || '').trim() });
      return { ok: true };
    }
    if (msg.type === 'luma-last') return chrome.storage.local.get(['mode', 'nakamaId', 'projectId', 'sessionId']);
    if (msg.type === 'luma-face') return typeface();
    if (msg.type === 'luma-shot') return shootAgain(sender.tab, msg.i, msg.n);
    if (msg.type === 'luma-state') return luma('GET', '/ext/state');
    if (msg.type === 'luma-send') {
      const out = await luma('POST', '/ext/send', msg.body);
      const { mode, nakamaId, projectId, sessionId } = msg.body;
      await chrome.storage.local.set({ mode, nakamaId, projectId, sessionId });
      return out;
    }
    throw new Error('Unknown request');
  };
  run().then((data) => reply({ data }), (e) => reply({ error: e.message, status: e.status || 0 }));
  return true; // the answer comes later
});
