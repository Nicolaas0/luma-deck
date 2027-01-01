// ---- the files a hand-in is about (1 Jan 2027) --------------------------------------------------------------------------
// A report, page, PDF, Word or Excel file, film: a row each (server/handin.js mainFiles says which), read right here in the page,
// opened large, or downloaded. The first one of a report is open by itself. The code and the rest stay under Changed files.
S.mfOpen = new Map(); // review id -> Set of open rows
const mainsOf = (r) => (handinOf(r)?.mains || []).filter((f) => !f.option || !boardsOf(r).size);
const extOf = (f) => (/\.([a-z0-9]+)$/i.exec(f.path || '')?.[1] || 'file').toLowerCase();
const typeName = (f) => ({ page: 'page', pdf: 'PDF', image: 'image', video: 'film', audio: 'sound' })[f.kind] || ({ docx: 'Word file', xlsx: 'Excel file', pptx: 'slides', csv: 'table', tsv: 'table', md: 'text', markdown: 'text', txt: 'text' })[extOf(f)] || 'file';

function mainsHtml(r) {
  const list = mainsOf(r);
  if (!list.length) return '';
  if (!S.mfOpen.has(r.id)) S.mfOpen.set(r.id, new Set(list[0].first && !list[0].missing && list[0].kind !== 'other' && !boardsOf(r).size ? [0] : []));
  const open = S.mfOpen.get(r.id), pending = r.status === 'pending';
  const row = (f, i) => {
    const bits = [f.note ? `<span>${mdInline(f.note, '')}</span>` : '', f.size ? refBytes(f.size) : '', f.changed ? '<em title="What you see is the file as it is now">Saved again after this hand-in</em>' : ''].filter(Boolean).join('<u></u>');
    const head = `<span class="mf-ic">${esc(extOf(f).slice(0, 4))}</span><span class="mf-n"><b title="${esc(f.path)}">${esc(f.name)}</b><small>${f.missing ? '<em>Not there anymore: moved, renamed or deleted</em>' : bits}</small></span>`;
    if (f.missing) return `<div class="mf"><div class="mf-r"><span class="mf-t">${head}</span></div></div>`;
    const can = f.kind !== 'other', on = can && open.has(i);
    return `<div class="mf${on ? ' open' : ''}" data-mf="${i}"><div class="mf-r">
        ${can ? `<button type="button" class="mf-t" data-mfa="show" aria-expanded="${on}">${head}${ico('chevron')}</button>` : `<span class="mf-t">${head}</span>`}
        ${pending ? `<button type="button" class="btn icon quiet" data-mfa="note" title="Write a note on this file" aria-label="Note on ${esc(f.name)}">${ico('message')}</button>` : ''}
        <button type="button" class="btn icon quiet" data-mfa="save" title="Download" aria-label="Download ${esc(f.name)}">${ico('download')}</button>
        ${can ? `<button type="button" class="btn sm" data-mfa="open">${ico('maximize')}Open</button>` : ''}</div>
      <textarea class="mf-w" rows="1" aria-label="Note on ${esc(f.name)}" placeholder="What should change in this file?"${draftOf(r).notes?.[`f:${f.path}`] && pending ? '' : ' hidden'}>${esc(draftOf(r).notes?.[`f:${f.path}`]?.text || '')}</textarea>
      <div class="mf-p"></div></div>`;
  };
  return `<h3 class="rv-h">${list.length > 1 ? 'Files for you' : 'File for you'}</h3>${list.map(row).join('')}`;
}
function paintMains(r) {
  const box = $('#rv-main'); if (!box) return;
  const key = `${r.id}:${r.status}`, html = mainsHtml(r);
  if (box._key === key && box._html === html) return; // a page that runs in here is not started again for nothing
  box._key = key; box._html = html; box.innerHTML = html;
  $$('.mf.open', box).forEach((m) => showMain(r, m));
}

// ---- what a file looks like inside Luma: fills `box`. big: in the window of its own (openMain), else in the page, cut to a height
async function previewFile(box, f, big) {
  const url = fileUrl(f.abs || f.path), say = (text, more = '') => { box.innerHTML = `<div class="mf-say"><p>${esc(text)}</p>${more}</div>`; };
  const alive = () => box.isConnected, save = `<button type="button" class="btn sm" data-dl="${esc(f.abs)}">${ico('download')}Download</button>`;
  box.innerHTML = `<div class="mf-say" role="status"><p>Opening…</p></div>`;
  // long text is cut in the page, with its own way to the rest: nothing scrolls inside what scrolls
  const long = (html) => {
    box.innerHTML = `<div class="mf-doc${big ? '' : ' cut'}">${html}</div>${big ? '' : '<button type="button" class="btn sm mf-all">Read all</button>'}`;
    if (big) return;
    const doc = $('.mf-doc', box), b = $('.mf-all', box), fit = () => { if (doc.scrollHeight <= doc.clientHeight + 40) { doc.classList.remove('cut'); b.remove(); } };
    b.onclick = () => { const all = doc.classList.toggle('cut'); b.textContent = all ? 'Read all' : 'Show less'; if (all) box.closest('.mf')?.scrollIntoView({ block: 'nearest' }); };
    fit();
  };
  try {
    if (f.kind === 'page') {
      const got = await api('POST', '/api/page-view', { path: f.abs }); if (!alive()) return;
      const fr = document.createElement('iframe');
      fr.title = f.name; fr.className = 'mf-frame'; fr.setAttribute('sandbox', PV_SANDBOX); fr.src = got.url;
      fr.onload = () => fr.classList.add('up'); // a page without a background of its own is a white one, but not before it is there
      box.replaceChildren(fr);
    } else if (f.kind === 'pdf') {
      if (!navigator.pdfViewerEnabled) return say('This browser does not show a PDF inside a page.', save);
      box.innerHTML = `<iframe class="mf-frame pdf" title="${esc(f.name)}" src="${esc(url)}#view=FitH${big ? '' : '&toolbar=0&navpanes=0'}"></iframe>`;
    } else if (f.kind === 'text') {
      const res = await fetch(url, { cache: 'no-store' }); if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'It could not be read');
      const text = await res.text(); if (!alive()) return;
      long(MD_EXT.test(f.path) ? md(text, dirOf(f.abs)).replace('class="md"', 'class="md doc"') : `<pre class="mf-txt">${esc(text.slice(0, 400000))}</pre>`);
    } else if (f.kind === 'office') {
      const got = await api('POST', '/api/office-view', { path: f.abs }); if (!alive()) return;
      const cut = (t) => (t ? `<p class="mf-cut">${esc(t)}</p>` : '');
      if (!got.sheets) return long(`<div class="md doc mf-office${got.slides ? ' mf-slides' : ''}">${got.html}</div>${cut(got.cut)}`);
      const draw = (k) => {
        const s = got.sheets[k];
        long(`${got.sheets.length > 1 ? `<div class="mf-tabs" role="tablist">${got.sheets.map((x, i) => `<button type="button" role="tab" data-sh="${i}" aria-selected="${i === k}">${esc(x.name)}</button>`).join('')}</div>` : ''}<div class="md doc mf-office">${s.html}</div>${cut(s.cut)}`);
        $$('[data-sh]', box).forEach((b) => b.onclick = () => { draw(Number(b.dataset.sh)); $(`[data-sh="${b.dataset.sh}"]`, box).focus(); });
      };
      draw(0);
    } else if (f.kind === 'video' || f.kind === 'audio') box.innerHTML = `<${f.kind} class="mf-av" controls preload="metadata" src="${esc(url)}"></${f.kind}>`;
    else if (f.kind === 'image') box.innerHTML = `<img class="mf-img" src="${esc(url)}" alt="${esc(f.name)}">`;
    else say('This kind of file has no preview.', save);
  } catch (e) { if (alive()) say(e.message === 'not found' ? 'Restart Luma once to see this file here.' : e.message, save); }
}
function showMain(r, m) { const f = mainsOf(r)[Number(m.dataset.mf)]; if (f) previewFile($('.mf-p', m), f, false); }

// Large: a page and a .md have a viewer of their own already, the rest gets the same window.
function openMain(f) {
  const p = f.abs || f.path;
  if (f.kind === 'page') return openPage(p);
  if (MD_EXT.test(p) || f.kind === 'image') return openFile(p);
  if (f.kind === 'other') return download(p);
  $('dialog.fileview')?.close();
  const d = document.createElement('dialog');
  d.className = 'modal fileview is-doc';
  d.setAttribute('aria-label', f.name);
  d.innerHTML = `<div class="fv-head"><span class="fv-ic">${ico('file')}</span><div class="fv-t"><b>${esc(f.name)}</b><span class="mono" title="${esc(p)}">${esc(p)}</span></div>
      <button class="btn sm quiet" type="button" data-fv="save">${ico('download')}Download</button>
      ${AWAY ? '' : `<button class="btn sm quiet" type="button" data-fv="app" title="Open it in its own app on this computer">${ico('external')}Open in its app</button>`}
      <button class="btn icon quiet" type="button" data-fv="close" title="Close" aria-label="Close">${ico('x')}</button></div>
    <div class="fv-body ${f.kind === 'pdf' ? 'flush' : ''}" tabindex="-1" autofocus></div>`;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (ev) => {
    if (ev.target === d) return d.close();
    const k = ev.target.closest('[data-fv]')?.dataset.fv;
    if (k === 'close') d.close(); else if (k === 'save' || ev.target.closest('[data-dl]')) download(p); else if (k === 'app') openOnComputer(p, '');
  });
  d.showModal();
  previewFile($('.fv-body', d), f, true);
}

$('#review-detail').addEventListener('click', (ev) => {
  const dl = ev.target.closest('[data-dl]'); if (dl) return download(dl.dataset.dl);
  const b = ev.target.closest('[data-mfa]'), r = S.reviews.find((x) => x.id === S.sel.review);
  if (!b || !r) return;
  const m = b.closest('.mf'), i = Number(m.dataset.mf), f = mainsOf(r)[i], k = b.dataset.mfa;
  if (k === 'open') openMain(f);
  else if (k === 'save') download(f.abs, '', false);
  else if (k === 'note') { const t = $('.mf-w', m); t.hidden = false; t.focus(); }
  else {
    const on = m.classList.toggle('open'), set = S.mfOpen.get(r.id); b.setAttribute('aria-expanded', on);
    if (on) { set.add(i); showMain(r, m); } else { set.delete(i); $('.mf-p', m).replaceChildren(); }
    $('#rv-main')._html = mainsHtml(r);
  }
});
$('#review-detail').addEventListener('input', (ev) => {
  if (!ev.target.matches('.mf-w')) return;
  const r = S.reviews.find((x) => x.id === S.sel.review), f = mainsOf(r)[Number(ev.target.closest('.mf').dataset.mf)];
  setNote(r, `f:${f.path}`, f.name, ev.target.value);
  paintDecision($('#review-detail'), r);
});
