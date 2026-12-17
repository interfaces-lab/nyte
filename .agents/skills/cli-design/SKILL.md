---
name: cli-design
description: >
  Contract for the Go `nyte` CLI (`server/cli`) and `nyte-tui` print mode (`nyte -p`): streams,
  options, help, errors, exit codes, colour, and TTY testing. Not for TUI components/keys/theme
  (see `apps/tui/AGENTS.md`).
paths:
  - "server/cli/**"
  - "server/cmd/nyte/**"
---

# CLI design

## Where things live

- `nyte` is one Go binary: `server/cmd/nyte` calls `cli.Main`, and the Cobra commands live in `server/cli`. Bare `nyte` or `nyte -*` execs `nyte-tui`, whose print mode (`nyte -p`) keeps Go's exit codes and JSON error shape (`apps/tui/src/cli/errors.ts`).
- Shared behaviour lives in `cli.go`, not in a command: `failure` and `report` for errors and their JSON, `env` for output and colour, `formatRow`, `group` and `helpTemplate`.
- `golangci-lint` and `commands_test.go` hold the mechanical rules: output only through `env`, argument checks, option names, help on stdout within 80 columns, examples that parse, and each reason's exit code. Their messages name the fix.

## Words

- Say "the Nyte server" (never host, daemon or kernel), "chat" (never session) and "options" (never flags).
- Placeholders are `<UPPER_CASE>`. Use sentence case; Title Case only for aligned labels, table headers and help headings.

## Commands and options

- Grammar: `nyte <command> [<action>] [options]`. Make a noun with `group()`, which shows help when called bare and rejects unknown actions.
- A lone `-` reads stdin.
- Give `--json` to an action whose result is data. Commands that only ever print JSON (`api describe`, `api call`, `server schema`) take none.
- Declare `--yes` only on destructive actions. There is no `--non-interactive`.

## Output

- stdout holds only the requested result. Everything else goes to stderr: a receipt with `done`, a note with `note`, a warning with `warn`, a failure as a `*failure`. `✓` marks work done, so a no-op is a note.
- An empty result exits 0 and says `No <items>.`, never `0 <items>`.
- Never truncate the only copy of an ID, URL, path or command. Nothing measures the terminal, so output has to read at 40 columns.

## Interactivity and colour

- Prompt only when stdin and stderr are terminals, `CI` is unset, empty, `0` or `false`, and `--json` is off; `pair` has the check. Opening a browser also needs `SSH_CONNECTION`, `SSH_CLIENT` and `SSH_TTY` empty.
- Without a terminal, missing input fails at once as `missing_input`, naming the option to pass.
- `coloredOn` decides colour per stream and `paint` applies it. `CI` doesn't turn colour off.
- Basic SGR only: bold `1`, red `31` for `✗`, green `32` for `✓`, yellow `33` for `!`, cyan `36` for commands to run and `?`. Values, IDs, paths and remote text stay plain.

## Errors and exit codes

- Return a `*failure` for anything the user can act on: `usage` or `usageFor` for bad input, `unreachable` when the server can't be reached, `refusal` when it refuses a call. A plain Go error reaching `Main` becomes "nyte failed before it could finish", exit 1.
- Exit 2 for `usage`, `bad_request`, `missing_input` and `server_not_running`. Exit 130 for `canceled`, which prints as a note. Exit 1 for every other reason.
- Check local input before dialing or starting anything. Reads never start a server: `server status` prints `stopped` and exits 0.
- A headline is at most 100 characters and names the failed action, its object and the cause: `Can't` for a blocker, `Couldn't` for a failed attempt, `Failed to` for a system failure. No raw status codes or stack traces. At most 2 `next` steps and 8 lines in all.
- Escape remote text with `printable`, and keep it out of headlines and `next` commands.
- An unknown outcome, such as `server start` or `stop` past its deadline, points to `nyte server status`, never to a retry.

## Checking a change

Build a throwaway binary and run it against a throwaway home, never `~/.nyte`. Stop every server you start:

```sh
cd server && sh scripts/vt.sh go build -o /tmp/nyte-check/nyte ./cmd/nyte
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server start
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server stop
```

- An agent's shell has no terminal. See rich output with `COLS=40 python3 .agents/skills/cli-design/tty-run.py /tmp/nyte-check/nyte <args>`, at 40 and 80 columns.
- Check every mode you touched: terminal, redirected stdout, piped stdin, `--json`, `CI`, and `NO_COLOR` and `FORCE_COLOR`. Stripping the ANSI codes must give back the exact plain text.
