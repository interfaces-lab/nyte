---
name: nds
description: >
  NDS, Nyte's design system (`@nyte-ai/ui`): React components on Base UI and StyleX, tokens for
  color, spacing, typography, radius, and motion, and layout conventions. Use when building,
  styling, or reviewing UI that imports `@nyte-ai/ui`, choosing components or tokens, or authoring
  NDS screens in React Native.
---

# NDS

NDS is Nyte's design system. Components delegate focus management, keyboard navigation, and ARIA behavior to Base UI and read all visual styling from StyleX tokens. This file covers setup and layout rules; `components/` documents each component API and `foundations/` documents tokens.

## Install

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

Component styles depend on your build pipeline:

- **Compiled CSS (no StyleX compiler).** Import `@nyte-ai/ui/ui.css` alongside the base styles.
- **StyleX source build.** Enable the `nyte-source` resolve condition and register the plugins from `@nyte-ai/ui/stylex` (such as `stylex.vite()`). Omit `ui.css` and import tokens from `@nyte-ai/ui/styles/vars.stylex`, `@nyte-ai/ui/styles/schema.stylex`, `@nyte-ai/ui/styles/text.stylex`, and `@nyte-ai/ui/styles/hairline.stylex` in `create()` calls.
- **React Native.** Components marked "React Native too" below ship native implementations resolved through the `react-native` export condition using `react-strict-dom`. Read native tokens from `@nyte-ai/ui/native-tokens`.

## Priority order

When design constraints conflict, preserve them in this order:

1. Data integrity. Never hide, round, alter, or fabricate values, statuses, or counts to fit a layout.
2. Accessibility. Maintain focus order, accessible names, text contrast against actual backgrounds, keyboard navigation, reduced motion, and forced colors.
3. Component contracts. Compose NDS components and their `xstyle` contracts rather than rebuilding primitives.
4. Scannability. The primary task or conclusion must be clear at a glance.
5. Context fit. Match density, chrome, and type scale to the surface.
6. Restraint. Use fills, borders, and color only when they convey structure or meaning.
7. Polish. Motion, optical alignment, and finish.

## Layout decisions

Establish four inputs before building a view:

- Audience and immediate action or question.
- The single visual lead per view (or per section in long views).
- Whether the default layout pattern fits the data (for example, equal metric cards work only when metrics are genuinely equal peers).
- Which items are peers (identical size, weight, alignment) versus the deciding item (promoted through position, width, or scale rather than a colored container).

Match presentation to data structure: quantities and rankings as bars on a shared scale, trends as horizontal progression, part-to-whole as `Meter.Root`, exact lookup as `Table`, and a single takeaway as text. Use a chart only when the visual comparison reads faster than numbers.

## Visual hierarchy

Apply hierarchy mechanisms in order, stopping at the lightest layer that works:

1. Position and spacing. Put the lead first and give it room.
2. Typography. Step up `text.*` or use `type.weightMedium`. Keep body text at `text.base` or `text.prose`; reserve `text.sm` and `text.xs` for metadata (timestamps, counts), never compressed prose.
3. Content color steps. `contentSecondary` for labels, `contentTertiary` for secondary metadata. Never simulate steps with opacity.
4. Hairlines (`hairline.*`) when whitespace alone cannot separate adjacent regions.
5. Subtle fills (`fillTertiary`, `bgMutedTranslucent`) for cohesive interactive or logical groups.
6. Raised materials (`surfaceMaterial`, `popupMaterial`) for floating layers and selected surfaces only.

- Peer values share identical size, weight, line height, and `fontVariantNumeric: "tabular-nums"`. Never shrink one peer to fit longer text.
- `text.*` presets omit weight: pair with regular weight for body text, `type.weightMedium` for labels, row titles, and size-led titles, and `type.weightSemibold` for body-size section headings and primary lead metrics.
- Constrain prose width to ~`65ch`. Avoid full-width text blocks; fix awkward wrapping with copy or measure (`textWrap: "pretty"` or `"balance"` for headings), not ad-hoc font sizes.
- Blur check: the visual lead should remain unambiguous when text is blurred. If every block has equal visual weight, fix the layout rather than adding color.

## Spacing

Distance encodes grouping: related elements sit closer than unrelated ones.

| Relationship | Token | Examples |
| --- | --- | --- |
| Within a unit (icon + label, label + value) | `space.s0_5` to `space.s1_5` | Key and label, row icon |
| Sibling items in a list or group | `space.s2` | Rows, chips, steps |
| Between groups | `space.s4` to `space.s6` | Adjacent cards |
| Between sections | `space.s6` to `space.s8` | Page sections |

- **Distinct scale steps.** Most views need four spacing tiers, each at least 1.5x the tier below it.
- **Heading proximity.** Space above a heading should be at least 2x the space below it.
- **Caption binding.** Captions, units, hints, and sources sit closer to their target than to neighboring elements.
- **Uniform breaks.** Matching structural boundaries use identical spacing.
- **Single gap owner.** Parent `gap` controls child spacing (`Stack`, `Grid`); children do not add compensatory margins.
- **Container padding.** Filled or bordered containers pad at least as much as the internal gap between items.
- **Baseline alignment.** Side-by-side columns start on the same top line.

## Surfaces, color, and icons

- Treat the window as one continuous canvas. Use `Card` only for a discrete unit acted on or read as a whole. Never nest cards; separate internal groups with space or `Divider`.
- Do not add borders to patch weak layout hierarchy.
- Use `<Table variant="plain">` when a table is the primary body of a section or sits inside a card so frames do not double up.
- Default to neutral tokens. Reserve color for meaning: `contentAccent` and `strokeAccent` for active/primary states, `intent.*` for semantic status, and `surfaceTheme` hues for data series and category identity. Always pair status colors with text or an icon. Do not color positive numbers green by default.
- Diagnose visual clutter before editing: busy layouts have too much content (cut, merge, or reorder); loud layouts have too much contrast/chrome (reduce competing colors, weights, borders, and fills).
- Use `Icon` tinted with its label's content step where recognition helps (toolbars, rows, file types). Avoid heading decoration icons, tinted icon tiles, and mixed icon sets.
- Restrict gradients to fade masks. No decorative washes, glows, gradient text, or background textures.

## Data and charts

- Place unit, time range, and scope directly beside each metric at a readable size.
- Prefer `BarChart`, `Sparkline`, `Meter.Root`, and `Table` over custom charts. Custom charts must share a single scale across peer bars, use a zero baseline for lengths, and align bars on identical tracks regardless of label length.
- Use `<Tabs.Root variant="segmented">` for period/range selectors. A page-level selector governs every section beneath it; place unaffected sections below with their own selector.
- Label series directly where space permits (`BarChart` labels two or more series above their first bar). Tooltips add detail only; never hide required values solely in tooltips.
- De-emphasize reference/comparison series by omitting `tint` on `BarChart` so primary data leads.
- Render file paths in table cells with `TablePath` so narrow columns wrap on slashes.
- Display each metric once at full weight instead of repeating it across cards, charts, and summaries.
- Render missing values as a dash, not `0` (unless zero is the measured value). Empty views use `EmptyState` stating what is absent and offering the primary action to populate it.
- Never draw stand-in shapes for content that is loading. Keep or read the content ahead so it is there when the view opens, leave the area empty for a short read, and show `Loader` only once a read has taken a second. Reserve the size of an image whose dimensions are known.

## Copy

- Use Title Case for interactive labels and destinations: buttons, menu items, tabs, and noun-phrase section/page titles.
- Use sentence case for phrases: switch labels ("Show notifications"), descriptions, dialog prompts, empty states, toasts, and data view headings/labels.
- Name actions with verb + object ("Remove Device", not "OK").
- No marketing hype ("seamless", "powerful"), no exclamation marks, no em dashes, no rhetorical questions.
- Cut captions that repeat labels, defensive hints for worries the user does not have, and UI narration ("Below you'll find...").

## Hover popups

A popup people can move into, such as a hover card, a submenu or a popover that opens on hover, must stay open while the pointer is on it or on its way to it.

- **Use the Base UI trigger.** `PreviewCardTrigger`, `TooltipTrigger`, `MenuSubTrigger` and `Popover.Trigger openOnHover` keep the popup open while the pointer crosses the safe triangle between trigger and popup. Do not rebuild this with timers when the trigger is a React element.
- **Give popups with actions a close delay.** The triangle gives way when the pointer slows down or strays, and `Popover.Trigger` then closes at once. Set `closeDelay` to 300 when an `openOnHover` popover holds links or buttons.
- **When there is no React trigger**, such as a word in the code editor, control `open` yourself: start a close timer of about 300ms when the pointer leaves the word or the popup, and cancel it on the popup's `onPointerOver`. React calls `onPointerEnter` before the word's native `pointerleave`, too early to cancel anything. Place the popup within 4px of the word, because nothing else covers the gap.
- **Test with real pointer input.** Move from the trigger onto the popup in one step, wait longer than the close delay, and check that it is still open. Synthetic events don't reproduce the browser's order.

## Motion

Default to static UI. Animate only to communicate state transitions, preserve spatial continuity, or confirm an action. Use `motion.*` durations/easings and `@starting-style` for entries, always with a `prefers-reduced-motion` fallback. Avoid decorative loops, pulsing dots without live state, scroll reveals, and hover-shifted imagery.

## StyleX conventions

- Read every visual value from tokens; avoid literal colors, sizes, or weights.
- Later arguments override earlier ones: pass `text.*` before local overrides (`props(text.sm, styles.label)`) and pass `hairline.*` alongside local styles (`props(styles.bar, hairline.blockEnd)`).
- Customize component layout via `xstyle` within its `Restyle` contract (margins, widths). Never target internal parts with CSS selectors.
- Use `hairline.*` for zero-layout dividers with built-in forced-colors edges. Use `*After` variants (`hairline.ringAfter`) on positioned containers when children paint over the border.
- Apply one edge technique per box: do not mix hairlines with custom `boxShadow`, or `hairline.ring` with `outline`.
- Pass raised box shadows through `--nyte-hairline-elevation` so the hairline and shadow compose in a single `boxShadow`.
- Numeric `defineConsts` values compile to strings: wrap in `Number()` for JS arithmetic or use CSS `calc()`.
- Wrap hover rules in `@media (hover: hover)` to prevent sticky hover states on touch devices.

## Anti-patterns

Remove or restructure these instead of shrinking or muting them:

- Tracking-expanded eyebrow labels above headings.
- Repeated heading + equal-box grids section after section.
- Equal metric card grids when a single structured comparison answers the question.
- Nested cards, or cards wrapping every chart, table, or setting.
- Borders or fills added to compensate for weak typography/spacing hierarchy.
- Decorative badges or pills for ordinary metadata (pills are controls or statuses only).
- Tinted icon tiles, oversized icons, or icons on every heading.
- Decorative gradients, glows, blobs, or grid backgrounds.
- Arbitrary color (green for high numbers, per-card hues without categorical meaning).
- Shrinking body copy to `xs`/`sm` to cram content, mismatched peer sizes, or misaligned baselines.
- Separate legends where direct labels fit, or charts duplicating an adjacent table at equal weight.
- Fabricated placeholder data in mocks (use real data or an explicit empty state).
- Centered marketing copy inside application chrome.

Avoid overcorrecting into flat gray uniformity. Restraint comes from crisp type hierarchy, deliberate spacing, exact alignment, and a clear visual lead.

## Pre-handoff checklist

Inspect the rendered UI in priority order and resolve the highest-impact issues first:

1. **Hierarchy.** Is the lead obvious immediately and under a blur test?
2. **Surface fit.** Do density, chrome, and type sizes match the surface?
3. **Spacing.** Does every gap reflect a clear grouping? Is every heading closer to its content than to the preceding block?
4. **Typography.** Do peers match exactly? Are numbers tabular with adjacent units? Is prose within measure?
5. **Data.** Do peer bars share one scale? Is each metric shown once? Are empty, loading, and error states real?
6. **Restraint.** Remove any fill, border, pill, icon, color, caption, or section that carries no information.
7. **Appearance modes.** Verify light/dark, reduced transparency, increased contrast, and forced colors preserve hierarchy.
8. **Reflow.** On narrow viewports, confirm content reflows before shrinking, tables/code scroll internally, and nothing clips.
9. **Accessibility.** Verify reading-order tab sequence, visible focus rings, accessible control names, and non-color status indicators.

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
