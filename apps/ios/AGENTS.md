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
- Restrict glass materials to four surfaces: `GlassButton` (floating where no bar exists), `HomeTray`'s `GlassLens`, `Drawer`'s panel, and `GlassSurface` (composer capsule, completion menu, and attachment surface). `HomeTray` stays on every screen and never becomes a system tab bar.
- Content-layer actions use `Button`. Empty, error, and not-found states use `Unavailable`.
- Only `Inset`, `Bar`, and `Row` place content flush with the screen edge.
- Read spacing, sizes, and corner radii from theme tokens (`space`, `sizes`, `radii`).
- Wrap camera and photo surfaces in `DarkScheme`.
