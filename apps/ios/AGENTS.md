# iOS companion

Read [README.md](README.md) and the root instructions first.

## Boundaries

- Keep runtime and provider work in the host.
- Import remote data through `@nyte-ai/sdk`. It hands you a head's `HeadView` and the session rows from one host connection.
- Draw the view. Don't re-derive what the host already decided.
- Leave Metro and other dev servers to the user. Verify with export, typecheck, tests and simulator build commands.

## Source layout

- Follow the [source layout](README.md#source-layout). Feature code stays in its owning flat folder.
- No generic `services`, `hooks` or `utils` directories. No barrel exports.
- The Expo Router folder holds route files only.
- The root layout does startup, providers and the connection gate, and nothing else.
- A route file parses params and renders the owning feature's screen.
- Keep upstream reference provenance in the README. Don't copy unlicensed demo source or bundle provider keys.

## Native feel

- Use React Strict DOM's `css` and `html` for native styled elements. Never emulate StyleX with a local wrapper.
- Use native libraries for keyboard, list, markdown and system controls.
- Use native sheets through Expo UI or Expo Router. Prefer medium and large detents for short details.
- Preserve system swipe dismissal. Wait for dismissal before pushing another screen.
- Follow iOS Human Interface typography. Use semantic SwiftUI text styles and support Dynamic Type.
- Controls grow with Dynamic Type. Touch targets are at least 44pt.
- A top-level Settings row leads with a white SF Symbol on a rounded tile of one system colour, as iOS Settings draws it. Detail rows and profile images have no added border or tile. Keep their touch targets large.
- Screen actions are `Stack.Toolbar` items, where iOS draws the glass. Never wrap a bar item in glass.
- `GlassButton` only floats over content where no bar exists. The bottom nav is `HomeTray`: a plain row of icons with a `GlassLens` on the chosen one, on every screen, chats included; never swap it for a system tab bar or put it on a surface. Home's sidebar is a bounded, opaque panel in `Drawer`, with the home page pushed aside behind a native material blur. Its exposed edge dismisses the drawer. `GlassSurface` is only the composer capsule, its `@` and `/` completion menu, and the attachment surface that opens out of its + (`variant="morph"`). Nothing else in the content layer is glass. `GlassTitle` is the chat's title in the middle of its bar.
- Content-layer actions use `Button`. Empty, error and not-found states use `Unavailable`.
- Only `Inset`, `Bar` and `Row` place content against the screen edge. A feature never writes its own horizontal inset.
- Take colours, type, `space`, `sizes` and `radii` from the theme. Never write a hex value or a font size in a feature.
- A camera or photo surface wraps itself in `DarkScheme`. Kit components take no `scheme` prop.
- Connection status shows through `StatusLine` and `HostStatusBadge`, worded by `statusCopy`.
- A route file reads params with `firstParam` and answers a bad one with `NotFound`.

## Line heights

- In React Strict DOM `css.create`, write a fixed line height as a pixel string such as `"24px"`. A number there is a CSS ratio.
- Native `TextInput` and Markdown style props still take numeric pixels.
