# iOS

The iPhone companion: Expo, React Strict DOM and native modules. The root [AGENTS.md](../../AGENTS.md) applies in full.

## Layout

- `src/app/` holds the routes. A route reads its params with `firstParam`, returns `NotFound` for invalid ones, and renders its feature's screen. The root layout handles startup, providers and the connection gate only.

## Principles

- Runtime and provider logic stays on the server. The app reaches it through `@nyte-ai/sdk`, renders its state, and never derives its decisions again.
- A paired Mac knows the phone by its Tailscale keys. They stay in the Keychain (`TailnetIdentity`), never in the app's files: iOS deletes those with the app, and pairing again takes someone at the Mac.
- Never bundle a provider key or copy unlicensed demo source.
- Load the `ios-ui` skill (`.agents/skills/ios-ui/SKILL.md`) before changing a screen, a control or a sheet.

## Tests

- `test/` holds the logic tests, one file per concept. They run in Node with stubs for React Native, so keep the logic in modules a test can import without a view.
- Nothing automated draws a screen. Check a UI change in the simulator, in light and in dark, and say that you did or didn't.
- After changing a floating control, run `check:controls` with it on screen. It reads the rendered pixels: glyph size and centring, contrast, and whether the accent is drawn.

## Commands

- Test: `pnpm --dir apps/ios test <files>`
- Typecheck: `pnpm --dir apps/ios typecheck`
- Bundle: `pnpm --dir apps/ios export`
- Simulator build: `pnpm --dir apps/ios simulator`. It starts no Metro; `pnpm dev:ios` does. Use a Metro that is already running instead of starting a second.
- Controls: `pnpm --dir apps/ios check:controls <SIMULATOR_ID> [<LABEL>...]`
- A simulator joins the tailnet without the sign-in page when it is launched with a reusable, ephemeral Tailscale auth key, kept in the login keychain as `nyte-sim-ts-authkey`: `SIMCTL_CHILD_TS_AUTHKEY="$(security find-generic-password -s nyte-sim-ts-authkey -w)" xcrun simctl launch booted dev.nyte.ios.preview`. Pair with `nyte server pair`. Later launches need no key until Tailscale drops the idle node; it then needs the key again and, as a new device, pairing again.
