---
name: nyte-design
description: >
  How a Nyte screen should look and read: which surface it sits on, what leads, how spacing shows
  what belongs together, when a fill, border, colour, icon or motion is earned, what to refuse,
  and the review pass before handoff. Load before designing, building or reviewing a screen,
  panel, dialog, settings page, dashboard, chart or empty state in `apps/` or `packages/`. Token
  values and StyleX mechanics are in `nyte-styles`.
paths:
  - "packages/ui/src/**/*.tsx"
  - "packages/lab/src/**/*.tsx"
  - "apps/desktop/src/renderer/**/*.tsx"
  - "apps/web/src/**/*.tsx"
---

# Nyte design

Lint checks values: the space and size scales, colour roles, weights, hover guards, faded and disabled ink, container insets, all-caps, custom blur, restyled `@nyte-ai/ui` parts, clickable non-controls, and copy (Title Case labels, specific confirm labels, captions on disabled controls, em dashes and exclamation marks). Types make an icon-only `Button` or `Toggle` take an `aria-label`. This skill covers what lint can't see: whether the screen is arranged so the user's job is obvious. When a rule here can be checked, it becomes a `nyte-design/*` or `nyte-copy/*` rule and leaves this file.

Pair it with `nyte-styles` for how to write the styles. The aim is judgment, not decoration: one obvious lead per view, quiet everything else, and nothing drawn that the content doesn't need.

## When rules compete

Protect these in order:

1. The user's data and state: never hide, round, reword or invent a value, status or count to make a layout fit.
2. Access: focus, accessible names, contrast on the composited fill stack, keyboard paths, reduced motion, forced colours.
3. The owning `@nyte-ai/ui` component and its `Restyle` contract. Compose parts; don't rebuild them.
4. The user's job on this surface is clear at a glance.
5. Fit to the surface below: density, chrome and type size.
6. Restraint: materials, content stairs and hairlines, nothing extra.
7. Polish: motion, optical nudges, delight.

## Name the surface first

Nyte has one visual language. Surfaces change density and chrome, never the language. Decide which one you're on before you lay anything out. Inside `apps/desktop`, use the surface's named rhythm from `apps/desktop/src/renderer/theme/schema.stylex.ts` before raw `space.*` steps. Everywhere else those names don't exist; pick `space.*` steps by relationship from the spacing table below.

| Surface | How it's used | What leads | Rhythm and frame |
| --- | --- | --- | --- |
| Chrome: titlebar, tab strip, sidebar | Glanced at while working; scanned, never read | The current place and the next click | `sidebar.*`, `tab.*`, `text.base` rows, no headings, `sidebarMaterial` |
| Transcript | Read top to bottom, often while it streams | The latest answer and anything that needs the user | `conversation.measure`, `conversation.rowGap`, `turnGap`, `text.prose` |
| Workbench panes: editor, browser, diff, terminal | Worked in for minutes | The content itself; chrome stays out of the way | `shell.*`, `diffView.*`, minimal bars |
| Popups: menu, select, tooltip, preview card, command | Opened for one choice, then gone | The options, in the order they're used | `menu.*`, `command.*`, `floatingSurfaceStyles`, `popupMaterial` |
| Dialogs | Interrupts for one decision | The question and the specific confirm label | `Dialog` / `AlertDialog` parts, one primary action |
| Settings | Visited to change one thing, then left | The setting's name and its control | `settings.*`: one `settings.contentWidth` column, section title, card of rows |
| Data views: usage, limits, dashboards | Checked to answer "how much, and where did it go" | The answer and the breakdown that proves it | `BarChart`, `Meter`, `Table`; `settings/usage-*` for figures, `Empty` and `Bone`, but `Table` for tabular data, not the `role="table"` divs in `usage-tables.tsx`. Outside Settings, one centred column no wider than `conversation.measure` |
| Docs (`apps/web`) | Read alone to learn or look something up | The thing being documented, with a live `<Preview>` | See `apps/web/AGENTS.md` |
| Lab prototypes | One question, tested in a card | The behaviour under test | See `packages/lab/AGENTS.md` |

Don't carry one surface's habits to another. A settings page is not a dashboard, a popup is not a small page, and the transcript isn't a card feed. A dashboard inside the app is still the app: same materials, same 13px base, no marketing hero.

## Before laying out

Answer these privately, then build:

- Who is looking, and what do they need to know or do here?
- What one thing should they see first? That is the lead. There is one per view, or one per section in a long view.
- What would the obvious layout for this kind of screen be? Keep it only if the content earns it. A row of equal metric cards is the obvious dashboard; it's right only when the figures really are equal peers.
- Which values are peers, and which one decides the question? Peers share a preset, weight and alignment. The deciding one gets more width, size or position, never a coloured box.

Match the shape of the data to the shape on screen: magnitude and rank as length on one shared scale, change over time as horizontal order, share of a whole as proportion (`ShareBar`, `Meter`), exact lookup as a `Table`, a single conclusion as a sentence. Use a chart only when the relationship reads faster than the numbers.

## Hierarchy: type, then stairs, then surface

Reach for these in order and stop at the first one that works:

1. Position and space: what leads comes first and gets room.
2. Type: a larger `text.*` preset or `type.weightMedium`. Keep body at `text.base` or `text.prose`; use `text.sm` and `text.xs` only for metadata, never to fit more prose in.
3. Content stairs: `contentSecondary` for labels, `contentTertiary` for metadata. Never opacity (lint).
4. A hairline (`hairline.*`) when two regions need a boundary and space alone reads as one block.
5. A fill (`fillTertiary`, `bgMutedTranslucent`) when the region is a real group the user acts on as one.
6. A raised material (`surfaceMaterial`, `popupMaterial`) only for things that float or are selected.

- Peers share one preset, weight, line height and `fontVariantNumeric: "tabular-nums"`. Never resize one because its string is longer.
- Weights: the `text.*` presets set no weight, so add one. Regular for body. `type.weightMedium` for labels, row names and a title that already leads by size (`settingsPatterns.pageTitle`). `type.weightSemibold` for a section heading at body size, which can't lead by size (`settingsPatterns.sectionTitle`, prose headings), and for the one large lead figure (`amount` in `settings/usage-spend.tsx`).
- Keep prose inside its surface's measure (`conversation.measure`, `settings.contentWidth`), never the full width of a wide pane. Where a wider column holds tables, its descriptions and summary sentences still stop at `maxWidth: "65ch"`. Fix a stranded word with copy or measure, not a one-off size; `textWrap: "pretty"` or `"balance"` helps headings.
- Squint test: blurred, the lead is still obvious and the reading path is stable. If every block weighs the same, change the layout, not the colours.

## Spacing shows what belongs together

Distance is the first signal of structure. Things that belong together sit closer than things that don't.

| Relationship | Typical step | Examples |
| --- | --- | --- |
| Inside one unit: icon and label, label and value | `space.s0_5` to `s1_5`, `row.gap` | `tipKey`, a row's glyph slot |
| Between items in a list or group | `space.s2`, `sidebar.listGap`, `conversation.rowGap` | rows, chips, tool steps |
| Between groups | `space.s4` to `s6`, `settings.cardGap` | a card and the next card |
| Between sections | `space.s6` to `s8`, `settings.sectionGap`, `conversation.turnGap` | settings sections, transcript turns |

- **Few levels, clearly apart.** Most views need four distances. Each level is at least 1.5 times the one below it, so no gap can be read as its neighbour.
- **A heading belongs to what follows.** The space above a heading is at least twice the space below it.
- **Annotations bind.** A caption, unit, hint or source sits closer to the thing it qualifies than to anything else.
- **Same relationship, same distance.** Every section break in a view is identical, and peers match line for line.
- **One owner per gap.** The parent's `gap` spaces its children; children don't add margins to repair it. A one-off margin to fix one transition means the grouping is wrong.
- **Containers hold their content.** A filled or bordered box pads at least as much as the gap between its items on that axis. `nyte-design/inset-holds-gap` checks this inside one style.
- **Columns share a top.** Side-by-side blocks start on one line and use the same row gap.

Test it by listing the vertical distances from top to bottom. If you can't name the relationship behind each one, or two relationships share one distance, fix the grouping.

## Earn every surface, border, colour and icon

- The window is one continuous canvas. A card is earned by a real group the user treats as one, not by every section having content. Don't nest cards; inside a card, divide with `hairline.tableCell` or space.
- Don't fix weak hierarchy with a border. Fix the hierarchy.
- A component's own frame counts like a border you drew. `Table`'s ring and filled header (`variant="framed"`, the default) suit a table among other content, such as prose in a message. A table that is the body of its own section, or sits inside a card, takes `variant="plain"`, so a page of tables doesn't read as a stack of boxes.
- Design in the neutral stairs. Colour carries meaning: `contentAccent` and `strokeAccent` for the active or primary thing, `intent.*` for status, `surfaceTheme` hues for series and identity in data. Pair every status colour with a word or glyph. A good number is not green because it is good.
- Busy is too much content: remove, merge or reorder. Loud is too much intensity: drop competing colour, weight, borders and fills. Diagnose which before changing anything. Keep one deliberate lead; restraint is not flattening everything to grey.
- Icons come from `Icon` (Central Icons) and take their label's stair. Use them where an established icon speeds recognition: toolbars, rows, file types. Not as heading decoration, not in tinted tiles, not mixed with other sets.
- Gradients are for fade masks and the token layer (`layerHover`). Never decorative washes, glows, gradient text or texture.

## Numbers and charts

- Put the unit, period and scope next to the figure they qualify, at readable size, not in a footnote.
- A page-level control, such as a range, reaches every section below it. Place a section it doesn't change after the ones it does, and give that section its own period in place of the control's ("at HEAD on Dec 13, whatever the range").
- Use `BarChart`, `Meter` and `Table` from `@nyte-ai/ui` before drawing your own, and `ShareBar` inside `apps/desktop`. A custom chart follows the same rules: one shared scale for peer bars, a zero baseline for lengths, bars that line up on the same tracks whatever their labels.
- `ShareBar`, `Bone` and the data view's `Empty` live in `apps/desktop/src/renderer/settings/usage-parts.tsx`. Outside the app, copy the one you need whole rather than designing another. A range or grain control is `Tabs` with `variant="segmented"`.
- Label series directly when there's room; a legend is the fallback. `BarChart` names two or more series above the first bar each appears in. A tooltip may add detail but never holds the only copy of a value the user needs.
- Draw a comparison quietly. Leave `tint` off a `BarChart` series that gives context, such as the period a range is compared against: it draws in a neutral fill, so the eye lands on the range even when the earlier bars are taller.
- Show a file path in a `Table` cell with `TablePath`, so a narrow column wraps it after a slash, not inside a name.
- Show each figure once at full weight. A later table may repeat it for lookup, but don't restate the same answer in a second card, chart or summary.
- An empty or missing value is `"—"`, not `0`, unless zero is the true value. An empty view says what is missing and offers the one action that fills it (`Empty` in `settings/usage-parts.tsx`).
- Loading keeps the final layout's shape (`Bone`, `SpendBone`), so nothing jumps when data lands.

## Words

Lint enforces Title Case on button and menu labels, specific confirm labels, and no em dashes or exclamation marks in JSX copy. Beyond that:

- Title Case, as in macOS, for what the user clicks or goes to: buttons, menu items, tabs and segmented options, page and sidebar names, and settings sections and rows that name a thing ("Paired Devices", "Preferred Hostname").
- Sentence case for everything that reads as a phrase: a settings row that says what its switch does ("Show notifications"), descriptions, dialog questions, empty states, toasts, and every heading and label in a data view, including section titles, column headers and series names ("Where it went", "Cost per chat"). A control keeps Title Case even there: the usage view's tab "Chat Cost" opens the section "Chat cost" (`MODEL_DETAILS` in `settings/usage-tables.tsx`).
- Name actions with a verb and its object: "Remove Device", not "OK". Name the thing, not the feeling.
- No hype ("seamless", "powerful", "blazing") and no rhetorical questions. Copy built outside JSX, such as a toast, follows the same punctuation rules. A window title keeps the macOS `Name — App` separator.
- No caption that repeats its label, no hint for a worry the user doesn't have, no narration of the UI ("Below you'll find..."). The `clean-copy` skill has the full cut list.

## Motion

Default to still. Animate only to explain a state change, keep continuity, or confirm an action. Use `motion.*` durations and curves, `floatingMotion` for popups, and `@starting-style` for entries. Every animation has a `prefers-reduced-motion` branch. No looping decoration, pulsing status dots without a live status, scroll reveals or hover-moved imagery. A loading pulse (`Bone`) is a state, not decoration. For craft, load `animate`.

## Refuse these

Each is a default that generated UI reaches for. When you find one, rewrite the element so it isn't needed; don't shrink, mute or restyle it.

- Letter-spaced eyebrow labels above headings.
- A heading over a row of equal boxes, repeated section after section.
- A grid of metric cards when one composed comparison answers the question.
- Cards nested in cards, or a card around every chart, table or setting.
- A border or a fill used to repair hierarchy.
- Badges and pills for ordinary metadata. A pill is a control or a status, never a decoration.
- Icons in tinted tiles, oversized icons, or icons on every heading.
- Decorative gradients, glows, blobs or grid backgrounds.
- Colour that means nothing: green for big numbers, a hue per card.
- Tiny tertiary prose to fit density; mixed sizes among peers; misaligned baselines.
- A narrow table floating in a wide section, or a wide one crushed into broken words.
- Legends where direct labels fit; charts that restate a table at equal weight.
- Invented data, states or labels to fill a mock. Use real fixtures or say it's missing.
- Centred marketing hero copy inside the app.

Don't overcorrect into a sterile layout either. Nyte restraint is exact type, clear grouping, strong alignment and one lead per view, not grey boxes and empty margins.

## Review before handoff

Look at the result. Never start a dev server; capture the running app or lab window read-only, or ask the user for a capture. Then check, in order, and fix the biggest systemic problem first:

1. **First look.** Is the lead obvious within one look? Squint: does the hierarchy survive with the text blurred?
2. **Surface fit.** Does the density, chrome and type size match the surface table? Did another surface's habits leak in?
3. **Spacing.** Name the relationship behind every gap. Is every heading closer to its content than to the block above? Does each gap have one owner?
4. **Type.** Do peers match exactly? Are numbers tabular and units adjacent? Is prose within its measure?
5. **Data.** Do bars share a scale and tracks? Is each figure shown once at full weight? Are empty, loading and error states real?
6. **Restraint.** Can any fill, border, pill, icon, colour, caption or section go without losing meaning or an affordance? Remove it.
7. **Appearance.** Light and dark, Glass and Classic (Reduce Transparency), Increase Contrast and forced colours, all with equivalent hierarchy.
8. **Reflow.** Narrow the window: content reflows before it shrinks, tables and code scroll inside their own box, and nothing clips.
9. **Access.** Keyboard order follows reading order, focus is visible, every control has a name, and status isn't colour alone.
