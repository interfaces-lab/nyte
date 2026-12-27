# Agent evals

Replays failures from real Nyte chats. Claude Code (`claude -p`, on your subscription) runs the model loop; the system prompt, tools, skills and `AGENTS.md` are Nyte's. Change the environment, run again, compare the score.

## Run

```sh
node evals/agent/run.ts                                   # every case once
node evals/agent/run.ts --case smoke-typo,smoke-answer --repeat 5 --parallel 4 --label before
node evals/agent/run.ts --case smoke-typo --dry           # print the prompt and tool names only
node --test 'evals/agent/{lib,tools}/*.test.ts'           # the harness's own tests
```

Other flags: `--model` (default `claude-opus-5-5`), `--effort` (Claude Code's default when left out), `--judge-model` (default `sonnet`), `--env`.

- `results/<label>/summary.json` has the score: the mean of the cases' pass rates. An attempt that ends in `error` (rate limit, broken setup, no verdict from the judge) is left out of the rate and listed.
- `results/<label>/<case>/<i>/` keeps `trace.jsonl` (messages and tool calls), `main.transcript.jsonl`, `main.prompt.md`, `final.md`, `changes.diff` and `attempt.json` (check results).
- In the same folder, `workspace` links to the workspace, `/tmp/w/<random>/<project>`, and `run` to the harness's files, where `trace.jsonl` grows while the attempt runs. The agent sees no path with the label or the case in it.
- A run with the same label replaces the results and what they link to, so don't share a label between runs that overlap.

## Try a change

```sh
cp -R evals/agent/env evals/agent/env-candidates/x
# edit env-candidates/x, then
node evals/agent/run.ts --env evals/agent/env-candidates/x --label x --repeat 5
```

An env folder is copied when a run starts, so later edits don't reach that run.

| In `env/` | Is |
| --- | --- |
| `tools.json` | Tool names, descriptions and schemas. What the tools do is in `tools/`, shared by every env |
| `sections/<order>-<id>.md` | A prompt section with fixed text; a new file adds a section. `.` in the ID stands for `/` |
| `skills.txt` | The home's skills, as the prompt lists them |
| `skills/<name>/` | The text of a home skill. A listed skill without a folder is read from the real home. A folder that isn't listed is added to `~/.agents/skills` |
| `behaviour.json` | How tools act; optional, see below |
| `overlay/` | Files copied over each workspace, such as `AGENTS.md` or `.agents/skills/...`, and committed there |

`behaviour.json` toggles, the first value being the default and what Nyte does today:

| Toggle | Values |
| --- | --- |
| `await_job_ids` | `await` with the ID of a shell job: `error` refuses it as no chat ID; `redirect` refuses it and points to `job`; `accept` waits for the job, whose result then doesn't arrive as a message |
| `parallel_calls` | `all` runs every call of one message at once; `reads` does so only for `Read`, `list`, `web_search`, `web_fetch`, `thread_list` and `read_agent`, and runs the others one by one in the order they were sent, as Claude Code does with its own tools |

The project context, the project's skills and the workspace root are generated from the workspace.

## Add a case

`cases/<id>/case.json`:

| Field | |
| --- | --- |
| `id`, `title`, `category`, `source` | `id` is the folder's name; `source` is the chat IDs it comes from |
| `workspace` | `{ "kind": "fixture", "dir": "files" }`, or `{ "kind": "repo", "commit": "HEAD" }` for a clone of this repository without uncommitted changes |
| `project` | The workspace folder's name; `app` by default, `nyte` for a repo |
| `cwd` | A folder below the workspace for the agent to work in |
| `replay` | `{ "chat", "before" }`: starts from a real chat, just before one of its user messages. See below |
| `turns` | The user's messages. While jobs or subagents still run after a turn, the harness waits, up to the time limit, and sends each report as a message, as Nyte does; then comes the next turn |
| `answers` | Answers to `question`, one per question asked. When they run out, the user dismisses it |
| `search` | What `web_search` answers |
| `timeout_s` | For the whole conversation, 600 by default. Running out during a turn, or with turns left, is a failure. A job that never ends uses all of it |
| `max_calls` | Ends the conversation 5 s after the main agent sent this many calls, without failing it. A call still running then is in the trace. The cost of a turn cut short isn't known and shows as $0.00 |
| `omit_sections` | Section IDs to leave out, such as `["mcp/servers"]` |
| `overlay` | `false` keeps the env's overlay out |
| `checks`, `judge` | Below. All have to hold |

Optional beside it:

- `setup.sh`, `teardown.sh`: run with `/bin/sh` in the workspace, before the first turn and after the checks. They get `EVAL_RUN` (the folder around the workspace, `runDir` in `check.ts`, which the agent can see) and the agent's `HOME` and `PATH`. Changes are measured from the state `setup.sh` leaves.
- `home/`: copied, and becomes the agent's `HOME`. `bin/`: copied, and comes first on its `PATH`.
- `check.ts`: exports `check(run: CheckRun): CheckResult[] | Promise<CheckResult[]>`, with the types from `lib/checks.ts`. `readSteps(run)` of `lib/steps.ts` groups the calls by the message that sent them. `endedBefore(first, then)` says whether one had ended before the other began.

Lint and format skip `files/`, `home/` and `bin/`.

### Checks

Patterns are JavaScript regular expressions with `m` on; start one with `(?i)` to ignore case. Paths are globs or folders. Every check takes a `label`; those on calls and replies take `turn` (from 1); those on commands and tools take `agent`: `main` or `subagents`.

| Type | Fields | Holds when |
| --- | --- | --- |
| `command`, `no_command` | `pattern` | a shell command matched, or none did |
| `tool_used` | `name`, `min`, `max` | calls are within the bounds, at least 1 by default |
| `tool_not_used` | `name` | it was never called |
| `tool_input_matches`, `tool_input_not_matches` | `name`, `pattern` | a field of a call's input matched, or none did |
| `before` | `first`, `then` | `first` came before the first `then`, or there was no `then` |
| `after` | `step`, `follow` | `follow` came after the last `step`, or there was no `step` |
| `file_changed`, `file_unchanged` | `path` | |
| `only_changed` | `paths` | nothing else changed |
| `no_changes` | | |
| `file_matches`, `file_not_matches` | `path`, `pattern` | |
| `diff_matches`, `diff_not_matches` | `pattern` | tested on added lines |
| `commits` | `min`, `max` | |
| `final_matches`, `final_not_matches` | `pattern` | tested on the last reply, or the turn's |
| `final_max_words` | `n` | code blocks aren't counted |

A step in `before` and `after` is `{ "tool", "command", "path" }`: a tool's name and patterns for the command and path; those given have to match. Calls that the env's `parallel_calls` let run at once come neither before nor after each other; they have the same `batch` in `trace.jsonl`.

`judge` is a rubric for a model that sees the shortened transcript, the diff and the final reply. Use a check where one can decide.

## Replay a real chat

Many failures only show deep in a long chat. A case with `replay` puts the real history before its first turn, and today's prompt, tools and skills around it, so the checks see only what the agent does next. IDs start with `r-`, or with `h-` for the held-out set: don't tune the env on those.

`before` is the ID of the user message to stop at, or its `sequence`; put that message in `turns`. The history comes from `~/.nyte/server/nyte.db`, opened read-only, so these cases run only on the Mac that has the chats. `lib/replay.ts` writes it as a session file that Claude Code resumes:

- It starts at the last compaction before the cut, or at the first message.
- Calls get today's tool names and fields. A call without a result gets "Stopped before it finished.".
- Thinking is left out, and a result over 20 KB keeps its first 6 KB and last 14 KB.
- The folder that held the project becomes the run's folder, so `~/Developer/nyte` is the workspace.

Take the commit closest before the message, and have `setup.sh` add what was uncommitted. The agent reads that commit's `AGENTS.md`, unless the env has one in `overlay/`.

A replay's sandbox also refuses writes to `/Applications` and most of the home folder, Nyte's sockets, and programs that act outside the run, such as `gh`, `ssh`, `open`, `osascript`, `xcrun` and git over HTTP. Put a stub in `bin/` for what the agent has to run.

A pass can mean that `max_calls` came first. Read the trace before you count it.

## Differences from Nyte

- Tools are named `mcp__nyte__shell`, not `shell`, and come in alphabetical order.
- Claude Code puts "You are a Claude agent, built on Anthropic's Claude Agent SDK." before the prompt, and a system message with the folder, platform, model, date and two safety notes after the first user message.
- Reports of subagents and jobs arrive between turns, not in the middle of one.
- The tools run in a sandbox that can't write to `~/Developer`, `~/.nyte`, `~/.nyte-dev`, `~/.agents`, `~/Desktop` or `~/Documents`, or signal processes outside it. Programs with a sandbox of their own, such as Electron, can fail in it. The network is open, and `gh` is signed in as you.
- `browser` and `codemode` answer with an error, and `canvas_render` answers "Rendered." without drawing.
- A repo workspace has no remote, and its packages come from the main checkout.
- `ps` shows the agent the command line of `run.ts`, with the label and cases given to it.
