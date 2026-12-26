# iOS companion

## Boundaries

- Keep runtime and provider logic on the host server. Render state from the server; do not re-derive server decisions on the client.
- Access remote data through `@nyte-ai/sdk`.
- A paired Mac knows the phone by its Tailscale keys. They stay in the Keychain (`TailnetIdentity`), never in the app's files: iOS deletes those with the app, and pairing again takes someone at the Mac.
- Verify changes with the `typecheck`, `test`, `export`, and `simulator` scripts. Do not start or control Metro.
- A simulator joins the tailnet without the sign-in page when it is launched with a reusable, ephemeral Tailscale auth key, kept in the login keychain as `nyte-sim-ts-authkey`: `SIMCTL_CHILD_TS_AUTHKEY="$(security find-generic-password -s nyte-sim-ts-authkey -w)" xcrun simctl launch booted dev.nyte.ios.preview`. Pair with `nyte server pair`. Later launches need no key until Tailscale drops the idle node; it then needs the key again and, as a new device, pairing again.
- Do not copy unlicensed demo source or bundle provider keys.

## Source layout

- Route files in `src/app/` read params with `firstParam`, return `NotFound` for invalid params, and render their feature screen.
- The root layout handles startup, providers, and the connection gate only.

## Native UI

- Use React Strict DOM (`css` and `html`) for styled native elements. Do not build local StyleX wrappers.
- Use native libraries for keyboard handling, lists, Markdown, and system controls, and native sheets via Expo UI or Expo Router. Preserve swipe dismissal and wait for dismissal to complete before pushing another screen.
- Use semantic SwiftUI text styles and support Dynamic Type. Touch targets must be at least `sizes.target` (44pt).
- Screen actions use `Stack.Toolbar` items. Do not wrap bar items in glass.
- After changing a floating control, run `pnpm --dir apps/ios check:controls <SIMULATOR_ID> [<LABEL>...]` with it on screen, in light and in dark. It reads the rendered pixels: glyph size and centring, contrast, and whether the accent is drawn.
- `SymbolView` draws at 14pt when `resizeMode` is `center`, whatever its `size`. Leave `resizeMode` out, so `size` sets the glyph.
- Restrict glass to controls and navigation that float over content, through four components: `GlassButton` (floating where no bar exists), `GlassSurface` (composer capsule, chat title, completion menu, attachment surface, command palette, and `NoticeCard`), `Drawer`'s panel, and `GlassDisc` (`HomeBar`'s buttons). The chat list has no tab bar: `HomeBar` holds Settings, one capsule with Search, Filter and the Active toggle, and New chat, and the composer opens over it.
- Lists and sheets sit on `groupedPage` (`Screen background="grouped"`) with content in `Card`. A form sheet that holds a list keeps `background="transparent" page="grouped"` and takes its page from the route's `contentStyle`: the sheet sizes the list by the views before it. The chat keeps `paper`: a block in it is `Card tone="block"`, and a well inside a block is `groupedCard`.
- A screen has at most one accent control: `GlassButton prominent`, `GlassDisc prominent` or `Button variant="solid"`. A chosen option takes an `accent` ring and `ChosenTint`. The model sheet is one surface: its chosen row takes only the `groupedCard` fill. A chat shows its provider with `ProviderTile`.
- Message bubbles, cards, and code keep solid fills. Never fade a parent of glass: change `shown` on the `card` variant and fade its content.
- Content-layer actions use `Button`, with `well` for a quiet capsule on a card or a block. Empty, error, and not-found states use `Unavailable`.
- Only `Inset`, `Bar`, `Row`, and `Card` place content against the screen edge.
- A scroll view whose content fits does not scroll. Take insets from `useScrollLayout()`, which pads the content and fills the screen. A `LegendList` that takes them sets `maintainVisibleContentPosition={false}`, or it scrolls by every change in the header's height, such as the connection banner. Its `header: "automatic"` form is for a sheet under a native header and never fills: the system adds those insets outside the content, so content grown to the frame scrolls by them.
- Read spacing, sizes, and corner radii from theme tokens (`space`, `sizes`, `radii`).
- Wrap camera and photo surfaces in `DarkScheme`.
