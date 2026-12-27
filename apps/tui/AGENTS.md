# TUI

`nyte-tui`: the interactive terminal client and print mode (`nyte -p`), built with Solid on `@opentui/solid`. The root [AGENTS.md](../../AGENTS.md) applies in full.

## Layout

- `runTui` (`src/app/main.tsx`) owns what lives as long as the process. `mountApp` (`src/app/mount.ts`) builds the UI tree that reloads.
- The Go `nyte` binary in `server/cli` execs the `nyte-tui` beside it when it is invoked bare or with an option as the first argument.

## Principles

- `nyte-tui` is a client of a running `nyte server`. It owns rendering, input and local device actions (clipboard, external editor, opening URLs, paired server records). Saved or shared state belongs on the server. Draw nothing for a capability the server doesn't advertise.
- State moves one way: `dispatch(msg) -> reduce(state, msg) -> { state, effects }`. `reduce` (`src/model/reduce.ts`) is the only writer of `State`, components render `deriveScreen(state)`, and `src/effects/runner.ts` runs effects through `Ports`. `test/boundaries.test.ts` and lint enforce it.
- The model makes server calls with `call(method, params)` from `src/model/steps.ts`. Types and method names come from `@nyte-ai/sdk/server`.
- A new dialog is a `ListPurpose` or `PromptPurpose` variant in `src/model/state.ts`, drawn by the existing dialog components.
- Every entry point takes the resume token with `takeResumeToken` before it starts a child process, so `OSC7577_TOKEN` never leaks to one.
- Terminals run saved resume commands across versions: keep parsing every option `resumeCommand` has ever emitted.
- Status reports name the server they come from (`server=`). A terminal connected to that server suppresses the report because it already shows the chat's prompts.
- Read `.agents/skills/cli-design/SKILL.md` before changing print mode's output, options, help, errors or exit codes. Throw `CliError` for expected failures; anything else that reaches `src/index.ts` is reported as an internal error.
- The binary is compiled ahead of time by Bun. A module loaded by a computed path throws at run time, and the build warns about each one outside OpenTUI. OpenTUI finds its syntax worker by reading a function's source, so keep function sources in the binary.

## Tests

- `test/` mirrors `src/`. Test a rule in the model by reducing messages, without a terminal.
- `e2e/` plays keys against a real server with a scripted engine. `INTERACTIONS` (`e2e/interactions.ts`) covers core flows only: first render, sending, stopping, Ctrl+O, the branch tree, the command palette. Don't add a row per key, command or dialog.
- A row waits for what a person would see (`qa.sees`, `qa.seesLine`, `qa.lacks`, `qa.expect`), never for time.

## Commands

Run these from `apps/tui/`, and the `pnpm dev:*` and `pnpm build:*` ones from the repository root.

- Test: `bun test ./test/<file>`. End to end: `bun test ./e2e`. Typecheck: `pnpm typecheck`.
- Try it by hand: `pnpm fake` opens the TUI on seeded chats with a scripted engine. Set `VISUAL` and `EDITOR` to a stub before testing Ctrl+G.
- Develop: `NYTE_HOME=/tmp/nyte-<topic> pnpm dev:tui` builds and starts the server, runs the TUI from source, and restarts the server when a Go file changes. Component edits swap in place and keep state; other edits remount the app; a change to what `runTui` does before mounting needs a restart. A broken save shows its error on the notice line and keeps the last working build.
- The TUI finds its server through `--home`, `$NYTE_HOME`, then `~/.nyte`. It starts one itself only when `NYTE_EXECUTABLE` is set, as `nyte` and `pnpm dev:tui` do.
- Build: `pnpm build:tui`. `NYTE_TUI_JIT=1 pnpm build:tui` tells a compiler bug from one of ours.
- Stop every server and session you start.
