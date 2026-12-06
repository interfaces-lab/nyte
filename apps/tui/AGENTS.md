# TUI

- This package builds `nyte-tui`, the full-screen chat and print mode. The `nyte` command is the Go binary in `server/cli`, which execs `nyte-tui` beside it when its first argument is an option.
- The TUI is a client of a running `nyte server` and owns only pixels, keystrokes and device-only work: the clipboard, the external editor, opening a browser. Anything saved or shared is a call to the server.
- The TUI is a Solid app on `@opentui/solid`. `runTui` owns process-long resources.
- `pnpm dev:tui` runs from source against the server of `--home`, `$NYTE_HOME` or `~/.nyte`. No command starts a server.

## Architecture

One loop: `dispatch(msg) → reduce(state, msg) → { state, effects }`. Components render `deriveScreen(state)`, and the runner turns effects into messages.

- **Model** (`src/model`). Pure. `reduce` is the only writer of `State`. `deriveScreen` derives everything shown, the program status and the chat to resume included.
- **Server** (`src/server`). `openLink` is the one connection: it redials, and `follow` resumes a stream from its last cursor. Types and method names come from the generated `@nyte-ai/sdk/server`. Never declare a server shape by hand.
- **Effects** (`src/effects`). One handler per `Effect` kind in `runner.ts`. `Ports` are the only way out.
- **UI** (`src/ui`). Components read `useApp().screen()` and dispatch. They decide nothing.
- **App** (`src/app`) is wiring. **Lib** is pure helpers. **Services** is device IO.

Rules:

- A key sends one message. Bind it in a layer in `app/keys.ts`, and decide what it does in `reduce`.
- Build a server call in the model with `call(method, params)`, which checks the params against the SDK. The runner's `call` handler runs it and reports a refusal as a notice.
- The caller makes the ID of what it creates (`Ports.ids`). Pass `resend` only for calls an ID makes safe to repeat.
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

- `bun test` runs in process. Model tests run messages through `reduce` over `test/model/fixture.ts`. The link test runs over a fake `Server`.
- No test starts a server or draws a frame. Prove a screen by running it, as below.

## Verification

- `pnpm --dir apps/tui test` and `pnpm --dir apps/tui typecheck`.
- To run it for real, build the server to a binary of its own (`go build -o <dir>/bin/nyte ./cmd/nyte` from `server/`), run `nyte server run --home <home>` on a home of its own, and open the TUI with `--home <home>`. Never use `~/.nyte` or the `nyte` on PATH.
- `--model scripted/scripted` picks the engine that needs no model. It acts out lines such as `say`, `run`, `edit`, `ask`, `sleep`, `fail` and `delegate`.
- Drive the screen in `tmux` with `send-keys` and `capture-pane`. Set `VISUAL` and `EDITOR` to a script before pressing Ctrl+G, or the user's editor opens.
- Stop every server and session you start.
