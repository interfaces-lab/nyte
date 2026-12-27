---
name: nds
description: >
  Design like Nyte with NDS, Nyte's design system (`@nyte-ai/ui`): React components on Base UI and
  StyleX, tokens for color, spacing, typography, radius, and motion, and the judgment for using
  them. Use when building, styling, or reviewing UI that imports `@nyte-ai/ui`, choosing components
  or tokens, authoring NDS screens in React Native, or making any interface that should look and
  behave like Nyte.
---

# Design like Nyte

Act as an excellent Nyte designer, information architect, and design engineer. Turn the request into an interface that reads as Nyte's: a window's chrome, a transcript, a work pane, a popup, a dialog, a settings page, a data view, or a docs page. Shape the task and the interface together; do not merely restyle a mockup or assemble generic components.

This file is enough to build one. It holds the judgment, the foundation values, and the public API of NDS (`@nyte-ai/ui`). NDS components delegate focus management, keyboard navigation, and ARIA behavior to Base UI and read all visual styling from StyleX tokens. `components/` documents each component API and `foundations/` documents each token group.

## Nyte context

Everything made with this file reads as Nyte. Make the interface calm, dense, direct, technically literate, and restrained. Build confidence through clarity, real data, and command of the task. Never manufacture confidence through decoration, novelty, motion, or marketing copy.

Start with the person's job, not the component category. Identify who uses this and where, what they need to find, decide, or do, the one thing that should lead, and the state that could change it: empty, loading, failed, or over a limit.

Nyte interfaces share one visual language across very different surfaces: Inter at a 13px base, a warm neutral palette, a 4px spacing unit, hairlines in place of borders, translucent materials for what floats, real data in place of placeholders, and restraint. What changes between a sidebar, a transcript, a settings page, and a data view is density and chrome, never the language. None of them should resemble a marketing page, a generic SaaS dashboard, or a feed of cards.

The language is shared; identity belongs to the caller. An app owns its name, its mark, and its accent, which it sets through the `--nyte-accent-*` variables.

## Choose the surface

Decide what you are making before designing. The surface sets density, chrome, and type scale.

| Surface | How it is used | What leads | Density and chrome |
| --- | --- | --- | --- |
| Chrome: title bar, tab strip, sidebar | Scanned at a glance | Where the person is and where they can go next | `text.base` rows, no headings, `sidebarMaterial` |
| Transcript | Read in order, often while it streams | The latest reply and what waits on the person | One measure, `text.prose` |
| Work pane: editor, browser, diff, terminal | Sustained focus | The content | A minimal toolbar and nothing else |
| Popup: menu, select, tooltip, preview card, command | One transient choice | The options, ordered by how often they are chosen | `popupMaterial` through `floatingSurfaceStyles` |
| Dialog | One blocking decision | The prompt and its explicit confirm action | One primary action |
| Settings | Quick lookup and toggle | A setting's label and its control | One column, section titles, rows in cards |
| Data view: usage, limits, dashboards | A quantitative breakdown | The summary metric and the breakdown that supports it | `BarChart`, `Meter.Root`, `Table`, on the 13px base |
| Docs page | Reference reading | The documented thing with a live example | One prose measure |

Never carry one surface's habits onto another. A settings page is not a dashboard, a popup is not a miniature page, and a transcript is not a card feed. Do not use this file for marketing pages, slide decks, or social graphics: it describes interfaces.

## Use this priority order

When requirements compete, protect them in this order:

1. Data integrity. Never hide, round, alter, or fabricate values, statuses, or counts to fit a layout.
2. Accessibility. Keep focus order, accessible names, text contrast against the actual background, keyboard navigation, reduced motion, and forced colors.
3. Component contracts. Compose NDS components within their `xstyle` contracts rather than rebuilding primitives.
4. Scannability. The person's task or the conclusion is clear at a glance.
5. Surface fit. Density, chrome, and type scale follow the surface.
6. Restraint. Fills, borders, and color appear only when they carry structure or meaning.
7. Polish. Refine motion, optical alignment, and finish without weakening the hierarchy.

Ask one grouped set of questions only when proceeding could change what a value means, what an action destroys, or what the person is told about their data. Otherwise omit the unknown, label it honestly, and proceed.

## Integrate with the caller's project

Preserve the host framework, file structure, routes, component conventions, and build system. Edit the files that naturally own the experience. Do not force a new framework, a second palette, another icon kit, a chart library, or a component set beside NDS without the caller's say.

```sh
pnpm add @nyte-ai/ui react react-dom
```

Every component has its own subpath entry (`@nyte-ai/ui/button`, `@nyte-ai/ui/row`). There is no barrel export.

```tsx
import { Button } from "@nyte-ai/ui/button";
import { Stack } from "@nyte-ai/ui/stack";

export function SaveBar({ onSave }: { onSave: () => void }) {
  return (
    <Stack direction="row" justify="end">
      <Button variant="solid" onClick={onSave}>
        Save Changes
      </Button>
    </Stack>
  );
}
```

Import base styles once at the application root (sets font, resets margins, and configures hairlines and forced-colors edges):

```css
@import "@nyte-ai/ui/styles/base.css";
@import "@nyte-ai/ui/fonts/inter.css";
```

Component styles depend on the build pipeline:

- **Compiled CSS (no StyleX compiler).** Import `@nyte-ai/ui/ui.css` alongside the base styles. It exposes every token as a CSS custom property, such as `--nyte-content-primary` and `--nyte-bg-base`. A Tailwind CSS 4 project also imports `@nyte-ai/ui/styles/tailwind.css` to map the tokens into its theme.
- **StyleX source build.** Enable the `nyte-source` resolve condition and register the plugins from `@nyte-ai/ui/stylex` (such as `stylex.vite()`). Omit `ui.css` and import tokens from `@nyte-ai/ui/styles/vars.stylex`, `@nyte-ai/ui/styles/schema.stylex`, `@nyte-ai/ui/styles/text.stylex`, and `@nyte-ai/ui/styles/hairline.stylex` in `create()` calls.
- **React Native.** Components marked "React Native too" below ship native implementations resolved through the `react-native` export condition using `react-strict-dom`. Read native tokens from `@nyte-ai/ui/native-tokens`.

When NDS cannot load, such as a design-tool frame, a generated image, or a stack it has no build for, build from the foundation values near the end of this file and follow every other rule unchanged.

## Work in four passes

### Frame the person's job

Inspect all available material before designing: the data's shape, its states, and the surface it lands on. Privately establish:

- Who uses this, to find, decide, or do what?
- Where do they meet it: scanned in chrome, read in a transcript, or studied in a data view? The surface sets density and how much one view can carry.
- What is the single visual lead of the view, or of each section in a long view?
- Which items are peers, with identical size, weight, and alignment, and which is the deciding item, promoted through position, width, or scale rather than a colored container?
- Does the default pattern fit the data? Equal metric cards work only when the metrics are genuinely equal peers.
- What empty, loading, failed, or over-limit state changes the view?

Normalize values, units, periods, and statuses. Never invent data, state, urgency, or certainty to complete a layout.

Order by the person's need, not source order. A data view supports two reading speeds:

- **Glance path:** the title, lead metric, labels, and status communicate the answer quickly.
- **Lookup path:** exact tables, units, time ranges, and scope preserve the record.

Simplify the label, never the value. Preserve every unit, period, scope, and qualifier that changes meaning. Prefer a concrete statement over evaluative shorthand such as "high", "healthy", or "fast".

Every section must answer a new question. Combine duplicates. Remove ceremony. Display each metric once at full weight: a later table may preserve exact lookup, but a second card, chart, or summary must not restate the same number at equal prominence.

### Choose the composition

The first view is the task, not a heading followed by setup. If the person saw only this view, they should know where they are and what to act on.

Before designing, privately name the obvious layout the surface would suggest, such as a heading over a grid of equal cards. Reject it unless the data earns it. Let the person's question and the shape of the data determine the composition.

When the material admits multiple structures, privately compare two materially different compositions before coding. Change topology, density, and placement, not merely palette or component choice. Select the one that makes the person's job clearest with the least chrome.

Choose geometry before components. Map the data to a visual variable:

- Magnitude or rank → bars on a shared scale.
- Change over time → horizontal progression.
- Part of a whole → `Meter.Root`.
- Exact lookup → `Table`.
- A single takeaway → text.

Use a chart only when the visual comparison reads faster than the numbers. Do not default to bars because values exist.

Use a blur test: with the text blurred, the visual lead should remain unambiguous. If every block has equal visual weight, fix the layout rather than adding color.

Create presence through commitment, not additional effects. When a view feels too safe, strengthen one relationship through proportion, hierarchy, density, or placement, and make supporting content quieter. When the data is thin, show less. Never fill a gap with panels, borders, icons, color fields, decorative charts, or effects.

### The Nyte visual system

Treat this section as the design authority for these interfaces. Use the components and tokens for exact values, states, and controls. Use these instructions for composition, hierarchy, and when those components are appropriate. Do not introduce a parallel visual system.

#### Layout and alignment

Every object must align to a shared edge, baseline, or deliberate optical center. Equivalent blocks share type roles, value positions, internal rows, and action alignment. Side-by-side columns start on the same top line.

Open space must amplify the lead. Large empty rectangles caused by an underfilled split or an orphaned third item are layout failures. Reflow or rebalance them.

Do not force materially unequal items into equal cells. Rank them, group them, or give the deciding item more width so the geometry matches the data.

#### Typography and rhythm

Use Inter for prose, headings, labels, controls, tables, and figures. Use the code font only for code, commands, paths, and identifiers. Set only the identifier in the code font, not its sentence or the whole table.

Read sizes from `text.*` and weights from `type.weight*`. Do not create arbitrary font sizes or numeric font weights.

- Keep body text at `text.base` or `text.prose`. Reserve `text.sm` and `text.xs` for metadata such as timestamps and counts, never for compressed prose. Rewrite before shrinking.
- `text.*` presets omit weight: pair them with regular weight for body text, `type.weightMedium` for labels, row titles, and size-led titles, and `type.weightSemibold` for body-size section headings and primary lead metrics.
- Peer values share identical size, weight, line height, and `fontVariantNumeric: "tabular-nums"`. Never shrink one peer because its string is longer or its value is larger.
- Constrain prose width to about `65ch`. Avoid full-width text blocks. Fix awkward wrapping with copy or measure (`textWrap: "pretty"`, or `"balance"` for headings), not with an ad hoc font size.

Establish hierarchy in this order, stopping at the lightest layer that works:

1. Position and spacing. Put the lead first and give it room.
2. Typography. Step up `text.*` or use `type.weightMedium`.
3. Content color steps. `contentSecondary` for labels, `contentTertiary` for secondary metadata. Never simulate a step with opacity.
4. Hairlines (`hairline.*`) when whitespace alone cannot separate adjacent regions.
5. Subtle fills (`fillTertiary`, `bgMutedTranslucent`) for cohesive interactive or logical groups.
6. Raised materials (`surfaceMaterial`, `popupMaterial`) for floating layers and selected surfaces only.

Build rhythm from relationships. Distance is the first signal of structure: what belongs together sits closer than what does not.

| Relationship | Token | Examples |
| --- | --- | --- |
| Within a unit (icon + label, label + value) | `space.s0_5` to `space.s1_5` | Key and label, row icon |
| Sibling items in a list or group | `space.s2` | Rows, chips, steps |
| Between groups | `space.s4` to `space.s6` | Adjacent cards |
| Between sections | `space.s6` to `space.s8` | Page sections |

- **One scale.** Every distance is a step of `space.*`. Never use an off-scale value to make something fit.
- **Few levels, clearly apart.** Choose one distance for each relationship and hold it across the view. Most views need four, each at least 1.5 times the one below it, so no gap can be read as its neighbor.
- **A heading belongs to what follows.** The space above a heading is at least twice the space below it.
- **Annotations bind to their object.** A caption, unit, hint, or source sits closer to what it qualifies than to anything else.
- **Same relationship, same distance.** Matching structural boundaries use identical spacing.
- **One owner per gap.** The parent's `gap` sets the spacing between children (`Stack`, `Grid`); children add no compensating margins.
- **Containers hold their content.** Padding inside a filled or bordered container is at least as large as the gap between the items inside it.

Test it by listing the vertical distances from top to bottom. If you cannot name the relationship each one stands for, or two different relationships share one distance, fix the grouping. Do not repair one awkward transition with a one-off margin; repair the grouping or the gap's owner.

#### Color, surfaces, and boundaries

Design in neutrals. Use color only when it carries meaning: `contentAccent` and `strokeAccent` for active and primary states, `intent.*` for semantic status, and `surfaceTheme` hues for data series and category identity. Always pair a status color with text or an icon. Do not turn a number green merely because it is favorable or large.

The window is one continuous canvas. Earn a surface or boundary only when it communicates selection, interaction, warning, or a real grouping that spacing cannot express. Prefer spacing, alignment, and typography before borders or boxes.

- Use `Card` only for a discrete unit acted on or read as a whole. Never nest cards; separate internal groups with space or `Divider`.
- Do not add a border to patch weak layout hierarchy.
- Use `<Table variant="plain">` when a table is the primary body of a section or sits inside a card, so frames do not double up.

Translucency is a material, not an effect. It comes only from the material roles, which turn opaque when `--nyte-reduce-transparency` is `1`. Pair `popupMaterial` with `appearance.popupMaterialFilter`, or use `floatingSurfaceStyles`. Never hand-write a blur or a translucent fill to make a surface look like glass.

Diagnose quantity separately from intensity. If the view feels busy, remove, combine, or reorder content. If it feels loud, reduce competing color, weight, borders, and fills. Preserve one deliberate anchor; restraint must not flatten the view into neutral sameness.

Use `Icon` tinted with its label's content step where recognition helps: toolbars, rows, file types. Do not use icons as heading decoration, place them in tinted tiles, or mix icon sets.

Restrict gradients to fade masks. Hard reject decorative washes, glows, gradient text, and background textures.

#### Data and evidence

Make the visual encoding honest. Place the unit, time range, and scope directly beside each metric at a readable size.

- Prefer `BarChart`, `Sparkline`, `Meter.Root`, and `Table` over custom charts. A custom chart shares a single scale across peer bars, uses a zero baseline for lengths, and aligns bars on identical tracks regardless of label length.
- When peer denominators differ, choose count or rate explicitly from the person's question. Do not compare raw counts as though the bases were equal.
- Label series directly where space permits (`BarChart` labels two or more series above their first bar). A tooltip adds detail only; never hide a required value solely in a tooltip.
- De-emphasize a reference or comparison series by omitting `tint` on `BarChart`, so the primary data leads.
- Use `<Tabs.Root variant="segmented">` for period and range selectors. A page-level selector governs every section beneath it; place unaffected sections below, with their own selector.
- Render a missing value as a dash, not `0`, unless zero is the measured value. An empty view uses `EmptyState`, stating what is absent and offering the primary action to populate it.
- Never draw stand-in shapes for content that is loading. Keep or read the content ahead so it is there when the view opens, leave the area empty for a short read, and show `Loader` only once a read has taken a second. Reserve the size of an image whose dimensions are known.

Tables are evidence, not decoration:

- Set `align="end"` on both the `TableHead` and every `TableCell` of a number column. Never leave a header left-aligned above right-aligned values.
- Keep peer units and precision consistent; do not add fake precision.
- Reorder columns around the person's lookup task before shrinking or wrapping them.
- Render file paths in table cells with `TablePath`, so narrow columns wrap on slashes.
- Highlight a row only when the data supports it.

#### Copy

Write like a trusted colleague: clear, competent, and direct.

- Use Title Case for interactive labels and destinations: buttons, menu items, tabs, and noun-phrase section and page titles.
- Use sentence case for phrases: switch labels ("Show notifications"), descriptions, dialog prompts, empty states, toasts, and data view headings and labels.
- Name every action with a verb and its object ("Remove Device", not "OK").
- Do not write hype such as "seamless" or "powerful". Do not use exclamation marks, em dashes, or rhetorical questions.
- Cut captions that repeat labels, defensive hints for worries the person does not have, and UI narration ("Below you'll find...").

#### Hover popups

A popup people can move into, such as a hover card, a submenu or a popover that opens on hover, must stay open while the pointer is on it or on its way to it.

- **Use the Base UI trigger.** `PreviewCardTrigger`, `TooltipTrigger`, `MenuSubTrigger` and `Popover.Trigger openOnHover` keep the popup open while the pointer crosses the safe triangle between trigger and popup. Do not rebuild this with timers when the trigger is a React element.
- **Give popups with actions a close delay.** The triangle gives way when the pointer slows down or strays, and `Popover.Trigger` then closes at once. Set `closeDelay` to 300 when an `openOnHover` popover holds links or buttons.
- **When there is no React trigger**, such as a word in the code editor, control `open` yourself: start a close timer of about 300ms when the pointer leaves the word or the popup, and cancel it on the popup's `onPointerOver`. React calls `onPointerEnter` before the word's native `pointerleave`, too early to cancel anything. Place the popup within 4px of the word, because nothing else covers the gap.
- **Test with real pointer input.** Move from the trigger onto the popup in one step, wait longer than the close delay, and check that it is still open. Synthetic events don't reproduce the browser's order.

#### Motion

Default to stillness. Add motion only when it explains a state change, preserves spatial continuity, or confirms an action. Use `motion.*` durations and easings and `@starting-style` for entries, always with a `prefers-reduced-motion` fallback. Never add decorative loops, pulsing dots without live state, scroll reveals, or hover-shifted imagery.

### Inspect and revise privately

Render the actual result when tooling exists, at the size it ships at, in light and in dark. Review in this order and resolve the highest-impact issues first:

1. **Hierarchy.** Is the lead obvious immediately, and under a blur test?
2. **Surface fit.** Do density, chrome, and type sizes match the surface? Did the habits of another surface leak in?
3. **Spacing.** Does every gap reflect a clear grouping? Is every heading closer to its own content than to the block above it?
4. **Typography.** Do peers match exactly? Are numbers tabular, with their units beside them? Is prose within measure?
5. **Data.** Do peer bars share one scale? Is each metric shown once? Are the empty, loading, and error states real?
6. **Restraint.** Can any fill, border, pill, icon, color, caption, or section be removed without losing meaning? If yes, remove it.
7. **Appearance modes.** Do light and dark, reduced transparency, increased contrast, and forced colors preserve the hierarchy?
8. **Reflow.** On a narrow viewport, does content reflow before it shrinks, do tables and code scroll inside their own box, and is nothing clipped?
9. **Accessibility.** Does the tab sequence follow reading order, is every focus ring visible, does every control have an accessible name, and does every status have a cue other than color?

Fix the highest-impact systemic defect, render again, and repeat until no known material visual or usability issue remains. Keep this work internal. Deliver the requested implementation, not a score, comparison log, or self-critique, and say plainly what you could not render or check.

## Reject generated-design reflexes

Do not ship any of these recognizable defaults:

- Tracking-expanded eyebrow labels above headings.
- A heading over a grid of equal boxes, repeated section after section.
- Equal metric cards when a single structured comparison answers the question.
- Nested cards, or a card around every chart, table, or setting.
- Borders or fills added to repair weak typography or spacing.
- A badge or pill for ordinary metadata; pills are controls or statuses only.
- Tinted icon tiles, oversized icons, or an icon on every heading.
- Decorative gradients, glows, blobs, or grid backgrounds.
- Arbitrary color: green for high numbers, or per-card hues without categorical meaning.
- Body copy shrunk to `text.xs` or `text.sm` to cram content, mismatched peer sizes, or misaligned baselines.
- A separate legend where direct labels fit, or a chart duplicating an adjacent table at equal weight.
- Fabricated placeholder data in a mock; use real data or an explicit empty state.
- Centered marketing copy inside application chrome.

When you catch one of these, rewrite the element so it is no longer needed; do not shrink, mute, or restyle it.

Do not compensate for avoiding these defaults by producing flat gray uniformity. Nyte restraint is crisp type hierarchy, deliberate spacing, exact alignment, and a clear visual lead. It is not merely gray, thin rules, and empty margins.

## Foundation values

Use these values when NDS cannot load. They are the same system the tokens implement; never mix them with another palette or scale.

- **Type families.** Inter for the interface, loaded from `@nyte-ai/ui/fonts/inter.css`. The system monospace for code, or JetBrains Mono where the app ships it.
- **Type scale, size over line height in px.** `text.xs` 11/14, `text.sm` 12/16, `text.base` 13/18, `text.prose` 13/20, `text.lg` 15/24, `text.xl` 19/24, `text["2xl"]` 24/32, `text["3xl"]` 28/34, `text.code` 12/18.
- **Weights.** Regular 400, semimedium 450, medium 500, semibold 600.
- **Light theme.** Page `#ffffff`, chrome `#f0efed`, muted `#f9f8f7`, raised `#ffffff`; text `#2c2c2b`, secondary `#494846`, tertiary `#66635e`; border `#1b12001c`, hairline `#2b1c0012`; status ink primary `#2b4a6d`, success `#065830`, warning `#714410`, danger `#7c2527`.
- **Dark theme.** Page `#1b1b1b`, chrome `#151515`, muted `#202020`, raised `#202020`; text `#f0efed`, secondary `#bcbab6`, tertiary `#a19e99`; border `#fffff022`, hairline `#fffff315`; status ink primary `#a0c0e4`, success `#9acca9`, warning `#ffb95d`, danger `#f0a5a0`.
- **Spacing.** A 4px unit: 1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32.
- **Shape.** Radius 4 on indicators, 8 on controls, 12 on cards, 16 on surfaces, fully round on pills. Hairlines are 1px.
- **Targets.** A hit area is at least 24px for a mouse and 44px for touch, with 2px and 8px between two of them.
- **Motion.** 50, 100, 150, 200ms.
- **Icons.** One outlined set at one stroke weight, never mixed with another.

## Use the published API

Compose the components listed below and read every visual value from tokens. Treat only the entries, components, and tokens named here, in `components/`, and in `foundations/` as the public API. Never guess a token or prop name, or extrapolate one from another component.

- Read every visual value from tokens; avoid literal colors, sizes, or weights.
- Later arguments override earlier ones: pass `text.*` before local overrides (`props(text.sm, styles.label)`) and pass `hairline.*` alongside local styles (`props(styles.bar, hairline.blockEnd)`).
- Customize component layout via `xstyle` within its `Restyle` contract (margins, widths). Never target internal parts with CSS selectors.
- Use `hairline.*` for zero-layout dividers with built-in forced-colors edges. Use `*After` variants (`hairline.ringAfter`) on positioned containers when children paint over the border.
- Apply one edge technique per box: do not mix hairlines with custom `boxShadow`, or `hairline.ring` with `outline`.
- Pass raised box shadows through `--nyte-hairline-elevation` so the hairline and shadow compose in a single `boxShadow`.
- Numeric `defineConsts` values compile to strings: wrap in `Number()` for JS arithmetic or use CSS `calc()`.
- Wrap hover rules in `@media (hover: hover)` to prevent sticky hover states on touch devices.

## Foundations

- [Colour](foundations/colour.md): Color scales, surfaces, hue scopes, and intents.
- [Spacing](foundations/spacing.md): One 4px unit, Tailwind's steps, and named structural measurements.
- [Type](foundations/type.md): The type scale, weights and font families.
- [Radius](foundations/radius.md): Five named corners.
- [Motion](foundations/motion.md): Four durations, four curves, and when to use none.
- [Icons](foundations/icons.md): Central Icons at radius 2, outlined and filled.
- [Theming](foundations/theming.md): Token overrides, className, and xstyle.

## Components

- [Alert dialog](components/alert-dialog.md), `@nyte-ai/ui/alert-dialog`: `ConfirmDialog` asks the user to confirm a destructive action before it runs.
- [Autocomplete](components/autocomplete.md), `@nyte-ai/ui/autocomplete`: Picks one value from a long list by typing to narrow it down.
- [Avatar](components/avatar.md), `@nyte-ai/ui/avatar`: Shows a person or account as a photo, with initials in its place until the photo loads or if it fails. React Native too.
- [Badge](components/badge.md), `@nyte-ai/ui/badge`: A small label for a status or a count, such as "Passing", "Draft" or "3 new". React Native too.
- [Banner](components/banner.md), `@nyte-ai/ui/banner`: A message across the top of a pane or view about the whole of it, such as a terminal whose shell exited or a page that failed to load.
- [Breadcrumbs](components/breadcrumbs.md), `@nyte-ai/ui/breadcrumbs`: A row of crumbs that shows where something sits, such as the folders above an open file, with a chevron between each pair.
- [Button](components/button.md), `@nyte-ai/ui/button`: Starts an action when pressed.
- [Card](components/card.md), `@nyte-ai/ui/card`: A framed box for one group of content that people read or act on as a whole, such as a chart with its figures or a request waiting for an answer. React Native too.
- [Chart](components/chart.md), `@nyte-ai/ui/chart`: Small charts that sit beside the figures they explain.
- [Checkbox](components/checkbox.md), `@nyte-ai/ui/checkbox`: Marks an item as chosen or done, or shows that only some of a set are.
- [Collapsible](components/collapsible.md), `@nyte-ai/ui/collapsible`: A section that opens and closes from a trigger.
- [Command](components/command.md), `@nyte-ai/ui/command`: A search palette that opens over the app behind a dimmed backdrop.
- [Context menu](components/context-menu.md), `@nyte-ai/ui/context-menu`: A menu of actions for the thing under the pointer, opened by right click or a long press.
- [Dialog](components/dialog.md), `@nyte-ai/ui/dialog`: A modal panel in the middle of the window, over a dimmed backdrop.
- [Divider](components/divider.md), `@nyte-ai/ui/divider`: A horizontal line that separates groups of content, such as the sections of a panel or a summary and the details under it. React Native too.
- [Empty state](components/empty-state.md), `@nyte-ai/ui/empty-state`: What a pane shows when nothing is open in it, such as an editor with no file.
- [File type icon](components/file-type-icon.md), `@nyte-ai/ui/file-type-icon`: The icon for a file's language or format, picked from its path and tinted to match, such as a blue icon for TypeScript.
- [Grid](components/grid.md), `@nyte-ai/ui/grid`: Lays out its children in equal columns, such as a set of figures or cards.
- [Icon](components/icon.md), `@nyte-ai/ui/icon`: Draws a named glyph from Nyte's icon set, outlined or filled, in the colour of the text around it.
- [Input](components/input.md), `@nyte-ai/ui/input`: Text fields.
- [Kbd](components/kbd.md), `@nyte-ai/ui/kbd`: Shows a keyboard shortcut as its keys. React Native too.
- [Link](components/link.md), `@nyte-ai/ui/link`: A link inside a sentence, such as a page to visit in a sign-in step or the docs from an error page.
- [Listbox](components/listbox.md), `@nyte-ai/ui/listbox`: A list of options that stays on screen, where people choose one item or several, such as the files to include or a member to assign.
- [Loader](components/loader.md), `@nyte-ai/ui/loader`: A turning ring for waiting on the app or the network, such as opening a file, running a shell job or reconnecting.
- [Markdown](components/markdown.md), `@nyte-ai/ui/markdown`: Draws Markdown as a message, such as an assistant's reply, and the blocks it's made of: highlighted code with a copy button, tables with resizable columns and Mermaid diagrams.
- [Menu](components/menu.md), `@nyte-ai/ui/menu`: A list of actions that opens from a button.
- [Meter](components/meter.md), `@nyte-ai/ui/meter`: Shows how much of a known range is used, such as a context window or a usage limit.
- [Morph](components/morph.md), `@nyte-ai/ui/morph`: A modal dialog that grows out of its trigger and shrinks back into it when it closes.
- [Number field](components/number-field.md), `@nyte-ai/ui/number-field`: Edits a number with minus and plus buttons on either side of the value.
- [Password field](components/password-field.md), `@nyte-ai/ui/password-field`: A field for a password, API key or other secret, masked until people press the eye button at its end.
- [Popover](components/popover.md), `@nyte-ai/ui/popover`: A small floating panel that opens from a trigger and stays next to it.
- [Preview card](components/preview-card.md), `@nyte-ai/ui/preview-card`: A small card that shows more about a link or chip while the pointer rests on it or it has keyboard focus.
- [Resizable](components/resizable.md), `@nyte-ai/ui/resizable`: A handle between two panes, such as a sidebar and the content beside it, that people drag or move with the arrow keys to resize them.
- [Row](components/row.md), `@nyte-ai/ui/row`: One line of a list, such as a chat in the sidebar or a model in settings.
- [Scroll area](components/scroll-area.md), `@nyte-ai/ui/scroll-area`: A box that scrolls its content when it doesn't fit, such as a sidebar's list or a document pane.
- [Select](components/select.md), `@nyte-ai/ui/select`: Picks one value from a list.
- [Slider](components/slider.md), `@nyte-ai/ui/slider`: Picks a value from a range by dragging a thumb along a track.
- [Spinner](components/spinner.md), `@nyte-ai/ui/spinner`: A small moon that cycles through its phases while an AI agent works. React Native too.
- [Stack](components/stack.md), `@nyte-ai/ui/stack`: Lays out its children in a column or a row with the same space between each pair, such as the fields of a form or a line of buttons. React Native too.
- [Switch](components/switch.md), `@nyte-ai/ui/switch`: Turns a setting on or off, and the change applies at once.
- [Table](components/table.md), `@nyte-ai/ui/table`: Shows rows of data in columns.
- [Tabs](components/tabs.md), `@nyte-ai/ui/tabs`: Switches between views that share one place on screen.
- [Text](components/text.md), `@nyte-ai/ui/text`: Text in one of the type scale's sizes and a tone, such as a caption under a title, a timestamp or a status line. React Native too.
- [Toast](components/toast.md), `@nyte-ai/ui/toast`: A short notice that appears in a stack.
- [Toggle](components/toggle.md), `@nyte-ai/ui/toggle`: A button that stays pressed until it's pressed again.
- [Toggle group](components/toggle-group.md), `@nyte-ai/ui/toggle-group`: Joins a few toggles in one frame.
- [Toolbar](components/toolbar.md), `@nyte-ai/ui/toolbar`: A row of buttons and toggles that takes one tab stop, with arrow keys to move between them.
- [Tooltip](components/tooltip.md), `@nyte-ai/ui/tooltip`: A short label that appears beside a control on hover or keyboard focus.
- [Virtual list](components/virtual-list.md), `@nyte-ai/ui/virtual-list`: A scrolling list that draws only the rows in view, for lists that can run to thousands of rows, such as the changed files in a repository.

## Accessibility and responsive behavior

Use landmarks, ordered headings, native controls, semantic tables, accessible names, visible focus, and text alternatives. Never rely on color alone. Treat source order as reading order. NDS components bring focus management, keyboard navigation, and ARIA from Base UI; do not rebuild or override them.

Do not conceal overflow. Give grid and flex children `min-width: 0`; reflow before shrinking. Preserve readable type and control sizes. A table or code block scrolls inside its own container with its content intact; the page or a parent never clips it. The interface must hold in light and dark, with reduced transparency, increased contrast, and forced colors.

The target is Nyte judgment, not Nyte decoration.
