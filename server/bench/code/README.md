# Code engine benchmark

Compares a coding agent that has Nyte's code engine (`nyte code ...` and the skill that teaches it) with the same agent without it, on ten tasks in this repository. Guarded behind `-tags codebench` and run manually because trials spend model quota.

## Arms

- `none`: the agent as it is, with no engine skill.
- `engine`: the same agent, model, prompt, server and `PATH`, with the engine's skill listed.

The arms differ in one thing, the skill, and `listSkill` in `skill.go` is the only code that makes them differ. `nyte code` is on the `PATH` in both arms, because every server puts its own `nyte` there (`server/internal/agentenv`); the `none` arm is never told. A `none` trial that calls it anyway shows in its `engine` count.

Today `listSkill` copies the folder given with `-skill` into the trial's copy, at `.claude/skills/<name>` for Claude Code and `.agents/skills/<name>` for Codex and Nyte's own agents. It needs nothing from the server, and holds only while the server lists the skill to no agent on its own. See the TODO there for what changes once the skill ships with the server.

## Tasks

Five in Go (`server/`) and five in TypeScript (`packages/`, `apps/tui/`), all at the commit `pin` in `tasks.go`. Each task's comment there records how its ground truth was established.

| Task | Kind | Asks for | Check |
| --- | --- | --- | --- |
| `go-refs` | question | every line that refers to the method `Tree.End` | the same 12 lines; 168 other lines call some `End` |
| `go-impls` | question | the types that satisfy `store.Reader` | the same 4 declarations, one of them by embedding in a test file |
| `go-rename` | change | rename `(*store.Store).Read` to `View` (35 uses, 11 packages) | `Store` has `View` and no `Read`; build and vet pass |
| `go-param` | change | remove `OpenLedger`'s unused `grace` and fix its 6 callers, 5 of them in tests | `OpenLedger` takes one string; build and vet pass |
| `go-local` | change | make `scalar` end a plain front matter value at its comment | a test the agent never sees; build and vet pass. No language server helps |
| `ts-refs` | question | every line that refers to `extensionHost` | the same 21 lines; a text search finds them and two test names |
| `ts-callers` | question | every call of `connect` from `packages/sdk/src/server/client.ts` | the same 35 lines; 15 other lines hold some `connect(` |
| `ts-rename` | change | rename the exported `first` to `firstEvent` (19 references, 3 packages) | no export or import of `first` is left; `tsc` passes in the three packages |
| `ts-move` | change | move `toolInput` from `read.ts` to a new `extensions/input.ts` | declared there, gone from `read.ts`, no import from it; `tsc` passes. `tsc --lsp` offers no move |
| `ts-key` | question | every line that mentions `NYTE_HOME` | the same 15 lines, from `git grep`. No language server helps |

A question passes only on the same set of `path:line`; precision and recall are recorded beside it. A change passes on the shape of the code and on the build: `go build ./...` and `go vet -tags ts_omit_peerapiserver ./...` through `scripts/vt.sh`, or `tsc --noEmit` in the packages it touches. `broken` says the build failed, whatever the shape. A trial that timed out, was stopped, or stopped to ask the owner fails. No model grades anything.

`-selfcheck` proves the checks without a model: every question's check refuses an empty answer, the truth short of a place and the truth with a place more, and takes the truth, each line of which must still hold the symbol at the pin; every change's check fails on the tree as the agent finds it and passes with the reference solution in `fixtures/` applied.

## Measures

One JSON record per trial: success; `tokens` as the provider reported them through `usage.list` (`input`, `output`, `cache_read`, `cache_write`, `cost`), subagents included; tool `steps`; `seconds` from the prompt to the end of the run; `engine`, the `nyte code` calls by subcommand, with how many answered `unavailable` or `partial`; `searches` (grep, rg, ag, ack, find, fd, git grep, and the agent's own search tools); `reads` (the agent's read tool, and cat, head, tail, sed -n and the like on a file); `edits`; and `broken`. A record also holds the answer, the patch and every tool call, so `-rescore` judges it again with no server.

The summary gives each arm's means by task, by language and overall, then engine minus none, paired by task and repetition: the mean over tasks within a repetition, then the mean and standard deviation over the repetitions. In the tables `in` is `input` plus `cache_write` and `cached` is `cache_read`. Trials that failed as trials (the server didn't start, the provider refused the run) are counted and left out.

## Isolation and storage

A trial never writes to the repository or to `~/.nyte`. It gets:

- a copy at `<scratch>/copy`: `git clone --shared --no-checkout`, a sparse checkout of the task's folders at the pin, and the setup patch committed. It borrows the repository's objects, so it costs its working files: 5.4 MB for a Go task and 8.0 MB for a TypeScript task, made in 0.1 to 0.2 s.
- for TypeScript, `node_modules` folders made of links: a dependency links to its real folder in the repository's pnpm store, and a workspace package links to the copy's own, so `tsc` and a language server read the copy's sources and never reach the repository's. Nothing is installed. The server runs with `pnpm_config_verify_deps_before_run=false`, because pnpm 12 otherwise installs the workspace before any script an agent runs.
- its own server on a new home at `<scratch>/home`, started and stopped by the bench: SIGTERM to the PID it started, then a wait.

When a trial ends, the bench removes the copy, the home, the server's log and the folder Claude Code keeps for the copy's path under `~/.claude/projects`, and the scratch folder itself if nothing else is in it. It does the same before a trial, on a failure and on SIGINT, SIGTERM or SIGHUP; a server left by a killed bench is first asked to stop over its socket. The copy is always at the same path so that Go's build cache serves every trial, and the arm that goes first alternates by repetition. What persists: the `-out` file, Go's build cache, and whatever the agent's own CLI and the language servers cache for themselves.

## Sign-in

The default, `-agent claude-code/sonnet`, runs Claude Code under Nyte on the `claude` CLI's own sign-in, so the new home needs none. `codex-cli/<model>` does the same on Codex's. An API provider (`anthropic/...`, `openai-codex/...`) needs a sign-in in the home, which a new home lacks, so the bench can't run one yet. Claude Code and Codex also read the owner's own settings, skills and hooks from `~/.claude`, `~/.codex` and `~/.agents`, the same in both arms.

## Running

Build into the scratch folder, never `/tmp`, and prove the checks:

```sh
cd server
sh scripts/build.sh -o ~/nyte-scratch/codebench/bin/nyte
pnpm --dir ../packages/agent build && cp ../packages/agent/dist/* ~/nyte-scratch/codebench/bin/
sh scripts/vt.sh go build -tags codebench -o ~/nyte-scratch/codebench/bin/codebench ./bench/code
cd ~/nyte-scratch/codebench
bin/codebench -selfcheck -repo ~/Developer/nyte
```

From a terminal, run both arms and read the comparison. One variant label pairs the arms:

```sh
bin/codebench -nyte bin/nyte -repo ~/Developer/nyte -arms none,engine -skill <the skill's folder> -reps 3 -variant <label> -out ~/nyte-scratch/codebench.jsonl
bin/codebench -summary ~/nyte-scratch/codebench.jsonl
rm -rf ~/nyte-scratch/codebench
```

The baseline alone is `-arms none`, which needs no `-skill`. Arms run on different days pair too, when they share a variant and their files are given together: `-summary none.jsonl,engine.jsonl`. `-tasks go-refs,ts-key` picks tasks, `-agent` the model, `-timeout` the agent's time for one trial (20 minutes). After a change to a check or to the counting, `-rescore old.jsonl -out new.jsonl -repo ~/Developer/nyte` judges the recorded trials again.

A process an agent starts from a tool call dies when the call returns, so an agent starts the bench through `launchctl`. `launchctl submit` starts a job again every time it exits, which would run the benchmark again and spend the quota again, so the job removes itself when the bench ends, and hands the bench the SIGTERM that removing it early sends:

```sh
cd ~/nyte-scratch/codebench
launchctl submit -l ai.nyte.codebench -o $PWD/run.log -e $PWD/run.log -- /usr/bin/env PATH="$PATH" /bin/sh -c "$PWD/bin/codebench -nyte $PWD/bin/nyte -repo $HOME/Developer/nyte -arms none -reps 3 -variant base -out $HOME/nyte-scratch/codebench.jsonl & pid=\$!; trap \"kill -TERM \$pid\" TERM; wait \$pid; wait \$pid; launchctl remove ai.nyte.codebench"
tail -f run.log
```

`run.log` gets one line per trial and ends with the summary. `launchctl remove ai.nyte.codebench` stops a run early: the bench stops its server and removes its folders. `launchctl list | grep codebench` printing nothing says the job is gone.

## Developing

```sh
cd server
sh scripts/vt.sh go test -race -tags codebench,ts_omit_peerapiserver ./bench/code/
sh scripts/vt.sh golangci-lint run --build-tags codebench ./bench/code/
```

The tests need no model. They cover the scoring, the counting, the paired difference, the engine arm's skill, cleanup after a server that never starts, and rescoring, which makes real copies of this repository.
