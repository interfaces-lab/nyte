---
name: nds
description: >
  NDS, Nyte's design system, published as `@nyte-ai/ui`: React components built on Base UI and
  StyleX, the tokens for colour, space, type, radius and motion, and the rules for laying out a
  screen with them. Use it when you build, style or review an interface that imports
  `@nyte-ai/ui`, when you pick a component or a token, or when you draw an NDS screen in React
  Native.
---

# NDS

NDS is Nyte's design system. Its components handle focus, keyboard and screen reader behaviour through Base UI, and take their look from StyleX tokens, so a screen built from them looks and behaves like Nyte without styles of its own. This file has the setup and the general rules. The `components/` pages describe each entry, and the `foundations/` pages list the tokens.

## Install

```sh
pnpm add @nyte-ai/ui react react-dom
```

Each component has its own entry, named after it: `Button` comes from `@nyte-ai/ui/button`, `Row` from `@nyte-ai/ui/row`. There is no index that exports everything.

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

Load the base styles once, at the root of the app. They set the page font, reset margins and draw hairlines and forced-colours edges.

```css
@import "@nyte-ai/ui/styles/base.css";
@import "@nyte-ai/ui/fonts/inter.css";
```

How the component styles arrive depends on the build:

- **Without StyleX.** The default entries are compiled. Import `@nyte-ai/ui/ui.css` once beside the base styles.
- **With StyleX.** Add the `nyte-source` resolve condition and the plugins from `@nyte-ai/ui/stylex`, such as `stylex.vite()`, so the components compile from source with the app's own styles. Then use the tokens from `@nyte-ai/ui/styles/vars.stylex`, `@nyte-ai/ui/styles/schema.stylex`, `@nyte-ai/ui/styles/text.stylex` and `@nyte-ai/ui/styles/hairline.stylex` in your own `create()` calls.
- **React Native.** The components marked "React Native too" in the index below have native versions, which Metro picks through the `react-native` condition. They draw with React Strict DOM, so the app needs `react-strict-dom`. Take tokens for native code from `@nyte-ai/ui/native-tokens`.

## When rules compete

Protect these in order:

1. The user's data and state. Never hide, round, reword or invent a value, status or count to make a layout fit.
2. Access: focus, accessible names, contrast on the fills behind the text, keyboard paths, reduced motion and forced colours.
3. The NDS component that owns the job and its `xstyle` contract. Compose its parts. Don't rebuild them.
4. The user's job on the screen is clear at a glance.
5. Fit to the place: density, chrome and type size.
6. Restraint: fills, borders and colour only where they carry meaning.
7. Polish: motion, optical nudges, delight.

## Before laying out

Answer these, then build:

- Who is looking, and what do they need to know or do here?
- What one thing should they see first? That is the lead. There is one per view, or one per section in a long view.
- What would the obvious layout for this kind of screen be? Keep it only if the content earns it. A row of equal metric cards is the obvious dashboard, and it's right only when the figures really are equal peers.
- Which values are peers, and which one decides the question? Peers share a size, weight and alignment. The deciding one gets more width, size or position, never a coloured box.

Match the shape of the data to the shape on screen: amounts and ranks as lengths on one shared scale, change over time as horizontal order, a share of a whole as a proportion (`Meter.Root`), exact lookup as a `Table`, and a single conclusion as a sentence. Use a chart only when the relationship reads faster than the numbers.

## Hierarchy: type, then colour steps, then frames

Reach for these in order and stop at the first one that works:

1. Position and space. What leads comes first and gets room.
2. Type. A larger `text.*` step or `type.weightMedium`. Keep body text at `text.base` or `text.prose`. Use `text.sm` and `text.xs` only for details such as times and counts, never to fit more prose in.
3. Content colour steps. `contentSecondary` for labels and `contentTertiary` for details. Never opacity.
4. A hairline (`hairline.*`) when two regions need a boundary and space alone reads as one block.
5. A fill (`fillTertiary`, `bgMutedTranslucent`) when the region is a group the user acts on as one.
6. A raised material (`surfaceMaterial`, `popupMaterial`) only for things that float or are selected.

- Peers share one size, weight, line height and `fontVariantNumeric: "tabular-nums"`. Never resize one because its text is longer.
- The `text.*` steps set no weight, so add one: regular for body text, `type.weightMedium` for labels, row names and a title that already leads by size, and `type.weightSemibold` for a section heading at body size and for one large lead figure.
- Keep prose to a readable measure, about `maxWidth: "65ch"`, never the full width of a wide pane. Fix a stranded word with the copy or the measure, not a one-off size. `textWrap: "pretty"` or `"balance"` helps headings.
- Squint test: with the text blurred, the lead is still obvious. If every block weighs the same, change the layout, not the colours.

## Spacing shows what belongs together

Things that belong together sit closer than things that don't.

| Relationship | Step | Examples |
| --- | --- | --- |
| Inside one unit: icon and label, label and value | `space.s0_5` to `space.s1_5` | a key and its label, a row's icon |
| Between items in a list or group | `space.s2` | rows, chips, steps |
| Between groups | `space.s4` to `space.s6` | a card and the next card |
| Between sections | `space.s6` to `space.s8` | the sections of a page |

- **Few levels, clearly apart.** Most views need four distances, each at least 1.5 times the one below it.
- **A heading belongs to what follows.** The space above a heading is at least twice the space below it.
- **Notes bind.** A caption, unit, hint or source sits closer to what it describes than to anything else.
- **Same relationship, same distance.** Every section break in a view is the same.
- **One owner per gap.** The parent's `gap` spaces its children. Children don't add margins to repair it. Use `Stack` and `Grid` for this.
- **Boxes hold their content.** A filled or bordered box pads at least as much as the gap between its items.
- **Columns share a top.** Side-by-side blocks start on one line.

## Earn every frame, border, colour and icon

- The window is one continuous canvas. A `Card` is earned by a group the user treats as one, not by every section having content. Don't nest cards. Inside a card, divide with space or a `Divider`.
- Don't fix weak hierarchy with a border. Fix the hierarchy.
- A component's own frame counts like a border you drew. Give a table that is the body of its own section, or sits in a card, `<Table variant="plain">`.
- Design in the neutral steps. Colour carries meaning: `contentAccent` and `strokeAccent` for the active or main thing, `intent.*` for status, and the hue scopes of `surfaceTheme` for series and identity in data. Pair every status colour with a word or an icon. A good number isn't green because it's good.
- Busy means too much content: remove, merge or reorder. Loud means too much intensity: drop competing colour, weight, borders and fills. Decide which before you change anything.
- Icons come from `Icon` and take their label's colour step. Use them where a known icon speeds recognition, such as toolbars, rows and file types. Not as heading decoration, not in tinted tiles, and not mixed with other icon sets.
- Gradients are for fade masks only. No decorative washes, glows, gradient text or texture.

## Numbers and charts

- Put the unit, period and scope next to the figure they describe, at a readable size.
- Use `BarChart`, `Sparkline`, `Meter.Root` and `Table` before drawing your own. A chart of your own follows the same rules: one shared scale for peer bars, a zero baseline for lengths and bars on the same tracks whatever their labels.
- A range or period control is `<Tabs.Root variant="segmented">`. A page-level control reaches every section below it. Place a section it doesn't change after the ones it does, and give that section its own period.
- Label series directly when there's room. `BarChart` names two or more series above the first bar each appears in. A tooltip may add detail but never holds the only copy of a value the user needs.
- Draw a comparison quietly. Leave `tint` off a `BarChart` series that gives context, such as the period a range is compared against, so the eye lands on the range.
- Show a file path in a table cell with `TablePath`, so a narrow column wraps it after a slash.
- Show each figure once at full weight. Don't restate the same answer in a second card, chart or summary.
- An empty or missing value is a dash, not `0`, unless zero is the true value. An empty view says what is missing and offers the one action that fills it, with `EmptyState`.
- Loading keeps the final layout's shape with `Skeleton`, so nothing jumps when data lands.

## Words

- Title Case for what the user clicks or goes to: buttons, menu items, tabs, and page and section names that name a thing.
- Sentence case for everything that reads as a phrase: a setting that says what its switch does ("Show notifications"), descriptions, dialog questions, empty states, toasts, and the headings and labels of a data view.
- Name an action with a verb and its object: "Remove Device", not "OK".
- No hype ("seamless", "powerful"), no exclamation marks, no em dashes and no rhetorical questions.
- No caption that repeats its label, no hint for a worry the user doesn't have, and no narration of the interface ("Below you'll find...").

## Motion

Default to still. Animate only to explain a change of state, keep continuity, or confirm an action. Use the `motion.*` durations and curves, and `@starting-style` for entries. Every animation has a `prefers-reduced-motion` branch. No looping decoration, pulsing dots without a live status, scroll reveals or hover-moved images. A loading pulse such as `Skeleton` is a state, not decoration.

## Styling with StyleX

- Read every visual value from a token. Don't write colours, sizes or weights as literals.
- Later styles win, so pass a `text.*` step first and the element's own style after it: `props(text.sm, styles.label)`. Pass `hairline.*` beside the element's style: `props(styles.bar, hairline.blockEnd)`.
- Restyle a component through its `xstyle` prop, which takes only the properties its `Restyle` contract allows, such as margins and widths. Don't target its parts with selectors.
- Draw a dividing edge with `hairline.*`. It takes no layout space and draws its own forced-colours edge. Use an `*After` style, such as `hairline.ringAfter`, when a child paints over the box, and give that box a position.
- Use one edge style per box. Don't combine a hairline with your own `boxShadow`, or `hairline.ring` with an `outline`.
- Put a raised box's shadow in `--nyte-hairline-elevation`, so the hairline and the shadow share one `boxShadow`.
- Numeric `defineConsts` values compile to strings. Wrap one in `Number()` for maths in JavaScript, or use CSS `calc()`.
- Guard hover styles with `@media (hover: hover)`, so they don't stick on touch screens.

## Refuse these

When you find one, rewrite the element so it isn't needed. Don't shrink, mute or restyle it.

- Letter-spaced labels above headings.
- A heading over a row of equal boxes, repeated section after section.
- A grid of metric cards when one composed comparison answers the question.
- Cards in cards, or a card around every chart, table or setting.
- A border or a fill used to repair hierarchy.
- Badges and pills for ordinary details. A pill is a control or a status, never decoration.
- Icons in tinted tiles, oversized icons, or an icon on every heading.
- Decorative gradients, glows, blobs or grid backgrounds.
- Colour that means nothing: green for big numbers, a hue per card.
- Tiny tertiary prose to fit more in, mixed sizes among peers, misaligned baselines.
- Legends where direct labels fit, and charts that repeat a table at equal weight.
- Invented data, states or labels to fill a mock. Use real data or say it's missing.
- Centred marketing copy inside an app.

Don't overcorrect into a sterile layout either. Restraint is exact type, clear grouping, strong alignment and one lead per view, not grey boxes and empty margins.

## Review before handoff

Look at the result, then check in this order and fix the biggest problem first:

1. **First look.** Is the lead obvious at a glance, and with the text blurred?
2. **Fit.** Do density, chrome and type size suit the place?
3. **Spacing.** Can you name the relationship behind every gap? Is every heading closer to its content than to the block above?
4. **Type.** Do peers match exactly? Are numbers tabular and units beside them? Is prose within its measure?
5. **Data.** Do bars share a scale? Is each figure shown once at full weight? Are the empty, loading and error states real?
6. **Restraint.** Can any fill, border, pill, icon, colour, caption or section go without losing meaning? Remove it.
7. **Appearance.** Light and dark, reduced transparency, increased contrast and forced colours all keep the same hierarchy.
8. **Reflow.** In a narrow window, content reflows before it shrinks, tables and code scroll in their own box, and nothing is cut off.
9. **Access.** Keyboard order follows reading order, focus is visible, every control has a name, and no status is colour alone.

## Foundations

- [Colour](foundations/colour.md): Colour stairs, surfaces, hue scopes, and intents.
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
- [Skeleton](components/skeleton.md), `@nyte-ai/ui/skeleton`: Pulsing shapes that hold the place of content while it loads, laid out like the content they stand for, so nothing jumps when it arrives. React Native too.
- [Slider](components/slider.md), `@nyte-ai/ui/slider`: Picks a value from a range by dragging a thumb along a track.
- [Spinner](components/spinner.md), `@nyte-ai/ui/spinner`: A small moon that cycles through its phases while an AI agent works. React Native too.
- [Stack](components/stack.md), `@nyte-ai/ui/stack`: Lays out its children in a column or a row with the same space between each pair, such as the fields of a form or a line of buttons. React Native too.
- [Switch](components/switch.md), `@nyte-ai/ui/switch`: Turns a setting on or off, and the change applies at once.
- [Table](components/table.md), `@nyte-ai/ui/table`: Shows rows of data in columns.
- [Tabs](components/tabs.md), `@nyte-ai/ui/tabs`: Switches between views that share one place on screen.
- [Text](components/text.md), `@nyte-ai/ui/text`: Text in one of the type scale's sizes and a tone, such as a caption under a title, a timestamp or a status line. React Native too.
- [Toast](components/toast.md), `@nyte-ai/ui/toast`: A short notice that appears in a stack and goes away on its own.
- [Toggle](components/toggle.md), `@nyte-ai/ui/toggle`: A button that stays pressed until it's pressed again.
- [Toggle group](components/toggle-group.md), `@nyte-ai/ui/toggle-group`: Joins a few toggles in one frame.
- [Toolbar](components/toolbar.md), `@nyte-ai/ui/toolbar`: A row of buttons and toggles that takes one tab stop, with arrow keys to move between them.
- [Tooltip](components/tooltip.md), `@nyte-ai/ui/tooltip`: A short label that appears beside a control on hover or keyboard focus.
- [Virtual list](components/virtual-list.md), `@nyte-ai/ui/virtual-list`: A scrolling list that draws only the rows in view, for lists that can run to thousands of rows, such as the changed files in a repository.
