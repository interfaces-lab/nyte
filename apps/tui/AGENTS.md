# TUI

- This package builds `nyte-tui`, the full-screen chat and print mode. The `nyte` command is the Go binary in `server/cli`, which execs `nyte-tui` beside it when its first argument is an option.
- The TUI is a client of a running `nyte server` and owns only pixels, keystrokes and device-only work: the clipboard, the external editor, opening a browser. Anything saved or shared is a call to the server.
- The TUI is a Solid app on `@opentui/solid`. `runTui` owns process-long resources.
- `pnpm dev:tui` runs from source against the server of `--home`, `$NYTE_HOME` or `~/.nyte`. Opened by `nyte`, which passes its path as `NYTE_EXECUTABLE`, the TUI starts a local server that doesn't answer; run on its own, it says the server isn't running.

## Architecture

One loop: `dispatch(msg) → reduce(state, msg) → { state, effects }`. Components render `deriveScreen(state)`, and the runner turns effects into messages.

- **Model** (`src/model`). Pure. `reduce` is the only writer of `State`. `deriveScreen` derives everything shown, the program status and the chat to resume included.
- **Server** (`src/server`). `@nyte-ai/sdk/connect`'s `open` is the one connection: it redials, sends a call again or opens a stream again only when the schema says the method is repeatable, and sends messages through its outbox. Types and method names come from the generated `@nyte-ai/sdk/server`. Never declare a server shape by hand.
- **Effects** (`src/effects`). One handler per `Effect` kind in `runner.ts`. `Ports` are the only way out.
- **UI** (`src/ui`). Components read `useApp().screen()` and dispatch. They decide nothing.
- **App** (`src/app`) is wiring. **Lib** is pure helpers. **Services** is device IO.

Rules:

- A key sends one message. Bind it in a layer in `app/keys.ts`, and decide what it does in `reduce`.
- Build a server call in the model with `call(method, params)`, which checks the params against the SDK. The runner's `call` handler runs it and reports a refusal as a notice.
- The caller makes the ID of what it creates (`Ports.ids`).
- A dialog is state: a list, a prompt, text or a sign-in. `dialogItems` and `dialogFrame` derive what it shows. Add a purpose, never a component.
- A capability the server doesn't have gets no screen. Don't fake it on the client.

The boundaries test enforces these:

- The model imports only lib, itself, `fuzzysort` and SDK types.
- The UI imports no effects, server or services, and the SDK only as types.
- Lib imports nothing above it.
- Nothing imports `@nyte-ai/schema`, `@nyte-ai/plugin`, `@nyte-ai/host` or `@nyte-ai/core`.
- Colours appear only in the theme (`CliTheme`).

## Terminal protocols

- `lib/program-status.ts` (OSC 7501) and `lib/program-resume.ts` (OSC 7577) are the program side of Rex's two protocols. `lib/program-reports.ts` is the only place either is written.
- `runTui` calls `takeResumeToken` before anything is spawned. No child may inherit `OSC7577_TOKEN`.
- The resume command is `nyte --chat <CHAT_ID>`, with `--home` or `--host-url` when the server isn't the default one. A change to those options changes what a terminal runs later, so keep old spellings working.
- Only a quit or Ctrl+C clears the resume record. SIGHUP, SIGTERM and a lost terminal leave it.

## CLI

Load the cli-design skill for how output, options, help, errors and exit codes should read.

- `nyte-tui` takes options only. `flags.ts` parses them and holds the help page.
- Print mode (`print.ts`) writes the answer to stdout and everything else to stderr.
- Fail with `CliError(reason)`. `REASONS` sets the class, exit code and JSON status.
- `resolveMode` decides interactivity and colour. Never read `isTTY`, `CI` or `NO_COLOR` to decide.

## Theme tokens

- The model names tones through `Tone`, a union of `CliTheme` keys. Components draw `theme()[tone]`.
- `foreground` is primary text. `dim` is secondary text. `muted` is for separators and hints.
- A new token goes in `CliTheme`, both defaults and `monochrome()`, and in `TEXT` in the theme test if it colours text.

## Tests

- `pnpm test` runs `test/` in process: model tests run messages through `reduce` over `test/model/fixture.ts`. These start no server and draw no frame.
- Every interaction is a row of `INTERACTIONS` in `e2e/interactions.ts`: what a person does, step by step through `Qa` (`type`, `press`, `command`, `sees`, `seesLine`, `lacks`, `expect`), and what the screen and the server then hold. A new key, command or dialog gets a row. Wait for what a person would see before the next key, never for time.
- `pnpm e2e` plays every row: it builds this checkout's server, runs it with the engine on a home under `/tmp` (`e2e/stack.ts`), gives each row a git repository of its own, and mounts the real app, the tree `mountApp` gives `runTui`, on opentui's test renderer at 100×40 (`e2e/qa.ts`, `e2e/app.ts`). A step that never holds fails with the screen. `NYTE_BIN` skips the build.
- `pnpm qa:show [--step] [--delay <ms>] [<name>...]` plays the same rows on the real TUI, full screen in your terminal, through the renderer `runTui` opens (`openTuiRenderer`), so the theme and size are the terminal's. The window title names the row and step. Your keys don't reach the app: Ctrl+C stops the show, and with `--step` Enter or Space moves on. It is how a person watches what the test checks.
- `pnpm fake` opens the TUI in your terminal against such a server, on a chat whose third message was edited, so it has two branches, with another chat waiting on a question and one with long output. The scripted model plays along with anything written to it (see `packages/agent/src/scripted.ts`). Quitting stops the server and deletes its home.

## Verification

- `pnpm --dir apps/tui test` and `pnpm --dir apps/tui typecheck`.
- To look at a screen by hand, `pnpm fake`. To run it against a home you keep, build the server to a binary of its own (`go build -o <dir>/bin/nyte ./cmd/nyte` from `server/`), run `nyte server run --home <home>` on a home of its own, and open the TUI with `--home <home>`. Never use `~/.nyte` or the `nyte` on PATH.
- `--model scripted/scripted` picks the engine that needs no model. It acts out lines such as `say`, `run`, `edit`, `ask`, `sleep`, `fail` and `delegate`.
- Drive the screen in `tmux` with `send-keys` and `capture-pane`. Set `VISUAL` and `EDITOR` to a script before pressing Ctrl+G, or the user's editor opens.
- Stop every server and session you start.
