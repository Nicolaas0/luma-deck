# HTML design guide

House style for documents the crew makes for the owner: reports, research, specs, plans. Compact soft panels in Notion colours: warm grey canvas, white panels, hairlines instead of borders, pastel tints with dark text, one blue accent. Charts in Apple widget colours. The owner is not technical, so the page must be easy to read.

See it rendered: `guide.html` (same style, every component, light and dark).

## When to use it

Use it whenever the reviewer asks for an HTML page, report or template. Not for app screens or UI kits.

## How

1. Copy `template.html` to the place you need. Rename it.
2. Replace every `[[slot]]`. Delete slots and parts you do not need.
3. Keep the `<style>` block exactly as it is. No second `<style>` block, no `style=""` attributes, no web fonts, CDN links or external images. Every report looks the same.
4. No external scripts or requests. The only script allowed is the template script (figure zoom + charts, with its `dialog.lightbox`), copied unchanged.
5. The file opens offline. Images are files next to the report, linked by relative path, or inline SVG.
6. A report needs a component that is not here? Ask the reviewer to add it to the template. Do not write it in the report.
7. If you change the stylesheet, change it in both `template.html` and `guide.html` (the two `<style>` blocks must be identical; run `node check-style.cjs`), then update this file.

## Structure of a document

`h1` title, meta line (date · who · status), `lead` (answer first), then one `<section>` per `h2` part, a `Sources` section at the end. Nothing above the title, no tagline.

Layout: the page is a grey canvas (`--canvas`). Header, lead and key numbers sit on it. Every top-level `<section>` in `main.doc` is a white panel with a hairline ring and a faint shadow. Inside a panel, boxes (cards, callouts, options, code) are light grey with no border.

## Tokens

Components use tokens only (CSS custom properties on `:root`). Never write a raw colour in a component.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--canvas` | #F7F7F5 | #141414 | Page background behind the panels |
| `--page` | #FFFFFF | #1F1F1F | Panels, floating tiles |
| `--surface` | #F5F5F3 | #2A2A2A | Cards, callouts, code inside a panel |
| `--line` | #EAEAE8 | #333333 | Hairlines, table rows |
| `--ink` | #37352F | #E3E3E1 | Text, links, text on tints |
| `--ink-2` | #55534E | #BDBDBA | Lead, card text |
| `--muted` | #6E6D69 | #9B9B9B | Meta, captions, table heads |
| `--faint` | #91908C | #6F6F6F | Hollow dots, sparklines, never text |
| `--accent` | #2383E2 | #2E8BEA | Fills and marks: dots, rings, focus |
| `--accent-text` | #1A6DBF | #5CA8F0 | Blue text, hot tag, button |
| `--accent-on` | #FFFFFF | #111111 | Text on the button |
| `--accent-tint` | #E7F3F8 | #1A3448 | Pill, hot card |
| `--ring` | #C9E0F5 | #234A6B | Ring on the current step |
| `--done` / `--done-tint` | #448361 / #EDF3EC | #4DAB7A / #22362B | Done: dot or icon / background |
| `--amber` / `--amber-tint` | #B07A1A / #FBF3DB | #D6A44A / #3B3123 | Open, decision |
| `--risk` / `--risk-tint` | #D44C47 / #FDEBEC | #E5605A / #3D2524 | Risk |
| `--c1`..`--c6` | #007AFF #FF9500 #30B0C7 #FF2D55 #AF52DE #34C759 | #0A84FF #D07A00 #2A9CB0 #F5385E #B05CDF #2EA44F | Chart series, in this order |

Rules: `--accent` is for fills and marks; blue text uses `--accent-text`. Links are ink with a soft underline. Status colours mark dots and icons only; text on a tint stays `--ink`. Chart colours are for chart marks only, never text.

Depth: two tokens. `--shadow` (hairline ring + faint drop) on panels and floating tiles; `--shadow-pop` on tooltips, the zoom dialog and a hovered figure.

Contrast (WCAG), light / dark: ink on page 12.3 / 12.8; ink on any tint 10.7+; muted on page 5.2 / 5.9; muted on surface 4.7 / 5.2; blue text on page 5.3 / 6.5; text on the button 5.3 / 7.5; status dots on their tint 3.4+. Text needs 4.5, marks 3. Chart colours pass the colour-blindness check in the fixed order; the data table under each chart is the fallback for the lighter ones.

Dark mode follows the system. Force one with `data-theme="dark"` or `data-theme="light"` on `<html>`.

Type: the system UI font (Segoe UI on Windows, San Francisco on Mac), like Notion. Semibold (600) is the heaviest weight; nothing is 700. Compact scale: body 15px / 1.6. Lead 18px. h1 32, h2 20, h3 16, all 600. Meta and captions 13px muted. Spacing: `--s1`..`--s7` = 4, 8, 12, 16, 24, 40, 64 px. Radius 6px inside panels, 12px panels and tiles. Column 760px, centred (1200px with `.doc.wide`).

## Components

### Section (panel)
```html
<section><h2><span class="n">01</span>Section</h2><p>Text.</p></section>
```
`.n` (optional) is a small muted number above the heading.

### Header and lead
```html
<header class="doc-head">
  <h1>Title</h1>
  <p class="meta"><span>Date</span> · <span>Who</span> · <span class="status open">Status</span></p>
</header>
<p class="lead">The answer first, in two or three sentences.</p>
```

### Prose
`h2`, `h3`, `p`, `ul`, `ol`, `blockquote` (dark bar on the left, for quotes from a source), `<code>` inline, `<pre><code>` for blocks. Never skip a heading level.

### Table
Always inside `.table-wrap` (it scrolls inside its box on a phone). Numbers: `class="num"` on `th` and `td`.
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
Tinted background per kind: note grey, risk red, decision amber. Icons (copy as is, 24px viewBox, drawn at 18px):
```html
<!-- note --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg>
<!-- risk --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20L12 3zM12 10v4M12 17.5v.01"/></svg>
<!-- decision --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4M5 4h12l-2 4 2 4H5"/></svg>
<!-- fold chevron --><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
```

### Options (one recommended)
Grey rows. Only one gets `recommended` (white with a blue ring).
```html
<ul class="options">
  <li class="option recommended"><div><p class="head">Option A <span class="pill">Recommended</span></p><p>Why.</p></div></li>
  <li class="option"><div><p class="head">Option B</p><p>Trade-off.</p></div></li>
</ul>
```

### Steps (timeline)
Classes on `li`: `done`, `current`, none (upcoming).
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
Inline SVG goes in the same place: `<button ...><svg viewBox="..." role="img" aria-label="What it shows">...</svg></button>`. Keep the `dialog.lightbox` and the script at the end of the template body.

### Wide layout: grid, card, tag
Only for visual pages built from cards. Plain reports stay at 760px and use none of this. `.doc.wide` = 1200px column; wrap reading text in `.narrow` (780px). `.grid` + `.g2`/`.g3`/`.g4` (3-4 columns drop to 2 under 1000px, all to 1 under 720px). `.card`: light grey (white with shadow when the grid sits straight on the canvas); `soft` outline only, for the current state; `hot` light blue, for the proposal, one per grid. `.tag`: small grey label as the first line of a card, `hot` for blue.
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

### Key numbers and stat tiles
Real figures only. Straight on the canvas (after the lead) they float as white tiles; inside a panel they are grey. Optional `.delta` (the script adds the arrow from its sign; `good` / `bad` colours it) and `data-trend` (sparkline, last point = now).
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
- No borders on boxes inside a panel; use the grey surface.
- No label above the title, no tagline, no filler text.
- No new colours or fonts, no second style block, no `style=""`, no local components.
- No external scripts or requests; no script besides the template script. No hand-drawn SVG charts: use `figure.chart`.
- No table outside `.table-wrap`.

## Motion and print

Motion is 200ms (fold, hover, figure shadow) and off when the reader asks for reduced motion. Print is black on white with no backgrounds or shadows (boxes get a thin grey line), and links show their address. Figures and charts print normally with their data table open; the zoom dialog and tooltips never print; wide pages use the full paper width.
