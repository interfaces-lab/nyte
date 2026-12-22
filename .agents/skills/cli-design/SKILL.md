---
name: cli-design
description: >
  Contract for the Go `nyte` CLI (`server/cli`) and `nyte-tui` print mode (`nyte -p`): streams,
  options, help, errors, exit codes, color, and TTY testing. Not for TUI components, keybindings,
  or themes (see `apps/tui/AGENTS.md`).
paths:
  - "server/cli/**"
  - "server/cmd/nyte/**"
---

# CLI design

## Layout

- `nyte` is a single Go binary (`server/cmd/nyte` calls `cli.Main`; Cobra commands live in `server/cli`). Bare `nyte` or `nyte -*` execs `nyte-tui`, whose print mode (`nyte -p`) matches the Go CLI's exit codes and JSON error schema (`apps/tui/src/cli/errors.ts`).
- Shared behavior belongs in `cli.go`, not duplicated across commands: `failure` and `report` for errors/JSON, `env` for output and color, plus `formatRow`, `group`, and `helpTemplate`.
- `golangci-lint` and `commands_test.go` enforce mechanical rules: writing only through `env`, argument validation, option naming, help output on stdout within 80 columns, and parseable examples.

## Terminology

- Use "the Nyte server" (not host, daemon, or kernel), "chat" (not session), and "options" (not flags).
- Format placeholders as `<UPPER_CASE>`. Use sentence case; reserve Title Case for aligned labels, table headers, and help headings.

## Commands and options

- Grammar: `nyte <command> [<action>] [options]`. Define nouns with `group()`, which prints help when invoked bare and rejects unknown subcommands.
- A standalone `-` reads stdin.
- Add `--json` to commands that return structured data. Commands that exclusively output JSON (`api describe`, `api call`, `server schema`) omit `--json`.
- Use `--yes` only on destructive commands. Do not add `--non-interactive`.

## Streams and output

- Write only requested data to stdout. Send everything else to stderr: completion receipts (`done`), notes (`note`), warnings (`warn`), and failures (`*failure`). `✓` indicates completed work; report no-ops via `note`.
- Empty results exit `0` and print `No <items>.` (never `0 <items>`).
- Never truncate the sole copy of an ID, URL, path, or command. Output must remain legible at 40 columns without querying terminal width.

## Interactivity and color

- Prompt only when stdin and stderr are TTYs, `CI` is unset/empty/`0`/`false`, and `--json` is off (see `pair`). Opening a browser additionally requires `SSH_CONNECTION`, `SSH_CLIENT`, and `SSH_TTY` to be empty.
- Without a TTY, missing required input fails immediately with `missing_input` and names the option to pass.
- `coloredOn` determines color per stream and `paint` applies it. `CI` does not disable color.
- Restrict ANSI formatting to basic SGR: bold (`1`), red (`31`) for `✗`, green (`32`) for `✓`, yellow (`33`) for `!`, cyan (`36`) for runnable commands and `?`. Keep values, IDs, paths, and remote text unstyled.

## Errors and exit codes

- Return `*failure` for actionable errors: `usage` / `usageFor` for invalid input, `unreachable` when the server cannot be contacted, `refusal` when the server rejects a call. Plain Go errors reaching `Main` print `"nyte failed before it could finish"` with exit code `1`.
- Validate local arguments before dialing or starting processes. Read-only commands never start a server (`server status` prints `stopped` and exits `0`).
- Error headlines are <= 100 characters and state the failed action, target, and cause: `Can't` (precondition blocker), `Couldn't` (failed attempt), `Failed to` (system error). Omit raw status codes and stack traces. Limit output to 2 `next` steps and 8 total lines.
- Sanitize remote text with `printable` and exclude it from headlines and `next` commands.
- Indeterminate outcomes (such as `server start` or `stop` timing out) direct the user to `nyte server status`, never a blind retry.

## Verification

Build a temporary binary and run against an isolated home directory (never `~/.nyte`). Stop all servers you start:

```sh
cd server && sh scripts/vt.sh go build -o /tmp/nyte-check/nyte ./cmd/nyte
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server start
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server stop
```

- Agent shells have no TTY. Test formatted TTY output at 40 and 80 columns via `COLS=40 python3 .agents/skills/cli-design/tty-run.py /tmp/nyte-check/nyte <args>`.
- Verify every affected mode: TTY, redirected stdout, piped stdin, `--json`, `CI`, `NO_COLOR`, and `FORCE_COLOR`. Stripping ANSI escape sequences must match plain-text output byte for byte.
