# Desktop

- Don't widen the design-scale lint's scale to fit a value. Use a step, or name the measurement in the app theme schema.
- Packaging, installer, IPC validation, credential and store tests are contracts.
- Test IPC through the raw message the renderer sends, its channel and payload. Don't go through a typed client.

## Live diagnostics

- `pnpm install:desktop` installs the app, then restarts the host on the new build. That cuts off your running tool call. Your turn continues on the new host.
- Attach Playwright to a running desktop app with `chromium.connectOverCDP(endpoint, { noDefaults: true })`. Without `noDefaults`, the user's live window flashes light until the connection closes.
- Don't emulate a colour scheme or reduced motion on the user's live window unless asked. Use an isolated test context.
