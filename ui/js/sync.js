// ---- Sync all: this computer and the Luma on the owner's server, brought to the same version (server/sync.js) ----------
// Sync all in the server's menu in the top bar (svItems in ui/js/server.js) opens one dialog. It looks what is new on either side and shows it like a code merge: the files,
// by the session that changed them, and both versions of the open one. Where both sides changed the same lines the owner picks; then
// both sides are written. The numbers come over the `sync` event; the names,
// sessions and choices only with an answer. A sync goes on when the dialog is closed, and the last one can be taken back.
// Its second tab, Auto sync, is ui/js/sync-auto.js.
const SY = { d: null, off: new Set(), on: new Set(), more: {}, open: new Set(), picks: {}, was: null, sel: null, files: {}, mode: 'compare', at: '', to: '', tab: 'now', looked: false, want: '' }; // tab: 'now' or 'auto', looked: this dialog has asked for the news, want: the project to open first, was: the choices before all were made at once, sel: the open file, files: what the server said of each, at: the choice last looked at, to: the one to scroll to
const syNum = (n) => Number(n || 0).toLocaleString('en-US');
const syFiles = (n) => pjCount(n, 'file').replace(/^\d+/, syNum(n));
const syCan = () => !!(S.sync && S.server && !S.server.local && S.server.host);
const syHost = () => S.sync?.host || S.server?.host || 'your server';
const syBusy = () => ['pulling', 'undoing'].includes(S.sync?.phase);
const syNews = (p) => p.up + p.down + p.both;
// Ticked from the start: every project that is also here. A new one is the owner's to tick.
const syTicked = (p) => (p.isNew ? SY.on.has(p.key) : syNews(p) > 0 && !SY.off.has(p.key));
const sySpots = (p) => SY.more[p.key]?.spots || [];
const syLeft = (p) => sySpots(p).filter((x) => !SY.picks[x.id]).length;

function syncArrived(s) {
  for (const p of s.projects) if (p.changes) SY.more[p.key] = p;
  const was = S.sync?.phase; S.sync = s; saFooter();
  if (was === 'checking' && s.phase === 'ready') { const n = s.projects.filter((p) => !p.isNew && syNews(p)); if (n.length === 1) SY.open.add(n[0].key); SY.sel = null; SY.files = {}; }
  if (SY.d) return syPaint();
  if ((was === 'pulling' && s.phase === 'done') || (was === 'undoing' && s.phase === 'undone')) { // finished with the dialog closed
    const bad = s.projects.some((p) => p.state === 'error' || p.failedCount);
    toast(s.phase === 'undone' ? (bad ? 'Undo finished, not everything went back' : 'The sync is taken back') : bad ? 'Sync finished, not everything came along' : 'Projects are synced', bad, { label: 'Show', run: () => syncOpen(true) });
  }
}

// show: open on the last result instead of looking again. tab: 'auto' opens on the switches, which needs no look.
async function syncOpen(show = false, tab = 'now') {
  if (SY.d) return syTab(tab);
  SY.tab = tab; SY.looked = show;
  const d = SY.d = document.createElement('dialog');
  d.className = 'modal sy'; d.setAttribute('aria-labelledby', 'sy-title');
  d.innerHTML = `<div class="m-card">
    <div class="sy-head"><div class="sy-top"><h2 class="m-t" id="sy-title"></h2><div class="seg sy-tabs" role="group" aria-label="Show"><button type="button" data-tab="now">Sync all</button><button type="button" data-tab="auto">Auto sync</button><span class="thumb"></span></div></div><p class="m-p" role="status"></p></div>
    <div class="sy-list"></div>
    <div class="m-act"><button type="button" class="btn quiet lead" data-sy="undo">Undo last sync</button><button type="button" class="btn" data-sy="next">Next choice</button><button type="button" class="btn" data-sy="close"></button><button type="button" class="btn primary" data-sy="go"></button></div>
  </div>`;
  document.body.appendChild(d);
  const close = () => { if (SY.d !== d) return; SY.d = null; api('POST', '/api/sync/close').catch(() => {}); d.classList.add('out'); setTimeout(() => { d.close(); d.remove(); }, 140); };
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  d.addEventListener('click', (e) => {
    if (e.target === d) return close();
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.sy;
    if (b.dataset.tab) return syTab(b.dataset.tab);
    if (b.dataset.sa) return saClick(b.dataset.sa, b.dataset.id);
    if (b.dataset.file) return sySelect(b.dataset.p, b.dataset.file);
    if (b.dataset.mode) { SY.mode = b.dataset.mode; return syPaint(); }
    if (b.dataset.every) return syEvery(syProj(b.dataset.p), b.dataset.every);
    if (b.dataset.pick) { SY.was = null; SY.picks[SY.at = b.dataset.pick] = b.dataset.v; return syPaint(); }
    if (b.dataset.all) { SY.was = null; for (const x of syOf(syProj(SY.sel.key), SY.sel.name)) SY.picks[x.id] = b.dataset.all; return syPaint(); }
    if (!k) return;
    if (k === 'close') return close();
    if (k === 'undo') return syUndo();
    if (k === 'go') return S.sync.phase === 'ready' ? syPull() : syCheck();
    if (k === 'next') return syNext();
    SY.open.has(k) ? SY.open.delete(k) : SY.open.add(k); syPaint();
  });
  d.addEventListener('change', (e) => {
    if (e.target.dataset.auto) return saSwitch(e.target);
    const k = e.target.dataset.tick, p = S.sync.projects.find((x) => x.key === k); if (!p) return;
    const set = p.isNew ? SY.on : SY.off; e.target.checked === p.isNew ? set.add(k) : set.delete(k); syPaint();
  });
  syPaint(); d.showModal(); $('[data-sy="close"]', d).focus();
  syTab(tab);
}
function syTab(tab) {
  SY.tab = tab; syPaint();
  if (tab === 'auto') {
    if (SY.looked && !syBusy()) { SY.looked = false; api('POST', '/api/sync/close').catch(() => {}); } // not choosing any more: an auto sync may go on, and a way back looks again
    return saLoad();
  }
  if (syBusy() || S.sync.phase === 'checking' || SY.looked) return syNames();
  syCheck();
}
async function syNames() { try { syncArrived(await api('GET', '/api/sync')); } catch { /* the numbers are there, the names are not */ } }
async function syCheck() {
  SY.looked = true;
  SY.off.clear(); SY.on.clear(); SY.open.clear(); SY.more = {}; SY.was = null; // choices stay: they belong to the text they were made for
  try { syncArrived(await api('POST', '/api/sync/check')); } catch (e) { syncArrived({ ...S.sync, phase: 'error', error: e.message, projects: [] }); }
}
async function syPull() {
  const list = S.sync.projects.filter(syTicked), picks = Object.fromEntries(list.map((p) => [p.key, Object.fromEntries(sySpots(p).map((x) => [x.id, SY.picks[x.id]]))]));
  SY.open.clear();
  try { syncArrived(await api('POST', '/api/sync/pull', { keys: list.map((p) => p.key), picks })); } catch (e) { for (const p of list) if (sySpots(p).length) SY.open.add(p.key); syPaint(); toast(e.message, true); }
}
async function syUndo(id) { SY.open.clear(); SY.looked = true; try { syncArrived(await api('POST', '/api/sync/undo', { id })); SY.tab = 'now'; syPaint(); } catch (e) { toast(e.message, true); } }

function syLine(p) { // what a row says under the name
  const host = esc(syHost()), undone = S.sync.phase === 'undone' || S.sync.phase === 'undoing';
  if (p.state === 'error') return `<span class="bad">${esc(p.error)}</span>`;
  if (p.state === 'done') return `<span>${undone ? `${syFiles(p.done)} put back` : p.done ? `${syFiles(p.done)} synced` : 'Added'}</span>${p.failedCount ? `<span class="bad">${syFiles(p.failedCount)} left as ${p.failedCount === 1 ? 'it was' : 'they were'}</span>` : ''}`;
  if (p.state === 'pull') return `<span>${p.total ? `${refBytes(p.got)} of ${refBytes(p.total)}` : 'Working'}</span>`;
  if (p.state === 'wait') return '<span>Waiting</span>';
  return [p.isNew ? 'No files yet' : 'The same on both sides', p.gone.here && `${syFiles(p.gone.here)} deleted here, kept on ${host}`, p.gone.there && `${syFiles(p.gone.there)} deleted on ${host}, kept here`].filter(Boolean).map((x) => `<span>${x}</span>`).join('');
}
// ---- the merge screen: files on the left, the two versions of the open one on the right. Green stays, red goes, amber is the owner's.
const syKey = (p, name) => `${p.key}\n${name}`;
const syProj = (key) => S.sync.projects.find((p) => p.key === key);
const syDir = (name) => name.replace(/\/?[^/]*$/, ''), syBase = (name) => name.split('/').pop();
const sySide = (side) => (side === 'here' ? 'This computer' : esc(syHost()));
const syOf = (p, name) => sySpots(p).filter((x) => x.files.includes(name));
// The files of a project in the order of the list, each once: the ones to choose in, the ones that merge by themselves, then per side by session.
function syGroups(p) {
  const m = SY.more[p.key], ask = [], auto = [], seen = new Set(), ses = { here: [], there: [] };
  if (!m?.changes) return null;
  for (const g of m.changes) {
    const own = [];
    for (const f of g.files) { if (seen.has(f.name)) continue; seen.add(f.name); (!f.both ? own : syOf(p, f.name).length ? ask : auto).push(f); }
    if (own.length || g.count > g.files.length) ses[g.side].push({ ...g, files: own, more: g.count - g.files.length });
  }
  const az = (a, b) => a.name.localeCompare(b.name, 'en');
  return { ask: ask.sort(az), auto: auto.sort(az), here: ses.here, there: ses.there };
}
// Every choice of the ticked projects, in the order of the list.
const syAll = () => S.sync.projects.filter(syTicked).flatMap((p) => (syGroups(p)?.ask || []).flatMap((f) => syOf(p, f.name).map((x) => ({ key: p.key, name: f.name, id: x.id }))));
function syFirst() {
  const want = S.sync.projects.find((p) => p.id && p.id === SY.want); SY.want = '';
  for (const p of want ? [want, ...S.sync.projects] : S.sync.projects) { const g = syNews(p) && !p.isNew && syGroups(p), f = g && (g.ask[0] || g.auto[0] || g.here[0]?.files[0] || g.there[0]?.files[0]); if (f) return { key: p.key, name: f.name }; }
  return null;
}
function sySelect(key, name, spot = '') {
  SY.sel = { key, name }; SY.to = spot; SY.open.add(key);
  const g = syGroups(syProj(key)), ses = g && ['here', 'there'].flatMap((s) => g[s]).find((x) => x.files.some((f) => f.name === name));
  if (ses) SY.open.add(`${key} ${ses.key}`);
  syLoad(); syPaint();
}
async function syLoad() {
  const { key, name } = SY.sel, k = `${key}\n${name}`, all = SY.files; if (all[k] && !all[k].error) return;
  all[k] = { busy: true };
  try { all[k] = await api('GET', `/api/sync/file?key=${encodeURIComponent(key)}&name=${encodeURIComponent(name)}`); } catch (e) { all[k] = { error: e.message }; }
  if (SY.d && SY.files === all) syPaint();
}
function syNext() { // the next open choice after the one last looked at
  const all = syAll(), at = all.findIndex((x) => x.id === SY.at && x.name === SY.sel?.name), next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((x) => !SY.picks[x.id]);
  if (next) { SY.at = next.id; SY.mode = 'compare'; sySelect(next.key, next.name, next.id); }
}

// Every choice of a project at once, for the side given. While some are open it takes only those, so what was picked by hand stays;
// with none open it takes all. 'back' puts the choices back as they were before that click.
function syEvery(p, v) {
  if (v === 'back') { SY.picks = SY.was.picks; SY.was = null; return syPaint(); }
  const open = sySpots(p).filter((x) => !SY.picks[x.id]);
  SY.was = { key: p.key, picks: { ...SY.picks } };
  for (const x of open.length ? open : sySpots(p)) SY.picks[x.id] = v;
  syPaint();
}
function syEveryBar(p) {
  const all = sySpots(p), left = syLeft(p), n = left || all.length; if (all.length < 2) return '';
  const say = left && left < all.length ? `The ${syNum(n)} left, all at once` : `All ${syNum(n)} at once`;
  const btn = (v) => { const on = all.every((x) => SY.picks[x.id] === v), name = sySide(v); return `<button type="button" class="btn sm" data-k="${esc(`e ${p.key} ${v}`)}" data-p="${esc(p.key)}" data-every="${v}" aria-pressed="${on}" title="Use ${name} for ${left && left < all.length ? 'the' : 'all'} ${pjCount(n, 'choice').replace(/^\d+/, syNum(n))}${left && left < all.length ? ' left' : ''}">${on ? ico('check') : ''}<span>${name}</span></button>`; };
  return `<div class="mg-every" role="group" aria-label="Every choice at once"><p>${say}${SY.was?.key === p.key ? `<button type="button" data-k="${esc(`e ${p.key} back`)}" data-p="${esc(p.key)}" data-every="back" title="Puts the choices back as they were before this click">Undo</button>` : ''}</p><div>${btn('here')}${btn('there')}</div></div>`;
}

function syFileRow(p, f) {
  const on = SY.sel?.key === p.key && SY.sel.name === f.name, own = syOf(p, f.name), left = own.filter((x) => !SY.picks[x.id]).length, dir = syDir(f.name);
  const mark = own.length ? (left ? `<em class="warn">${pjCount(left, 'choice')}</em>` : `<i class="ok" title="All chosen">${ico('check')}</i>`) : f.isNew ? '<em>New</em>' : '';
  return `<li><button type="button" class="mg-f" data-k="${esc(`f ${syKey(p, f.name)}`)}" data-p="${esc(p.key)}" data-file="${esc(f.name)}" title="${esc(f.name)}"${on ? ' aria-current="true"' : ''}><b>${esc(syBase(f.name))}</b><small>${esc(dir)}</small>${mark}</button></li>`;
}
function syRail(p) {
  const id = `sy-${esc(p.key)}`, here = projById(p.id), open = SY.open.has(p.key), g = open && syGroups(p), n = syNews(p), host = esc(syHost());
  const files = (l) => `<ul>${l.map((f) => syFileRow(p, f)).join('')}</ul>`, head = (t, c, sub) => `<h3>${t}<em>${c}</em></h3>${sub ? `<p>${sub}</p>` : ''}`;
  const sessions = (l) => l.map((s) => {
    const k = `${p.key} ${s.key}`, on = SY.open.has(k), likely = s.session && s.files.every((f) => !f.sure);
    return `<button type="button" class="mg-s" data-k="${esc(`s ${k}`)}" data-sy="${esc(k)}" aria-expanded="${on}">${ico('chevron')}<span>${s.session ? `<i>S-${s.session.code}</i> ${esc(s.session.title)}` : 'Not from a session'}${likely ? '<small>Likely, it was the only one at work then</small>' : ''}</span><em>${syNum(s.files.length + s.more)}</em></button>${on ? files(s.files) + (s.more ? `<p>and ${syNum(s.more)} more</p>` : '') : ''}`;
  }).join('');
  const notes = [
    ...p.working.map((s) => `<p class="warn">S-${s.code} is still working on it ${s.side === 'here' ? 'here' : `on ${host}`}. Better wait until it is done.</p>`),
    p.isNew && `<p>Goes to ${esc(p.path)}</p>`].filter(Boolean).join(''), gone = [p.gone.here && `<p>${syFiles(p.gone.here)} deleted here, kept on ${host}</p>`, p.gone.there && `<p>${syFiles(p.gone.there)} deleted on ${host}, kept here</p>`].filter(Boolean).map((x) => x.replace('<p>', '<p class="mg-rest">')).join('');
  const own = sySpots(p).length, left = syLeft(p), stop = saLast(p.id)?.state === 'brake' ? `<p class="warn">Auto sync stopped here: it would replace ${syFiles(saLast(p.id).over)}. Look through them, then sync it from here.</p>` : '';
  return `<section class="mg-p"><div class="mg-ph opt-in"><input type="checkbox" id="${id}" data-k="t ${esc(p.key)}" data-tick="${esc(p.key)}"${syTicked(p) ? ' checked' : ''} aria-label="Sync ${esc(p.name)}">
      <button type="button" data-k="${esc(`p ${p.key}`)}" data-sy="${esc(p.key)}" aria-expanded="${open}">${here ? projLogo(here, 20) : projLogoFrom({ ini: projIni(p.name), color: p.color, seed: p.name }, 20)}<b>${esc(p.name)}</b>${p.isNew ? '<span class="pill">New project</span>' : ''}<em>${syFiles(n)}</em>${ico('chevron')}</button></div>
    ${!g ? '' : `${stop}${notes}${g.ask.length ? head('Choose', left ? `${syNum(own - left)} of ${syNum(own)} done` : 'all done', 'Both sides changed the same lines') + syEveryBar(p) + files(g.ask) : ''}
      ${g.auto.length ? head('Joined for you', syNum(g.auto.length), 'Both sides changed, in different places') + files(g.auto) : ''}
      ${p.up ? head(`To ${host}`, syNum(p.up), 'Changed on this computer') + sessions(g.here) : ''}
      ${p.down ? head(`To this computer`, syNum(p.down), `Changed on ${host}`) + sessions(g.there) : ''}${gone}`}</section>`;
}

// What became of the lines of one side in a change: '+' they stay, '-' they go, '?' not picked yet.
function syFate(b, side) { const v = b.k === 'pick' ? SY.picks[b.id] : b.k; return !v ? '?' : v === 'both' || v === side ? '+' : '-'; }
const syCode = (line) => line.map(([t, own]) => (own ? `<mark>${esc(t)}</mark>` : esc(t))).join('') || ' ';
const syLines = (l, from, fate = '') => l.map((x, i) => `<div class="mg-l"><span class="ln">${from + i}</span><span class="sg">${fate === '-' ? '−' : fate}</span><code>${typeof x === 'string' ? esc(x) || ' ' : syCode(x)}</code></div>`).join('');
const FATE = { '+': 'stay', '-': 'goes', '?': 'ask' };
function syBar(f, b, i, n) { // the question above a choice
  const p = syProj(SY.sel.key), v = SY.picks[b.id], x = sySpots(p).find((s) => s.id === b.id), others = (x?.files || []).filter((o) => o !== f.name), whole = !!f.whole;
  const lone = whole ? '' : !b.here.length ? 'there' : !b.there.length ? 'here' : '', other = lone === 'here' ? 'there' : 'here', host = esc(syHost()), it = lone === 'here' ? 'this computer' : host;
  const btn = (val, text) => `<button type="button" class="btn sm" data-k="c ${b.id} ${val}" data-pick="${b.id}" data-v="${val}" aria-pressed="${v === val}">${v === val ? ico('check') : ''}${text}</button>`;
  const say = lone ? `Only ${it} has ${(b[lone].length + b.cut) === 1 ? 'this line' : 'these lines'}` : whole ? 'Both sides changed this file, and it can only be taken as a whole' : 'Both sides changed this part';
  return `<div class="mg-bar${v ? ' done' : ''}" data-bar="${b.id}"><span><b>Choice ${i} of ${n}</b> ${say}${others.length ? ` <small title="${esc(others.join('\n'))}">Also counts for ${others.length === 1 ? esc(syBase(others[0])) : `${others.length} other files`}</small>` : ''}</span>
    <span class="mg-btns" role="group" aria-label="Choice ${i}">${lone ? btn(lone, 'Keep it') + btn(other, 'Leave it out') : btn('here', 'Use this computer') + btn('there', `Use ${host}`) + (whole ? '' : btn('both', 'Keep both'))}</span></div>`;
}
const sySkip = (n) => `<div class="mg-gap">${pjCount(n, 'line').replace(/^\d+/, syNum(n))} the same on both sides</div>`;
const syCut = (b) => (b.cut ? `<div class="mg-gap">and ${syNum(b.cut)} more lines</div>` : '');
function syCompare(f, picks) {
  const one = !f.here || !f.there; let i = 0;
  return f.blocks.map((b) => {
    if (b.k === 'skip') return sySkip(b.n);
    if (b.k === 'same') return one ? syLines(b.lines, b.h) : `<div class="mg-two"><div>${syLines(b.lines, b.h)}</div><div>${syLines(b.lines, b.t)}</div></div>`;
    const half = (side, from) => { const fate = syFate(b, side), l = b[side]; return `<div class="${l.length ? FATE[fate] : 'none'}">${syLines(l, from, fate)}</div>`; };
    const bar = b.k === 'pick' && !f.whole ? syBar(f, b, ++i, picks.length) : '';
    return `${bar}${one ? half(f.here ? 'here' : 'there', 1) : `<div class="mg-two">${half('here', b.h)}${half('there', b.t)}</div>`}${syCut(b)}`;
  }).join('');
}
function syResult(f, picks) { // the file as it will be
  let n = 1, i = 0;
  const put = (l, fate = '') => { const html = l.length ? `<div class="${fate ? 'stay' : ''}">${syLines(l, n, fate)}</div>` : ''; n += l.length; return html; };
  return f.blocks.map((b) => {
    if (b.k === 'skip') { n += b.n; return sySkip(b.n); }
    if (b.k === 'same') return put(b.lines);
    const v = b.k === 'pick' ? SY.picks[b.id] : b.k; if (b.k === 'pick' && !f.whole) i++;
    if (!v) return `<div class="mg-gap ask">${f.whole ? 'Not chosen yet' : `Choice ${i} of ${picks.length} is not made yet`}</div>`;
    const html = v === 'both' ? put(b.here, '+') + put(b.there, '+') : put(b[v], '+'); n += b.cut && b[v]?.length ? b.cut : 0; return html + syCut(b);
  }).join('');
}
function syPane() { // -> [head, body]
  const { key, name } = SY.sel || {}, p = key && syProj(key), f = p && SY.files[`${key}\n${name}`]; if (!p) return ['', ''];
  const host = esc(syHost()), picks = f?.blocks ? [...new Set(f.blocks.filter((b) => b.k === 'pick').map((b) => b.id))] : [], left = picks.filter((x) => !SY.picks[x]).length;
  const ready = f && !f.busy && !f.error, one = ready && (!f.here || !f.there), result = SY.mode === 'result' && ready && f.blocks && !one;
  const say = !ready ? '' : f.whole ? 'Pick which version stays on both sides.' : f.kind === 'up' ? (f.there ? `Changed on this computer. ${host} gets this version.` : `New on this computer. It is added on ${host}.`) : f.kind === 'down' ? (f.here ? `Changed on ${host}. This computer gets that version.` : `New on ${host}. It is added on this computer.`)
    : picks.length ? `Both sides changed this file. ${left ? `Choose at the ${left === 1 ? 'amber part' : `${left} amber parts`}, the rest is joined for you.` : 'Everything is chosen.'}` : 'Both sides changed this file, in different places. Luma joins them, nothing to choose.';
  const seg = ready && f.blocks && !one ? `<div class="seg mg-seg" role="group" aria-label="Show"><button type="button" data-k="m c" data-mode="compare"${result ? '' : ' class="on"'} aria-pressed="${!result}">Compare</button><button type="button" data-k="m r" data-mode="result"${result ? ' class="on"' : ''} aria-pressed="${result}">Result</button><span class="thumb"></span></div>` : '';
  const all = picks.length > 1 ? `<span class="mg-btns"><button type="button" class="btn sm quiet" data-k="a h" data-all="here">All from this computer</button><button type="button" class="btn sm quiet" data-k="a t" data-all="there">All from ${host}</button></span>` : '';
  const who = (side) => { // which session, and what it did
    const l = f.by[side] || [], v = f.whole ? SY.picks[f.whole] : f.kind === 'up' ? 'here' : f.kind === 'down' ? 'there' : '', gone = !f[side], stays = v && !gone ? `<em class="${v === side ? 'ok' : 'bad'}">${v === side ? 'kept' : 'replaced'}</em>` : '';
    return `<div><b>${sySide(side)}${stays}</b>${l.map((s) => `<p title="${esc(s.note)}"><i>S-${s.code}</i> ${esc(s.title)}${s.sure ? '' : ' (likely)'}${s.note ? `<small>${esc(s.note)}</small>` : ''}</p>`).join('') || `<p>${gone ? 'Not here yet' : f.kind === 'both' || (f.kind === 'up') === (side === 'here') ? 'Not from a session' : 'Not changed'}</p>`}</div>`;
  };
  const head = `<div class="mg-fh"><h3>${esc(syBase(name))}<small>${esc(syDir(name))}</small></h3>${all}${seg}</div>
    ${ready ? `<p class="mg-say"><span>${say}</span><span class="mg-key"><i class="stay">+</i>kept<i class="goes">−</i>not kept${picks.length || f.whole ? '<i class="ask">?</i>your choice' : ''}</span></p>${result ? '' : `<div class="mg-who${one ? ' one' : ''}">${one ? who(f.here ? 'here' : 'there') : who('here') + who('there')}</div>`}` : ''}`;
  if (!ready) return [head, f?.error ? `<p class="mg-none">${esc(f.error)}</p>` : `<div class="mg-wait" role="status" aria-label="Loading the file">${'<span class="sy-sk"></span>'.repeat(8)}</div>`];
  const info = (v) => `${refBytes(v.size)}, saved ${new Date(v.time * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  const bar = f.whole ? syBar(f, { id: f.whole, here: [1], there: [1], cut: 0 }, 1, 1) : '';
  if (f.blocks) return [head, result ? syResult(f, picks) : bar + syCompare(f, picks)];
  const pic = (side) => (f[side] ? `<figure class="${FATE[syFate({ k: f.whole ? 'pick' : f.kind === 'up' ? 'here' : 'there', id: f.whole }, side)]}">${f.images ? `<img src="${f.images[side]}" alt="${esc(syBase(name))}, ${sySide(side)}">` : ''}<figcaption>${info(f[side])}</figcaption></figure>` : '');
  return [head, `${bar}${f.why ? `<p class="mg-none">${esc(f.why)}</p>` : ''}<div class="mg-pics${one ? ' one' : ''}">${pic('here')}${pic('there')}</div>`];
}
// New content keeps the keyboard on the control it was on.
function syPut(el, html) {
  if (el._h === html) return false;
  const k = el.contains(document.activeElement) ? document.activeElement.dataset.k : '', top = el.scrollTop;
  pjSet(el, html); el.scrollTop = top;
  if (k) $(`[data-k="${CSS.escape(k)}"]`, el)?.focus({ preventScroll: true });
  return true;
}
function syMerge(box) {
  const list = S.sync.projects, news = list.filter((p) => syNews(p) || p.isNew), same = list.filter((p) => !news.includes(p));
  if (!SY.sel || !syProj(SY.sel.key)) { const f = syFirst(); if (f) return sySelect(f.key, f.name); }
  if (!$('.mg-rail', box)) { box._h = ''; box.innerHTML = '<nav class="mg-rail" aria-label="Files"></nav><section class="mg-pane" aria-label="The open file"><header></header><div class="mg-code" tabindex="0" aria-label="Both versions"></div></section>'; }
  const [head, body] = syPane(), code = $('.mg-code', box), id = JSON.stringify([SY.sel, SY.mode]);
  const rest = [same.length && `The same on both sides: ${same.map((p) => esc(p.name)).join(', ')}`, S.sync.only.length && `Only on this computer, not touched: ${S.sync.only.map(esc).join(', ')}`].filter(Boolean).map((t) => `<p class="mg-rest">${t}</p>`).join('');
  syPut($('.mg-rail', box), news.map(syRail).join('') + rest);
  if (syPut($('.mg-pane > header', box), head)) segThumb($('.mg-seg', box));
  syPut(code, body || '<p class="mg-none">Open a project on the left and pick a file.</p>');
  if (code._id !== id) { code._id = id; code.scrollTop = 0; }
  const bar = SY.to && $(`[data-bar="${SY.to}"]`, code);
  if (bar) { SY.to = ''; code.scrollTop += bar.getBoundingClientRect().top - code.getBoundingClientRect().top - 48; $('button', bar).focus({ preventScroll: true }); $(`.mg-f[aria-current]`, box)?.scrollIntoView({ block: 'nearest' }); }
}

const syInside = (p) => (p.failedCount ? `<ul class="sy-files" tabindex="0" aria-label="${esc(p.key)} failed">${p.failed.map((f) => `<li><span>${esc(f.name)}</span><em class="bad">${esc(f.why)}</em></li>`).join('')}${p.failedCount > p.failed.length ? `<li class="more">and ${syNum(p.failedCount - p.failed.length)} more</li>` : ''}</ul>` : '');
function syRow(p) {
  const inner = syInside(p), open = !!inner && SY.open.has(p.key);
  const here = projById(p.id);
  const mark = p.state === 'done' && !p.failedCount ? `<i class="ok">${ico('check')}</i>` : p.state === 'error' || p.failedCount ? `<i class="bad">${ico('alert')}</i>` : p.state === 'pull' ? '<i><span class="up-spin"></span></i>' : '<i></i>';
  return `<div class="sy-row${p.state ? '' : ' same'}${open ? ' is-open' : ''}">
    <div class="sy-r">${mark}${here ? projLogo(here, 24) : projLogoFrom({ ini: projIni(p.name), color: p.color, seed: p.name }, 24)}
      <span class="sy-t"><b>${esc(p.name)}</b><small>${syLine(p)}</small></span>
      ${inner ? `<button type="button" class="btn sm quiet sy-more" data-sy="${esc(p.key)}" aria-expanded="${open}">${open ? 'Hide' : 'Show'} files</button>` : ''}
    </div>
    ${p.state === 'pull' && p.total ? `<div class="sy-bar"><s style="transform:scaleX(${(p.got / p.total).toFixed(3)})"></s></div>` : ''}
    ${open ? `<div class="sy-in">${inner}</div>` : ''}
  </div>`;
}
function syPaint() {
  const d = SY.d, s = S.sync; if (!d) return;
  for (const b of $$('.sy-tabs button', d)) { b.classList.toggle('on', b.dataset.tab === SY.tab); b.setAttribute('aria-pressed', b.dataset.tab === SY.tab); }
  segThumb($('.sy-tabs', d));
  if (SY.tab === 'auto') return saPaint(d);
  const list = s.projects, news = list.filter((p) => syNews(p) > 0 || p.isNew), pick = list.filter(syTicked), bad = list.some((p) => p.state === 'error' || p.failedCount), left = pick.reduce((n, p) => n + syLeft(p), 0), own = pick.reduce((n, p) => n + sySpots(p).length, 0), wide = s.phase === 'ready' && !!news.length;
  const host = esc(syHost());
  const [title, text] = {
    pulling: ['Syncing', 'You can close this and keep working. Luma tells you when it is done.'],
    undoing: ['Taking the sync back', 'You can close this and keep working. Luma tells you when it is done.'],
    done: bad ? ['Not everything came along', 'What is named below was left as it was. Check again to bring it along.'] : ['Both sides have the same version', 'A page that is open in Luma shows the new version after a reload.'],
    undone: bad ? ['Not everything went back', 'What is named below was left as it is.'] : ['The sync is taken back', `This computer and ${host} are as they were before it.${list.some((p) => S.autoSync?.projects[p.id]?.why === 'undo') ? ' Auto sync stays off there until you turn it on again.' : ''}`],
    ready: news.length ? [`Merge this computer and ${host}`, own ? `${left ? `In ${pjCount(own, 'place')} both sides changed the same lines. Choose what stays there` : 'All choices are made'}. Everything else is joined by itself, and nothing is deleted.` : 'Nothing to choose: the newest work of both sides is joined by itself, and nothing is deleted.'] : ['Everything is up to date', `This computer and ${host} have the same project files.`],
    error: [`Could not check ${host}`, `${esc(s.error)}. Nothing was changed.`],
  }[s.phase] || [`Checking ${host}`, 'Comparing every project on both sides. Nothing changes yet.'];
  pjSet($('.m-t', d), title); pjSet($('.m-p', d), text);
  const wait = `<div class="sy-row"><div class="sy-r"><i></i><span class="sy-sk l"></span><span class="sy-t"><span class="sy-sk"></span><span class="sy-sk s"></span></span></div></div>`;
  const only = s.phase === 'ready' && s.only.length ? `<p class="sy-only">Only on this computer, not touched: ${s.only.map(esc).join(', ')}</p>` : '';
  const box = $('.sy-list', d), html = s.phase === 'checking' || s.phase === 'idle' ? wait.repeat(3) : wide ? 'wide' : list.map(syRow).join('') + only;
  d.classList.toggle('wide', wide);
  if (wide) syMerge(box);
  else if (box._h !== html) { // the list keeps its place, the keyboard its control
    const a = box.contains(document.activeElement) && document.activeElement.dataset.sy, top = box.scrollTop;
    pjSet(box, html); box.scrollTop = top;
    if (a) $(`[data-sy="${CSS.escape(a)}"]`, box)?.focus({ preventScroll: true });
  }
  box.hidden = !html;
  const shut = $('[data-sy="close"]', d), go = $('[data-sy="go"]', d), undo = $('[data-sy="undo"]', d), next = $('[data-sy="next"]', d);
  next.hidden = !wide || !left;
  undo.hidden = !s.undo || syBusy() || s.phase === 'checking'; if (s.undo) undo.title = `Puts ${s.undo.names.join(', ')} back on both sides as before the sync of ${ago(s.undo.at)}`;
  pjSet(shut, s.phase === 'ready' && news.length ? 'Cancel' : 'Close');
  const again = s.phase === 'error' || s.phase === 'undone' || (s.phase === 'done' && bad);
  go.hidden = !(again || (s.phase === 'ready' && news.length));
  pjSet(go, again ? 'Check again' : left ? `${pjCount(left, 'choice')} left` : `${ico('sync')}${pick.some((p) => p.both) ? 'Merge' : 'Sync'} ${pjCount(pick.length, 'project')}`);
  go.disabled = !again && (!pick.length || left > 0);
  if (d.open && !d.contains(document.activeElement)) shut.focus(); // the button it was on is gone
}
