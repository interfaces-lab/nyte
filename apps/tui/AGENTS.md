# TUI

- Terminal rendering and keys live here. Session behaviour belongs in core.
- The TUI is a Solid app on `@opentui/solid`.
- `runTui` owns process-long resources. `mountApp` mounts the app, and its `close()` leaves the host open.
- Print mode and the CLI entry, flags and runner sit outside the app.
- `pnpm dev:tui [directory]` runs from source with hot reload on `~/.nyte/nyte-dev.db`. `NYTE_RELOAD=off` disables the reload, and `NYTE_DB` overrides the store.
- Only `pnpm install:tui` replaces `~/.nyte/bin/nyte`. Nothing from the dev tooling reaches the binary.

## Architecture

One loop: `dispatch(msg) → reduce(state, msg, now) → { state, effects }`. Components render `deriveScreen(state)`, and the runner turns effects into messages.

- **Model.** Pure. `reduce` is the only writer of `State`. `deriveScreen` derives everything shown.
- **Effects.** One handler per `Effect` kind. `Ports` are the only way out. The host port is the only SDK adapter.
- **UI.** Components read `useApp().screen()` and dispatch intents. They decide nothing.
- **App** is wiring. **Lib** is pure helpers. **Services** is IO behind ports.

Rules:

- Change what Enter, Ctrl+Enter, Esc and Ctrl+C do in `interactionsFor`, never in a handler.
- Keys are named in `CHAT_KEYBINDS` and `FIELD_KEYBINDS`.
- Local input changes in `reduce` before any host work.
- Native resources (`SyntaxStyle`, `TextBuffer`) take `renderer.nativeScene` as owner.
- Read layout with `getComputedLayout()`.

The boundaries test enforces these:

- The model imports no Solid, OpenTUI, `node:*`, effects, services, UI or app. It imports the SDK only as types.
- The UI imports no effects or services. It imports the SDK only as types.
- Only the host port imports SDK values.
- No `setFrameCallback` and no raw `keyInput` listeners. Keys go through `@opentui/keymap` layers.
- Colours appear only in the theme (`CliTheme`).

## Hosts

Every command is a client of the home's `nyte server`, which the desktop app's launch agent runs.

- `connectHost` and `connectHostSocket` dial the server's unix socket (`hostSocketPath`) through the SDK. `findRunningHost` only checks that the socket accepts a connection.
- No command starts a host. With none serving, a command fails with `host_not_running` (`hostNotRunning`).
- `--host-url` attaches to a `nyte server` on its tailnet address, `https://<node>.<tailnet>.ts.net`. It sends no token, because the server admits a caller by its tailnet identity.
- A failed attach says whether the host refused this device or couldn't be reached (`attachFailure`).
- `connectHostSocket` waits for the kernel's welcome, because the kernel refuses calls such as `events.subscribe` before it.
- Quitting the TUI leaves its jobs and runs going.
- Requests go through `sdk.connect`. Chats, the session list, streamed text and health go through one `openHost` connection.
- The SDK's supervisor is the only reconnect. The TUI keeps none of its own.
- The TUI's working directory picks a new chat's workspace (`addFolder`), whichever folder the host opened on.
- A running host doesn't see API keys exported only in the current shell.

## CLI

Load the cli-design skill for how output, options, help, errors and exit codes should read.

- `resolveMode` decides interactivity, browser opening and colour. A one-shot command takes its `Mode`. It never reads `isTTY`, `CI`, `NO_COLOR`, `FORCE_COLOR` or `TERM` to decide.
- Write through `Output`. The result and JSON go to stdout, and everything else goes to stderr.
- Only prompts (`confirm`, `cliLoginDriver`) write to stderr past `Output`.
- Never use `console`. Bun paints `console.error` red on a TTY.
- Fail with `CliError(reason)`. `REASONS` sets the class, exit code and JSON status.
- Next steps carry argv, and `shellCommand` renders them.
- `COMMANDS` is the one command list. `route`, help and `parseCommandArgs` derive from it, and `HANDLERS` is typed against it.
- Switching the update channel never installs an older release. Only a named version rolls back.
- An agent's Bash stdin never reaches EOF. Print mode reads stdin beside a prompt argument only from a FIFO or a file.

## Theme tokens

- The model and lib name tokens through unions of `CliTheme` keys. Components draw `theme()[tone]`. Widen the union for a new token.
- `foreground` is primary text. `dim` is secondary text. `muted` is for separators and shading, never text.
- `error`, `warning`, `ok` and `running` are status.
- A new token goes in `CliTheme`, both defaults and `monochrome()`.
- If it colours text, add it to `TEXT` in the theme test, which checks contrast.

## Stories

- Add a story with `defineStory` and register it in the story index. Run it with `NYTE_STORY=<id> pnpm dev:tui`.
- Render the real component over a real `State` from the test fixtures. Change state only through `reduce`.
- Give each state dimension a `Control` on a key in `STORY_KEYBINDS`. The stories test checks every story at two widths.
- Effects run over `fakePorts(fakeHost())`. An effect whose handler bypasses `Ports` goes on the skip list.

## Tests

- `bun test` runs in process. Model tests run over the view fixtures, effect tests over `fakeHost` and `fakePorts`, and UI tests with `testRender`.
- App tests use `startTui()`. Drive keys by command name with `press`, never by escape sequence.
- The binary smoke test covers only what the compiled binary shows: startup, trust, exit codes and the resume text.
- A test home's teardown stops every process still running with that `HOME` (`stopHomeProcesses`). The host a TUI started there doesn't outlive it.

## Verification

- `pnpm --dir apps/tui test` and `pnpm --dir apps/tui typecheck`.
- `pnpm --dir apps/tui test:binary` builds the binary and tests it. `NYTE_BINARY` tests another build.
