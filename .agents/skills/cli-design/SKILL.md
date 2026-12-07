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

## Surfaces and naming

- `nyte` is one Go binary (`server/cmd/nyte` calls `cli.Main`; Cobra commands live in `server/cli`). Bare `nyte` or `nyte -*` execs `nyte-tui`; print mode (`nyte -p`) matches Go's reasons, exit codes, and JSON error shape.
- Say "the Nyte server" (never host/daemon/kernel), "chat" (never session), and "options" (never flags). Use `<UPPER_CASE>` placeholders and sentence case (Title Case only for aligned labels, table headers, and help headings).

## Commands, options, and help

- Grammar: `nyte <command> [<action>] [options]`. Build noun groups with `group()` (bare call shows help, rejects unknown actions).
- Use kebab-case `Flags()` on actions; use `PersistentFlags()` only on root (`--home`) or when every action in a group takes them. Leave `EnablePrefixMatching` off. A lone `-` reads stdin.
- Validate arg counts with `noArgs` or custom validators returning `usage()`, never `cobra.NoArgs`/`cobra.ExactArgs`. Unknown flags/commands fail before work with at most one "Did you mean" carrying the typed argv.
- Help (`-h`, `--help`, `help <path>`, `<path> help`, bare group) does no work, renders via `helpTemplate` to stdout (<=80 cols), and exits 0 (`help <unknown>` exits 2). Examples must parse against the built binary.

## Streams, JSON, and layout

- **stdout** holds only the requested result (`e.stdout` or `printJSON`, indented on TTY, compact otherwise). **stderr** holds receipts, notes, progress, prompts, warnings, errors, and next steps via `env.report`, `env.done`, `env.note` (never `os.Stdout`/`os.Stderr`; `server run`'s `slog` is the only exception).
- Add `--json` (`e.json`) only to actions that declare it; inherently JSON commands (`api describe`, `api call`, `server schema`) take no `--json`. Under `--json`, every failure prints compact JSON on stderr: `{"status","reason","message","next","data"}` (`next`: `[{"command","argv","when"}]`; `status` is `action_required` for `missing_input`/`auth`, else `error`).
- **Gutter:** use `env.gutter` and `formatRow` (never hand-pad). Col 0 holds `✓` (done), `!` (warn), `✗` (fail), `?` (prompt), or space (note); col 2 holds content; col 18 holds row values. Plain mode drops `✓` and prefixes `Warning:` / `Error:`. `✓` marks work done; no-ops use `env.note`.
- Empty results exit 0 (`No <items>.`, never `0 <items>`). Never truncate the only copy of an ID, URL, path, or command. Measure width via `term.GetSize` (default 80, usable at 40).

## Interactivity, consent, and colour

- Interactive requires a TTY on stdin and stderr (`isTerminal`), no `CI` (unset/empty/`0`/`false` = not CI), and no `--json`. Opening a browser also requires `SSH_CONNECTION`, `SSH_CLIENT`, and `SSH_TTY` empty. No `--non-interactive` flag.
- Declare `--yes` only on destructive actions. Without a terminal, missing input fails at once as `missing_input` naming the required option.
- Colour is decided per stream by `env.colored()` and applied by `env.paint`: `NO_COLOR` off -> `FORCE_COLOR` (unless `0`/`false`) on -> `env.rich()` (TTY and `TERM != dumb`). `CI` does not turn colour off.
- Use basic SGR only: bold `1`, red `31` (`✗`), green `32` (`✓`), yellow `33` (`!`), magenta `35` (help headings), cyan `36` (runnable commands). Keep values, IDs, paths, and remote text plain.

## Errors and exit codes

- Build failures through constructors (`usage()`, `serverNotRunning()`, `refusal()`), never plain Go errors reaching `Main` (which fall back to `failed`, exit 1). Validate local input before dialing or starting anything. Reads never start a server (`serverNotRunning()`; `server status` prints `stopped` and exits 0).
- Headlines: <=100 chars, failed action + object + cause (`Can't` blocker, `Couldn't` failed attempt, `Failed to` system failure), no raw status codes or stack traces. At most 2 concrete `next` steps, <=8 lines total. Escape remote text with `printable` and never put it in headlines or `next` commands.
- Put shared behaviour in `failure`, `env`, `formatRow`, and `helpTemplate`, not per command.

| Class | Exit | JSON status | Reasons |
| --- | --- | --- | --- |
| `usage` | 2 | `error` | `usage`, API `bad_request` |
| `missing_input` | 2 | `action_required` | `server_not_running` |
| `auth` | 1 | `action_required` | |
| `permission` | 1 | `error` | API `denied` |
| `not_found` | 1 | `error` | `not_found` |
| `conflict` | 1 | `error` | API `conflict`, API `ended` |
| `network` / `platform` / `unknown_outcome` / `bug` | 1 | `error` | `failed`, `platform`, `chat_app_missing`, `unknown_outcome`, API `internal` |
| `canceled` | 130 | | (not a `✗` failure; signals exit `128 + n`) |

- Never exit 0 after a failure. Unknown outcomes (e.g., `server start`/`stop` past deadline) point to inspection (`nyte server status`), never retry.

## Checking a change

Build and test against a throwaway home (never `~/.nyte`); stop every server you start:

```sh
cd server && go build -o /tmp/nyte-check/nyte ./cmd/nyte
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server start
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server stop
```

- Agent Bash has no TTY. Inspect rich/ANSI output with `COLS=40 python3 .agents/skills/cli-design/tty-run.py /tmp/nyte-check/nyte <args>` at 40, 80, and 120 columns.
- Check every mode touched: TTY, redirected stdout, piped stdin, `--json`, `CI`, and `NO_COLOR`/`FORCE_COLOR` (stripping ANSI must recover the exact text).
