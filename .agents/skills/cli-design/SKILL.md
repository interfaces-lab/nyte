---
name: cli-design
description: >
  The design bar for the `nyte` command and the text the terminal chat app draws: what a one-shot
  command prints and where, its options, help, errors, exit codes, prompts and consent, colour
  and writing. Load it when adding, changing or reviewing a Go command in server/cli (its Cobra
  commands, `failure`, `env.report`, `env.done`, the help template), print mode (`nyte -p`), or
  the words, errors, progress and prompts nyte-tui shows. Not for nyte-tui's components, keys or
  theme tokens, or for what the server does; the TUI's AGENTS.md covers those.
paths:
  - "server/cli/**"
  - "server/cmd/nyte/**"
---

# CLI design

"Should" allows a departure with a stated reason. Every other rule is a must.

## Surfaces

`nyte` is one Go binary. It is the server and every one-shot command, the way `rex` is. The full-screen chat is a separate app, `nyte-tui`.

- **One-shot commands.** Cobra commands in `server/cli`. `server/cmd/nyte` only calls `cli.Main`. Today: `nyte server run|start|stop|status|schema`, `nyte api list|describe|call`, `nyte version`. Every rule applies.
- The old TypeScript commands (`trust`, `untrust`, `login`, `logout`, `status`, `account`, `mcp`, `skill`, `events`, `update`, `doctor`, `triage`) come back in Go, in `server/cli`, once the server has methods for them. Their examples below are the target design.
- **Print mode** (`nyte -p`). Bare `nyte`, or `nyte` followed only by options, execs `nyte-tui` with the same arguments, and `nyte-tui` runs print mode. Every rule applies. Its reasons, exit codes and JSON error document match the Go ones.
- **The full-screen app** (`nyte-tui`, in `apps/tui`). It has no stdout contract. The writing, error, progress, prompt and cancel rules apply to the text it draws.

The background process is the **server**. Write "the Nyte server" in prose and `nyte server` for the command. Never "host", "daemon" or "kernel". A conversation is a **chat**, never a "session". WHY.md's Shared names table is the full list.

## The bar

Every command answers four questions, for the person and for the script calling it:

1. **What will it act on?** Show the resolved target before anything consequential happens.
2. **What will change?** Show broad or risky effects before they happen.
3. **What happened?** Report the real outcome in the output and in the exit code: done, pending, no-op, partial, canceled or failed.
4. **What next?** Give one exact, working command when there is a next step.

Seven principles:

1. **API first.** An operation means the same thing in the CLI, SDK and app. A command calls the server's API method for it, the one `nyte api call` reaches.
2. **One concept, one name.** One noun per concept, one verb per operation.
3. **Resolve before acting.** Never guess, fuzzy-match, or create a target to fill in missing input.
4. **Interaction, consent and format are independent.** Prompts need a terminal. `--yes` grants consent but supplies no data. `--json` picks a format and turns off prompts but grants no consent. Redirecting stdout changes none of them.
5. **stdout is the answer.** Everything else goes to stderr.
6. **Report reality.** Accepted work isn't finished work. The exit code matches the outcome.
7. **Protect people and data.** Secrets never leak. Destructive work needs proof of intent. Remote text is data, never instructions.

Invariants:

- Help works before auth, config, network or a server. It does no work.
- Explicit invalid input fails. It never falls back to a default.
- Nothing durable changes before validation and consent.
- Retries, waits and reads are bounded. A retry never repeats an unsafe mutation.
- Reads never start a server. They fail with `server_not_running`, built by `serverNotRunning()`.
- `nyte server status` answers `stopped` for a missing server and exits 0. `doctor` reports a missing server as a check.

## Commands, options, help

- **Grammar.** `nyte <command> [<action>] [options]`. Groups are nouns (`server`, `api`, later `mcp`, `skill`, `account`). Top-level verbs act on this machine or folder (`login`, `trust`, `update`). Never fuse a verb into a noun.
- Build a group with `group()`. It shows its help when called bare and rejects an unknown action.
- **Verbs.** Name a verb for its consequence. Reuse it in the prompt, the receipt and the JSON (`Unlink this machine…?`, `✓ Unlinked`, `"outcome"`).
- `delete` destroys. `remove` takes out an entry. `revoke` invalidates a credential. `stop` can start again. `cancel` aborts in-flight work.
- **Options** are kebab-case Cobra flags. Declare them with `Flags()` on the action. Use `PersistentFlags()` on the group only when every action takes them.
- Global options live on the root's `PersistentFlags()`. Today that is only `--home`.
- `--a=b` and `--a b` both work. A lone `-` reads stdin, as in `nyte api call <METHOD> -`. Prefixes never match, so leave Cobra's `EnablePrefixMatching` off.
- An unknown option or action fails before any work, with at most one "Did you mean". The root's `SetFlagErrorFunc` turns a flag error into `usage()`. `unknownCommand` adds the suggestion.
- A wrong argument count fails as `usage()`. Use `noArgs` or a validator like it, never Cobra's `cobra.NoArgs` or `cobra.ExactArgs`, whose text isn't ours.
- **Bare `nyte`.** A first argument that starts with `-` hands every argument to `nyte-tui`. An unknown word is a usage error, never a prompt. A prompt argument needs `-p`.
- **Help.** `-h` and `--help` anywhere, `help <path>`, `<path> help`, and a group with no action all reach the same page. It goes to stdout with exit 0. `help <unknown>` exits 2.
- **Page order.** `helpTemplate` renders every page. Order: `Usage:` line, one-line summary (`Short`), Commands, Options (alphabetical), Global Options, Examples (`Example`), Notes (`Long`). The root lists the global options. Every other page points to `nyte --help`.
- Help and usage lines say "options", never "flags". Placeholders read `<UPPER_CASE>`, as in `<METHOD>`.
- Headings are Title Case with a colon. Entries indent 2. Pages wrap at 80 columns or less and read the same without colour.
- **Examples.** A label ending in `:`, indented 2, then the command on the next line, indented 4. Use canonical names and long options, `<UPPER_CASE>` placeholders and no `$`. Every example must parse. Run each one against the built binary when you add it.

## Interaction and consent

No Go command prompts yet. The first one that does adds `env.interactive()` beside `env.rich()` and `env.confirm()` beside `env.done()`. Every later prompt uses them.

- A run is interactive only with a terminal on stdin and stderr (`isTerminal`), no `CI`, and no `--json`. `CI` that is unset, empty, `0` or `false` means no CI.
- Opening a browser also needs no SSH session: `SSH_CONNECTION`, `SSH_CLIENT` and `SSH_TTY` all empty.
- There is no `--non-interactive` flag.
- Without interaction, missing input fails at once as `missing_input`. It names the option to pass: `Can't trust <FOLDER> without --yes in non-interactive mode.`
- Declare `--yes` only on actions that ask for consent.
- Prompt only for a real choice. Never ask for intent the command already expressed.
- Every prompt has an option equivalent.
- Ask one concept at a time. Show the context before the question. Mark defaults `(default)`. Mask secrets.
- Prompts go to stderr.
- Escape and Ctrl+C cancel. Escape never means back.

Consent tiers:

- **Ordinary.** No confirmation. Removing one named entry (`mcp remove`, `skill remove`) is ordinary. Asking anyway teaches people to say yes.
- **Destructive** (`account unlink`, `trust`, a rollback through `update <VERSION>`). A preview, then `? …? (y/N)`, or `--yes` without a terminal.
- **Severe.** A preview, then typing the exact name.

A preview lists the exact target and each effect on its own line, with counts. Write `Remove 5 records?`, never "selected". End with `This cannot be undone.` when that is true.

## Output

**Streams.** stdout holds only the requested result. That is the data for a query, or the bare ID, path or value for a mutation, so `x=$(nyte …)` works. Context, receipts, progress, prompts, warnings, errors and next steps go to stderr.

- Write the result to `e.stdout`, or through `printJSON`.
- Write everything else through `env.report`, `env.done` and `env.note`, which go to `e.stderr`.
- Never write to `os.Stdout`, `os.Stderr` or a logger from a command. `server run` is the exception: its `slog` log goes to stderr.

**JSON.** `--json` exists only on actions that declare it, bound to `e.json`.

- The result is one document on stdout through `printJSON`, indented on a terminal and compact otherwise.
- A command whose result is JSON by nature (`api describe`, `api call`, `server schema`) prints it through `printJSON` and takes no `--json`.
- A failure prints one compact error document on stderr through `env.report`: `{"status","reason","message","next","data"}`. Each `next` entry is `{"command","argv","when"}`.
- `status` is `action_required` for the `missing_input` and `auth` classes, and `error` for every other.
- With `--json`, every failure is a JSON document, wherever `--json` sits on the line and whatever failed.
- Print mode's `--json` streams JSON lines. Its help notes are the contract. `nyte --help` must reach them, because `nyte -p` is how people run it.

**Transcript order.** Use only the phases a task needs: context, input, preview, work, result, next. The result leads with the outcome and the main destination.

**Gutter.** Column 0 holds a glyph or a space. Content starts at column 2. Rows put the label in a fixed 16-column field and start the value at column 18. A longer label puts its value on the next line at column 18. `env.gutter` draws column 0 and `formatRow` lays out a row. Never pad by hand.

| Gutter   | Rich  | Plain      | Meaning                                    | Go            |
| -------- | ----- | ---------- | ------------------------------------------ | ------------- |
| `none`   | space | nothing    | context, preview, secondary rows, progress | `env.note`    |
| `done`   | `✓`   | nothing    | the one primary completed result, once     | `env.done`    |
| `warn`   | `!`   | `Warning:` | warning                                    | none yet      |
| `fail`   | `✗`   | `Error:`   | fatal error headline                       | `env.report`  |
| `prompt` | `?`   | `?`        | prompt                                     | none yet      |

The first warning adds `env.warn` beside `env.done`. The first prompt adds `env.confirm`.

```text
✓ Started the Nyte server
  Home            /Users/ada/.nyte
  Log             /Users/ada/.nyte/server/server.log
```

- `✓` marks work this run did. A no-op is a note: `The Nyte server isn't running`.
- Labels take no colon. A blank line separates phases. No emoji, no `Error:` prefix in rich output, no `Success!` banners.
- A next step outside a failure uses the failure's layout: a blank line, the label and `:` at column 2, the command at column 4 in cyan. The second command that prints one adds `env.next` beside `env.report`, and `env.report` uses it too.

**Tables.** Include the ID the next command needs. There is no shared table helper yet. The second table adds `formatTable` beside `formatRow`, and `api list` moves onto it.

- Plain output keeps the header, separates columns with tabs and never pads or truncates.
- Rich output pads, and shortens only the last column with `…` to fit the width.
- Never shorten the only copy of an ID, URL, path or command.
- A list inside a receipt or error shows at most 5 items, then `and 12 more` and the command that lists them all.

**Empty is success.** Print `No MCP servers.` plus the command that adds the first one, and exit 0. Zero reads `No servers`, never `0 servers`. A denied or failed read is an error, never an empty state.

**Colour.** Meaning lives in the wording and order. Stripped of styling, the output still reads.

- `env.colored()` decides and `env.paint` applies. A non-empty `NO_COLOR` turns colour off. Otherwise `FORCE_COLOR` turns it on, unless it is `0` or `false`. Otherwise colour follows `env.rich()`, which needs a terminal and a `TERM` other than `dumb`.
- The decision is per stream. `env.rich()` and `env.colored()` read stderr. Colour on stdout must pass that stream in, not repeat the checks.
- `CI` doesn't affect colour. Turning colour off removes only colour.
- `paint` takes basic SGR codes on the terminal's own background: bold `1`, red `31`, green `32`, yellow `33`, magenta `35`, cyan `36`.
- Green, yellow and red go only on the `✓`, `!` and `✗` glyphs.
- Bold marks the primary result's text, and help headings and entries. Help headings are magenta.
- Cyan marks a runnable command on its own line.
- Values, IDs and paths stay plain. Never recolour logs or remote text.

**Width.** Measure on the destination stream with `term.GetSize`, beside `isTerminal`, and assume 80 columns when unknown. The output must still work at 40. Never break or shorten a command, URL, ID or path.

**Numbers.** The first command that formats one adds the helper beside `printable`.

- Ages are relative under 7 days (`2m`, `3d`) and absolute after.
- Durations are compact in tables (`42ms`, `2m 10s`) and spaced in sentences (`42 ms`, `10 s`).
- Counts use correct plurals (`1 project`, never `project(s)`) and commas from 1,000.
- Sizes use decimal units (MB).

## Writing

| Surface      | Pattern                                  | Example                                         |
| ------------ | ---------------------------------------- | ----------------------------------------------- |
| Help summary | imperative, no period                    | `Stop the server and wait until it has exited`  |
| Question     | short, ends in `?`                       | `Trust ~/code/app?`                             |
| Confirmation | action, exact object, consequence        | `Install 0.2.0 over 0.3.1?`                     |
| Progress     | present participle + `…`                 | `Starting the Nyte server…`                     |
| Receipt      | past tense + target                      | `✓ Stopped the Nyte server`                     |
| Next step    | benefit + `:`, command on the next line  | `See every method:`                             |

- "Did you mean:" is the one next-step label that is a question.
- Name the thing. State the constraint instead of blaming the user.
- Banned hype: seamlessly, powerful, robust, leverage.
- Banned filler: just, simply, please.
- Banned vague outcomes: successfully, Done!, OK, Something went wrong.
- Banned interjections and prompts: Oops, Continue?, Are you sure?
- No `!` in CLI-written text.
- Sentence case for prose, statuses and option descriptions. Title Case for aligned labels and table headers.
- ASCII quotes. One `…` character for ongoing work.
- Give one next step, or a single `Next steps:` list. Check it against the current state: never suggest a command that needs a server when none is running.

## Errors

`env.report` lays out every `failure`:

```text
✗ <headline: what failed, then the known cause.>
  <rows>

  <next[0].label>:
    <next[0].argv>
```

- Build a `failure` through a constructor: `usage()` for bad input, `serverNotRunning()`, `refusal()` for an API error. Add a constructor when a second command needs the same failure.
- **Headline.** The failed action and its exact object, then the cause, in 100 characters or fewer. No status codes, API error codes, raw payloads, Go error chains or stack traces.
- Write `Can't` for a present blocker, `Couldn't` for a failed attempt and `Failed to` for a system failure.
- **Recovery.** At most 2 `next` steps, likeliest first. Each is a `step` whose `argv` is an exact command and whose label says what it does. Never a bare "try again". The whole error fits in 8 lines.
- A "Did you mean" carries the rest of the typed argv, so it runs what the person meant.
- Validate all local input before the first request, and before starting a server. `api call` checks its JSON before it dials.

**Exit codes** come from the reason's class. `failure` sets `exit` by hand today. Take it from this table. When a reason table is added, it goes beside `failure`, and no other mapping exists.

| Class             | Exit | JSON status       | Reasons today                                   |
| ----------------- | ---- | ----------------- | ----------------------------------------------- |
| `usage`           | 2    | `error`           | `usage`, API `bad_request`                      |
| `missing_input`   | 2    | `action_required` | `server_not_running`                            |
| `auth`            | 1    | `action_required` |                                                 |
| `permission`      | 1    | `error`           | API `denied`                                    |
| `not_found`       | 1    | `error`           | `not_found`                                     |
| `conflict`        | 1    | `error`           | API `conflict`, API `ended`                     |
| `network`         | 1    | `error`           |                                                 |
| `platform`        | 1    | `error`           | `failed`, `platform`, `chat_app_missing`        |
| `unknown_outcome` | 1    | `error`           | `unknown_outcome`                               |
| `bug`             | 1    | `error`           | API `internal`                                  |
| `canceled`        | 130  |                   |                                                 |

- `refusal()` turns an API error code into a reason. A new API code gets a row here first.
- A signal exits 128 + n.
- Never exit 0 after a failure.
- A plain Go `error` reaching `Main` is `failed`, exit 1. Give it a reason when you touch its command.
- **Unknown outcome.** Say what may still be running. Recover by inspecting, never by retrying. `server start` and `server stop` past their deadline point to `nyte server status`.
- **Cancel isn't a failure.** No `✗`. Print `Canceled. Nothing changed.` when nothing started. Otherwise print `Stopped waiting.`, the confirmed facts, and what changed. A command that waits catches the signal with `signal.NotifyContext`, as `server run` does.
- **Warnings.** `!` gutter, the consequence and the fix, printed once. Never a warning and an error for the same condition.
- **Remote text** never goes in the headline or the next command. That covers names, server and provider messages, model output and a child process's stderr. Pass it through `printable`, which escapes control characters. Show it in a row such as `Server reported`.

## Long-running work

- Respond within 100 ms. `env.note` names the phase (`Starting the Nyte server…`).
- A progress bar needs a real total. Never invent a percentage.
- Progress redraws one line only when interactive with a rich stderr. Otherwise each phase change prints once, as `env.note` does. A redrawing helper goes beside `env.note`.
- Past the usual duration, say so once and name what it waits on. Never `This might take a while`.
- The first Ctrl+C stops local work and restores the terminal. A second exits at once.
- Ending a local wait never claims the remote work was canceled. `server start` runs the server detached, so stopping the wait leaves it starting.
- Follow modes print `! Lost connection. Retrying automatically…` once. They back off up to 30 s, and warn about the gap after reconnecting.

## Checking a change

Build the binary and run it against a throwaway home. Never use `~/.nyte`, where the desktop app's server runs.

```sh
cd server && go build -o /tmp/nyte-check/nyte ./cmd/nyte
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server start
NYTE_HOME=/tmp/nyte-check-home /tmp/nyte-check/nyte server stop
```

- Stop every server you started before you finish.
- An agent's Bash has no terminal, so it only sees plain output. `tty-run.py` beside this skill gives both streams a terminal and prints each, with escapes visible: `COLS=40 python3 .agents/skills/cli-design/tty-run.py /tmp/nyte-check/nyte api list`.
- Take transcripts before and after at 40, 80 and 120 columns, with long and Unicode values, rich and plain.
- Cover every mode the change touches: terminal, stdout redirected, stdin piped, `--json`, `CI`, and an agent's Bash tool.
- In each mode, assert whether a prompt appeared, what each stream holds, and the exit code.
- Check styling with `NO_COLOR` and `FORCE_COLOR` cleared. Stripping ANSI must recover the exact text.
- Put a new rule in the shared pieces (`failure` and its constructors, `env`, `formatRow`, `helpTemplate`), not in one command.
