/* Slash commands: type / in a brief or a message to drop in a ready frame for the task.
   A frame holds [[slots]], short hints for what goes there. Tab jumps to the next slot and selects it,
   so typing replaces it; Shift+Tab goes back. A brief with an open slot is not sent.
   An entry whose text starts with "/" is a command for the agent (a Claude skill); the agent runs it as that skill.
   Loaded before the ui/js/ files; it uses their helpers (esc, ico) and refs.js's caretPoint only when called. */

const SLOT_RE = /\[\[[^\]\n]*\]\]/g;
const slotsIn = (text) => [...String(text).matchAll(new RegExp(SLOT_RE.source, 'g'))]; // a fresh regex each time, so no lastIndex carries over
const COMMANDS = [
  {
    name: 'basic-thinking', icon: 'help', title: 'Basic thinking', hint: 'A question or a decision, answered short',
    text: `## Question
[[what you want to know or decide]]

## Context
[[files, pages or @references that matter]]

## How to answer
- Answer first, in a few lines. No preamble and no recap of the question.
- One recommendation, not a survey of options. Name a trade-off only when it changes the choice.
- Code only where it is the answer, and then complete and correct, never pseudo-code. Keep the code's quality; cut the words around it.
- If something is unsure, say it in one line and how to check it.
- No headings, tables or long bullet lists unless the answer is a list.
- Do not change files unless the question asks for it.`,
  },
  {
    name: 'basic-task', icon: 'wrench', title: 'Basic task', hint: 'Add, remove or change something small',
    text: `## Change
[[what to add, remove or change]]

## Where
[[page, component or file; @ a screenshot]]

## Keep as is
[[what must not change]]

## Done when
[[what you will see when it is right]]

## Rules
- Make the smallest change that does it. Do not refactor, rename or restyle anything else.
- Follow the code and the styles already there.
- Check it once in the running app or one screenshot before handing in. One quick check, not a test suite.
- Hand in what changed, file by file, in a few lines.`,
  },
  { name: 'report-html', icon: 'note', title: 'Report as HTML', hint: 'Write a house-style HTML report into reports/, no questions', text: '/report html' },
  { name: 'report-md', icon: 'note', title: 'Report as Markdown', hint: 'Write a Markdown report into reports/, no questions', text: '/report md' },
  {
    name: 'bugs-fix', icon: 'alert', title: 'Bugs fix', hint: 'Fix one or many bugs, one at a time, each proven fixed',
    text: `## Bugs
Copy a whole "### BUG" block for each extra bug. Delete the ones you do not need.

### BUG-1 [[short title]]
- Where: [[page, screen or file; @ a screenshot or log]]
- Steps: [[1. do this  2. then this]]
- Expected: [[what should happen]]
- Actual: [[what happens instead; the error text if any]]
- Severity: [[S1 data loss or security / S2 main flow broken / S3 has a workaround / S4 cosmetic]]

### BUG-2 [[short title]]
- Where: [[page, screen or file; @ a screenshot or log]]
- Steps: [[1. do this  2. then this]]
- Expected: [[what should happen]]
- Actual: [[what happens instead; the error text if any]]
- Severity: [[S1 / S2 / S3 / S4]]

## Keep as is
[[what must not change; delete this section if nothing]]

## How to work
1. Triage first. Before any edit, list every bug in one table: ID, one-line summary, files likely, severity, and which bugs may share a root cause. Work S1 first, then bugs others depend on.
2. One bug at a time, each finished before the next. Never mix two bugs in one change.
3. For each bug:
   - Reproduce: run the steps and see the bug yourself, or write a failing test. If it cannot be reproduced, say what you tried and ask; do not fix what you cannot see.
   - Root cause: write "X happens because Y, in file:line". Look for the same mistake in other places and for a shared cause with another bug.
   - Fix: the smallest change that removes the cause. No refactor, rename or restyle. Handle the empty, missing and zero case. Ask first if there are two fixes with different trade-offs or it changes what people see.
   - Verify: the same steps now pass; add a regression test that fails without the fix. Run that test and the nearest existing one, not the whole suite.
4. A bug that is unclear or blocked does not stop the others. Collect its questions in one ask and carry on.
5. If three rounds of changes do not fix a bug, stop and ask instead of piling on patches.

## Hand-in
- A table with one row per bug, none left out: ID, status (fixed, not reproduced, blocked, deferred), root cause in one sentence, files, how it was verified.
- Which bugs shared a cause, what is not fixed and why, risks, and problems found but left alone.
- The exact tests and commands you ran and their results. Say what you did not run.`,
  },
  {
    name: 'design-task', icon: 'image', title: 'Design task', hint: 'Build a design, no research first',
    text: `## What to build
[[the screen or component, and what it is for]]

## Where
[[page or file; @ screenshots or a FigCraft link]]

## Direction
[[the feel you want, what you like, what you do not]]

## Keep
[[elements, data and behaviour that must stay]]

## Done when
[[what makes it right]]

## Design rules
- Use the tokens already there: colours, type scale, spacing, radius. No new colours.
- No gradients, glows, glass effects or decorative blobs.
- No eyebrow labels over titles, no taglines, no filler copy. Text only where it carries information, in short plain words.
- Hierarchy comes from size, weight, spacing and alignment, not from more text, more boxes or more colour.
- Icons only where they help someone recognise a thing, never as decoration. No emoji.
- One clear primary action per view.
- Motion small and purposeful, 150 to 250 ms, and off under reduced motion.
- Real data or clearly marked samples; never invented numbers.
- Screenshot only what changed, in one run: one wide and one narrow. Add dark only if a colour changed. No long check scripts.`,
  },
  {
    name: 'luma-update', icon: 'layers', title: 'Luma update', hint: 'Change Luma itself; the hand-in says if it needs a restart',
    text: `## Update
[[what to add, change or fix in Luma]]

## Where
[[view or part: Sessions, Review inbox, Teams, Crew, top bar, server, window; @ a screenshot]]

## Keep as is
[[what must not change]]

## Done when
[[what you will see when it is right]]

## Rules
- Work in the folder Luma runs from (its package.json is named luma-deck). It runs from source with no build: ui/ is plain JS and CSS (scripts in ui/js/, loaded in order by ui/index.html; see docs/GUIDE.md), server/ is Node, electron/ is the window. Add no dependencies.
- Before the first edit, run git status --short. If a file you are about to change already shows as changed, stop and ask the reviewer: another session may be working on it. Do not set files aside in a dated folder first: git keeps the last approved version.
- After the reviewer approves, commit only the files you changed yourself (git add <those files>, then git commit -m "<short-name>: <one line>"). Never commit data/, never push, never reset --hard, rebase or --amend.
- Smallest change that does it. Use the helpers, tokens and icons already there; do not restyle or refactor anything else.
- This deck is running your session. Do not stop or restart it, and do not edit data/ by hand. To try the change, start a second copy: PORT=43xx AGENT_CONSOLE_DATA=<temp folder> node server/index.js, then open that port.
- Check: node --check on every changed .js file, then the one real flow you changed in the second copy; screenshot what changed (one wide shot; dark only if a colour changed). Keep every check under about 2 minutes.
- When behaviour changes, update docs/GUIDE.md in the same change (README.md only when installing or the first steps change).

## Hand-in
- List every changed file in changes.
- Set "restart" on submit_for_review so the reviewer gets a Restart button: "page" when only ui/ changed, "server" when anything in server/ changed, "app" when electron/ or package.json changed (the highest one that applies). Leave it out when nothing needs a restart.
- Say in one line what the restart picks up and what stops with it.`,
  },
  {
    name: 'research', icon: 'search', title: 'Research', hint: 'Find out, report in Markdown',
    text: `## Question
[[what you need to find out]]

## Why
[[the decision this feeds]]

## Scope
[[what to look at, and what to leave out]]

## Start from
[[sites, docs or @references; or "find the best sources"]]

## Output
A Markdown report at [[reports/name.md]]:
- The answer first: three to five lines with the conclusion and a recommendation.
- Findings, each with its source link.
- What is still unknown, and how to find out.
- The sources, listed at the end.

## Also
[[anything else to cover; delete this section if nothing]]`,
  },
  {
    // The nakama running the session learns: the note goes into its knowledge through save_knowledge (server/console-tools.js), after approval.
    name: 'learn', icon: 'globe', title: 'Learn a topic', hint: 'Deep research, keep the essentials as this aura\'s knowledge',
    text: `## Topic
[[what to learn]]

## For what
[[the tasks this knowledge should help with]]

## Focus
[[the parts that matter most; or "decide yourself"]]

## Start from
[[sites, docs, files or @references; or "find the best sources"]]

## Leave out
[[what to skip; delete this section if nothing]]

## How to learn
1. Research deep and wide. Use the deep-research skill if you have it; otherwise search the web and read the pages themselves, not the snippets. Prefer official docs, specs, source code and primary studies over blogs and forums. Read at least 10 good sources. When sources disagree, find out why and say which one holds.
2. When the topic touches this project or its code, read the working folder too.
3. Write the full report at reports/learn-<topic>-<YYYY-MM-DD>.md: findings with source links, how sure each claim is (sure, likely or a guess), what is still unknown, and the sources at the end.
4. Distill a note at reports/learn-<topic>-<YYYY-MM-DD>-note.md, at most 5,000 characters. Keep only what changes how a task gets done: key terms, rules and limits, versions and numbers, the usual mistakes, how to choose, where to look things up. No intro, no history, no filler; one fact per line. Write it for yourself in a later session that knows none of this.
5. Hand in both files with submit_for_review. The summary gives the five most important things learned and what was left out on purpose.
6. Only after the reviewer approves, call mcp__console__save_knowledge with the topic as name, note_path and report_path, then end with a one-line closing note on what was saved. If changes are requested, fix the note and hand in again. Never save before approval.`,
  },
  {
    name: 'research-design', icon: 'image', title: 'Research design', hint: 'Research the best practice and the AI-slop traps first, then design',
    text: `## What to design
[[the screen or component, and the decision someone makes with it]]

## Who uses it
[[the person, how technical they are, what device]]

## Where
[[page or file; @ screenshots or a FigCraft link]]

## Direction
[[the feel you want, products you like, what you do not]]

## Keep
[[elements, data and behaviour that must stay]]

## Done when
[[what makes it right]]

## Step 1: research (before any design)
- Find how the best products solve this exact kind of screen. Name 4 to 6 real references with links and say what each does well and badly. Add the rule or study behind each practice (WCAG, Nielsen Norman Group, Microsoft or Google AI guidelines, Material, Apple HIG) with its link.
- Write down the one sentence this screen must answer: "After seeing this, the person decides ___."
- Then a Markdown report at [[reports/research-design-name.md]], answer first: the chosen pattern, why, the references, the traps below that apply here, and what is still unknown. Say how sure you are for each claim.
- Wait for the reviewer's choice if two directions are both reasonable. Do not design before the report is approved.

## Step 2: design from the report
Use the tokens already there. Sketch in FigCraft first if the project uses it, then build. Real data or clearly marked samples.

## Do NOT apply: AI-slop traps
Look at the finished screen for each of these. If one is there, remove it or write why it is on purpose.
Colour:
- Purple-to-blue gradients, gradient text, glow or neon shadows, cyan on near-black, glass or blur panels.
- Pure #000 or #fff with no tint; grey text on a coloured background; a different colour per card with no meaning.
Type:
- A generic font stack chosen by default (Inter, Roboto, Arial) with no stated reason; one weight for the whole page; monospace as a "technical" look; body text under 14 px.
Layout:
- Hero metric: big number, small label, row of stats, accent line, with no meaning or next step.
- Three or four identical cards (icon, heading, text); cards wrapping everything; cards inside cards; centred everything.
- Same padding everywhere; every container rounded 8 to 16 px with the same soft shadow; thick coloured border on one side of a card; big round icon above every heading.
- A heading followed by an intro line that repeats it; a hero line that could belong to any product.
Detail:
- Decorative sparklines with no real data; emoji as icons; stock photos or 3D people; orbs and blobs; the same hover-zoom on everything.
- Lorem ipsum, "John Doe" or placeholder alt text left in.
Motion:
- Bounce or elastic easing; animating width, height or margin; small animations everywhere; scroll-jacking or parallax in a work tool; a long intro animation on every visit.
Interaction and words:
- Every button primary; a modal for something that could be inline; buttons called OK, Submit or Yes; "Click here" links; errors like "Something went wrong"; blaming the user; empty states with no next step.
- Hype copy such as "AI-powered", "seamless", "revolutionary", sparkle icons, exclamation marks.
Data and AI:
- A confidence score with no basis; numbers with false precision; 3D or crowded pies; bar axes that do not start at zero; dual axes; chart text that needs a paragraph to explain; dashboards of numbers with no action.
- AI that changes things silently; a chat box as the only way in; dark patterns such as fake scarcity, confirmshaming or a hard way to cancel.

## Have to apply: best practice
- Hierarchy: one thing the eye lands on first, then what helps decide, then detail on demand. One primary action per view. The answer comes first, in plain words.
- Type and space: one type scale of 5 to 7 sizes, body 14 to 16 px, line height 1.4 to 1.6, 50 to 75 characters a line, tabular numbers for money, a 4 or 8 px spacing scale with tight groups and bigger gaps between sections.
- Colour: neutral base, one accent, colour only for meaning (green, red, amber, blue) and never alone (add an icon or word). Text contrast 4.5:1 (3:1 for large text), controls and focus rings 3:1. Test light and dark separately.
- Charts: pick the shape from the question (compare = bars, trend = line, part of a whole = one number or stacked bar). Bars start at zero, sorted by value, labelled directly, one scale per chart, a title that states the message in about 8 words, detail in the tooltip. Every number has context: period, comparison, direction.
- Tables and forms: numbers right-aligned, sticky header, visible and removable filters, labels above fields, help before errors, validate when the field is done. Click targets at least 24 by 24 px (44 on touch).
- States: design loading, empty, error, partial and very-large-data states. Test with long real names and thousands of rows.
- AI products: show how the answer was reached (what was checked, from which data, what was not checked) before asking for a decision. Say what is unknown; no invented numbers. Changes need an explicit approve or reject that names the effect, can be undone or postponed, and are logged. Corrections are remembered.
- Words: verb plus object on buttons, errors say what, why and the next step, one word per concept, local number and date format.
- Accessibility (WCAG 2.2 AA): full keyboard use, visible focus not hidden under sticky bars, no drag-only actions, real headings and labels, text alternative or data table for charts, reduced motion respected, zoom to 200 percent without breaking.
- Responsive: recompose at 360, 768 and 1280 wide; do not just shrink.

## Slop test before hand-in
1. Would someone believe "an AI made this" at first glance? If yes, fix it.
2. Hide the logo: is it still this product and no other?
3. Can every colour, font, card and animation be justified in one sentence by the person's task?

## Hand-in
- The research report link first, then the design, with screenshots of the changed screen at one wide and one narrow width (dark only if a colour changed), before and after if it changed something that existed.
- List the traps you found and removed, and any you kept on purpose with the reason.
- Say what you could not check.`,
  },
];

// A name as a / word: "Shop Master" is /shop-master.
const slashSlug = (s) => String(s || '').trim().toLowerCase().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
// The menu: opens on "/" at the start of a line or after a space, filters as you type,
// arrows to move, Enter or Tab to pick, Esc to close.
// switches (optional): a function giving shortcuts that act instead of inserting text, { name, title, hint, group, face, run }.
// They show once a letter is typed (a bare / stays the templates), above the templates, the exact name first;
// picking one takes the /word out of the text and runs it (the home composer: /gerry runs it by Gerry, /luma-deck picks that project).
function slashMenu(ta, switches) {
  let box = null, sel = 0, start = -1, opts = [], closing = 0;
  const query = () => {
    if (ta.selectionStart !== ta.selectionEnd) return null;
    const m = /(^|\s)\/([\w-]{0,20})$/.exec(ta.value.slice(0, ta.selectionStart));
    return m ? { at: ta.selectionStart - m[2].length - 1, q: m[2].toLowerCase() } : null;
  };
  function close() {
    if (!box) return;
    const b = box; box = null; start = -1;
    b.classList.add('out');
    clearTimeout(closing); closing = setTimeout(() => b.remove(), 160);
  }
  function paint() {
    box.innerHTML = opts.map((c, k) => (k && opts[k - 1].group === c.group ? '' : `<div class="sl-h">${esc(c.group)}</div>`) + `<div class="sl-o${k === sel ? ' on' : ''}" data-k="${k}" role="option" aria-selected="${k === sel}">
        <span class="sl-i${c.face ? ' face' : ''}">${c.face || ico(c.icon)}</span><span class="sl-t"><b>/${esc(c.name)}</b><small>${esc(c.hint)}</small></span>${k === sel ? '<kbd>Tab</kbd>' : ''}
      </div>`).join('');
    box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function place() {
    const p = caretPoint(ta, start);
    const w = box.offsetWidth, h = box.offsetHeight;
    const x = Math.max(8, Math.min(p.x - 10, innerWidth - w - 8));
    const below = p.y + p.lh + 6;
    const up = below + h > innerHeight - 8;
    box.style.left = x + 'px';
    box.style.top = (up ? Math.max(8, p.y - h - 6) : below) + 'px';
    box.classList.toggle('up', up);
  }
  function update() {
    const q = query();
    if (!q) return close();
    const hit = (c) => !q.q || c.name.includes(q.q) || c.title.toLowerCase().includes(q.q);
    const rank = (c) => (c.name === q.q ? 2 : c.name.startsWith(q.q) ? 1 : 0); // the exact name, then the ones that start with it
    const sw = q.q && switches ? switches().filter(hit).sort((a, b) => rank(b) - rank(a)) : [];
    const next = [...sw, ...COMMANDS.filter(hit).map((c) => ({ ...c, group: 'Templates' }))];
    if (!next.length) return close();
    if (q.at !== start || next.length !== opts.length) sel = 0;
    opts = next; start = q.at;
    if (!box) {
      box = document.createElement('div'); box.className = 'slmenu'; box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'Templates');
      box.addEventListener('mousedown', (e) => { e.preventDefault(); const o = e.target.closest('[data-k]'); if (o) pick(Number(o.dataset.k)); });
      box.addEventListener('mousemove', (e) => { const o = e.target.closest('[data-k]'); if (o && Number(o.dataset.k) !== sel) { sel = Number(o.dataset.k); paint(); } });
      document.body.appendChild(box);
    }
    paint(); place();
  }
  function pick(k) {
    const c = opts[k]; if (!c) return;
    const from = start;
    close();
    if (c.run) { // a switch: the /word goes, the rest of the brief stays
      ta.setRangeText('', from, ta.selectionStart, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      c.run(); ta.focus();
      return;
    }
    // a frame starts on a line of its own
    const before = ta.value.slice(0, from);
    const lead = before && !/\n$/.test(before) ? '\n\n' : '';
    ta.setRangeText(lead + c.text, from, ta.selectionStart, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
    jumpSlot(ta, from, 1); // the first slot of the frame, ready to type over
  }
  ta.addEventListener('input', update);
  ta.addEventListener('click', update);
  ta.addEventListener('blur', () => setTimeout(close, 120));
  ta.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; paint(); }
    else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); pick(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  return { close };
}

// Select the next [[slot]] at or after pos (dir 1), or the one before it (dir -1). Wraps around.
function jumpSlot(ta, pos, dir) {
  const all = slotsIn(ta.value).map((m) => [m.index, m.index + m[0].length]);
  if (!all.length) return false;
  const hit = dir > 0 ? all.find(([a]) => a >= pos) || all[0] : [...all].reverse().find(([, b]) => b <= pos) || all[all.length - 1];
  ta.focus();
  ta.setSelectionRange(hit[0], hit[1]);
  // keep the selected slot in view inside a tall textarea
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  const line = ta.value.slice(0, hit[0]).split('\n').length - 1;
  const y = line * lh;
  if (y < ta.scrollTop || y > ta.scrollTop + ta.clientHeight - lh * 2) ta.scrollTop = Math.max(0, y - lh * 2);
  return true;
}
// Tab and Shift+Tab move between slots while there are any; otherwise Tab keeps its usual job.
function slotKeys(ta) {
  ta.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!slotsIn(ta.value).length) return;
    e.preventDefault();
    if (e.shiftKey) jumpSlot(ta, ta.selectionStart, -1);
    else jumpSlot(ta, ta.selectionStart === ta.selectionEnd ? ta.selectionStart : ta.selectionEnd, 1);
  });
}
// Before sending: an open slot stops it, and the first one is selected.
function openSlots(ta) {
  const n = slotsIn(ta.value).length;
  if (!n) return '';
  jumpSlot(ta, 0, 1);
  return `${n} slot${n > 1 ? 's are' : ' is'} still open. Fill or delete ${n > 1 ? 'them' : 'it'}; Tab jumps to the next.`;
}
// Enter sends the form; Shift+Enter keeps its usual job, a new line. Ctrl/Cmd+Enter still sends.
// Runs after the @ and / menus, which take a plain Enter first while they are open.
function enterSends(ta, form) {
  ta.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey) return;
    e.preventDefault();
    form.requestSubmit();
  });
}
// One call wires the menu and the Tab keys onto a text box.
function commandBox(ta, switches) {
  const m = slashMenu(ta, switches);
  slotKeys(ta);
  return m;
}
