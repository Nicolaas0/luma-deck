// ---- the page while it loads ---------------------------------------------------------------
// A reload waits for /api/state, a second or more with a long history. Until then #boot lies over the deck and shows the
// outline of the view the address names, in the places the real one uses, so nothing jumps when it arrives. This file is read
// before every other script: it leans on nothing of theirs. boot() takes it away (bootDone) or says what went wrong (bootFailed).
const bootBox = document.getElementById('boot');
const bk = (w, h = 10, r = '') => `<i style="width:${typeof w === 'number' ? w + 'px' : w};height:${h}px${r === '' ? '' : `;border-radius:${r}px`}"></i>`;
const bkEach = (list, f) => list.map(f).join('');
// Text of a session: a few answers with a line of steps between them. Also shown while one session's log is read (renderLog).
const bkTalk = () => `<div class="bs-talk">${bkEach([['92%', '34%'], 0, ['78%'], 0, ['96%', '89%', '93%', '52%'], 0, ['84%', '61%']], (p) => (p ? `<p>${bkEach(p, (w) => bk(w, 12))}</p>` : `<p class="bs-line">${bk(46, 6, 2)}${bk('38%')}<s></s>${bk(64)}</p>`))}</div>`;

const BOOT_VIEWS = (() => {
  const search = (add = '') => `<div class="bs-search">${bk('100%', 34, 9)}${add}</div>`;
  const cols = (list, detail) => `<div class="bs-cols"><div class="bs-list">${list}</div><div class="bs-detail">${detail}</div></div>`;
  const center = (...lines) => `<div class="bs-center">${lines.join('')}</div>`;
  const card = (body, cls = '') => `<div class="bs-card ${cls}">${body}</div>`;
  const WORDS = [74, 58, 66, 88, 81, 92, 62, 78, 71, 95, 68, 54, 47, 73, 85, 60, 76, 52, 90, 64, 70, 57, 83, 66];
  const sessionList = () => search(bk(34, 34, 9)) + `<div class="bs-bar">${bk(104, 12)}<s></s>${bk(56)}${bk(16, 12)}</div><div class="bs-day">${bk(64, 8)}</div>`
    + bkEach(WORDS, (w) => `<div class="bs-chat">${bk(18, 18, 5)}<span>${bk(w + '%')}</span>${bk(34)}</div>`);
  const inboxList = () => search() + `<div class="bs-day in">${bk(44, 8)}</div>`
    + bkEach(WORDS.slice(0, 16), (w) => `<div class="bs-item">${bk(20, 20, 6)}<div>${bk(w + '%', 11)}${bk(w / 2 + 14 + '%', 9)}</div></div>`);
  const teamList = () => `<div class="bs-lhead">${bk(56, 14)}${bk(104, 26, 6)}</div>`
    + bkEach([0, 1, 2, 3, 4], (n) => `<div class="bs-team">${bk(40, 40, 10)}<div>${bk(48 + n * 7 + '%', 12)}${bk(110, 20, 10)}${bk('100%', 5, 2)}${bk('62%', 9)}</div></div>`);
  const rows = (n) => bkEach(WORDS.slice(0, n), (w) => `<div class="bs-row"><div>${bk(w / 2 + '%', 12)}${bk(w * .7 + '%', 9)}</div>${bk(72, 26, 8)}</div>`);
  const page = (left, body) => `<div class="bs-set"><div class="bs-menu">${left}</div><div>${body}</div></div>`;
  return {
    sessions: (id, _, pref) => cols(sessionList(), id
      ? `<div class="bs-split${pref.planFold ? ' fold' : ''}"><div class="bs-main"><div class="bs-top">${bk(92, 28, 14)}${bk('40%', 16)}<s></s>${bk(70, 24, 6)}${bk(24, 24, 6)}${bk(24, 24, 6)}</div>${bkTalk()}<div class="bs-say">${card('')}</div></div>
        <div class="bs-side"><div>${bk(72, 12)}${bk('100%', 16, 3)}<span>${bk('42%')}${bk('42%')}</span><span>${bk('42%')}${bk('42%')}</span></div><div>${bk(52, 12)}${bkEach([64, 82, 56, 74, 60], (w) => `<div class="bs-step">${bk(14, 14, 7)}<div>${bk(w + '%', 11)}${bk(w * .8 + '%', 9)}</div></div>`)}</div></div></div>`
      : `<div class="bs-home"><div class="bs-hello">${bk(226)}${bk(150, 26, 8)}${bk(118)}<span>${bkEach([98, 92, 58, 126], (w) => bk(w, 12))}</span>${bk(188)}${bk(188)}</div>${card(`${bk('56%')}<span>${bk(62, 26, 6)}${bk(100, 26, 6)}${bk(96, 26, 6)}<s></s>${bk(30, 30, 8)}</span>`, 'bs-ask')}</div>`),
    inbox: (id) => cols(inboxList(), id
      ? `<div class="bs-read"><div>${bk('46%')}${bk('68%', 24, 7)}<p>${bk('96%', 12)}${bk('72%', 12)}</p>${bk('100%', 260, 12)}<p>${bk('90%', 12)}${bk('97%', 12)}${bk('58%', 12)}</p></div><div class="bs-toc">${bk(96, 14)}${bkEach([52, 64, 58, 70, 44], (w) => bk(w))}</div></div>`
      : center(bk(270, 26, 8), bk(112))),
    teams: (id) => cols(teamList(), id
      ? `<div class="bs-pad"><div class="bs-pj">${bk(60, 60, 14)}<div>${bk(150, 18)}${bk(290)}</div></div><div class="bs-grid4">${bkEach([1, 2, 3, 4], () => card(bk(70) + bk(50, 20) + bk(110, 9)))}</div>${card(bk(52) + bk('100%', 34, 8) + bk('54%', 34, 8) + bk('32%', 26, 8))}${card(bk(60) + bk('100%', 22, 4) + bk('30%'))}</div>`
      : center(bk(40, 40, 8), bk(196, 14), bk(300), bk(250))),
    projects: (id, tab) => (!id || id === 'new'
      ? `<div class="bs-gal"><div class="bs-ghead">${bk(96, 20, 7)}${bk(336, 32, 8)}</div>${bkEach(WORDS.slice(0, 7), (w) => `<div class="bs-tr">${bk(24, 24, 7)}${bk(w + '%', 11)}${bk(w * .6 + '%')}${bk(82, 14, 3)}${bk(28)}${bk(40)}${bk(30)}</div>`)}</div>`
      : `<div class="bs-proj"><div class="bs-rail">${bk(40, 40, 12)}<u></u>${bkEach([1, 2, 3, 4, 5, 6], () => bk(40, 40, 10))}</div><div><div class="bs-hero">${bk(24, 24, 7)}${bk(120, 14)}${bkEach([57, 72, 50, 54], (w) => bk(w))}<s></s>${bk(146, 32, 6)}</div>${tab
        ? `<div class="bs-pad">${bk('min(490px, 80%)')}${bk(86, 26, 6)}${rows(8)}</div>`
        : `<div class="bs-over"><div>${bk(64)}${bkEach(WORDS.slice(0, 12), (w) => `<div class="bs-chat">${bk(20, 20, 6)}<span>${bk(w * .7 + '%')}</span>${bk(34)}</div>`)}</div>${card(bkEach([40, 66, 58, 72, 46, 60, 52], (w) => bk(w + '%')))}</div>`}</div></div>`),
    crew: () => `<div class="bs-crew"><div class="bs-dock">${bk(138, 30, 8)}<span>${bkEach(Array(12).fill(0), (_, n) => `<b>${n ? bk(40, 40, 10) : bk(48, 48, 12)}${bk(38, 9)}</b>`)}</span>${bk(98, 26, 6)}</div><div class="bs-aura">${card(`<i class="bs-face"></i>${bk(80, 22, 7)}${bk(110)}${bk(54)}<span>${bkEach([46, 52, 64], (w) => bk(w, 26, 6))}</span>`)}<div>${bkEach([50, 68, 34, 386, 200, 126, 96, 296], (w, n) => `<div class="bs-set1">${bk(16, 16, 4)}${bk([40, 48, 38, 38, 56, 42, 40, 34][n], 11)}<span>${bk(`min(${w}px, 90%)`)}</span></div>`)}${bk('100%', 40, 6)}</div></div></div>`,
    machine: () => `<div class="bs-mach">${bk(280, 22, 7)}${bk('min(508px, 90%)')}<div class="bs-ghead">${bk(216)}${bk(368, 32, 8)}</div>${bk(72, 12)}${card(rows(1))}${bk(64, 12)}${card(rows(5))}</div>`,
    settings: (id) => page(`${bk(88, 20, 7)}${bk('100%', 32, 8)}${bkEach([58, 44, 60, 48, 66, 54, 62], (w) => `<div class="bs-item">${bk(18, 18, 5)}<div>${bk(w + '%', 11)}${bk(w * .8 + '%', 9)}</div></div>`)}`,
      `${bk(130, 20, 7)}${bk('min(272px, 80%)')}${!id || id === 'look' ? `${bk('100%', 312, 16)}${bk(46, 12)}<div class="bs-five">${bkEach([1, 2, 3, 4, 5], () => bk('100%', 72, 10))}</div>` : rows(6)}`),
  };
})();

function bootShow() {
  const root = document.documentElement;
  // a browser that never showed the deck (index.html): it may open on setup, so only the logo, which is right for both
  if (root.classList.contains('ob-wait')) { bootBox.innerHTML = `<div class="bs-logo">${document.getElementById('tb-mark').innerHTML}</div>`; return; }
  let pref = {}; try { pref = JSON.parse(localStorage.getItem('ac-prefs')) || {}; } catch {}
  const [, v = 'sessions', id, tab] = location.hash.match(/^#(sessions|inbox|teams|projects|crew|roles|machine|browser|server|settings)(?:\/([^/]+))?(?:\/(.+))?/) || [];
  const view = v === 'roles' ? 'crew' : v === 'browser' || v === 'server' ? 'machine' : v;
  if (pref.listW) root.style.setProperty('--list-w', Math.min(Math.max(240, Math.min(720, innerWidth - 480)), Math.max(240, pref.listW)) + 'px'); // as setListW (ui/js/sessions.js)
  // the bar on top opens on the right name from the first moment
  for (const b of document.querySelectorAll('.navbtn')) b.classList.toggle('active', b.dataset.view === view);
  bootBox.innerHTML = `<div class="bs" aria-hidden="true">${BOOT_VIEWS[view](id, tab, pref)}</div><span class="sr" role="status">Loading Luma</span>`;
}
function bootDone() {
  if (!bootBox.isConnected || bootBox.classList.contains('out')) return;
  bootBox.classList.add('out');
  setTimeout(() => bootBox.remove(), 200);
}
// true = the page never got to show, and now says so itself. After bootDone the deck is there and a toast is enough.
function bootFailed(message) {
  if (!bootBox.isConnected || bootBox.classList.contains('out')) return false;
  bootBox.innerHTML = '<div class="bs-fail" role="alert"><h2>Luma could not load</h2><p></p><button class="btn" type="button">Try again</button></div>';
  bootBox.querySelector('p').textContent = message;
  bootBox.querySelector('button').onclick = () => location.reload();
  return true;
}
bootShow();
