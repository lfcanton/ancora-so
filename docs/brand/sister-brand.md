# Sister brand: the shared DNA (J28)

Job Board is a sister brand to the founder's other product. This page is that product's DNA, translated into rules for Job Board. It carries no logo and no product name, and it holds no exact copies of the other product's tokens: Job Board gets its own token names and its own values, derived from the rules below. Sister, not twin.

Visual references (screenshots) are outside the repo, read-only, in `~/Code/job-board-refs/sister/`. Look at them; never copy them into the repo (it will be public, J12).

## The feel in one line

Calm, dense and precise, like a well-made tool: hierarchy comes from ink and weight, not from colour. Colour is rare and always means something.

## Colour

- **The primary is ink, not a hue.** Main actions are near-black (around zinc-900) with white text in light mode, and near-white with near-black text in dark mode. Hover and active steps are one shade lighter or darker each.
- **One accent, violet, only for value moments.** It marks something worth noticing (in Job Board: a fresh match, "new since your last visit", the freshness fuse at its best). It is never a control, a focus ring or a selection. Pick Job Board's own violet in the indigo-violet range, checked for contrast in both modes. Don't reuse a hex from elsewhere.
- **Text has three greys, kept dark.** Primary near-black; secondary dark grey (around zinc-700) for descriptions and table cells; tertiary mid grey (around zinc-500) for meta and helper text. Hierarchy is flat and readable: secondary is dark grey, not mid grey. Dark mode mirrors this: primary around #ededef, secondary around #b4b4bb, tertiary around #8a8a93.
- **Everything else is neutral.** That covers focus rings, toggles, checkboxes, selection and badges.
- **Status is a small glyph or dot next to text,** never a filled row or a coloured label. Use green, amber and red only for status.
- **Links:** primary text with an underline, not blue. If Job Board needs one blue, it marks exactly one thing (for example "opens the original posting"), with a contrast of at least 4.5:1 in both modes.

## Type

- **The system font stack,** with Inter as a fallback: `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif`. Monospace: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`.
- **Two weights only:** 400 and 500. No bold (700) anywhere. Titles are 500.
- **Scale:** 12/16 meta and table headers · 13/20 UI and row text · 15/22 section titles · 24/32 page title · 30/1.2 display (rare). Use `tracking-tight` at 24 px and above only.
- **Numbers** in tables and counters use `tabular-nums`.
- Uppercase is allowed in one place only: a small overline (11/16, wide tracking) for a catalogue group.

## Shape and density

- **Radii:** 8 for panels and inputs, 6 for rows, 10 for cards, 12 for dialogs, and a full pill for chips.
- **Dense, not cramped:** a 44 px header and row height, 28 px controls, a 20 px page gutter (16 on narrow screens), and a reading measure of about 640 px.
- **Elevation is quiet:** hairline borders (1 px) and soft shadows, used only for floating things (menus, dialogs).
- **Every value is a token.** Raw hex, px radius or px font size outside the token file is a bug, enforced by lint (CLAUDE.md principle 8).

## Voice

- **Sentence case** everywhere. Buttons start with a verb, in 1 to 3 words ("Open posting", "Set alert"). No "OK", no "Submit".
- **Empty states:** a title that names the place or the situation, then one or two calm sentences in the second person on what it's for. No exclamation marks.
- **Placeholders** are short and end with an ellipsis ("Search roles…").
- **Relative time in meta** ("checked 3 h ago"), short absolute dates in rows ("Nov 15").
- **No jargon** in user copy: no "ATS", "feed" or "classifier".
- **Never promise a schedule the product doesn't keep.** Say what actually happened ("checked 3 h ago"), never "updated daily". This is principle 1: nothing on screen may be false.

## What Job Board does not take

The other product's name or logo, its exact hex values, its product-specific colours (kind and status palettes) and its vocabulary.
