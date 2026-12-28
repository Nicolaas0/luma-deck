/* Mods: the "Mods" box in a nakama's editor (reports/knowledge-mods-concept-2026-11-27.md, phase 1; server/mods.js).
   A mod is a pack of knowledge (an about, plus files, images, notes, links, paths and folders) kept in one library and
   installed on nakama. Installed mods that are on, and tied to the session's project or to none, ride along in the
   first message of a session. Everything here saves at once, outside the nakama form and its Save button.
   Loaded before the ui/js/ files; it uses their helpers (S, $, esc, ico, api, toast, busy, upsert, modal) only when
   called, and refs.js for the tray and the item look. */

let MOD_OPEN = null; // { nakamaId, modId }: the mod open in the editor below the list; kept across a repaint of the editor

const modById = (id) => (S.mods || []).find((m) => m.id === id);
const modScope = (m) => { if (!m.projectId) return 'All projects'; const p = (S.projects || []).find((x) => x.id === m.projectId); return p ? `Project ${p.name}` : 'Project not found'; };
const modCount = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const modUsers = (modId, exceptId) => S.nakama.filter((n) => n.id !== exceptId && (n.mods || []).some((s) => s.modId === modId)).map((n) => n.name);

function modsBox(n) {
  return `<div class="box" id="md-box">
    <div class="box-head"><h3>Mods</h3><span class="box-sub" id="md-sub"></span></div>
    <div class="help top">Knowledge packs: a project's flow, decisions, screenshots, files to read. ${n.name ? esc(n.name) : 'The aura'} gets the mods that are on in the first message of a session and judges the task against them. A mod tied to a project rides along only in that project's sessions.</div>
    ${n.id ? `<div id="md-list"></div>
    <div class="btnrow md-act"><span id="md-install"></span><button class="btn" type="button" id="md-new">${ico('plus')}New mod</button><span class="help">Saved at once. A change reaches the aura in its next session.</span></div>
    <div id="md-edit"></div>`
    : `<div class="help">Save the aura first, then add mods.</div>`}
  </div>`;
}

function wireMods(el, id) {
  if (!id) return;
  const me = () => S.nakama.find((x) => x.id === id);
  const slots = () => (me()?.mods || []).filter((s) => modById(s.modId));
  const setList = async (list, btn) => {
    busy(btn, true);
    try { upsert(S.nakama, await api('PUT', `/api/nakama/${id}/mods`, { mods: list })); draw(); return true; } catch (e) { toast(e.message, true); busy(btn, false); return false; }
  };

  // The rows: switch, name, scope, count, open, remove. Repainted freely; the open editor below is not touched.
  const draw = () => {
    const list = slots();
    const on = list.filter((s) => s.on).length;
    $('#md-sub', el).textContent = list.length ? `${modCount(list.length, 'mod')} · ${on} on` : 'No mods yet';
    $('#md-list', el).innerHTML = list.length ? `<div class="md-rows" role="list">${list.map((s) => {
      const m = modById(s.modId), open = MOD_OPEN?.nakamaId === id && MOD_OPEN.modId === m.id;
      return `<div class="md-row${s.on ? '' : ' off'}${open ? ' open' : ''}" role="listitem" data-mod="${esc(m.id)}">
        <label class="switch sm" title="${s.on ? 'On: rides along' : 'Off: stays out of sessions'}"><input type="checkbox" data-on ${s.on ? 'checked' : ''} aria-label="${esc(m.name)} on"><span></span></label>
        <i class="md-dot" style="--av:${esc(m.color || 'var(--text-4)')}" aria-hidden="true"></i>
        <button class="md-name" type="button" data-open aria-expanded="${open}"><b>${esc(m.name)}</b><small>${esc(modScope(m))} · ${modCount(m.items?.length || 0, 'item')}</small></button>
        <button class="ref-x" type="button" data-rm title="Remove from ${esc(me()?.name || 'this aura')}" aria-label="Remove ${esc(m.name)}">${ico('x')}</button>
      </div>`;
    }).join('')}</div>` : '';
    const rest = (S.mods || []).filter((m) => !list.some((s) => s.modId === m.id));
    $('#md-install', el).innerHTML = rest.length ? `<select id="md-pick" aria-label="Install a mod from the library"><option value="">Install a mod…</option>${rest.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} · ${esc(modScope(m))}</option>`).join('')}</select>` : '';
  };

  $('#md-list', el).onclick = async (ev) => {
    const row = ev.target.closest('[data-mod]'); if (!row) return;
    const modId = row.dataset.mod;
    if (ev.target.closest('[data-open]')) { openEditor(MOD_OPEN?.modId === modId && MOD_OPEN?.nakamaId === id ? null : modId); return; }
    const rm = ev.target.closest('[data-rm]');
    if (rm && await setList(slots().filter((s) => s.modId !== modId), rm)) {
      if (MOD_OPEN?.modId === modId) openEditor(null);
      toast(`${modById(modId)?.name || 'Mod'} removed from ${me()?.name}; it stays in the library`);
    }
  };
  $('#md-list', el).onchange = (ev) => {
    const box = ev.target.closest('[data-on]'); if (!box) return;
    const modId = ev.target.closest('[data-mod]').dataset.mod;
    setList(slots().map((s) => (s.modId === modId ? { ...s, on: box.checked } : s)));
  };
  $('#md-install', el).onchange = async (ev) => {
    const modId = ev.target.value; if (!modId) return;
    if (await setList([...slots(), { modId, on: true }])) toast(`${modById(modId)?.name} installed`);
  };
  $('#md-new', el).onclick = async (ev) => {
    const taken = new Set((S.mods || []).map((m) => m.name.toLowerCase()));
    let name = 'New mod';
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `New mod ${i}`;
    const b = ev.currentTarget; busy(b, true);
    try {
      const m = await api('POST', '/api/mods', { name, installOn: id });
      upsert(S.mods, m);
      const n = me(); if (n && !(n.mods || []).some((s) => s.modId === m.id)) n.mods = [...(n.mods || []), { modId: m.id, on: true }];
      draw(); openEditor(m.id, { focusName: true });
    } catch (e) { toast(e.message, true); }
    busy(b, false);
  };

  // The editor of one mod, under the list: name, project, about, items. Built once per open; it saves field by field.
  const openEditor = (modId, { focusName = false } = {}) => {
    MOD_OPEN = modId ? { nakamaId: id, modId } : null;
    const host = $('#md-edit', el);
    const m = modId && modById(modId);
    draw();
    if (!m) { host.innerHTML = ''; return; }
    const others = modUsers(m.id, id);
    host.innerHTML = `<div class="md-ed" data-mod="${esc(m.id)}">
      <div class="md-ed-head"><i class="md-dot" style="--av:${esc(m.color || 'var(--text-4)')}" aria-hidden="true"></i><b>${esc(m.name)}</b><span class="help">${others.length ? `Also on ${esc(others.join(', '))}: a change here reaches them too.` : `Only on ${esc(me()?.name || 'this aura')}.`}</span><button class="btn sm" type="button" id="md-close">Close</button></div>
      <div class="grid2">
        <div><label for="md-name">Name</label><input type="text" id="md-name" value="${esc(m.name)}" maxlength="40"></div>
        <div><label for="md-proj">Rides along in</label><select id="md-proj"><option value="">All projects</option>${(S.projects || []).map((p) => `<option value="${esc(p.id)}" ${p.id === m.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}${m.projectId && !(S.projects || []).some((p) => p.id === m.projectId) ? `<option value="${esc(m.projectId)}" selected>Project not found</option>` : ''}</select></div>
      </div>
      <label for="md-about">About <span class="hint-in">in your words</span></label><input type="text" id="md-about" value="${esc(m.about || '')}" maxlength="600" placeholder="e.g. How the shop app works: orders, stock, refunds">
      <label>Knowledge <span class="hint-in">flow files, specs, screenshots, decisions, links, a folder to read</span></label>
      <div id="md-items"></div>
      <textarea id="md-ta" class="pm-ta" placeholder="Paste a screenshot, a link, long text or code here, or drop files. Short text you type is saved as a note." aria-label="Add knowledge to ${esc(m.name)}"></textarea>
      <div id="md-tray"></div>
      <div class="btnrow pm-add"><button class="btn primary" type="button" id="md-add">${ico('plus')}Add</button><button class="btn" type="button" id="md-attach">${ico('paperclip')}Attach files</button><button class="btn" type="button" id="md-folder" title="Tag files or folders as context (Ctrl+Shift+E)">${ico('folder')}Tag files or folders</button><span class="help">Ctrl+Enter adds typed text.</span><button class="btn quiet sm del md-del" type="button" id="md-del">${ico('trash')}Delete mod</button></div>
    </div>`;
    wireEditor(host, m.id);
    if (focusName) { const i = $('#md-name', host); i.focus(); i.select(); }
  };

  const wireEditor = (host, modId) => {
    const mod = () => modById(modId);
    const items = $('#md-items', host);
    const drawItems = () => {
      const list = mod()?.items || [], dir = 'mod-' + modId;
      items.innerHTML = list.length ? `<div class="pm-items">${list.map((m) => {
        const src = m.kind === 'image' && m.file ? refUrl(dir, m.file) : '';
        const href = m.kind === 'link' ? m.url : m.file ? refUrl(dir, m.file) : '';
        return `<div class="pm-item" data-tag="${esc(m.tag)}"${refFsAttrs(m)}>${refTagHtml(m.tag, 'rtag')}${refThumb(m, src)}
          <span class="ref-tx">${href ? `<a href="${esc(href)}" target="_blank" rel="noopener"><b>${esc(refLabel(m))}</b></a>` : `<b title="${esc(m.target || '')}">${esc(refLabel(m))}</b>`}<small>${esc(refDetail(m))}</small></span>
          <button class="ref-x" type="button" data-rm="${esc(m.tag)}" title="Remove" aria-label="Remove ${esc(m.tag)}">${ico('x')}</button></div>`;
      }).join('')}</div>` : '<div class="help md-empty">No knowledge in this mod yet.</div>';
    };
    drawItems();
    const saved = (m) => { upsert(S.mods, m); draw(); $('.md-ed-head b', host).textContent = m.name; };
    const field = async (input, key, value) => {
      try { saved(await api('PUT', `/api/mods/${modId}`, { [key]: value })); } catch (e) { toast(e.message, true); if (key === 'name') input.value = mod()?.name || ''; }
    };
    $('#md-name', host).onchange = (ev) => field(ev.target, 'name', ev.target.value);
    $('#md-about', host).onchange = (ev) => field(ev.target, 'about', ev.target.value);
    $('#md-proj', host).onchange = (ev) => field(ev.target, 'projectId', ev.target.value || null);
    $('#md-close', host).onclick = () => openEditor(null);
    $('#md-del', host).onclick = async () => {
      const m = mod(), users = modUsers(modId);
      const ok = await confirmDelete(`Delete the mod ${m.name}?`, `Its ${modCount(m.items?.length || 0, 'item')} and saved files go too${users.length ? `, and it comes off ${users.join(', ')}` : ''}. This cannot be undone.`, 'Delete mod');
      if (!ok) return;
      try {
        await api('DELETE', `/api/mods/${modId}`);
        S.mods = S.mods.filter((x) => x.id !== modId);
        for (const n of S.nakama) if (n.mods) n.mods = n.mods.filter((s) => s.modId !== modId);
        openEditor(null); toast(`${m.name} deleted`);
      } catch (e) { toast(e.message, true); }
    };
    const ta = $('#md-ta', host);
    let saving = false;
    // Everything in the tray and the typed text goes into the mod at once, as the old project master box did.
    const submit = async (btn) => {
      if (saving || tray.busy) return;
      const refs = tray.payload();
      const note = ta.value.replace(/(^|[\s([{"'`])@(image|file|link|path|folder|note)-\d{1,3}(?![\w-]|\.\w)/gi, '$1').trim();
      if (note) refs.push({ kind: 'note', name: note.split('\n')[0].slice(0, 60), text: note });
      if (!refs.length) { toast('Type a note or attach a file, a screenshot or a link first.', true); ta.focus(); return; }
      saving = true; busy(btn, true);
      const had = new Set((mod()?.items || []).map((m) => m.tag));
      try {
        saved(await api('POST', `/api/mods/${modId}/items`, { refs }));
        tray.clear(); ta.value = ''; drawItems();
        const fresh = $$('#md-items .pm-item', host).filter((x) => !had.has(x.dataset.tag));
        fresh.forEach((x) => x.classList.add('new'));
        fresh[0]?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
        toast(refs.length === 1 ? `Added to ${mod()?.name}` : `Added ${refs.length} items to ${mod()?.name}`);
      } catch (e) { toast(e.message, true); }
      saving = false; busy(btn, false);
    };
    const tray = refTray({ ta, host: $('#md-tray', host), base: () => mod()?.counts || {}, onChange: (k) => { if (k && tray && !tray.busy) submit($('#md-add', host)); } });
    tray.dropTarget($('.md-ed', host));
    $('#md-attach', host).onclick = () => tray.pick();
    $('#md-folder', host).onclick = (ev) => openExplorer({ start: S.settings.defaultCwd || '', tray, back: ev.currentTarget });
    $('#md-add', host).onclick = (ev) => submit(ev.currentTarget);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit($('#md-add', host)); } });
    items.onclick = async (ev) => {
      const b = ev.target.closest('[data-rm]'); if (!b) return;
      busy(b, true);
      try { saved(await api('DELETE', `/api/mods/${modId}/items/${encodeURIComponent(b.dataset.rm)}`)); drawItems(); } catch (e) { toast(e.message, true); busy(b, false); }
    };
  };

  draw();
  if (MOD_OPEN?.nakamaId === id && modById(MOD_OPEN.modId)) openEditor(MOD_OPEN.modId);
  else MOD_OPEN = null;
}
