# TUI

- This package builds `nyte-tui` (interactive chat UI and print mode). The Go `nyte` binary in `server/cli` execs the sibling `nyte-tui` binary when invoked bare or with an option as the first argument.
- `nyte-tui` is a client of a running `nyte server`. It owns only rendering, input handling, and local device actions (clipboard, external editor, opening URLs, and paired server records). Any persistent or shared state belongs on the server.
- Built with Solid on `@opentui/solid`. `runTui` (`src/app/main.tsx`) owns process-lifetime resources; `mountApp` (`src/app/mount.ts`) builds the reloadable UI tree.
- `pnpm dev:tui` builds `server/nyte`, starts it against `$NYTE_HOME` (default `~/.nyte-dev`), launches the TUI from source, and restarts the server on Go file changes. `pnpm dev:server` and `pnpm dev:server:stop` manage only the server. At runtime, the TUI resolves the server from `--home`, `$NYTE_HOME`, or `~/.nyte`. It auto-starts the server only when `NYTE_EXECUTABLE` is set (passed by `nyte` and `pnpm dev:tui`); otherwise it reports that no server is running.
- Source runs use Vite (`dev/`). Component edits hot-swap in place while preserving state; other edits remount the app on the same renderer, connection, and chat. Broken saves display the error on the notice line and retain the last working build. Changes to pre-mount setup in `runTui` require a restart.
- `pnpm build:tui` compiles the binary ahead of time with Bun's experimental AOT compiler, so a type error stops the build. A module loaded by a computed path throws at run time; the build prints a warning for each one outside OpenTUI. OpenTUI finds its syntax worker by reading a function's source, so keep function sources in the binary. `NYTE_TUI_JIT=1 pnpm build:tui` builds the JIT binary, to tell a compiler bug from one of ours.

## Architecture

Unidirectional state loop: `dispatch(msg) -> reduce(state, msg) -> { state, effects }`. `reduce` (`src/model/reduce.ts`) is the sole writer of `State`. Components render `deriveScreen(state)` and dispatch messages. `src/effects/runner.ts` executes effects via `Ports` and dispatches results. `test/boundaries.test.ts` and lint enforce model purity and keep I/O out of UI components.

- Construct server RPCs in the model with `call(method, params)` from `src/model/steps.ts`. Import types and method names from `@nyte-ai/sdk/server`; do not duplicate them.
- Add new dialogs as a `ListPurpose` or `PromptPurpose` variant in `src/model/state.ts` using existing dialog components. Do not create bespoke dialog components.
- Do not render UI for capabilities the server does not advertise.

## Terminal protocols

- Every entry point must consume the resume token with `takeResumeToken` before spawning child processes: `runTui` for interactive mode and `src/index.ts` for print mode. Never leak `OSC7577_TOKEN` to child processes.
- Terminals execute saved resume commands across versions, so maintain backward-compatible parsing for every option `resumeCommand` has emitted.
- Status reports include the originating server identifier (`server=`). A terminal connected to that server suppresses the report because it already displays the chat's prompts; other terminals ignore the field.

## CLI

Read `.agents/skills/cli-design/SKILL.md` before changing print mode output, options, help text, errors, or exit codes. Throw `CliError` for expected failures; any other error reaching `src/index.ts` is reported as an internal error.

## Tests

- `INTERACTIONS` (`e2e/interactions.ts`) covers core flows only: initial chat render, sending, stopping, Ctrl+O, branch tree, and command palette. Do not add one row per key, command, or dialog.
- For manual testing, run `pnpm fake` in this package or launch a self-built server with an isolated `--home`. Never target `~/.nyte` or the `nyte` binary on `PATH`. Set `VISUAL` and `EDITOR` to a stub script before testing Ctrl+G.
- Stop every server and session you start.
