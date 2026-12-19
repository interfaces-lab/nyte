# TUI

- This package builds `nyte-tui`, the full-screen chat and print mode. The `nyte` command is the Go binary in `server/cli`, which execs `nyte-tui` beside it when its first argument is an option.
- The TUI is a client of a running `nyte server`. It owns only pixels, keystrokes and device-only work: the clipboard, the external editor, opening a browser, and the servers this Mac paired with. Anything else saved or shared is a call to the server.
- The TUI is a Solid app on `@opentui/solid`. `runTui` (`src/app/main.tsx`) owns process-long resources; `mountApp` (`src/app/mount.ts`) builds what a reload replaces.
- `pnpm dev:tui` builds `server/nyte`, starts it on `$NYTE_HOME` or `~/.nyte-dev`, runs the TUI from source against it, and restarts the server when a Go file changes. `pnpm dev:server` and `pnpm dev:server:stop` do only the server part. The TUI uses the server of `--home`, `$NYTE_HOME` or `~/.nyte`. It starts that server only when it has `NYTE_EXECUTABLE`, which `nyte` and `pnpm dev:tui` pass; otherwise it says the server isn't running.
- From source the TUI runs through Vite (`dev/`). A saved component swaps in place and keeps its state. Any other saved file mounts the app again on the same renderer and connection, on the same chat. A save that breaks the app says why on the notice line and keeps the last good app. A change to what `runTui` sets up before it mounts the app needs a restart.

## Architecture

One loop: `dispatch(msg) → reduce(state, msg) → { state, effects }`. `reduce` (`src/model/reduce.ts`) is the only writer of `State`. Components render `deriveScreen(state)` and dispatch. The runner (`src/effects/runner.ts`) carries out effects through `Ports` and dispatches what comes back. `test/boundaries.test.ts` and the lint keep the model pure and the UI free of I/O.

- Build a server call in the model with `call(method, params)` from `src/model/steps.ts`. Types and method names come from `@nyte-ai/sdk/server`; don't restate them.
- A new dialog is a new `ListPurpose` or `PromptPurpose` in `src/model/state.ts`, drawn by the dialogs that exist. Don't add a dialog component.
- A capability the server doesn't have gets no screen. Don't fake it on the client.

## Terminal protocols

- Every entry point takes the resume token with `takeResumeToken` before it spawns anything: `runTui` for the chat, `src/index.ts` for print mode. No child may inherit `OSC7577_TOKEN`.
- Terminals run a saved resume command later, so every option `resumeCommand` has ever written must keep parsing.
- A status report names the Nyte server whose chat it reports (`server=`). A terminal of that server leaves the report out, since it already lists the chat's asks; other terminals ignore the key.

## CLI

Load the cli-design skill before changing print mode's output, options, help, errors or exit codes. Fail with `CliError`; anything else that reaches `src/index.ts` is reported as an internal error.

## Tests

- `INTERACTIONS` (`e2e/interactions.ts`) keeps a row for each core flow: a chat drawn whole, sending, stopping, Ctrl+O, the branch tree and the palette. Don't add a row per key, command or dialog.
- By hand, run `pnpm fake` in this package, or a server built to its own binary on its own `--home`. Never `~/.nyte` or the `nyte` on PATH. Set `VISUAL` and `EDITOR` to a script before pressing Ctrl+G.
- Stop every server and session you start.
