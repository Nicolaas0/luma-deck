// ---- Open in terminal: a command from a message, or a file to fill in, put in the terminal of the Server page --------------
// It is only put there, never run: the owner reads it and presses Enter (server/server-watch.js paste).
// Two places. Luma on a server, opened from another device (termHere): the terminal is on the computer the files are on, so a
// link to a .env opens it in nano, and a command of one line gets a button. Luma on the owner's computer: the terminal is on the
// server of the Server page, so only `ssh <that server> "..."` gets one, and what is between the quotes goes in.
const isEnvFile = (p) => { const n = String(p).split(/[\\/]/).pop(); return /^\.env(\..+)?$|\.env$/i.test(n) && !/\.(example|sample|template|contoh|dist)$/i.test(n); };
const isTextFile = (p) => MD_EXT.test(p) || /(^|[\\/])\.(gitignore|env[^\\/]*)$|\.(txt|csv|tsv|log|jsonl?|ya?ml|toml|ini|cfg|conf|xml|html?|css|[mc]?[jt]sx?|py|sql|sh|ps1)$/i.test(p);
const termHere = () => AWAY && !!S.server?.local;
const TERM_LANG = /^(sh|bash|shell|zsh|console|terminal)$/i, TERM_WORD = /^(sudo|nano|cd|ls|cat|npm|npx|node|git|mkdir|cp|mv|chmod|tail|systemctl|journalctl|python3?|claude)\s/;

// The command to put in the terminal, or ''. lang: the language of a code block; undefined for code inside a sentence.
function termCmd(text, lang) {
  const lines = String(text).split('\n').map((l) => l.trim()).filter((l) => l && !/^#/.test(l));
  if (lines.length !== 1 || !S.server?.host) return '';
  const line = lines[0].replace(/^\$\s+/, '');
  if (!S.server.local) {
    const m = /^ssh\s+(?:-tt?\s+)?(\S+)\s+(?:"([^"\\$`]+)"|'([^']+)')$/.exec(line);
    return m && m[1] === S.server.host ? (m[2] || m[3]).trim() : '';
  }
  if (!AWAY || lang === undefined || /^ssh\s/.test(line)) return '';
  return TERM_LANG.test(lang) || (!lang && TERM_WORD.test(line)) ? line : '';
}
const termBtn = (text, lang) => { const c = termCmd(text, lang); return c && `<button class="btn sm quiet tm-btn" type="button" data-term="${esc(c)}" title="${esc(c)}">${ico('terminal')}Open in terminal</button>`; };
// The row of a menu for one file, or nothing.
const termItem = (p) => termHere() && isTextFile(p) && { icon: 'terminal', label: 'Open in terminal', run: () => fillInTerm(p) };

const fillInTerm = (file, cwd = '') => toTerm({ file, cwd }, isEnvFile(file) ? 'Press Enter, type each value right after its =, then press Ctrl+X. That saves and closes the file.' : 'Press Enter, make your change, then press Ctrl+X. That saves and closes the file.');
async function toTerm(what, hint = 'Read the command, then press Enter to run it.') {
  $$('dialog.fileview[open]').forEach((d) => d.close());
  SV.tab = 'term'; SV.shut = false; SV.hint = '';
  showView('server');
  try {
    await svReady(); svFit();
    SV.opening = true; // the page would open the terminal itself; paste does, and waits for the prompt
    serverArrived(await api('POST', '/api/server/term/paste', { ...what, cols: SV.xt.cols, rows: SV.xt.rows }));
    SV.hint = hint;
  } catch (e) { toast(e.message === 'not found' ? 'Restart Luma once to use Open in terminal' : e.message, true); }
  SV.opening = false; paintServer(); svFit(); SV.xt?.focus();
}
document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-term]'); if (b) { ev.preventDefault(); toTerm({ text: b.dataset.term }); } });
