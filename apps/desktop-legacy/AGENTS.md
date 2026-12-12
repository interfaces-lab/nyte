# Desktop

- Don't widen the design-scale lint's scale to fit a value. Use a step, or name the measurement in the app theme schema.
- Packaging, installer, IPC validation, credential and store tests are contracts.
- Test IPC through the raw message the renderer sends, its channel and payload. Don't go through a typed client.

## E2E (`e2e/`)

- `pnpm e2e:desktop` builds `packages/canvas`, `apps/app`, `apps/tui`, `apps/desktop`, and `build:e2e`, then runs all chapters. Rebuild before re-running after source edits; the launcher only rejects missing outputs, not stale ones.
- Run a single chapter with `pnpm --dir apps/desktop exec playwright test --config e2e/playwright.config.ts e2e/<chapter>.spec.ts --workers=1 --retries=0`. Chapters share one window and run in file order. Run probes as specs through that config, never a standalone script.
- Size the real window via `setContentBounds` in `desktop.application.evaluate`, never viewport emulation.
- Keep the pointer outside `REVEAL_EDGE` on the left edge, or a hidden sidebar floats open.
- Hover a file tab before clicking its close button; never force-click.
- Split a single pane by dragging a sidebar row >8px first (about 20px), then to the pane edge until `[data-nyte-drop-preview]` appears. With two panes, scope the `Message` combobox to its pane.
- Skip animations whose timeline is not `DocumentTimeline` (the tab strip edge fade is scroll-driven and runs forever).
- On macOS, `page.screenshot` turns vibrancy glass black. Use the window's `capturePage()` (includes `<webview>` guests, needs no Screen Recording permission).
- Keep unix socket paths under 104 bytes on macOS; use a short temp prefix and avoid `realpath` (which adds `/private`).

## Live diagnostics

- `pnpm install:desktop` installs the app, then restarts the host on the new build. That cuts off your running tool call. Your turn continues on the new host.
- Attach Playwright to a running desktop app with `chromium.connectOverCDP(endpoint, { noDefaults: true })`. Without `noDefaults`, the user's live window flashes light until the connection closes.
- Don't emulate a colour scheme or reduced motion on the user's live window unless asked. Use an isolated test context.
