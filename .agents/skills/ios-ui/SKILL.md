---
name: ios-ui
description: >
  UI rules for Nyte's iOS app: Apple's Human Interface Guidelines on an iOS 26 baseline, and how
  the app applies them to glass, bars, lists, sheets and terminals. Use before adding or changing
  a screen, control or sheet in `apps/ios`.
paths:
  - "apps/ios/src/**/*.tsx"
  - "apps/ios/modules/**/ios/*.swift"
---

# iOS UI

Apple's Human Interface Guidelines (HIG) decide how a screen looks and behaves. This file adds how Nyte applies them and which of the app's parts to use. Where an Expo skill disagrees with either, the Expo skill gives way.

- Read the HIG page for what you change, such as `materials`, `toolbars` or `sheets`. `https://developer.apple.com/tutorials/data/design/human-interface-guidelines/<page>.json` holds its text without running scripts.
- Read the [NDS guide](../../../packages/ui/skills/nds/SKILL.md) for hierarchy, spacing, data and copy.
- The redesign of each screen is drawn as text in `design/mobile/ios/screens/`. Read the board of the screen you change.

## Baseline

iOS 26 is the minimum, and iOS 27 looks and behaves the same (`apps/ios/AGENTS.md`).

- No check or fallback for an older iOS: no `isLiquidGlassAvailable()`, no `#available(iOS 26, *)`, no blur in place of glass. The Expo skills describe those for apps that still run on iOS 18.
- Reduce Transparency applies on both. `GlassSurface`, `GlassDisc` and `Drawer` turn solid under it through `useReduceTransparency()`; a new glass part does the same.

## System parts first

- Use native libraries for keyboard handling, lists, Markdown and system controls, and native sheets through Expo UI or Expo Router. Keep a sheet's swipe to dismiss, and wait for the dismissal to finish before pushing another screen.
- Screen actions are `Stack.Toolbar` items. The system draws their glass, so never wrap a bar item in glass.
- Text takes a semantic text style and follows Dynamic Type.
- Styled elements use React Strict DOM (`css` and `html`), with spacing, sizes and corner radii from the theme (`space`, `sizes`, `radii`) and touch targets of at least `sizes.target`. No local StyleX wrappers.

## Glass and color

- Restrict glass to controls and navigation that float over content, through four components: `GlassButton` (floating where no bar exists), `GlassSurface` (composer capsule, chat title, completion menu, attachment surface, command palette, and `NoticeCard`), `Drawer`'s panel, and `GlassDisc` (`HomeBar`'s and `TerminalDock`'s buttons). The chat list has no tab bar: `HomeBar` holds Settings, one capsule with Search, Filter and the Active toggle, and New chat, and the composer opens over it.
- Message bubbles, cards and code keep solid fills. Never fade a parent of glass: change `shown` on the `card` variant and fade its content.
- A screen has at most one accent control: `GlassButton prominent`, `GlassDisc prominent` or `Button variant="solid"`. A chosen option takes an `accent` ring and `ChosenTint`. The model sheet is one surface: its chosen row takes only the `groupedCard` fill. A chat shows its provider with `ProviderTile`.
- Camera and photo surfaces sit in `DarkScheme`.
- `SymbolView` draws at 14pt when `resizeMode` is `center`, whatever its `size`. Leave `resizeMode` out, so `size` sets the glyph.

## Layout

- Lists and sheets sit on `groupedPage` (`Screen background="grouped"`) with content in `Card`. A form sheet that holds a list keeps `background="transparent" page="grouped"` and takes its page from the route's `contentStyle`: the sheet sizes the list by the views before it. The chat keeps `paper`: a block in it is `Card tone="block"`, and a well inside a block is `groupedCard`.
- Content-layer actions use `Button`, with `well` for a quiet capsule on a card or a block. Empty, error and not-found states use `Unavailable`.
- Only `Inset`, `Bar`, `Row` and `Card` place content against the screen edge.
- A scroll view whose content fits does not scroll. Take insets from `useScrollLayout()`, which pads the content and fills the screen. A `LegendList` that takes them sets `maintainVisibleContentPosition={false}`, or it scrolls by every change in the header's height, such as the connection banner. Its `header: "automatic"` form is for a sheet under a native header and never fills: the system adds those insets outside the content, so content grown to the frame scrolls by them.
- A terminal is the page: it fills the screen in the desktop's colors, its text runs under the bars, and nothing frames it. Its state goes under the title and its next action in `TerminalDock`'s one button. Looking at a terminal never takes its size; **Type Here** does.
