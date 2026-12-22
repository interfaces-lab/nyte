# iOS companion

## Boundaries

- Keep runtime and provider logic on the host server. Render state from the server; do not re-derive server decisions on the client.
- Access remote data through `@nyte-ai/sdk`.
- Verify changes with the `typecheck`, `test`, `export`, and `simulator` scripts. Do not start or control Metro.
- Do not copy unlicensed demo source or bundle provider keys.

## Source layout

- Route files in `src/app/` read params with `firstParam`, return `NotFound` for invalid params, and render their feature screen.
- The root layout handles startup, providers, and the connection gate only.

## Native UI

- Use React Strict DOM (`css` and `html`) for styled native elements. Do not build local StyleX wrappers.
- Use native libraries for keyboard handling, lists, Markdown, and system controls, and native sheets via Expo UI or Expo Router. Preserve swipe dismissal and wait for dismissal to complete before pushing another screen.
- Use semantic SwiftUI text styles and support Dynamic Type. Touch targets must be at least `sizes.target` (44pt).
- Screen actions use `Stack.Toolbar` items. Do not wrap bar items in glass.
- Restrict glass to controls and navigation that float over content, through four components: `GlassButton` (floating where no bar exists), `GlassSurface` (composer capsule, chat title, completion menu, attachment surface, command palette, and `NoticeCard`), `Drawer`'s panel, and `GlassDisc` (the composer's Send and Stop, and `HomeBar`'s buttons). The chat list has no tab bar: `HomeBar` holds separate Settings, Search and New chat buttons, and the composer opens over it.
- Message bubbles, cards, and code keep solid fills. Never fade a parent of glass: change `shown` on the `card` variant and fade its content.
- Content-layer actions use `Button`. Empty, error, and not-found states use `Unavailable`.
- Only `Inset`, `Bar`, and `Row` place content flush with the screen edge.
- Read spacing, sizes, and corner radii from theme tokens (`space`, `sizes`, `radii`).
- Wrap camera and photo surfaces in `DarkScheme`.
