// ---- Auto sync (server/sync-auto.js): the second tab of Sync all, the item in the footer and the notification ----------
// The tab: a switch per project, what came of its last sync, a project that is new on the server, and the syncs of the last week, each
// with Undo. The footer shows an item while it syncs, when something waits for the owner, or after an hour without luck; else nothing.
const SA = { view: null, busy: false, again: false };
const saOf = (id) => S.autoSync?.projects[id];
const saLast = (id) => (id && saOf(id)?.on ? saOf(id).last : null);

function autoSyncArrived(a) {
  S.autoSync = a; saFooter();
  if (SY.d && SY.tab === 'auto') { syPaint(); saLoad(); }
}
// One notification for all that one sync found.
function autoSyncSaid(list) {
  const say = (x) => (x.kind === 'fail' ? `It has not worked for an hour: ${x.error}` : x.kind === 'brake' ? `${x.name}: stopped, it would replace ${syFiles(x.n)}` : `${x.name}: ${syFiles(x.n)} to choose`), text = list.map(say).join('. ');
  if (!document.hidden && !SY.d) toast(`Auto sync. ${text}`, list[0].kind !== 'choose', { label: 'Show', run: () => saGo(list[0].id) });
  if (S.booted) notify(text, 'sync');
}

// What the footer says, the most urgent first. id: the project it is about, '' when the switches are the place to look.
function saNow() {
  const a = S.autoSync; if (!a || !syCan()) return null;
  const on = (S.projects || []).filter((p) => saLast(p.id)), list = [
    ...(a.failing ? [{ kind: 'bad', text: 'Auto sync fails', title: `Not since ${svAt(a.failing.since)}: ${a.failing.error}` }] : []),
    ...on.filter((p) => saLast(p.id).state === 'brake').map((p) => ({ kind: 'ask', id: p.id, text: `${p.name}: sync stopped`, title: `It would replace ${syFiles(saLast(p.id).over)}` })),
    ...on.filter((p) => saLast(p.id).held && saLast(p.id).state !== 'brake').map((p) => ({ kind: 'ask', id: p.id, text: `${p.name}: ${syFiles(saLast(p.id).held)} to choose`, title: 'Both sides changed the same lines' })),
    ...a.fresh.filter((p) => !a.joining.includes(p.key)).map((p) => ({ kind: 'ask', text: `${p.name}: new on ${syHost()}`, title: 'Bring it here and keep it synced?' }))];
  if (list.length) return { ...list[0], more: list.length - 1 };
  const n = a.going.length + a.joining.length;
  return n || syBusy() ? { kind: 'busy', show: !n, text: n === 1 && a.going[0] ? `Syncing ${projById(a.going[0])?.name || ''}` : 'Syncing', title: 'You can keep working', more: 0 } : null;
}
function saFooter() {
  const el = $('#sb-sync'), x = saNow(); if (!el) return;
  ftSet(el, x ? `<button type="button" class="sb-it sb-${x.kind}" title="${esc(x.title)}" aria-label="${esc(`${x.text}. ${x.title}`)}">${x.kind === 'busy' ? '<span class="up-spin"></span>' : ico('alert')}<span class="sb-st">${esc(x.text)}</span>${x.more ? `<span>+${x.more}</span>` : ''}</button>` : '');
}
function saGo(id = '') { // the merge screen on that project, or the switches
  if (!id) return syncOpen(false, 'auto');
  SY.want = id; SY.sel = null; SY.looked = false;
  syncOpen();
}

// ---- the tab -------------------------------------------------------------------------------------------------------------
async function saLoad() {
  if (SA.busy) { SA.again = true; return; }
  SA.busy = true;
  try { SA.view = await api('GET', '/api/sync/auto'); } catch (e) { SA.view = { error: e.message, list: [], only: [], history: [] }; }
  SA.busy = false;
  if (SA.again) { SA.again = false; return saLoad(); }
  if (SY.d && SY.tab === 'auto') syPaint();
}
async function saSwitch(box) {
  const id = box.dataset.auto, on = box.checked, p = SA.view.list.find((x) => (x.id || x.key) === id); if (!p) return;
  if (p.isNew) return saJoin(p.key, true);
  const slid = new Promise((r) => setTimeout(r, 220)); // the new list would cut the slide off
  SA.busy = true; let a = null;
  try { a = await api('POST', '/api/sync/auto', { id, on }); } catch (e) { box.checked = !on; toast(e.message, true); }
  await slid; SA.busy = SA.again = false;
  autoSyncArrived(a || S.autoSync);
}
async function saJoin(key, yes) {
  const p = SA.view?.list.find((x) => x.key === key);
  try { const a = await api('POST', '/api/sync/join', { key, yes }); autoSyncArrived(a); if (yes) toast(`${p?.name || 'The project'} is here now and stays synced`); } catch (e) { toast(e.message, true); if (SY.d && SY.tab === 'auto') { $('.sy-list', SY.d)._h = ''; syPaint(); } }
}
async function saClick(what, id) {
  if (what === 'choose') return saGo(id);
  if (what === 'yes' || what === 'no') return saJoin(id, what === 'yes');
  const u = SA.view.history.find((h) => h.id === id); if (!u) return;
  const names = saNames(u), off = u.projects.filter((p) => saOf(p.id)?.on).map((p) => p.name);
  const a = await modal({ title: `Take back the sync of ${svAt(u.at)}?`, body: `${esc(names)} goes back on both sides to how it was. Files changed since then stay as they are.${off.length ? ` Auto sync for ${esc(off.join(', '))} turns off, else it would sync the same again.` : ''}`, icon: 'undo', actions: [{ id: 'cancel', label: 'Cancel', focus: true }, { id: 'ok', label: 'Undo this sync', kind: 'primary' }] });
  if (a === 'ok') syUndo(id);
}
const saNames = (u) => u.projects.map((p) => projById(p.id)?.name || p.name).join(', ');
// -> [what the row says under the name, its button]
function saSays(p) {
  const a = S.autoSync, x = saOf(p.id), l = saLast(p.id), t = (s, tone = '') => `<span${tone ? ` class="${tone}"` : ''}>${s}</span>`, go = (label) => `<button type="button" class="btn sm" data-k="${esc(`g ${p.id}`)}" data-sa="choose" data-id="${esc(p.id)}" aria-label="${label}, ${esc(p.name)}">${label}</button>`;
  if (p.isNew) return [a?.joining.includes(p.key) ? t('Bringing it here') : t(`Only on ${esc(syHost())}. Turned on, it is brought to ${esc(p.path)}`), ''];
  if (!x?.on) return [x?.why === 'undo' ? t('Off since you took a sync back. Turned on, it syncs that again') : '', ''];
  if (a.going.includes(p.id)) return [t('Syncing'), ''];
  if (!l) return [t('Syncs as soon as no session is at work in it'), ''];
  const later = l.later ? t(`${syFiles(l.later)} waiting for a session that is not done`) : '';
  if (l.state === 'error') return [t(`Did not work: ${esc(l.error)}. Luma tries again by itself`, 'bad'), ''];
  if (l.state === 'brake') return [t(`Stopped, it would replace ${syFiles(l.over)}`, 'warn'), go('Look')];
  if (l.held) return [t(`${syFiles(l.held)} changed on both sides in the same place`, 'warn') + later, go('Choose')];
  return [(l.failed ? t(`${syFiles(l.failed)} did not come along. Luma tries again by itself`, 'warn') : t(`Up to date, ${ago(l.at)}`)) + later, ''];
}
function saRow(p) {
  const a = S.autoSync, here = projById(p.id), id = p.id || p.key, going = a?.going.includes(p.id) || a?.joining.includes(p.key), ask = p.isNew && a?.fresh.some((x) => x.key === p.key), [say, btn] = saSays(p);
  const logo = here ? projLogo(here, 24) : projLogoFrom({ ini: projIni(p.name), color: p.color, seed: p.name }, 24);
  const end = going && p.isNew ? '<span class="up-spin"></span>' : ask ? ['no', 'yes'].map((v) => `<button type="button" class="btn sm${v === 'no' ? ' quiet' : ''}" data-k="${esc(`${v} ${p.key}`)}" data-sa="${v}" data-id="${esc(p.key)}" aria-label="${v === 'no' ? 'Leave' : 'Bring'} ${esc(p.name)}${v === 'no' ? ' there' : ' here'}">${v === 'no' ? 'No' : 'Bring it here'}</button>`).join('')
    : `${btn}<label class="switch"><input type="checkbox" role="switch" data-k="${esc(`a ${id}`)}" data-auto="${esc(id)}"${saOf(p.id)?.on ? ' checked' : ''} aria-label="Auto sync ${esc(p.name)}"><span></span></label>`;
  return `<div class="sy-row sa-row"><div class="sy-r">${logo}<span class="sy-t"><b>${esc(p.name)}</b><small>${ask && !going ? `<span>New on ${esc(syHost())}. Bring it to ${esc(p.path)} and keep it synced?</span>` : say}</small></span><span class="sa-end">${end}</span></div></div>`;
}
function saPaint(d) {
  const v = SA.view, a = S.autoSync, box = $('.sy-list', d), host = esc(syHost());
  d.classList.remove('wide'); box.hidden = false;
  pjSet($('.m-t', d), 'Auto sync');
  pjSet($('.m-p', d), 'A project that is on is synced by itself once no session is at work in it. You are asked only when both sides changed the same lines.');
  for (const k of ['undo', 'next', 'go']) $(`[data-sy="${k}"]`, d).hidden = true;
  pjSet($('[data-sy="close"]', d), 'Close');
  const wait = '<div class="sy-row"><div class="sy-r"><span class="sy-sk l"></span><span class="sy-t"><span class="sy-sk"></span><span class="sy-sk s"></span></span></div></div>';
  const bad = a?.failing ? `Not synced since ${svAt(a.failing.since)}: ${esc(a.failing.error)}. Luma keeps trying.` : v?.error ? `${host} did not answer: ${esc(v.error)}` : '';
  const hist = (v?.history || []).map((u) => `<li><time>${svAt(u.at)}</time><span>${esc(saNames(u))}${u.auto ? '' : '<small>Sync all</small>'}</span><em>${syFiles(u.projects.reduce((n, p) => n + p.count, 0))}</em><button type="button" class="btn sm quiet" data-k="u ${u.id}" data-sa="undo" data-id="${u.id}" aria-label="Undo the sync of ${svAt(u.at)}"${syBusy() ? ' disabled' : ''}>Undo</button></li>`).join('');
  const isAsk = (p) => p.isNew && a?.fresh.some((x) => x.key === p.key), list = v ? [...v.list.filter(isAsk), ...v.list.filter((p) => !isAsk(p))] : [];
  syPut(box, !v ? wait.repeat(3) : `${bad ? `<p class="sa-note bad" role="status">${bad}</p>` : ''}${list.map(saRow).join('')}${v.only.length ? `<p class="sy-only">Only on this computer, so there is nothing to sync with: ${v.only.map(esc).join(', ')}</p>` : ''}${hist ? `<h3 class="sa-h">Last 7 days</h3><ul class="sa-past">${hist}</ul>` : ''}`);
}
