// ---- select picker: every <select> opens this list instead of the OS one ------------------------
// The <select> stays the source of truth: picking sets its value and fires input + change as the
// native list would, so no form code changes. Options may carry data-tier, data-sub, data-meta, data-mono;
// an <optgroup> may carry data-note, and data-prov on a provider's first group: the provider's name and mark head it.
const picker = { el: null, sel: null, items: [], active: -1 };
function pickerClose(refocus) {
  if (!picker.el) return;
  picker.el.remove();
  picker.sel?.setAttribute('aria-expanded', 'false');
  if (refocus) picker.sel?.focus();
  Object.assign(picker, { el: null, sel: null, items: [], active: -1 });
}
function pickerRow(o, i) {
  const d = o.dataset, on = o.selected;
  return `<div class="sp-opt${on ? ' on' : ''}${o.disabled ? ' off' : ''}${d.tier ? ` t-${d.tier}` : ''}" role="option" id="sp-${i}" data-i="${i}" aria-selected="${on}"${o.disabled ? ' aria-disabled="true"' : ''}>
    ${d.tier ? tierDots(d.tier) : ''}${d.ini ? projLogoFrom({ logo: d.logo, ini: d.ini, color: d.dot, seed: d.seed }, 16) : d.dot ? `<i class="pdot" style="--pc:${esc(d.dot)}" aria-hidden="true"></i>` : ''}
    <span class="sp-tx"><span class="sp-l${d.mono ? ' mono' : ''}">${esc(d.label || o.textContent)}</span>${d.sub ? `<span class="sp-sub">${esc(d.sub)}</span>` : ''}</span>
    ${d.pill ? `<span class="sp-pill">${esc(d.pill)}</span>` : ''}
    ${d.meta ? `<span class="sp-meta">${esc(d.meta)}</span>` : ''}
    <span class="sp-ck">${on ? ico('check') : ''}</span>
  </div>`;
}
function pickerOpen(sel) {
  pickerClose();
  const items = [...sel.options];
  let html = '', lastGroup = null;
  items.forEach((o, i) => {
    const g = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement : null;
    if (g !== lastGroup) {
      const p = g?.dataset.prov, own = !!p && PROVIDERS[p] === g.label; // the group is the provider, or the first one inside it
      if (p && !own) html += `<div class="sp-prov" role="presentation">${providerMark(p)}${esc(PROVIDERS[p])}</div>`;
      if (g) html += `<div class="sp-group${own ? ' prov' : ''}" role="presentation">${own ? providerMark(p) : ''}${esc(g.label)}${g.dataset.note ? `<span>${esc(g.dataset.note)}</span>` : ''}</div>`;
      else if (lastGroup) html += '<div class="sp-sep" role="separator"></div>';
      lastGroup = g;
    }
    html += pickerRow(o, i);
  });
  const el = document.createElement('div');
  el.className = 'sp';
  el.setAttribute('role', 'listbox');
  if (sel.labels?.[0]) el.setAttribute('aria-label', sel.labels[0].textContent.trim());
  el.innerHTML = html;
  (sel.closest('dialog[open]') || document.body).appendChild(el); // a select in a modal (delete a project): the list must sit in the top layer with it
  Object.assign(picker, { el, sel, items, active: sel.selectedIndex });
  sel.setAttribute('aria-expanded', 'true');
  pickerPlace();
  pickerActive(sel.selectedIndex, true);
  el.addEventListener('mousedown', (ev) => ev.preventDefault()); // keep focus on the select
  el.addEventListener('mousemove', (ev) => { const r = ev.target.closest('.sp-opt'); if (r && +r.dataset.i !== picker.active) pickerActive(+r.dataset.i); });
  el.addEventListener('click', (ev) => { const r = ev.target.closest('.sp-opt'); if (r) pickerPick(+r.dataset.i); });
}
function pickerPlace() {
  const { el, sel } = picker; if (!el) return;
  const r = sel.getBoundingClientRect(), gap = 6, vh = innerHeight, vw = innerWidth;
  const w = Math.min(Math.max(r.width, Number(sel.dataset.minw) || (el.querySelector('.sp-pill') ? 328 : 300)), vw - 16);
  el.style.width = `${w}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, vw - w - 8))}px`;
  const below = vh - r.bottom - gap - 8, above = r.top - gap - 8;
  const up = el.scrollHeight > below && above > below;
  el.style.maxHeight = `${Math.min(360, up ? above : below)}px`;
  el.style.top = up ? '' : `${r.bottom + gap}px`;
  el.style.bottom = up ? `${vh - r.top + gap}px` : '';
  el.classList.toggle('up', up);
  // inside a modal the dialog may be the containing block of a fixed box: place it by top and left, then correct by what was measured
  if (el.parentElement !== document.body) {
    // the dialog clips what sticks out of it: keep the list inside its box
    const d = el.parentElement.getBoundingClientRect();
    if (!up) el.style.maxHeight = `${Math.max(120, Math.min(360, d.bottom - r.bottom - gap - 8))}px`;
    const want = { x: Math.max(d.left + 8, Math.min(parseFloat(el.style.left), d.right - el.offsetWidth - 8)), y: up ? r.top - gap - el.offsetHeight : r.bottom + gap };
    el.style.bottom = ''; el.style.left = `${want.x}px`; el.style.top = `${want.y}px`;
    const b = el.getBoundingClientRect();
    el.style.left = `${want.x * 2 - b.left}px`; el.style.top = `${want.y * 2 - b.top}px`;
  }
}
function pickerActive(i, center) {
  const { el } = picker; if (!el) return;
  $$('.sp-opt.act', el).forEach((x) => x.classList.remove('act'));
  picker.active = i;
  const row = $(`#sp-${i}`, el); if (!row) return;
  row.classList.add('act');
  picker.sel.setAttribute('aria-activedescendant', row.id);
  if (center) el.scrollTop = row.offsetTop - el.clientHeight / 2 + row.offsetHeight / 2;
  else row.scrollIntoView({ block: 'nearest' });
}
function pickerPick(i) {
  const { sel, items } = picker;
  if (!sel || !items[i] || items[i].disabled) return;
  const changed = sel.selectedIndex !== i;
  sel.selectedIndex = i;
  pickerClose(true);
  if (changed) { sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
}
function pickerStep(dir) {
  const n = picker.items.length; let i = picker.active;
  for (let k = 0; k < n; k++) { i = Math.max(0, Math.min(n - 1, i + dir)); if (!picker.items[i].disabled) break; }
  pickerActive(i);
}
const pickable = (t) => t instanceof HTMLSelectElement && !t.multiple && !t.disabled && t.size <= 1;
document.addEventListener('mousedown', (ev) => {
  if (picker.el && picker.el.contains(ev.target)) return;
  if (ev.button !== 0) return;
  if (pickable(ev.target)) {
    ev.preventDefault();
    const again = picker.sel === ev.target;
    pickerClose();
    ev.target.focus();
    if (!again) pickerOpen(ev.target);
    return;
  }
  pickerClose();
});
document.addEventListener('keydown', (ev) => {
  if (picker.el) {
    const k = ev.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { ev.preventDefault(); pickerStep(k === 'ArrowDown' ? 1 : -1); }
    else if (k === 'Home' || k === 'End') { ev.preventDefault(); pickerActive(k === 'Home' ? 0 : picker.items.length - 1); }
    else if (k === 'Enter' || k === ' ') { ev.preventDefault(); pickerPick(picker.active); }
    else if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); pickerClose(true); }
    else if (k === 'Tab') pickerClose();
    else if (k.length === 1 && /\S/.test(k)) {
      const n = picker.items.length, l = k.toLowerCase();
      for (let s = 1; s <= n; s++) { const j = (picker.active + s) % n; if (picker.items[j].textContent.trim().toLowerCase().startsWith(l)) { pickerActive(j); break; } }
    }
    return;
  }
  if (pickable(ev.target) && (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'F4' || (ev.altKey && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')))) {
    ev.preventDefault(); pickerOpen(ev.target);
  }
}, true);
addEventListener('resize', () => pickerClose());
document.addEventListener('scroll', (ev) => { if (picker.el && !picker.el.contains(ev.target)) pickerClose(); }, true);
document.addEventListener('focusout', (ev) => { if (picker.el && ev.target === picker.sel) setTimeout(() => { if (picker.el && document.activeElement !== picker.sel) pickerClose(); }); });

