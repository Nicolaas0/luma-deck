# HTML report guide

House style for every HTML report the crew makes for the owner: an open near-white page with large type, generous white space and thin lines instead of boxes, black and white controls, and blue only for what is in focus. Comparisons are the one exception: panels on a grey canvas with dots, with two pictures side by side and numbered findings. The owner is not technical, so the page must be easy to read.

See it rendered: `guide.html` (every component, light and dark). Not for app screens or UI kits.

## How

You write the content only. `report.cjs` adds the style, the script and the font, so never open or copy `template.html`.

1. Write the content to `reports/<name>.html`: header, lead, sections. No `<html>`, `<head>`, `<style>` or `<script>`.
2. Run `node <this folder>/report.cjs build reports/<name>.html`. It checks the content, then wraps it in place. When it says NOT OK it names each problem and writes nothing: fix and run it again. It tells Indonesian from English by itself; `--lang id` or `--lang en` sets it.
3. Look at the built page once before you hand it in (browser or screenshot), the drawing first: does it say what you mean?
4. To change a report later: `report.cjs open <file>` gives the content back, edit it, `build` again.

A report or page that already exists keeps its own look and its own way of being updated: edit it where it is. `build` and `open` refuse it; `--restyle` gives it this look, only when the owner asks for that. Pictures are files next to the report with a relative path, or inline SVG. No inline `style=""`, no links to fonts, scripts or pictures on the internet. The page works offline.

A report needs a component that is not here? Ask the reviewer to add it to the template. Do not write it in the report.

## Structure of a document

```html
<header class="doc-head">
  <h1>Title</h1>
  <p class="meta"><span>1 Jan 2027</span> · <span>Who</span> · <span class="status done">Done</span></p>
</header>
<p class="lead">The answer first, in one to three sentences.</p>
<section><h2>Part</h2><p>Text.</p></section>
<section><h2>Sources</h2><ol class="sources"><li>File, link or session</li></ol></section>
```

Every h2 part is its own `<section>`: white space sets it apart, there are no cards. Keep it that open: short paragraphs, one table or picture per point. Key numbers (`.keys`) may sit between lead and first section. Nothing above the title, no tagline. Who = your own name in the crew. Status: `done` when the work is finished, `open` when the owner still has to choose, `risk` when something is broken; the word itself in the language of the report (Selesai, Terbuka, Risiko). Sources is always the last section. The bar at the top (title, contents, light and dark) comes by itself, and so do the contents beside the text on a wide screen. Beside the text they are quiet numbers; the h2 words slide out when the reader points at them, so keep those short (at most 35 letters). Number all h2 parts with `<span class="n">01</span>`, or none.

## Flowchart and mind map

Every report has at least one drawing (`build` refuses a report without; a report with a comparison may do without). Put the main one right after the lead or the key numbers, in its own section, and draw again wherever a part explains a process. Write a list; the script lays it out, draws the lines, turns it for a phone and adds a full view. Never draw a flow by hand in SVG.

Which one: something happens in an order, has a cause, a decision, or data goes from one place to another: flowchart. Parts, themes or findings that belong together: mind map. Real dates with a status: `.steps`.

### Flowchart
```html
<figure class="flow"><ol>
  <li data-id="in" data-kind="start">Order comes in</li>
  <li data-id="stock" data-kind="ask" data-to="pack:Yes; buy:No">Enough stock?</li>
  <li data-id="pack" data-icon="box">Pack the order<small>Same day</small></li>
  <li data-id="out" data-kind="end" data-tone="good">Sent</li>
  <li data-id="buy" data-tone="risk" data-to="stock:When it arrives">Order from the supplier</li>
</ol><figcaption>One line: what to see.</figcaption></figure>
```
- `li` = one box: a few words (at most 60 letters), optional `<small>` for one detail. 3 to 14 boxes; split a longer one.
- `data-to`: where it goes, `id` or `id:label`, several with `;`. Left out: to the next `li`. `data-kind="end"` goes nowhere unless `data-to` says so. `data-to=""`: nowhere.
- `data-kind`: `start` (black), `ask` (a question, black diamond; two or more answers, each with a label), `data` (a source, file or system), `end` (round). Left out: a normal step.
- `data-icon`: the picture in the box. Give every normal step one that says what happens there; `start`, `ask`, `data` and `end` bring their own. Names: `user`, `users`, `mail`, `chat`, `send`, `phone`, `money`, `cart`, `box`, `truck`, `doc`, `edit`, `search`, `eye`, `clock`, `calendar`, `chart`, `gear`, `link`, `idea`, `video`, `star`, `lock`, `globe`, `repeat`, `data`, `check`, `alert`, `stop`, `flag`, `play`.
- The first answer of a question runs straight on, the others step aside: put the normal case first.
- A line to an earlier box is drawn dotted around the side: use it for "try again" and "every day".
- `data-tone`: `focus` (blue, the one box it is all about, at most one), `good`, `risk`. Most boxes have none. The answer that leads to a `good` or `risk` box takes its colour.
- It runs left to right when it fits, otherwise down. `data-dir="down"` on the figure forces down.

### Mind map
```html
<figure class="mind"><ul><li>Subject<ul>
  <li>Branch<ul><li>Point</li><li>Point</li></ul></li>
  <li>Branch<ul><li>Point</li><li>Point</li></ul></li>
  <li>Branch<ul><li>Point</li><li>Point<small>Detail</small></li></ul></li>
</ul></li></ul><figcaption>One line: what to see.</figcaption></figure>
```
- One `li` in the outer `ul`: the subject. Under it 3 to 6 branches, 2 to 5 points each. At most 32 items, three levels.
- Each branch gets its own colour by itself. A few words per item, no sentences.

## Comparison

Use it whenever two versions of something you can see are held against each other: design and live, before and after, option 1 and option 2. Also for one screenshot with findings.

```html
<section class="compare" data-a="Prototype" data-b="Dev" data-group="Sign in">
  <h2>Login</h2>
  <div class="shots">
    <figure><img src="login/a.png" alt="Login in the prototype"><figcaption>Prototype, 22 Dec 10.54</figcaption></figure>
    <figure><img src="login/b.png" alt="Login on dev"><figcaption>Dev, 23 Dec 10.22</figcaption></figure>
  </div>
  <ol class="finds">
    <li data-level="high" data-box-a="815,280,418,70" data-box-b="528,298,384,27">
      <h3>Line under the title</h3>
      <p class="where">Sign in card</p>
      <dl>
        <div><dt>Prototype</dt><dd>Says which account to use.</dd></div>
        <div><dt>Dev</dt><dd>Not there.</dd></div>
        <div><dt>To do</dt><dd>Add the line under the title.</dd></div>
      </dl>
    </li>
  </ol>
  <p class="links"><a href="https://...">Open dev</a></p>
</section>
```

- One section per page or part. Two or more get a map on top by themselves, in regions by `data-group` (optional).
- `data-a` is the reference (black label), `data-b` the one held against it (blue label).
- `data-box-a`, `data-box-b`: `x,y,width,height` in pixels of that picture file. Measure them (`getBoundingClientRect` on the page you photograph, times the device scale; for a picture you were given, open it and read the edges off), never guess. Without a box the finding stays in the list but has no number in the picture.
- `data-missing="b"`: side B does not have it; its box marks the empty place.
- `data-level`: high, medium, low (besar, sedang, kecil). High: it stops or misleads the user. Medium: they notice it. Low: only the look. Most important finding first.
- `dl`: the first two `div` stand side by side, the next ones go under them. Leave "To do" out when the owner only asked what differs.
- Take both pictures at the same window width and state. Put the date in the figcaption, or "date unknown".
- One picture: a single figure, no `data-a`, boxes in `data-box-b`.
- The reader gets for free: click a number to go close on both sides, overlay with a slider, zoom, full view, arrow keys, "Copy for AI" per page or for all.

Things compared in words or numbers go in a table instead:
```html
<div class="table-wrap"><table class="vs">
  <thead><tr><th></th><th><span class="side a">Now</span></th><th><span class="side b">Proposed</span></th></tr></thead>
  <tbody><tr><td>Clicks</td><td>5</td><td class="best">2</td></tr></tbody>
</table></div>
```

## Components

### Section
```html
<section><h2><span class="n">01</span>Section</h2><p>Text.</p></section>
```
`.n` (optional) is a small muted number above the heading.

### Prose
`h2`, `h3`, `p`, `ul`, `ol`, `blockquote` (larger text, for quotes from a source), `<code>` inline, `<pre><code>` for blocks. Never skip a heading level.

### Table
Always inside `.table-wrap` (it scrolls inside its box on a phone). Numbers: `class="num"` on `th` and `td`. The first column names the row and is drawn stronger. A ranking: leave the first `th` empty and put 1, 2, 3 in the first column; they become round numbers.
```html
<div class="table-wrap"><table>
  <thead><tr><th>Item</th><th class="num">Count</th></tr></thead>
  <tbody><tr><td>Row</td><td class="num">12</td></tr></tbody>
</table></div>
```

### Callout: `note`, `risk`, `decision`
Pick the icon that matches the kind. Start the text with a bold word.
```html
<div class="callout note"><!-- note icon --><p><strong>Note.</strong> Text.</p></div>
```
A note is plain text with its icon; risk has a red tint, decision an amber one. At most one or two per section. Icons (copy as is, 24px viewBox, drawn at 18px):
```html
<!-- note --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg>
<!-- risk --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20L12 3zM12 10v4M12 17.5v.01"/></svg>
<!-- decision --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4M5 4h12l-2 4 2 4H5"/></svg>
<!-- fold chevron --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
```

### Options (one recommended)
Rows between thin lines, lettered A, B, C by themselves. Only one gets `recommended` (blue letter).
```html
<ul class="options">
  <li class="option recommended"><div><p class="head">Option A <span class="pill">Recommended</span></p><p>Why.</p></div></li>
  <li class="option"><div><p class="head">Option B</p><p>Trade-off.</p></div></li>
</ul>
```

### Steps (timeline)
Numbered by themselves. Classes on `li`: `done`, `current`, none (upcoming).
```html
<ol class="steps">
  <li class="done"><p><strong>Step</strong></p><p class="when">12 Nov</p></li>
  <li class="current"><p><strong>Step</strong></p></li>
  <li><p><strong>Step</strong></p></li>
</ol>
```

### Dialogue
```html
<div class="dialogue">
  <div class="q"><p class="who">Owner</p><p>Question.</p></div>
  <div class="a"><div><p class="who">Name</p><p>Answer.</p></div></div>
</div>
```

### Figure (zoomable)
Every image uses this markup. Click opens it large with the caption; Esc, close button or a click outside closes. Caption required: one line that says what to see. Alt text required (`alt` on img, `role="img" aria-label` on svg).
```html
<figure class="fig">
  <button type="button" class="zoom" aria-label="Enlarge image"><img src="screen.png" alt="What it shows"></button>
  <figcaption>One line: what to look at.</figcaption>
</figure>
```
Inline SVG goes in the same place: `<button ...><svg viewBox="..." role="img" aria-label="What it shows">...</svg></button>`.

### Wide layout: grid, card, tag
Only for visual pages built from columns. Plain reports stay at 840px (text 680px) and use none of this. `.doc.wide` = 1200px column; wrap reading text in `.narrow` (680px). `.grid` + `.g2`/`.g3`/`.g4` (3-4 columns drop to 2 under 1000px, all to 1 under 720px). `.card`: a column under a thin line, not a box; `soft` has a fainter line, for the current state; `hot` a blue line, for the proposal, one per grid. `.tag`: small grey label as the first line of a card, `hot` for blue.
```html
<main class="doc wide">
  <p class="lead narrow">Answer first.</p>
  <div class="grid g3">
    <div class="card soft"><p class="tag">Now</p><h3>Title</h3><p>Text.</p></div>
    <div class="card hot"><p class="tag hot">Proposed</p><h3>Title</h3><p>Text.</p></div>
  </div>
</main>
```

### Chips, pill, status
```html
<span class="chip">report<span class="ext">.pdf</span></span>
<span class="pill">Tag</span>
<span class="status done">Done</span> <span class="status open">Open</span> <span class="status risk">Risk</span>
```

### Fold (appendix)
```html
<details class="fold"><summary><!-- chevron icon -->Appendix</summary><div class="fold-body"><p>Text.</p></div></details>
```

### Key numbers
Real figures only, two to four of them, with short values. Large figures with their label under them; after the lead they sit between two thin lines. Optional `.delta` (the script adds the arrow from its sign; `good` / `bad` colours it) and `data-trend` (sparkline, last point = now).
```html
<div class="keys"><div class="key" data-trend="3,4,5,9,12"><span class="label">Label</span><span class="value">12</span><span class="delta good">+3 vs last week</span></div></div>
```

### Charts
Write the data as a normal table in `figure.chart`; set `data-chart` to `column` (per period, 1-3 series), `line` / `area` (over time, 1-4 series), `bar` (ranking, sorted), `ring` (Name | Done | Target, up to 3) or `parts` (parts of a whole, up to 6). First column = labels, then one column per series (max 6), plain numbers or `data-value`. The script draws the chart with hover/keyboard tooltips and legend toggles, and folds the table under it as "Data" (`data-table-label` renames it; `data-unit=" issues"` adds a unit). Caption required, like a figure. No pie charts, no second y-axis.
```html
<figure class="chart" data-chart="column">
  <div class="table-wrap"><table>
    <thead><tr><th>Week</th><th class="num">Found</th><th class="num">Fixed</th></tr></thead>
    <tbody><tr><td>W1</td><td class="num">3</td><td class="num">2</td></tr></tbody>
  </table></div>
  <figcaption>One line: what to see.</figcaption>
</figure>
```
- Numbers in a chart table: write them as usual (1.234.000, 12,5%) when the page is `<html lang="id">`; `<html lang>` drives the number parsing (`id` = dot for thousands, comma for decimals, `Rp` and `−` allowed; other languages = 1,234.5). When in doubt add `data-value="1234000"` on the cell; it wins over the text.
- Unknown value: write `-` in the cell (no bar, no point). Never leave a ring target empty: an empty or `-` target draws an empty ring labelled `-`, not a share of 100. A ring table without a Target column counts out of 100.

### Sources
```html
<p>A claim.<sup><a href="#src1">1</a></sup></p>
<ol class="sources"><li id="src1"><a href="https://example.com">Name</a></li></ol>
```

### Button
`<button class="btn" type="button">Action</button>`. At most one per page. A document normally has none.

## Do

- Put the answer first. Short words. One idea per paragraph.
- Use real data only. Mark gaps as unknown.
- Use words with colour: a status always has its word.
- Every image: zoomable figure, alt text, one-line caption.

## Don't

- No gradients, glows, glass, blobs, emoji. No shadow except the two tokens. Nothing heavier than semibold.
- No boxes around text, no cards, no grey blocks. Space and thin lines do the grouping. Blue only for what is in focus or picked.
- No label above the title, no tagline, no filler text.
- No new colours or fonts, no local components.
- No hand-drawn SVG charts or flows: use `figure.chart`, `figure.flow`, `figure.mind`.
- No table outside `.table-wrap`.

## Motion and print

Motion is 200ms (fold, hover, figure shadow) and off when the reader asks for reduced motion. Print is black on white with no backgrounds or shadows (boxes get a thin grey line), and links show their address. Charts print with their data table open, comparisons as two pictures and the full list; the zoom dialog and tooltips never print; wide pages use the full paper width.

## Changing the style itself

Only when the reviewer asks. `template.html` is the one source of the style and the script: change it there, update this file, rebuild `guide.html` with `report.cjs build`, then run `node tools/report-check.cjs` (in the Luma repo) and `node check-num.cjs`. Components use tokens only (the custom properties at the top; `guide.html` lists them with their contrast). `inter-latin.woff2` is Inter, Latin letters only, weights 400 to 600 (INTER-OFL.txt).
