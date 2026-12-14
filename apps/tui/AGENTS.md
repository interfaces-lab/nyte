# TUI

- This package builds `nyte-tui`, the full-screen chat and print mode. The `nyte` command is the Go binary in `server/cli`, which execs `nyte-tui` beside it when its first argument is an option.
- The TUI is a client of a running `nyte server` and owns only pixels, keystrokes and device-only work: the clipboard, the external editor, opening a browser. Anything saved or shared is a call to the server.
- The TUI is a Solid app on `@opentui/solid`. `runTui` owns process-long resources.
- `pnpm dev:tui` builds `server/nyte`, starts it on `$NYTE_HOME` or `~/.nyte-dev` (the home the unpackaged desktop app uses), runs the TUI from source against it, and rebuilds and restarts the server when a Go file changes. `pnpm dev:server` does only the server part and `pnpm dev:server:stop` stops it. Run directly, the TUI uses the server of `--home`, `$NYTE_HOME` or `~/.nyte`. Opened by `nyte`, which passes its path as `NYTE_EXECUTABLE`, the TUI starts a local server that doesn't answer; run on its own, it says the server isn't running.
- From source (`pnpm dev`, which `pnpm dev:tui` runs), the TUI runs through Vite (`dev/`). A saved component is swapped on screen by solid-refresh and keeps its state. Any other saved file mounts the app again on the same renderer and connection, on the chat that was open. A save that breaks the app says why on the notice line and leaves the last good app running. Edits to what `runTui` sets up before it mounts the app need a restart. The compiled binary never loads `dev/`.

## Architecture

One loop: `dispatch(msg) → reduce(state, msg) → { state, effects }`. `reduce` is the only writer of `State`; components render `deriveScreen(state)` and decide nothing; the runner turns effects into messages, and `Ports` are the only way out.

- A key sends one message. Bind it in a layer in `app/keys.ts`, and decide what it does in `reduce`.
- Build a server call in the model with `call(method, params)`. Types and method names come from `@nyte-ai/sdk/server`; never declare a server shape by hand.
- The caller makes the ID of what it creates (`Ports.ids`).
- A dialog is state. Add a purpose, never a component.
- A capability the server doesn't have gets no screen. Don't fake it on the client.
- Colours appear only in the theme (`CliTheme`). A new token goes in both defaults and `monochrome()`, and in `TEXT` in the theme test if it colours text.

## Terminal protocols

- `lib/program-reports.ts` is the only place OSC 7501 (status) or OSC 7577 (resume) is written.
- `runTui` calls `takeResumeToken` before anything is spawned. No child may inherit `OSC7577_TOKEN`.
- The resume command is `nyte --chat <CHAT_ID>`, with `--home` or `--host-url` when the server isn't the default one. Keep old spellings of those options working: terminals run them later.
- Only a quit or Ctrl+C clears the resume record. SIGHUP, SIGTERM and a lost terminal leave it.

## CLI

Load the cli-design skill before changing output, options, help, errors or exit codes.

- Print mode writes the answer to stdout and everything else to stderr.
- Fail with `CliError(reason)`. `resolveMode` decides interactivity and colour; never read `isTTY`, `CI` or `NO_COLOR`.

## Tests

- `INTERACTIONS` (`e2e/interactions.ts`) keeps a few rows for the core flows: a chat drawn whole, sending, stopping, ctrl+o, the branch tree and the palette. Don't add a row per key, command or dialog. In a row, wait for what a person would see before the next key, never for time.
- By hand, use `pnpm fake`, or a server built to its own binary on its own `--home`. Never `~/.nyte` or the `nyte` on PATH. Set `VISUAL` and `EDITOR` to a script before pressing Ctrl+G.
- Stop every server and session you start.
