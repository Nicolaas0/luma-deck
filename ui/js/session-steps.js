// ---- session sidebar: Steps and Files (design/session-side-2026-12-26, design 2 "Jejak", owner 26 Dec) -----------------------
// Under the session map. Steps is the session as a short path: your brief and messages, each thing the aura set out to do (its
// report_status lines), and what it handed in or asked. A click takes the log there. Files are the files it changed so far, with
// lines added and removed (server/handin.js sessionChanges); a click opens the file. Both fold from their head: PREF.stepsFold,
// PREF.filesOpen. The steps come from the transcript's own blocks (buildBlocks), so nothing is read twice.

const ST_FILES = 8; // files shown before "Show all"
const stUi = { files: {}, sig: {}, timer: 0, all: new Set() }; // session id -> its files; what they were read for

// The blocks as rows: { key, icon, tone, title, sub, t0, t1, live }. key names the part of the log it stands for ("steps:12"),
// step the exact step inside it (a hand-in or a question).
function stepRows(s, blocks) {
  const rows = [], working = ['starting', 'running'].includes(s.status);
  let cur = null; // the step still being added to; your message, a hand-in or a question ends it
  const add = (r) => { rows.push(r); return r; };
  blocks.forEach((b) => {
    if (b.type === 'you') { cur = null; add({ key: `you:${b.i}`, you: true, title: b.brief ? 'Your brief' : 'Your message', sub: norm(b.e.text).slice(0, 200), at: b.e.t }); return; }
    if (b.type === 'error') { cur = null; add({ key: `error:${b.i}`, err: true, title: 'Stopped with an error', sub: norm(b.e.text).slice(0, 200), at: b.e.t }); return; }
    if (b.type !== 'steps') return;
    if (b.title) cur = add({ key: `steps:${b.i}`, title: b.title, steps: [] });
    for (const st of b.steps) {
      if (st.reviewId) {
        const r = S.reviews.find((x) => x.id === st.reviewId), waits = r?.status === 'pending';
        if (st.tag === 'Approval' && !waits) continue; // a permission already answered is not a stop on the path
        const [out] = String(st.outcome || '').replace(/_/g, ' ').split(' | ');
        add({ key: `steps:${b.i}`, step: st.i, ask: st.tag === 'Asked', hand: st.tag === 'Review', waits, title: st.tag === 'Review' ? 'Handed in' : st.label, sub: norm(st.target), out: waits ? 'waiting for you' : out, at: st.e.t });
        cur = null; continue;
      }
      if (st.faint || st.label === 'You decided') continue;
      if (!cur) cur = add({ key: `steps:${b.i}`, step: st.i, title: '', steps: [] });
      cur.steps.push(st);
    }
  });
  const last = rows[rows.length - 1];
  // a status line with no step under it did nothing worth a row, unless it is what happens now
  return rows.filter((r) => !r.steps || r.steps.length || (working && r === last)).map((r) => {
    if (!r.steps) return r;
    const live = working && r === last, sum = groupSummary(r.steps);
    const files = [...new Set(r.steps.filter((x) => EDIT_TOOLS.has(x.tool) && !x.err).map((x) => x.target))];
    const wrote = files.length ? files.slice(0, 3).join(', ') + (files.length > 3 ? ` +${files.length - 3}` : '') : '';
    const t0 = r.steps[0]?.e.t || 0, t1 = Math.max(t0, ...r.steps.map((x) => x.end || x.e.t));
    return { ...r, live, title: r.title || sum || 'Working', sub: wrote || (r.title ? sum : ''), t0, ms: t1 - t0 };
  });
}

const sideSecHead = (id, name, sum, open, tip) => `<button class="side-sh" type="button" data-sec="${id}" aria-expanded="${open}" title="${tip}"><span class="side-cv">${ico('chevron')}</span><b class="side-name">${name}</b><span class="side-sp"></span><span class="side-sum num">${sum}</span></button>`;

function stepRowHtml(r) {
  const icon = r.live ? '<span class="smap-spin"></span>' : ico(r.you ? 'user' : r.err ? 'alert' : r.ask ? 'help' : r.hand ? 'clipboard' : r.waits ? 'lock' : 'check');
  const tone = r.live ? 'live' : r.err ? 'err' : r.waits ? 'wait' : r.you || r.ask || r.hand ? 'mark' : 'ok';
  const time = r.live ? (r.t0 ? `<time class="live tsec" data-since="${r.t0}"></time>` : '') : r.at ? `<time>${HM_FMT.format(new Date(r.at))}</time>` : r.ms >= 1000 ? `<time>${fmtDur(r.ms)}</time>` : '';
  const out = r.out ? `<em class="${r.waits ? 'wait' : /approv|allow|answer/.test(r.out) ? 'ok' : /reject|deni/.test(r.out) ? 'err' : ''}">${esc(r.out[0].toUpperCase() + r.out.slice(1))}</em>` : '';
  return `<li><button type="button" class="jj-row ${tone}" data-part="${esc(r.key)}"${r.step != null ? ` data-step="${r.step}"` : ''} title="${esc(`${r.title}${r.sub ? `\n${r.sub}` : ''}\nClick to go there`)}">
    <span class="jj-ic">${icon}</span><b>${esc(r.title)}</b>${time}${r.sub || out ? `<span class="jj-sub">${r.sub ? `<span class="jj-tx">${esc(r.sub)}</span>` : ''}${out}</span>` : ''}</button></li>`;
}

// Called with every drawing of the log (renderLog); each section is written only when its HTML changed.
function renderSteps(s, blocks) {
  const el = $('#ssteps');
  if (!el || !blocks) return;
  const rows = stepRows(s, blocks), n = rows.filter((r) => r.steps).length, cut = !!(S.logs[s.id] || []).base;
  const open = !PREF.stepsFold;
  const h = n || rows.some((r) => r.step != null) ? `${sideSecHead('steps', 'Steps', cut ? `last ${n}` : n, open, `${open ? 'Hide' : 'Show'} the steps`)}${open ? `<ol class="jj">${rows.map(stepRowHtml).join('')}</ol>` : ''}` : '';
  if (el._h !== h) {
    const old = $('.jj', el), keep = old?.scrollTop || 0;
    if (!old) el._end = true;
    const foc = el.contains(document.activeElement) ? document.activeElement : null, sel = foc?.dataset.part ? `[data-part="${foc.dataset.part}"]${foc.dataset.step ? `[data-step="${foc.dataset.step}"]` : ':not([data-step])'}` : foc ? '.side-sh' : '';
    el._h = h; el.innerHTML = h; el.hidden = !h; el.classList.toggle('open', open);
    tickTail(); // the live step's seconds first: they take width, so they can wrap its title
    // the newest step stays in sight, also when Files or the plan arrives under it and takes room, until you scroll up
    const list = $('.jj', el), end = () => { const l = $('.jj', el); if (l && el._end) l.scrollTop = l.scrollHeight; };
    if (list) { if (el._end) end(); else list.scrollTop = keep; list.onscroll = () => { el._end = list.scrollHeight - list.scrollTop - list.clientHeight < 40; }; }
    if (!el._ro) { el._ro = new ResizeObserver(end); el._ro.observe(el); }
    if (sel) $(sel, el)?.focus({ preventScroll: true });
  }
  filesSoon(s, blocks);
}

// The files are read again when a step wrote something, a hand-in came or the session changed state; not on every step.
function filesSoon(s, blocks) {
  let wrote = 0;
  for (const b of blocks) if (b.type === 'steps') for (const st of b.steps) if (st.reviewId || (st.done && (EDIT_TOOLS.has(st.tool) || st.sub))) wrote++;
  const sig = `${wrote}|${(S.logs[s.id] || []).base ? (S.logs[s.id].base + S.logs[s.id].length) >> 4 : 0}|${s.status}`;
  if (stUi.sig[s.id] === sig) { renderFiles(s.id); return; }
  const first = !stUi.files[s.id];
  stUi.sig[s.id] = sig;
  renderFiles(s.id);
  clearTimeout(stUi.timer);
  stUi.timer = setTimeout(async () => {
    try { stUi.files[s.id] = (await api('GET', `/api/sessions/${s.id}/changes`)).files || []; } catch { delete stUi.sig[s.id]; return; } // asked again with the next step
    if (S.sel.session === s.id) renderFiles(s.id);
  }, first ? 0 : 800);
}
const sfPlusMinus = (a, d) => `${a ? `<i class="pm-a">+${a}</i>` : ''}${d ? `<i class="pm-d">−${d}</i>` : ''}`;
function renderFiles(sid) {
  const el = $('#sfiles'), s = S.sessions.find((x) => x.id === sid);
  if (!el || !s) return;
  const list = stUi.files[sid] || [], open = !!PREF.filesOpen;
  const sum = (k) => list.reduce((a, f) => a + (f[k] || 0), 0);
  const all = stUi.all.has(sid), shown = all ? list : list.slice(0, ST_FILES);
  const row = (f) => {
    const k = f.rel.lastIndexOf('/'), name = f.rel.slice(k + 1), where = k > 0 ? f.rel.slice(0, k) : '', gone = f.action === 'deleted';
    const word = f.action === 'added' ? 'new' : gone ? 'deleted' : '';
    const body = `${ico('file')}<b>${esc(name)}</b><span class="sf-dir">${esc([where, word].filter(Boolean).join(' · '))}</span><span class="sf-pm num">${sfPlusMinus(f.added, f.removed)}</span>`;
    return `<li>${gone ? `<span class="sf-row gone" title="${esc(f.path)}">${body}</span>` : `<a class="sf-row flink" href="${esc(fileUrl(f.path, s.cwd))}" data-file="${esc(f.path)}" data-cwd="${esc(s.cwd || '')}" title="${esc(`${f.path}\nShift+click shows it in its folder`)}">${body}</a>`}</li>`;
  };
  const h = list.length && !$('#ssteps')?.hidden ? `${sideSecHead('files', 'Files', `${list.length}${sfPlusMinus(sum('added'), sum('removed'))}`, open, `${open ? 'Hide' : 'Show'} the files this session changed`)}${open ? `<div class="sf-body"><ul class="sf">${shown.map(row).join('')}</ul>${list.length > ST_FILES ? `<button type="button" class="sf-more" aria-expanded="${all}">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}</div>` : ''}` : '';
  if (el._h === h) return;
  const at = $('.sf-body', el)?.scrollTop || 0, foc = el.contains(document.activeElement) ? document.activeElement : null, sel = foc?.dataset.file ? `[data-file="${CSS.escape(foc.dataset.file)}"]` : foc?.matches('.sf-more') ? '.sf-more' : foc ? '.side-sh' : '';
  el._h = h; el.innerHTML = h; el.hidden = !h; el.classList.toggle('open', open);
  const body = $('.sf-body', el); if (body) body.scrollTop = at;
  if (sel) $(sel, el)?.focus({ preventScroll: true });
}

// One handler for both sections: fold, Show all, and a step that takes the log to its place.
function onStepsClick(ev) {
  const s = S.sessions.find((x) => x.id === S.sel.session), t = ev.target;
  if (!s) return;
  const sec = t.closest('[data-sec]')?.dataset.sec;
  if (sec) {
    if (sec === 'steps') { PREF.stepsFold = !PREF.stepsFold; savePref(); renderSteps(s, $('#log')?._parts?.blocks); } else { PREF.filesOpen = !PREF.filesOpen; savePref(); renderFiles(s.id); }
    return;
  }
  if (t.closest('.sf-more')) { if (stUi.all.has(s.id)) stUi.all.delete(s.id); else stUi.all.add(s.id); renderFiles(s.id); return; }
  const row = t.closest('.jj-row');
  if (row) stepGo(s, row.dataset.part, row.dataset.step);
}
function stepGo(s, part, step) {
  const log = $('#log'), i = part.split(':')[1], group = part.startsWith('steps:') ? $(`[data-key="${CSS.escape(`${s.id}:g:${i}`)}"]`, log) : null;
  let el = group || log?._parts?.find((p) => p.k === part)?.end?.previousElementSibling;
  if (group && step != null) { // a hand-in or a question sits inside its group: open it first
    if (!group.classList.contains('open')) { S.ui.groups.set(group.dataset.key, true); group.classList.add('open'); $('.ghead', group)?.setAttribute('aria-expanded', 'true'); }
    el = $(`[data-key="${CSS.escape(`${s.id}:s:${step}`)}"]`, group) || group;
  }
  if (!el) return;
  if ($('#sd-split')?.classList.contains('pl-peek')) planToggle(); // narrow: the sidebar covers the log
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  log.scrollTo({ top: log.scrollTop + el.getBoundingClientRect().top - log.getBoundingClientRect().top - 28, behavior: calm ? 'auto' : 'smooth' });
  el.classList.remove('jj-hit'); void el.offsetWidth; el.classList.add('jj-hit');
  setTimeout(() => el.classList.remove('jj-hit'), 1600);
}
