# Craft from the sister product

The sister product is a desktop app used all day. Job Board is a public website: people arrive from a search engine, often on a phone, often on a single page, and leave within minutes. This page passes on the craft rules that survive that translation. Colour, type, shape and voice are already in `sister-brand.md`; the peek, the filter rail, back and forward and panels are in `patterns-from-sister.md`. Nothing here repeats them.

Each rule says what, then why. "(observed)" means the source records a measured or seen problem. "(proposed)" means a web translation the source does not state: treat it as a default to test, not a lesson. The rest are stated reasons.

## Page anatomy

**Header**
- One header on every page, in one fixed order: where you are, space, at most two actions, one menu. Why: a header improvised piece by piece rearranged itself at every width (observed).
- Header height is 44 px, with no divider at rest and a hairline once content scrolls under it. Why: calm at rest, and the line says the content is moving.
- The header stays fixed and only the area under it scrolls. Why: orientation and the main action never leave the screen.
- As the header narrows, drop things in a fixed order: status text first, then action labels (the icon stays with an accessible name), then the middle of the breadcrumb. The page title, the menu and the corner control never give way. Why: a phone width must not wrap or shuffle the header. (proposed)
- Header actions are ghost style; at most one is the primary. Why: the header slot is the one place the eye checks for "the next step".

**Breadcrumbs**
- The first part of the breadcrumb is the way back: a plain link to the parent, with no separate back arrow. Why: the last part is already the title, so a second back control says the same thing twice.
- The last part is the page title in 13 px medium, cut with an ellipsis before anything else moves; the earlier parts are links in secondary text.
- For Job Board, every breadcrumb trail is also emitted as BreadcrumbList structured data, and the visible trail and the data always match (home, role, city, posting). Why: search engines show the trail in results; a mismatch is a false statement on screen, which principle 1 forbids.
- The breadcrumb follows the route the visitor came from only when the URL says so; a direct visit from search shows the canonical trail. Why: a visitor who lands on a posting has no history to go back through.

**Page titles**
- One page title per page, one level-one heading, and the browser tab title says the same thing in a longer form. Why: it is the one fact a person should remember after five seconds.
- The title is 24/32 at weight 500 for a place or a list, and a larger display size only for one hero moment per page, never two on a page. Why: size marks a different level; two display titles compete.
- A list page whose name is already in the header and navigation does not repeat it as a big title; it opens on its filters and its results. A landing page for a role or a city does carry a title, because it is an entry point for people who never saw the navigation. Why: saying a page's name three times is noise, but a visitor from search needs the name once.
- No sentence of counts under a title. A number lives where it can act (on a filter, on a tab, on the "show more" control). Why: a report line reads like a dashboard and nobody can act on it (observed).
- Reading text stays on a measure of about 640 px with a 600 px line, and everything else starts on one left gutter (20 px, 16 px on a phone). Why: one edge for the title, filters and content makes a page read as one thing.
- Edges meet edges, ink meets ink: anything with a box (a chip, a card, a field) puts its box edge on the gutter; text and icons put their ink there. Why: it is one rule a builder can check.
- A page with content is left-aligned, never centred. Only an empty state is centred. Why: centring a content page makes the left edge wander.
- On a very wide screen, give the extra room to a second column that has something to say, or keep the reading measure; never leave a blank half that looks broken (observed).

## When to use what

The weight ladder. Start at the lightest step and stop at the first that works:

1. **Inline:** edit or add one small thing where it sits.
2. **Menu or popover:** pick among a few options, or read one small fact tied to an element. It closes on Esc or a click outside and the page stays in view.
3. **Toast or banner:** say that something already happened, with an undo where one exists. It asks nothing.
4. **Panel (the peek):** look at one thing while the list stays in place. It never blocks the page and it has its own URL.
5. **Its own page:** somewhere a person lands, returns to or shares: a posting, a role page, a city page, the alerts page.
6. **Dialog,** only for one of three jobs:
   - confirm something that cannot be undone (delete an alert, unsubscribe from everything);
   - ask for a permission or consent the site needs before it goes on (email address use, cookies);
   - a short closed task of two to four fields that ends where it started (the alert sign-up from a posting).

Rules that follow:
- Reading is never a dialog. If a person needs to look at the page while acting, it is not a dialog. Why: a dialog covers the page it is about.
- A design that adds a dialog names which of the three jobs it is. Why: dialogs were the default answer to every question until the ladder existed.
- Confirmation words are plain and the destructive action is red only inside the confirm dialog; elsewhere it is a ghost that turns red on hover. Why: red without a confirm is an accident waiting to happen.
- A toast is one line at the top of the content, under the header, never at the bottom where it covers the thing just used (the sign-up field, the mobile bottom bar). Why: a bottom toast covers the control just used. (proposed)
- A toast carries a polite live-region announcement and stays long enough to read; an error toast that needs action stays until closed. Why: a message a screen reader or a slow reader cannot catch is a false "it worked".
- An inline banner is for a notice about the page itself, one at a time (for example "this posting may have closed"). Errors that block the whole page are a full-width alert under the header.
- On a phone, a panel becomes a full page and a menu may become a bottom sheet; the ladder does not change, only the shape.
- Finishing something asks at most one optional question, inline, never in a dialog, and skipping it is one click. Why: a dialog for a thing you can skip trains people to dismiss dialogs.

## Actions

- **One primary action per screen or dialog,** and only if the screen has a main action. A quiet page has none. On the peek the primary is "Open posting"; on the alert sign-up it is "Set alert". Why: when two things look like the main thing, neither is.
- The primary is ink-filled with a verb label of one to three words. Every other "do it" on the same screen is secondary (raised with a hairline border) or ghost. Why: the second primary is the commonest way a screen loses its focus.
- Never use the accent colour for a control. Why: colour that means "worth noticing" only works if it is never also "click me".
- Secondary actions on one screen share one style: ghost buttons of the same size in the action row. Do not mix ghost buttons, underlined links and plain text. Why: three link styles on one first-run screen read as three authors (observed).
- Underlined links are for words inside a sentence, or for leaving the site (with an outward arrow). A link is never stacked under a button as its own line.
- A note about what a button does goes in its accessible description or, on desktop, a tooltip, not in a third line of text under the button. A fact about the whole step may sit as one small tertiary line under the actions.
- Button size and shape match the field beside them (same pill, same height). Why: a pill button next to a square field read as two different products (observed).
- Button order in a row: ghost or secondary first, primary last; in a dialog the actions sit bottom-right with no grey footer bar. Close is a ghost cross at the top right of a panel, dialog or toast.
- Label words: sentence case, verb first, no "OK", no "Submit", no full stops. Choose the verb that says the result ("Set alert", "Open posting").
- A label that is a first-use puzzle gets a word until it is learned: a bare sparkle-style icon was read as "AI" until hovered, so the first sight carries a word (observed). On the site, never ship an icon-only action whose meaning is not universal.
- A close or cross that sits on something already done reads as "skip the question". Give it an explicit label ("Keep open") instead of a cross where the state has already changed (observed).
- Disabled controls sit at 50 to 64 percent opacity with no hover. Hide an action rather than disable it when the visitor can never use it; disable only while a request is in flight.
- On touch screens every tap target is at least 44 px in both directions, even if the visible control is 28 px; the hit area grows, the look does not. Why: desktop density does not survive a thumb. (proposed)
- Actions that the desktop reveals on hover are always visible on touch, in a fixed place at the row's end. Why: there is no hover on a phone.

## Hierarchy and contrast

- **One focus per screen and one per region.** Name what a person should remember after five seconds and make everything else point at it. Why: a screen with three competing leads has none.
- At most three text levels in a region; two usually suffice. A row uses two: the title and the facts. Why: a fourth size for a date is a sign the structure is wrong.
- Size identifies a different level; weight distinguishes peers; a quieter ink qualifies a claim. Do not enlarge or embolden to say "urgent". Why: a late or hot item that is bigger than its neighbours stops being a peer.
- Weight, not colour, makes hierarchy. Titles are medium weight, never bold. Primary text is near-black, secondary a dark grey, tertiary a mid grey, and secondary is kept dark enough to read, not faded. Why: a flat hierarchy of black against dark grey stays readable on a bright phone outdoors.
- Uppercase is for an initial, a key or an abbreviation that arrives as content. "NEW", "HOT" and "CLOSING" set in capitals are attention cues and are not used. Why: shouted labels are the first thing that makes a calm page look like a classified board.
- Three levels of surface at most: the page, one raised panel, and raised floating things. Nothing else gets its own background. A coloured edge or top rule on a card to mark state is never used; separation comes from spacing, hairlines or elevation. Why: a coloured edge is the generic way to say "this one".
- Group things by distance. A heading sits closer to what it names than to what precedes it, a section break wins over that local rule, and two lines of one row sit tighter than the space between rows. Why: proximity carries the hierarchy so that rules and boxes do not have to.
- A list has one content measure: its group rules, notices and rows end on the same right edge. Why: a notice that ends a column past the list looks like a bug.
- Add a column only when it tells rows apart. If every row on a page shares one value (the same city on a city page), drop that column. Why: a repeated value is noise, and the room goes back to the title.
- Colour only corroborates. Keep identity, state and value apart: status in a small glyph, value in the one accent, identity in the label. Never choose a priority or a state by hue alone. Why: colour that is the only cue fails in greyscale and for colour-blind readers.
- Test hierarchy with colour removed: turn the colour off at the same scroll position and check that the first item, its kind and any consequence still read. Why: if the order survives in greyscale, colour is free to add meaning.
- Tertiary text on a tinted or filled background drops below the contrast floor; use secondary there. Why: it measured under 4.5:1 on the accent fill (observed).
- Placeholder grey is for placeholders, disabled items and chevrons only, never for text that has to be read.
- Hold dark and light mode to the same three surface levels and the same readable secondary text. Do not rely on shadows in dark mode; raise with a lighter fill and a border.

## Lists and tables

- **Meta lives in fixed columns.** Every row of one list puts its meta in the same columns, in the same order, with fixed widths. Text columns are left-aligned, numbers and dates right-aligned, and an empty value leaves its column empty. Why: meta that wandered from row to row was the first thing that read as unfinished (observed).
- The title is never cut; it wraps. Only secondary meta (a company name, a source) may be cut, and then with its full text available on hover or focus. Why: the title is what identifies a row.
- A narrow list drops its least needed column first; below about 450 px all meta moves to a line under the title. The date or freshness cell is the last to go. Why: titles keep their room and the fact that matters under pressure stays.
- Rows are about 44 px, with a 13/20 title and 12/16 tertiary meta; table header cells are 12/16 secondary with no fill and no divider, and a sort arrow after the label that is sorted. Why: dense but readable; the header should not weigh as much as the data.
- No hairline between rows; use the hover fill and spacing. A hairline goes under a group header and around a raised card. Why: dividers on every row turn a list into a grid.
- Group headers have no fill: name, count and a fold control over a hairline. An empty group is quieter than a full one (tertiary name, no hairline). Why: grey group bars weighed as much as the rows they headed (observed).
- Numbers and counters use tabular figures so columns line up. Dates in rows are short ("Nov 15"); relative time lives in meta ("checked 3 h ago").
- A row has four states: hover (a light fill over the full row), selected (a slightly stronger fill, the same fill for the open peek's row), keyboard-focused (the neutral ring, drawn inside the row) and disabled (grey text). Why: the open row has to stay findable while its panel is open.
- The whole row is the target. The title is a real link that stretches over the row, and every other control in the row keeps its own press. Why: one big target is faster on a phone, and the real link keeps the URL for search engines and for "open in a new tab".
- A hover-only extra (save, share) lies over the row's end on an opaque hover fill, in place of the last cell, and is shown always on touch.
- "Show n more" is the one phrasing for a cut list, placed under the list; "Show fewer" folds it back. Where the rest is on another page, it says "See all". Why: the same words for the same job.
- An empty table says so in one muted row inside the list; the whole-page empty state is a different thing (next section).
- Status in a row is a small glyph or dot beside text, never a filled row or a coloured label. A count is plain text, never a filled bubble. Why: filled badges multiply and shout.
- A row's one decisive cell is always visible: freshness and location stay on screen at every width.

## Empty, loading and error states

- **A whole page that is empty** is one centred block of about 360 px: an optional small drawing or a 32 px icon in placeholder grey, a 15 px title that names the situation ("No roles match"), one or two calm sentences in the second person, then one primary and at most one secondary action. Why: it reads like a note, the quietest option.
- Name the real way out. "Clear filters" is the primary on a filtered empty result; "Set an alert" may be the secondary. An action that would find nothing is never the page's button. Why: a button that cannot succeed is a false offer.
- Do not fill an empty page with cards or art to look busy. A calm empty page is correct.
- A section with nothing in it is dropped instead of showing a line about its emptiness, unless the emptiness is the news. Why: a calm day should look calm, not like a column of apologies.
- No exclamation marks, no jokes, no blame. Say what is true now ("No new roles since 9:02"), not what will be true ("check back soon").
- **Loading:** keep the layout and fill it. Show skeleton rows at the real row height so nothing jumps, with no shimmer loop; a stepped, slow pulse at most. Controls that act keep their label and swap their icon for a small spinner without changing width. Why: layout shift is the most visible kind of unfinished. (proposed)
- On a slow or failed refresh, keep what already loaded and say so beside it, rather than blanking the list. Why: what already loaded stays useful beside a failed refresh.
- A background job reports progress in steps (a ring or a strip), not as an endless spinner.
- **Errors:** the title names the thing ("Could not save the alert") and the sentence says what to do ("The address looks incomplete. Check it and try again."). A list that cannot load shows an inline message with "Try again". Why: an error that blames or says nothing leaves the visitor stuck.
- A refusal or a "no" is never drawn as an error. A technical reason, if shown at all, sits behind a "Details" fold; no coloured box around a quiet problem.
- A page that is gone (a closed or removed posting) says one reason and gives one way back (similar roles, the list). Why: a dead end on a page that came from search wastes the visit.
- Never promise a schedule the product does not keep. Say what happened ("checked 3 h ago"), not "updated daily". Why: nothing on screen may be false.
- A page that cannot be read is still a page: unavailable states keep the header and the way back.

## Forms and inputs

- **Fields are raised and white with a hairline border,** never filled grey, and 28 px high on desktop (44 px on the alert sign-up and search when it is the main job of a phone page). Radius 8 for a field, pill for a button; a field and its button share height and shape. Why: what a person types into should read as ready.
- The label sits above the field in 13 px tertiary, always visible. A placeholder is an example or a prompt that ends with an ellipsis ("Search roles…"), never the only label. Optional fields say "(optional)" in the label.
- **Search:** in a toolbar it has no box, only a search icon and a placeholder on the page surface; the big search that is the page's main job is a 44 px raised field with a 15 px placeholder. Search never needs a separate submit button on a results page: results update on typing, with the query in the URL.
- **Filters:** a filter that is in use shows as a removable chip above the results, with one "Add filter" control at the end. Chips show the value in primary text and the empty property name in secondary. Why: the person always sees what is narrowing the list and can undo it in one click.
- A view switch (list or map, if ever) is one segmented well with the chosen segment raised; names of views, not filters, go there. Which things you see is a filter, how you see them is a view. Why: in one row these compete and the row fills up.
- On a phone the filters go behind one labelled button that opens a bottom sheet, with the count of active filters on the button and "Show n results" as its one primary.
- **Alert sign-up:** the shortest path is one email field and one primary button, in one row where there is room. Consent is one clear click at the right moment, never a settings hunt, and what the email will be used for is one line of small tertiary text. Why: a form that asks twice is a chore.
- No account wall and no pre-ticked marketing boxes. Say plainly how often mail is sent only if the system really keeps that rhythm.
- Validate on leaving the field, not on every key. Show the error under the field, in words, with the field keeping its value. Never clear what was typed. Why: losing input is the worst thing a form can do.
- The success state replaces the form in place with one line that says what now exists and where to manage or remove it, with one undo or "Unsubscribe" link. Why: the visitor should leave knowing the result is real.
- A field that saves itself says so under it only when it did not ("Not saved · Try again"). Text that cannot be saved on leaving is returned in a message that stays, with a copy action.
- Switches and checkboxes are neutral when on (no accent colour), right-aligned in their row with the label on the left. Checkboxes are 14 px with a 1 px border; the whole label is the hit area.
- A group of related choices (frequency, seniority) is a short list of checkboxes or a segmented control, not a free-text field. A single choice among a few is a segmented control or radio group; among many, a searchable menu.
- A menu or select list has items of about 32 px, 13 px labels, a search field at the top when it is long, and a trailing grey value where useful. The item under the pointer or keyboard uses the hover fill.
- Typing in a field never triggers a layout jump elsewhere on the page.

## Focus, keyboard and accessibility

- **One focus look,** neutral, never the accent colour: a 2 px grey ring with a 2 px gap on buttons, links and switches; fields instead step their border one shade darker with no halo. The ring has at least 3:1 contrast against what it sits on. Why: a near-black ring was the darkest, ugliest thing on screen (observed), and an accent ring would turn "focus" into "special".
- Controls that an ancestor could clip (tags, inline links, inline fields) draw their ring inside their own box, padded so the ring clears the letters. Why: a clipped ring is invisible.
- Everything a pointer can do, the keyboard can do, in a visible and logical order that matches the reading order. Tab never lands on something hidden or off screen.
- Opening a panel moves focus into it; closing returns focus to the element that opened it. Esc closes the topmost floating thing only, and a dialog starts with focus on its first useful control so one Esc dismisses it. Why: the keyboard should never get lost behind an overlay.
- The page title, the main landmark and the heading order are real structure (one level-one heading, then levels in order), not styling. Every icon-only control has an accessible name; on desktop it also has a tooltip with a short delay that appears at once when moving between neighbours.
- Colour is never the only carrier of meaning (state, selection, error). Text contrast is at least 4.5:1 in both modes, including secondary and tertiary text on their real backgrounds.
- A selected row, tab or filter is announced as selected, not only coloured. Counts and freshness are text, so they are read.
- Respect reduced-motion preferences everywhere: no movement, instant state change.
- Keyboard hints (key caps) are shown only where a shortcut exists and only on desktop; they use the platform's own symbols. A shortcut acts only when no field, menu or dialog holds the keyboard and never with a modifier held.
- Text can be resized to 200 percent without loss; line length stays near the measure. Why: it is the same rule as the reading measure.
- Links read as links: primary text with an underline, a clear current-page state for navigation, and an outward arrow for links that leave the site.

## Icons and motion

**Icons**
- One family of thin-stroke line icons with rounded caps, slightly heavier strokes at small sizes. No filled icons except status glyphs, avatars and logos. Why: mixed families look assembled rather than designed.
- Sizes: 16 px in headers, menus and rows; 14 px inside buttons and chips; 12 px for chevrons and inline meta; 20 px beside a dialog title; never below 12 px.
- An icon takes the colour of its adjacent text and is never lighter than its label; chevrons, carets and sort arrows are the one exception (placeholder grey). Icons align to the text's optical centre, not to the box.
- Colour in an icon is for status or for something with its own identity (a company logo), nowhere else. Why: coloured icons that mean nothing teach people to ignore colour.
- Icon buttons are ghost (no fill until hover), with the hit area enlarged on touch. Outlined icon buttons are for view controls in a toolbar.

**Motion**
- Calm: no continuous animation, no gradients on controls, no shimmer loop.
- Hover and selection change instantly or within 100 ms. Menus, popovers and tooltips fade with a 2 to 4 px slide from their anchor in 120 to 150 ms. A panel or dialog fades in 150 to 200 ms and closes faster than it opens.
- What truly arrives (a new row, a toast) rises about 6 px and fades in 180 ms; what is answered fades and the rows close up in about 160 ms. Why: motion should say what just happened, once.
- Animate only transform and opacity. Why: the cheap properties keep a long list smooth at 4x CPU throttle on a mid-range phone.
- Opening a row into its panel is a short fade with a small slide from where it came from; it is instant under reduced motion.
- Scrolling is the browser's own; hundreds of rows do not redraw on a press, and state that belongs to one row is set on that row.
- Motion plays once. If any decorative motion is ever added, it plays at most a few times and then stops, takes no frames at rest, and has a still version.

## Pre-merge checklist for UI rows

Run it on every changed screen, in light and dark, at about 1280 px, 900 px and a 390 px phone width.

1. [ ] The page uses the three surface levels and nothing else; no new background, gradient or coloured edge.
2. [ ] The header follows the fixed order; actions are at most two; the breadcrumb is a real trail and has matching BreadcrumbList data.
3. [ ] There is one page title, one level-one heading, and the title and the tab title agree.
4. [ ] Title, filters and first content column share one left gutter; text sits on a reading measure.
5. [ ] At most one primary action; it is ink, not the accent; no second primary anywhere.
6. [ ] The accent is used only for a fresh-value moment, never for a control, focus ring or selection.
7. [ ] All text sizes, spacing and radii come from the scales; no raw values. Titles are medium weight, never bold.
8. [ ] Meta sits in fixed columns, numbers use tabular figures, titles wrap and are never cut, and columns drop in the stated order down to the phone.
9. [ ] Every control has rest, hover, focus, selected and disabled states, and the touch version has no hover-only feature.
10. [ ] Tap targets are at least 44 px on touch; field and button beside it share height and shape.
11. [ ] The surface chosen is the lightest on the ladder; any dialog names its one of three jobs.
12. [ ] Empty, loading and error states exist and are written in plain, calm second person with a real way out; no state promises something the system does not keep.
13. [ ] The page works with the keyboard alone: a visible neutral focus ring, correct focus on open and close, Esc closes the top layer.
14. [ ] Every icon-only control has an accessible name; icons sit in the allowed sizes and match their label's colour.
15. [ ] Text contrast is at least 4.5:1 in both modes; the greyscale test still shows the right first item.
16. [ ] Reduced motion gives instant changes; nothing loops; only transform and opacity animate.
17. [ ] Copy is sentence case with verb-first buttons, no jargon, no exclamation marks, short placeholders ending in an ellipsis.
18. [ ] At phone width nothing overflows, the header does not wrap, and the peek is a full page.
19. [ ] Every filter, sort and open panel is in the URL, so the browser's back and share both work.
20. [ ] A reviewer has a side-by-side of the screen and its reference with no open "must" finding.

## Not taken

- Accept, dismiss and undo proposal flows, and the dismiss-and-restore model for entities: Job Board proposes nothing on a person's behalf.
- Hover-to-peek sidebar, pinned or collapsed sidebars and window-corner rules: a website has a normal top nav, not an app shell.
- The chat panel, composer, model or scope pickers, and any "ask" button: no assistant surface exists.
- Board columns, drag handles and reorderable lists: nothing here is moved by hand.
- Date-anchored timeline lists: postings sort by freshness, not by a personal calendar.
- Keyboard triage keys (accept, dismiss, undo) and a command palette: only the already passed list navigation keys apply.
- A settings dialog with its own navigation and the details card: Job Board has one small alerts page instead.
- Full-screen first-run steps, step dots and onboarding setup cards: the visitor gets value on the first visit with no setup.
- Illustrated empty-state scenes and value-moment animation with play budgets: one icon or none, and no ambient motion.
- Kind colours, project colours and per-entity identity accents: only the one accent for freshness.
- 28 px density as a universal control size: it applies on desktop only; touch gets 44 px targets.
- Hover-revealed row actions as the only access: on touch they are always visible.
- Permission cards, read-only banners and anything about a user's own private data.
