# iOS companion

## Boundaries

- Keep runtime and provider work in the host. Draw the view; don't re-derive what the host already decided.
- Import remote data through `@nyte-ai/sdk`.
- Verify with export, typecheck, tests and simulator build commands. Metro is the user's.

## Source layout

- Feature code stays in its owning flat folder under `src/`. No generic `services`, `hooks` or `utils` directories. No barrel exports.
- The Expo Router folder holds route files only. A route file reads params with `firstParam`, answers a bad one with `NotFound`, and renders the owning feature's screen.
- The root layout does startup, providers and the connection gate, and nothing else.
- Credit ported upstream code in the root `THIRD-PARTY-NOTICES.md`. Don't copy unlicensed demo source or bundle provider keys.

## Native feel

- Use React Strict DOM's `css` and `html` for native styled elements. Never emulate StyleX with a local wrapper.
- Use native libraries for keyboard, list, markdown and system controls, and native sheets through Expo UI or Expo Router. Preserve swipe dismissal and wait for it before pushing another screen.
- Use semantic SwiftUI text styles and support Dynamic Type. Touch targets are at least 44pt.
- Screen actions are `Stack.Toolbar` items. Never wrap a bar item in glass.
- Glass is only: `GlassButton` floating where no bar exists, `HomeTray`'s `GlassLens`, `Drawer`'s panel, `GlassSurface` (the composer capsule, its completion menu and its attachment surface) and `GlassTitle`. `HomeTray` is on every screen and never becomes a system tab bar.
- Content-layer actions use `Button`. Empty, error and not-found states use `Unavailable`.
- Only `Inset`, `Bar` and `Row` place content against the screen edge.
- Take colours, type, `space`, `sizes` and `radii` from the theme. Never write a hex value or a font size in a feature.
- A camera or photo surface wraps itself in `DarkScheme`. Kit components take no `scheme` prop.

## Line heights

- In React Strict DOM `css.create`, write a fixed line height as a pixel string such as `"24px"`. A number there is a CSS ratio.
- Native `TextInput` and Markdown style props still take numeric pixels.
