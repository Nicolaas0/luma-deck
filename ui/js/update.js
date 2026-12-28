// ---- updating Luma: one item in the footer, there only when a newer release exists (server/updater.js) ----------------
// Update to 0.2.0 -> Downloading… (work goes on) -> Restart to update -> Luma closes, swaps and opens again.
const UPDATE_BUSY = { download: 'Downloading update', install: 'Installing update', test: 'Testing update', restart: 'Restarting' };

function updateArrived(u) { S.update = u; paintUpdate(); }
function paintUpdate() {
  const b = $('#tb-update'), u = S.update;
  if (!b) return;
  const busyNow = UPDATE_BUSY[u?.phase], show = !!u && (busyNow || u.phase === 'ready' || u.available);
  b.hidden = !show;
  if (!show) return;
  const bad = !busyNow && u.phase !== 'ready' && u.error;
  const text = busyNow || (u.phase === 'ready' ? 'Restart to update' : bad ? 'Update failed' : `Update to ${u.latest}`);
  b.classList.toggle('bad', !!bad);
  b.setAttribute('aria-disabled', busyNow ? 'true' : 'false');
  b.title = busyNow ? `Luma ${u.latest}. You can keep working.` : `You have Luma ${u.version}`;
  b.innerHTML = `${busyNow ? '<span class="up-spin"></span>' : ico(bad ? 'alert' : u.phase === 'ready' ? 'restart' : 'download')}<span>${esc(text)}</span>`;
  b.onclick = busyNow ? null : u.phase === 'ready' ? restartToUpdate : getUpdate;
}

async function getUpdate() {
  const u = S.update, link = `<a href="${esc(u.url)}" target="_blank" rel="noopener">What is new</a>`;
  const a = await modal({
    title: u.error ? 'The update did not work' : `Update Luma to ${u.latest}?`,
    body: u.error ? `${esc(u.error)}<br><br>You are still on ${esc(u.version)} and nothing changed.` : `You have ${esc(u.version)}. The download runs in the background and you can keep working. Nothing changes until you restart. ${link}`,
    icon: u.error ? 'alert' : 'download', tone: 'warn',
    actions: [{ id: 'cancel', label: 'Not now' }, { id: 'ok', label: u.error ? 'Try again' : 'Download update', kind: 'primary', icon: 'download', focus: true }],
  });
  if (a !== 'ok') return;
  try { updateArrived(await api('POST', '/api/update/prepare')); } catch (e) { toast(e.message, true); }
}

async function restartToUpdate() {
  const n = S.sessions.filter((s) => LIVE.includes(s.status)).length;
  const a = await modal({
    title: `Restart Luma to update to ${S.update.latest}?`,
    body: `Luma closes and opens again by itself. ${n ? `${n} session${n === 1 ? ' is' : 's are'} running and will stop. You can resume ${n === 1 ? 'it' : 'them'} afterwards.` : 'No session is running.'}`,
    icon: 'restart', tone: 'warn',
    actions: [{ id: 'cancel', label: 'Later', focus: true }, { id: 'ok', label: 'Restart and update', kind: 'primary', icon: 'restart' }],
  });
  if (a !== 'ok') return;
  try {
    const { boot } = await api('POST', '/api/update/apply');
    // In the app the window closes now. In a browser tab the page waits for the server that comes back.
    for (const until = Date.now() + 180000; Date.now() < until;) {
      await new Promise((ok) => setTimeout(ok, 700));
      const now = await fetch('/api/state').then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (now && now.boot !== boot) return location.reload();
    }
    throw new Error('Luma did not come back within 3 minutes. See data/update/update.log.');
  } catch (e) { toast(e.message, true); }
}

// After the restart: said once, also when the old version had to be put back.
function updateSaid(u) {
  const l = u?.last;
  if (!l || localStorage.getItem('luma.updateSaid') === String(l.at)) return;
  localStorage.setItem('luma.updateSaid', String(l.at));
  if (l.ok) toast(`Luma is updated to ${l.to}`);
  else modal({ title: `Luma is still on ${l.from}`, body: `The update to ${esc(l.to)} did not work, so the old version was put back. ${esc(l.error)}`, icon: 'alert', tone: 'warn', actions: [{ id: 'cancel', label: 'Close', focus: true }] });
}
