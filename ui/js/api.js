// ---- api -----------------------------------------------------------------------------
async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
// act: an optional button on the toast, { label, run }; such a toast stays a little longer.
function toast(msg, err, act) {
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.innerHTML = `${ico(err ? 'alert' : 'check')}<span>${esc(msg)}</span>${act ? `<button type="button" class="toast-act">${esc(act.label)}</button>` : ''}`;
  const out = () => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
  if (act) $('.toast-act', el).onclick = () => { out(); act.run(); };
  $('#toasts').appendChild(el);
  setTimeout(out, err ? 5000 : act ? 6500 : 3200);
}
function busy(btn, on) { if (!btn) return; btn.classList.toggle('busy', !!on); btn.disabled = !!on; }

// ---- modal: the console's own confirm, never the browser's ------------------------------
// actions run left to right; one may be `lead` (pushed to the far left), one `focus` (gets focus).
// Escape and a click outside resolve 'cancel'.
function modal({ title, body = '', icon = 'alert', tone = 'warn', actions }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = `modal ${tone}`;
    d.setAttribute('aria-labelledby', 'm-title');
    d.innerHTML = `<div class="m-card">
      <div class="m-in"><span class="m-ic">${ico(icon)}</span><div class="m-b"><h2 class="m-t" id="m-title">${esc(title)}</h2>${body ? `<p class="m-p">${body}</p>` : ''}</div></div>
      <div class="m-act">${actions.map((a) => `<button type="button" class="btn ${a.kind || ''}${a.lead ? ' lead' : ''}" data-a="${a.id}">${a.icon ? ico(a.icon) : ''}${esc(a.label)}</button>`).join('')}</div>
    </div>`;
    document.body.appendChild(d);
    let done = false;
    const close = (v) => {
      if (done) return; done = true; resolve(v);
      d.classList.add('out'); setTimeout(() => { d.close(); d.remove(); }, 140);
    };
    d.addEventListener('cancel', (e) => { e.preventDefault(); close('cancel'); });
    d.addEventListener('click', (e) => { if (e.target === d) return close('cancel'); const b = e.target.closest('[data-a]'); if (b) close(b.dataset.a); });
    d.showModal();
    const f = actions.find((a) => a.focus); (f ? d.querySelector(`[data-a="${f.id}"]`) : d.querySelector('.m-act .btn:last-child'))?.focus();
  });
}
const confirmDelete = (title, body, label = 'Delete', icon = 'trash') => modal({ title, body: esc(body), icon, tone: 'danger', actions: [{ id: 'cancel', label: 'Cancel', focus: true }, { id: 'ok', label, kind: 'destroy', icon }] }).then((a) => a === 'ok');

// A folder on the computer Luma runs on: Windows' own dialog, opened by the server. Elsewhere (a Linux server has no
// desktop to open one on) the path is typed. { start, title, ok } -> { path }, null when cancelled.
const pickFolder = (opts = {}) => (S.meta?.folderDialog === false ? typeFolder(opts) : api('POST', '/api/pick-folder', opts));
function typeFolder({ start = '', title = 'Folder for new sessions', ok = 'Use this folder' }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal info';
    d.setAttribute('aria-labelledby', 'fp-title');
    d.innerHTML = `<form class="m-card" novalidate>
      <div class="m-in"><span class="m-ic">${ico('folder')}</span><div class="m-b fp-b"><h2 class="m-t" id="fp-title">${esc(title)}</h2>
        <label class="m-p" for="fp-path">Full path on the computer Luma runs on</label>
        <input type="text" id="fp-path" value="${esc(start)}" placeholder="/home/you/project" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="fp-err">
        <p class="fp-err" id="fp-err" role="alert"></p></div></div>
      <div class="m-act"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">${esc(ok)}</button></div>
    </form>`;
    document.body.appendChild(d);
    const input = $('#fp-path', d), err = $('#fp-err', d), go = $('[type=submit]', d);
    let done = false;
    const close = (path) => {
      if (done) return; done = true; resolve({ path });
      d.classList.add('out'); setTimeout(() => { d.close(); d.remove(); }, 140);
    };
    const say = (text) => { err.textContent = text; input.setAttribute('aria-invalid', String(!!text)); };
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-cancel]')) close(null); });
    input.addEventListener('input', () => say(''));
    $('form', d).addEventListener('submit', async (e) => {
      e.preventDefault();
      const path = input.value.trim().replace(/(.)\/+$/, '$1');
      if (!path) { say('Type the path of a folder.'); return input.focus(); }
      busy(go, true);
      let kind = '', failed = '';
      try { kind = (await api('POST', '/api/path-info', { targets: [path] })).kinds[0]; } catch (e2) { failed = e2.message; }
      busy(go, false);
      if (kind === 'folder') return close(path);
      say(failed || (kind === 'path' ? 'That is a file. Type the path of a folder.' : !path.startsWith('/') ? 'Start with / and give the full path.' : 'This folder was not found.'));
      input.focus();
    });
    d.showModal(); input.focus(); input.select();
  });
}

// ---- unsaved edits: Teams and Crew keep a working copy until Save ------------------------
// Each editor registers how to save itself and what to call itself; leaving asks first.
const EDITING = { team: null, crew: null, project: null };
function setDirty(kind, on = true) { S[kind + 'Dirty'] = on; syncSaveBtn(kind); }
function syncSaveBtn(kind) {
  const save = document.querySelector(`form[data-kind="${kind}"] :is(.dhead, .pj-head) [type="submit"]`);
  if (!save || save.classList.contains('busy')) return;
  if (save.dataset.create) { save.disabled = [...save.form.querySelectorAll('[required]')].some((i) => !i.value.trim()); return; } // Create waits for the name
  const d = !!S[kind + 'Dirty'];
  save.disabled = !d;
  save.classList.toggle('primary', d); save.classList.toggle('saved', !d);
  save.innerHTML = `${ico('check')}${d ? 'Save changes' : 'Saved'}`;
  const go = document.querySelector(`form[data-kind="${kind}"] :is(.dhead, .pj-head) [data-go]`);
  if (go) go.classList.toggle('primary', !d);
}
const editorKind = (view) => (view === 'teams' ? 'team' : view === 'crew' ? 'crew' : view === 'projects' ? 'project' : null);
async function leaveEditor(kind) {
  if (!kind || !S[kind + 'Dirty']) return true;
  const e = EDITING[kind] || { noun: 'item', name: '' };
  const a = await modal({
    title: e.name ? `Save changes to ${e.name}?` : `Create this ${e.noun}?`,
    body: e.name ? `You changed this ${e.noun} but have not saved it. If you leave now, the changes are lost.` : `This ${e.noun} is not created yet. If you leave now, it is lost.`,
    icon: 'filepen',
    actions: [
      { id: 'discard', label: e.name ? 'Discard changes' : 'Discard', kind: 'danger', lead: true },
      { id: 'cancel', label: 'Keep editing' },
      { id: 'save', label: e.name ? 'Save changes' : `Create ${e.noun}`, kind: 'primary', icon: 'check', focus: true },
    ],
  });
  if (a === 'save') return (await e.save?.()) === true;
  if (a === 'discard') { S[kind + 'Dirty'] = false; return true; }
  return false;
}
// Start a run / session from an editor with edits: the run uses what is saved.
async function startFromEditor(kind, go) {
  if (!S[kind + 'Dirty']) return go();
  const e = EDITING[kind];
  const a = await modal({
    title: 'Start with unsaved changes?',
    body: `The run uses the saved ${e.noun}. Save first to run with what you changed.`,
    icon: 'play',
    actions: [
      { id: 'skip', label: 'Start without saving', kind: 'quiet', lead: true },
      { id: 'cancel', label: 'Keep editing' },
      { id: 'save', label: 'Save and start', kind: 'primary', icon: 'check', focus: true },
    ],
  });
  if (a === 'cancel') return;
  if (a === 'save' && !(await e.save())) return;
  S[kind + 'Dirty'] = false;
  go();
}
// Editor head: delete sits quiet at the far left behind a rule, away from Save. Lime marks the next step:
// the main action while everything is saved, Save once something changed.
function headActions({ del, go, saveId, isNew, noun }) {
  const d = del ? `<button class="btn icon quiet del" type="button" id="${del.id}" title="${del.title}" aria-label="${del.title}">${ico('trash')}</button><span class="vrule" aria-hidden="true"></span>` : '';
  const g = go ? `<button class="btn" type="button" id="${go.id}" data-go>${ico(go.icon)}${go.label}</button>` : '';
  const s = isNew
    ? `<button class="btn save primary" type="submit" id="${saveId}" data-create="1">${ico('check')}Create ${noun}</button>`
    : `<button class="btn save saved" type="submit" id="${saveId}" disabled>${ico('check')}Saved</button>`;
  return `<div class="btnrow head-act">${d}${g}${s}</div>`;
}
addEventListener('beforeunload',(e) => { if (S.teamDirty || S.crewDirty || S.projectDirty) { e.preventDefault(); e.returnValue = ''; } });

