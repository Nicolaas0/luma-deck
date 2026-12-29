// Listens to the Luma on the owner's server while its page is not loaded: how many wait in its inbox, what is new there, and whether it
// answers. One open connection (the same /api/events the page uses) and one look at /api/state per connection; only the ids of what
// waits are kept. The page itself costs some 250 MB, so electron/main.cjs loads it only while it is looked at.
const { net } = require('electron');

const RETRY_MS = 15000, OPEN_MS = 15000, QUIET_MS = 70000; // the server sends a sign of life every 25 s

class FarWatch {
  // change(): the number or `away` changed. news({ title, body, id, kind }): something new waits, never for what was there at the first look.
  constructor({ change, news }) { this.change = change; this.news = news; this.url = ''; this.reset(); }
  reset() { this.pending = new Set(); this.asks = new Set(); this.known = new Set(); this.looked = false; this.away = ''; this.told = ''; }
  get waiting() { return this.pending.size; }

  // '' stops it
  watch(url) {
    this.url = url; this.stop(); this.reset();
    if (url) this.connect(); else this.tell();
  }
  stop() { clearTimeout(this.retry); clearTimeout(this.quiet); this.ctrl?.abort(); this.ctrl = null; }
  tell() { const now = `${this.waiting}|${this.away}`; if (now !== this.told) { this.told = now; this.change(); } }

  // Resolves true once it answers, false when it does not (then it tries again by itself).
  async connect() {
    this.stop();
    const ctrl = this.ctrl = new AbortController(), mine = () => this.ctrl === ctrl;
    const alive = (ms) => { clearTimeout(this.quiet); this.quiet = setTimeout(() => ctrl.abort(), ms); };
    const lost = (why) => {
      if (!mine()) return;
      this.stop(); this.away = why; this.pending.clear(); this.tell();
      this.retry = setTimeout(() => this.connect(), RETRY_MS);
    };
    const get = async (path) => {
      const r = await net.fetch(this.url + path, { signal: ctrl.signal, cache: 'no-store' });
      if (!r.ok) { r.body?.cancel().catch(() => {}); throw Object.assign(new Error(String(r.status)), { why: r.status === 403 ? 'refused' : 'stopped' }); }
      return r;
    };
    alive(OPEN_MS);
    try {
      const events = await get('/api/events'), state = await (await get('/api/state')).json(); // in this order, so nothing falls between
      if (!mine()) return false;
      const now = (state.reviews || []).filter((r) => r.status === 'pending');
      for (const r of now) if (this.looked && !this.known.has(r.id)) this.newReview(r); // came in while the line was down
      this.pending = new Set(now.map((r) => r.id)); for (const id of this.pending) this.known.add(id);
      if (state.browser) this.browser(state.browser, !this.looked);
      this.looked = true; this.away = ''; this.tell();
      const again = () => { if (mine()) { this.stop(); this.retry = setTimeout(() => this.connect(), 2000); } }; // the line fell away or Luma restarted: only gone when it does not come back
      this.read(events, () => alive(QUIET_MS)).then(again, again);
      alive(QUIET_MS);
      return true;
    } catch (e) { lost(e.why || 'silent'); return false; }
  }

  async read(res, alive) {
    const dec = new TextDecoder(); let text = '';
    for await (const chunk of res.body) {
      alive(); text += dec.decode(chunk, { stream: true });
      for (let i; (i = text.indexOf('\n\n')) >= 0;) {
        const block = text.slice(0, i); text = text.slice(i + 2);
        if (!/^event: (review|browser)\n/.test(block)) continue; // the rest is for the page
        try {
          const d = JSON.parse(block.slice(block.indexOf('\ndata: ') + 7));
          if (block.startsWith('event: review\n')) this.review(d); else this.browser(d);
        } catch {}
      }
    }
  }
  review(r) {
    const had = this.pending.has(r.id);
    if (r.status === 'pending') { this.pending.add(r.id); this.known.add(r.id); if (!had) this.newReview(r); } else this.pending.delete(r.id);
    this.tell();
  }
  newReview(r) { this.news({ title: r.type === 'review' ? 'Work to review on the VPS' : r.type === 'question' ? 'An agent on the VPS has a question' : 'Permission requested on the VPS', body: [r.nakamaName, r.title].filter(Boolean).join(': '), id: r.id }); }
  // An agent that needs the owner in the live browser there
  browser(b, first) {
    const asks = (b.lanes || []).filter((l) => l.ask), was = this.asks;
    this.asks = new Set(asks.map((l) => l.id + l.ask));
    if (!first) for (const l of asks) if (!was.has(l.id + l.ask)) this.news({ title: 'An agent on the VPS has a question', body: `${l.name}: ${l.ask}`, id: '' });
  }
}
module.exports = { FarWatch };
