# Code engine benchmark

Compares a coding agent that has Nyte's code engine (`nyte code ...` and the skill that teaches it) with the same agent without it, on ten tasks in this repository. Guarded behind `-tags codebench` and run manually because trials spend model quota.

## Arms

- `none`: the agent with the setting `code.skill` off, so nothing tells it of the engine.
- `engine`: the same agent, model, prompt, server and `PATH`, with `code.skill` as a new home has it, on.

The arms differ in that one setting, and `teach` in `skill.go` is the only code that makes them differ. On, the `code` extension (`packages/agent/src/extensions/code.ts`) lists the skill `nyte-code` and adds one prompt section that points at its `SKILL.md`, to Nyte's own loop, to Claude Code and to Codex. Off, it adds neither. `nyte code` is on the `PATH` in both arms, because every server puts its own `nyte` there (`server/internal/agentenv`); the `none` arm is never told.

Before a trial's chat is made, both arms wait for `catalog.watch` to list the skill, the `none` arm then sets `code.skill` to false and waits for the catalog to drop it, and `settings.watch` must give the value the arm wants. A Claude Code or Codex chat keeps the prompt it started with, so the order matters. Each record holds what was confirmed: `code_skill`, `skill_listed`, and `skill`, the SHA-256 of the `SKILL.md` the server wrote in its home.

The summary prints `CONTAMINATED` for a `none` trial that had the skill listed, read it, or ran `nyte code`.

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

One JSON record per trial: success; `tokens` as the provider reported them through `usage.list` (`input`, `output`, `cache_read`, `cache_write`, `cost`), subagents included; tool `steps`; `seconds` from the prompt to the end of the run; `searches` (grep, rg, ag, ack, find, fd, git grep, and the agent's own search tools); `reads` (the agent's read tool, and cat, head, tail, sed -n and the like on a file); `edits` (the agent's edit tool only, so a change made with sed or a script counts as none); `direct`, the language servers the agent reached without `nyte code` (gopls or `tsc --lsp` in a command, and Claude Code's own LSP tool), which either arm can; `skill_read`, whether a call read the skill's `SKILL.md`; and `broken`. A record also holds the answer, the patch and every tool call, so `-rescore` judges it again with no server.

`nyte code` commands are counted by a shim, not from the transcript. A server keeps a folder with one link, `nyte`, first on the `PATH` of everything a chat runs. In both arms the bench replaces that link with a script that runs the same `nyte` and logs each `nyte code` command with its arguments, its exit code and how long it took. A transcript can't say how a command ended once it is piped into `head` or is one of several in a call. A record holds the log as `ran`, and from it:

- `engine`: the commands by the word after `nyte code`, whatever it is, so a new command needs no change here.
- `exits`: the same by that word and exit code, as `refs 0`.
- `complete`, `partial`, `unavailable`: the answers, exit 0, 4 and 5.
- `misused`: exit 2, a command that couldn't run as given, as with a mistyped address or a name several symbols share.
- `failed`: exit 1, as with a name no symbol has.

The summary gives each arm's means by task, by language and overall, then engine minus none, paired by task and repetition: the mean over tasks within a repetition, then the mean and standard deviation over the repetitions. In the tables `in` is `input` plus `cache_write`, `cached` is `cache_read`, `0/4/5/2/1` counts the `nyte code` commands by exit code, and `skill` the trials that read the skill. Trials that failed as trials (the server didn't start, the provider refused the run) are counted and left out.

## Isolation and storage

A trial never writes to the repository or to `~/.nyte`. It gets:

- a copy at `<scratch>/copy`: `git clone --shared --no-checkout`, a sparse checkout of the task's folders at the pin, and the setup patch committed. It borrows the repository's objects, so it costs its working files: 5.4 MB for a Go task and 8.0 MB for a TypeScript task, made in 0.1 to 0.2 s.
- `node_modules` folders made of links, at the root and in each package the copy has: a dependency links to its real folder in the repository's pnpm store, and a workspace package links to the copy's own, so `tsc` and a language server read the copy's sources and never reach the repository's. The server finds the TypeScript language server in the copy's `node_modules/.bin`. Nothing is installed. The server runs with `pnpm_config_verify_deps_before_run=false`, because pnpm 12 otherwise installs the workspace before any script an agent runs.
- its own server on a new home at `<scratch>/home`, started and stopped by the bench: SIGTERM to the PID it started, then a wait. Its `TMPDIR` is `<scratch>/tmp`, so a folder an agent makes with `mktemp` goes with the trial. A file an agent writes to `/tmp` by name stays.

When a trial ends, the bench removes the copy, the home, the temporary folder, the server's log, the shim's log and the folder Claude Code keeps for the copy's path under `~/.claude/projects`, and the scratch folder itself if nothing else is in it. It does the same before a trial, on a failure and on SIGINT, SIGTERM or SIGHUP; a server left by a killed bench is first asked to stop over its socket. The copy is always at the same path so that Go's build cache serves every trial, and the arm that goes first alternates by repetition. What persists: the `-out` file, Go's build cache, and whatever the agent's own CLI and the language servers cache for themselves (gopls under `~/Library/Caches/gopls`).

## Sign-in

The default, `-agent claude-code/sonnet`, runs Claude Code under Nyte on the `claude` CLI's own sign-in, so the new home needs none. `codex-cli/<model>` does the same on Codex's. An API provider (`anthropic/...`, `openai-codex/...`) needs a sign-in in the home, which a new home lacks, so the bench can't run one yet. Claude Code and Codex also read the owner's own settings, skills and hooks from `~/.claude`, `~/.codex` and `~/.agents`, the same in both arms.

## Running

Build into the scratch folder, never `/tmp`, and prove the checks:

```sh
cd server
B=~/nyte-scratch/codebench/bin
sh scripts/build.sh -o $B/nyte
(cd ../packages/agent && sed "s#\"dist/#\"$B/#g" scripts/build.ts | node --input-type=module -)
sh scripts/vt.sh go build -tags codebench -o $B/codebench ./bench/code
cd ~/nyte-scratch/codebench
bin/codebench -selfcheck -repo ~/Developer/nyte
```

The agent's build goes beside `nyte`, where the server looks for it, and nothing is written into the checkout. From a terminal, run both arms and read the comparison. One variant label pairs the arms:

```sh
bin/codebench -nyte bin/nyte -repo ~/Developer/nyte -reps 3 -variant <label> -out ~/nyte-scratch/codebench.jsonl
bin/codebench -summary ~/nyte-scratch/codebench.jsonl
rm -rf ~/nyte-scratch/codebench
```

One arm alone is `-arms none` or `-arms engine`. Arms run on different days pair too, when they share a variant and their files are given together: `-summary none.jsonl,engine.jsonl`. `-tasks go-refs,ts-key` picks tasks, `-agent` the model, `-timeout` the agent's time for one trial (20 minutes). After a change to a check or to the counting, `-rescore old.jsonl -out new.jsonl -repo ~/Developer/nyte` judges the recorded trials again.

A process an agent starts from a tool call dies when the call returns, so an agent starts the bench through `launchctl`. `launchctl submit` starts a job again every time it exits, which would run the benchmark again and spend the quota again, so the job removes itself when the bench ends, and hands the bench the SIGTERM that removing it early sends:

```sh
cd ~/nyte-scratch/codebench
launchctl submit -l ai.nyte.codebench -o $PWD/run.log -e $PWD/run.log -- /usr/bin/env PATH="$PATH" /bin/sh -c "$PWD/bin/codebench -nyte $PWD/bin/nyte -repo $HOME/Developer/nyte -reps 3 -variant base -out $HOME/nyte-scratch/codebench.jsonl & pid=\$!; trap \"kill -TERM \$pid\" TERM; wait \$pid; wait \$pid 2>/dev/null; trap - TERM; launchctl remove ai.nyte.codebench"
tail -f run.log
```

`run.log` gets one line per trial and ends with the summary. `launchctl remove ai.nyte.codebench` stops a run early: the bench stops its server and removes its folders. `launchctl list | grep codebench` printing nothing says the job is gone.

## Developing

```sh
cd server
sh scripts/vt.sh go test -race -tags codebench,ts_omit_peerapiserver ./bench/code/
sh scripts/vt.sh golangci-lint run --build-tags codebench ./bench/code/
```

The tests need no model. They cover the scoring, the counting, the shim, the paired difference, the contamination flag, cleanup after a server that never starts, and rescoring, which makes real copies of this repository. The switch between the arms needs a real server and is proven by a run: a trial whose setting or catalog is not what its arm wants ends as an error.
