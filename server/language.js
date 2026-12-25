// The owner's language. On 10 Dec 2026, 4 in 10 hand-ins answered an Indonesian chat in English: the model
// follows whatever it reads most (English prompts, knowledge, briefs), not the owner. So the server decides:
// it reads the language of every owner message, keeps it on the session (spawned sessions take their parent's),
// says it in every message the model gets, and sends back a hand-in written in the other language.

// Words that mark a language. Code, paths, links and quoted UI labels are taken out first, so an Indonesian
// sentence about an English screen still reads as Indonesian.
const ID_WORDS = /\b(yang|dan|ini|itu|untuk|dengan|tidak|tak|sudah|udah|belum|dari|ada|bisa|kalau|kalo|jadi|pakai|pake|tolong|gak|nggak|ngga|enggak|aja|saja|nya|di|ke|buat|apa|mau|perlu|harus|karena|baru|lagi|masih|semua|cek|dicek|halaman|tombol|dong|deh|sih|kok|bikin|gimana|bagaimana|kenapa|terus|juga|atau|kamu|aku|saya|kita|lebih|sama|seperti|kayak|sekarang|nanti|kemarin|lihat|coba|bagus|jangan|tapi|tetapi|sebelum|sesudah|setelah|agar|supaya|biar|dulu|ya|oke|sip|banget|sekali|hanya|cuma|pada|oleh|akan|bila|jika|mana|siapa|dimana|kapan)\b/gi;
const EN_WORDS = /\b(the|and|is|are|was|were|for|with|not|this|that|these|those|from|it|its|to|of|in|on|what|which|who|when|where|why|how|you|your|be|been|by|can|should|would|could|will|please|make|add|remove|now|then|there|here|but|if|so|all|only|also|done|added|changed|checked|left|still|into|than|have|has|do|does)\b/gi;

function plain(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6} .*$/gm, ' ') // headings of the brief templates ("## Change", "## Where")
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[A-Za-z]:[\\/]\S*|\S+[\\/]\S+/g, ' ') // paths
    .replace(/@[\w-]+/g, ' ')
    .replace(/"[^"\n]{0,80}"|“[^”\n]{0,80}”/g, ' '); // quoted labels and titles
}

// 'id', 'en' or null when the text says too little ("ok", "approve", a path).
// Three Indonesian marks settle it whatever else is there: the brief templates (ui/commands.js) wrap the owner's
// Indonesian in fixed English sections ("## Rules"), and English text almost never holds "yang", "dong", "aja".
// English needs two marks: a lone "it" in an Indonesian message must not flip the session.
export function detectLanguage(text) {
  const { id, en } = marks(text);
  if (id >= 3 || (id >= 1 && id > en * 1.5)) return 'id';
  if (en >= 2 && en > id * 1.5) return 'en';
  return null;
}

function marks(text) {
  const t = plain(text);
  return { id: (t.match(ID_WORDS) || []).length, en: (t.match(EN_WORDS) || []).length };
}

export const LANGUAGE_NAMES = { id: 'Indonesian', en: 'English' };

// The line that goes with every owner message, in the language it asks for (a prompt in the target language
// pulls the reply toward it). Kept short: it is sent with every message.
export function languageNote(lang) {
  if (lang === 'id') return '[Bahasa balasan: Indonesia] Owner menulis dalam Bahasa Indonesia. Semua yang dibaca owner (chat, report_status, ask_reviewer, submit_for_review termasuk verification dan pilihan jawaban) ditulis dalam Bahasa Indonesia, dengan suaramu sendiri: "aku" untuk dirimu, "kamu" untuk owner, kalimat pendek seperti ngobrol, bukan terjemahan kata per kata. Path, kode dan label UI tetap apa adanya.';
  if (lang === 'en') return '[Reply language: English] The owner writes in English. Write everything the owner reads (chat, report_status, ask_reviewer, submit_for_review including verification and options) in English, in your own voice. Paths, code and UI labels stay as they are.';
  return '';
}

// A hand-in or question in the other language: the other language's marks outnumber the owner's 2 to 1.
// No "three marks" shortcut here: an English hand-in naming a few Indonesian labels is still English.
// Too little text, or a real mix, passes.
export function wrongLanguage(text, lang) {
  if (!lang) return false;
  const m = marks(text);
  const other = lang === 'id' ? m.en : m.id;
  const own = lang === 'id' ? m.id : m.en;
  return other >= 4 && other > own * 2;
}

export function rewriteAsk(lang, tool) {
  return lang === 'id'
    ? `Not sent: this ${tool} is written in English, but the owner writes in Indonesian. Write the title, summary or context, verification and the question text and options again in Bahasa Indonesia, in your own voice ("aku" for yourself, "kamu" for the owner, short chat-like sentences, not a word-for-word translation). Paths, code and UI labels stay as they are. Then call ${tool} again.`
    : `Not sent: this ${tool} is written in Indonesian, but the owner writes in English. Write the title, summary or context, verification and the question text and options again in English, in your own voice. Paths, code and UI labels stay as they are. Then call ${tool} again.`;
}

// The language a new session starts with: a spawned session takes its parent's (a brief from another nakama
// never sets it); otherwise the task's own, else the owner's last known language.
export function startLanguage({ task, parent, lastKnown }) {
  if (parent) return parent.lang || lastKnown || null;
  return detectLanguage(task) || lastKnown || null;
}

// Put text after a message's content (a string, or content blocks: after the last text block).
export function appendText(content, suffix) {
  if (typeof content === 'string') return content + suffix;
  const blocks = [...content];
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].type === 'text') { blocks[i] = { ...blocks[i], text: blocks[i].text + suffix }; return blocks; }
  }
  blocks.push({ type: 'text', text: suffix.trim() });
  return blocks;
}
