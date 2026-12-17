# iOS companion

## Boundaries

- Keep runtime and provider work in the host. Draw the view; don't re-derive what the host already decided.
- Import remote data through `@nyte-ai/sdk`.
- Verify with the `typecheck`, `test`, `export` and `simulator` scripts. Metro is the user's.
- Don't copy unlicensed demo source or bundle provider keys.

## Source layout

- A route file in `src/app/` reads params with `firstParam`, answers a bad one with `NotFound`, and renders its feature's screen.
- The root layout does startup, providers and the connection gate, and nothing else.

## Native feel

- Use React Strict DOM's `css` and `html` for native styled elements. Never emulate StyleX with a local wrapper.
- Use native libraries for keyboard, list, markdown and system controls, and native sheets through Expo UI or Expo Router. Preserve swipe dismissal and wait for it before pushing another screen.
- Use semantic SwiftUI text styles and support Dynamic Type. Touch targets are at least `sizes.target` (44pt).
- Screen actions are `Stack.Toolbar` items. Never wrap a bar item in glass.
- Glass is only: `GlassButton` floating where no bar exists, `HomeTray`'s `GlassLens`, `Drawer`'s panel and `GlassSurface` (the composer capsule, its completion menu and its attachment surface). `HomeTray` is on every screen and never becomes a system tab bar.
- Content-layer actions use `Button`. Empty, error and not-found states use `Unavailable`.
- Only `Inset`, `Bar` and `Row` place content against the screen edge.
- Take spacing, sizes and corner radii from the theme's `space`, `sizes` and `radii`.
- A camera or photo surface wraps itself in `DarkScheme`.
