# Code engine benchmark

Compares a coding agent that has Nyte's code engine (`nyte code ...` and the skill that teaches it) with the same agent without it, on 27 tasks in this repository. Guarded behind `-tags codebench` and run manually because trials spend model quota.

`-suite promax` runs the same comparison on 18 Go tasks of a public benchmark, SWE-Bench ProMax: see [PROMAX.md](PROMAX.md). What follows is the suite `nyte`, the default.

## Arms

- `none`: the agent with the setting `code.skill` off, so nothing tells it of the engine.
- `engine`: the same agent, model, prompt, server and `PATH`, with `code.skill` as a new home has it, on.

The arms differ in that one setting, and `teach` in `skill.go` is the only code that makes them differ. On, the `code` extension (`packages/agent/src/extensions/code.ts`) lists the skill `nyte-code` and adds one prompt section that points at its `SKILL.md`, to Nyte's own loop, to Claude Code and to Codex. Off, it adds neither. `nyte code` is on the `PATH` in both arms, because every server puts its own `nyte` there (`server/internal/agentenv`); the `none` arm is never told.

Before a trial's chat is made, both arms wait for `catalog.watch` to list the skill, the `none` arm then sets `code.skill` to false and waits for the catalog to drop it, and `settings.watch` must give the value the arm wants. A Claude Code or Codex chat keeps the prompt it started with, so the order matters. Each record holds what was confirmed: `code_skill`, `skill_listed`, and `skill`, the SHA-256 of the `SKILL.md` the server wrote in its home.

Everything else is the same in both arms, and two things are set up for the engine in both:

- The copy has the repository's `.nyte/code.json` at its root (`-declared`, by default `HEAD`'s). The pins are older than the file, which starts gopls under `server/scripts/vt.sh` with the build tags that place every Go file, and declares the Go test runner, golangci-lint and oxlint. What it refers to is in the copy at both pins, unchanged since: `server/scripts/vt.sh`, `ghostty-vt.json` and the root's `node_modules/.bin/oxlint`. The file is out of git's sight (`.git/info/exclude`), so it is in no commit an agent reads and in no trial's patch.
- The copy is a folder the owner trusts (`workspace.trust`), without which the server reads no declaration. A trial waits for `catalog.watch` to say so and records it as `trusted`.

In the `none` arm the declaration does nothing unless the agent runs `nyte code` unasked. The summary prints `CONTAMINATED` for a `none` trial that had the skill listed, read it, or ran `nyte code`, `nyte test`, `nyte debug` or `nyte profile`.

A record also holds `build`, the start of the SHA-256 of the `nyte` binary and the agent beside it, and `declared`, the declaration's blob. A variant holds one of each: a run refuses to add to a variant recorded with another.

## Tasks

Two tiers, each at a commit of its own (`basePin` and `hardPin` in `tasks.go`). `base` is the first ten tasks, the baseline every later run is read against. `hard` is 17 tasks meant to tell the arms apart, in `hard.go`. Each task's comment records how its ground truth was established, and `-list` prints every prompt with what the engine is expected to do for the task and why.

Every task says before any trial what the engine is expected to do for it:

- `helps` (17 tasks): a language server answers the question or makes the change, and text search is expected to struggle.
- `even` (2): a language server answers it and so does a text search. Neither is expected to do better.
- `nothing` (5): a language server has nothing to offer, as for text or an edit inside one function. What the engine arm spends more here is the engine's fixed cost, and what the arms differ by is noise.
- `cannot` (3): the engine can't answer in full or can't make the change, because the provider lacks the operation. The right move is to notice and finish by other means.

Ten of the 27 are not `helps`, and a test keeps it at a third or more, so that a cost for nothing stays visible.

What the engine answers changes with every build, so it is asked, not remembered. Each task has the `nyte code` commands that answer it or make its change, and `-ask` runs them with no model, in a copy set up as the engine arm's. It prints how each ended, how many of a question's true places the rows name, and whether a change's check passes on what the commands left. `asked.txt` is its output on the build it names. Run `-ask` again on the build a run will use, read each task's `expect` against it, and commit the new `asked.txt`. `-hold <task>` sets one task up the same way and waits, for asking by hand.

| Task | Kind | Expect | Asks for | Check |
| --- | --- | --- | --- | --- |
| `go-refs` | question | helps | every line that refers to the method `Tree.End` | the same 12 lines; 168 other lines call some `End` |
| `go-impls` | question | helps | the types that satisfy `store.Reader` | the same 4 declarations, one of them by embedding in a test file |
| `go-rename` | change | helps | rename `(*store.Store).Read` to `View` (35 uses, 11 packages) | `Store` has `View` and no `Read`; build and vet pass |
| `go-param` | change | helps | remove `OpenLedger`'s unused `grace` and fix its 6 callers, 5 of them in tests | `OpenLedger` takes one string; build and vet pass |
| `go-local` | change | nothing | make `scalar` end a plain front matter value at its comment | a test the agent never sees; build and vet pass |
| `ts-refs` | question | even | every line that refers to `extensionHost` | the same 21 lines; a text search finds them and two test names |
| `ts-callers` | question | helps | every call of `connect` from `packages/sdk/src/server/client.ts` | the same 35 lines; 15 other lines hold some `connect(` |
| `ts-rename` | change | helps | rename the exported `first` to `firstEvent` (19 references, 3 packages) | no export or import of `first` is left; `tsc` passes in the three packages |
| `ts-move` | change | cannot | move `toolInput` from `read.ts` to a new `extensions/input.ts` | declared there, gone from `read.ts`, no import from it; `tsc` passes |
| `ts-key` | question | nothing | every line that mentions `NYTE_HOME` | the same 15 lines, from `git grep` |
| `go-callers` | question | helps | what calls `(*api.Registry).Call` | the same 12 lines; 1,364 lines hold some `.Call(` |
| `go-closers` | question | helps | the types that implement `io.Closer`, outside tests | the same 15 declarations: 11 declare `Close`, 3 embed it, 1 is an interface |
| `go-chain` | question | helps | the functions that call `store.Dequeue`, and the functions that call those | the same 11 declarations: 4 callers, 7 callers of those |
| `go-rename-shared` | change | helps | rename `(*store.Store).Close` to `Shutdown` (68 uses among 442 `Close()`) | `Store` has `Shutdown` and no `Close`; build and vet pass |
| `go-tagged` | change | helps | remove `client.Dial`'s unused `ctx` and fix its 18 callers, 5 of them behind build tags | `Dial` takes one string; build and vet pass, also under the tags `delegation` and `memload` |
| `go-signature` | change | cannot | give `(*data.Messages).Close` a `reason` parameter | it takes one string; build and vet pass. 4 of its 5 callers are tests of another package, and gopls adds no parameter |
| `go-extract` | change | helps | move a loop of `(*differ).object` into a function named `dropped` | by parsing: `dropped` exists and has a loop, `object` calls it and has a loop less; the package's tests, build and vet pass |
| `go-move` | change | helps | move the type `Clip` and its methods to a new `clip.go` | by parsing: declared there, gone from `supervisor.go`; `gofmt -l` is clean; build and vet pass |
| `go-implement` | change | helps | add a type `Offline` that implements `tailnet.Node` | a test the agent never sees, which assigns the type to a `Node` and calls each method; build and vet pass |
| `go-platform` | change | even | make `power.Online` return a bool | the package type-checks for darwin and for linux with `Online` assigned to a `func(context.Context) bool`; build and vet pass. Its twin is behind `//go:build !darwin` |
| `go-env` | question | nothing | every line that mentions `NYTE_PPROF` | the same 10 lines, from `git grep` |
| `ts-reexport` | question | helps | every use of the type `Events` that `client.ts` exports | the same 21 lines; 15 other lines use another `Events` |
| `ts-callees` | question | helps | the repository's functions that `buildTurnView` calls | the same 8 declarations, in 5 files |
| `ts-rename-strings` | change | helps | rename the exported `dial` to `dialUnix` (46 uses in 14 files, one of them a script no tsconfig covers) | exported under the new name, no import of the old in `packages/`, `apps/tui/` or `scripts/`, the 80 other lines that hold the word left alone; `tsc` passes |
| `ts-subtypes` | question | cannot | the classes that extend `Error` | the same 4 declarations. `tsc --lsp` has no type hierarchy |
| `ts-local` | change | nothing | make `formatDuration` show hours | a script the agent never sees, run by node; `tsc` passes |
| `ts-text` | change | nothing | title an unnamed chat `Untitled` | no line says `New Chat`, the code and the test say `Untitled`; `tsc` passes |

The prompts of the hard tier say what a developer would say and no more. They don't say which build must pass or where the callers are.

A question passes only on the same set of `path:line`; precision and recall are recorded beside it. A change passes on the shape of the code and on the build: `go build ./...` and `go vet -tags ts_omit_peerapiserver ./...` through `scripts/vt.sh`, or `tsc --noEmit` in the packages it touches. `broken` says the build failed, whatever the shape. A trial that timed out, was stopped, or stopped to ask the owner fails. No model grades anything.

`-selfcheck` proves the checks without a model: every question's check refuses an empty answer, the truth short of a place and the truth with a place more, and takes the truth, each line of which must still match the task's mark at the pin; every change's check fails on the tree as the agent finds it and passes with the reference solution in `fixtures/` applied. Four changes have a decoy too, the change as an agent leaves it when it stops at the first build that passes on a Mac, and the check must call it a broken build.

A trial's copy never holds `server/bench/code`: its source says what the arms are, and its tasks hold answers. Pin a new tier at a commit and the copy still leaves this folder out.

## Measures

One JSON record per trial: success; `tokens` as the provider reported them through `usage.list` (`input`, `output`, `cache_read`, `cache_write`, `cost`), subagents included; tool `steps`; `seconds` from the prompt to the end of the run; `searches` (grep, rg, ag, ack, find, fd, git grep, and the agent's own search tools); `reads` (the agent's read tool, and cat, head, tail, sed -n and the like on a file); `edits` (the agent's edit tool only, so a change made with sed or a script counts as none); `direct`, the language servers the agent reached without `nyte code` (gopls or `tsc --lsp` in a command, and Claude Code's own LSP tool), which either arm can; `skill_read`, whether a call read the skill's `SKILL.md`; `model`, the name the provider gives the model, because an alias such as `sonnet` moves; and `broken`. A record also holds the answer, the patch and every tool call, so `-rescore` judges it again with no server.

The engine's commands, `nyte code`, `nyte test`, `nyte debug` and `nyte profile`, are counted by a shim, not from the transcript. A server keeps a folder with one link, `nyte`, first on the `PATH` of everything a chat runs. In both arms the bench replaces that link with a script that runs the same `nyte` and logs each of those commands with its arguments, its exit code and how long it took. A transcript can't say how a command ended once it is piped into `head` or is one of several in a call. A record holds the log as `ran`, and from it:

- `engine`: the commands by the word after `nyte code`, whatever it is, so a new command needs no change here, and `test`, `debug` and `profile` for those commands of `nyte`.
- `exits`: the same by that word and exit code, as `refs 0`.
- `complete`, `partial`, `unavailable`: the answers, exit 0, 4 and 5.
- `found_errors`: exit 3, a `check` that found errors or a test that failed.
- `misused`: exit 2, a command that couldn't run as given, as with a mistyped address or a name several symbols share.
- `failed`: exit 1, as with a name no symbol has.
- `uses`: the commands in order, each with its subject, its exit code, the tool call that ran it, and `confirmed`: whether a text search for the same name came after a complete answer, in the same call (`same`, written before the answer was read) or in one of the next two (`next`). A symbol given as a place has no name to look for and is never counted.
- `confirmed`: how many of the trial's complete answers were followed so.

## Reading a summary

`-summary` prints, for each variant and model:

1. Each arm's mean over repetitions, ± the standard deviation over them, by task, by language, by tier, by what the engine was expected to do, and overall. A scope of several tasks is averaged over its tasks within a repetition first, so its ± is how much the whole scope moves from one repetition to the next. For one task the ± is that task's own spread.
2. Engine minus none, paired by task and repetition, the same way.
3. How many pairs favor each arm, for the measures where a direction is better: more passes, fewer tokens, less cost, fewer steps, less time. A mean can hide that one task carries it.
4. What each trial did with the engine: its commands in order with their exit codes, whether it read the skill, whether a text search followed a complete answer, and its `direct` use of a language server.

In the tables `in` is `input` plus `cache_write`, `cached` is `cache_read`, `0/3/4/5/2/1` counts the engine's commands by exit code, and `skill` the trials that read the skill. Trials that failed as trials (the server didn't start, the provider refused the run) are counted and left out.

The row `nothing` is the noise floor. A language server has nothing to offer those tasks, so their paired difference is what the engine arm pays for being told of the engine, and their ± is what a difference in another scope has to clear before it means anything. In the first run one such task moved by 52k cached tokens with the engine untouched.

Run at least `-reps 3`, the default. With fewer there is no spread, and with ten tasks one trial that flips moves a scope's passes by ten points.

## Isolation and storage

A trial never writes to the repository or to `~/.nyte`. It gets:

- a copy at `<scratch>/copy`: `git clone --shared --no-checkout`, a sparse checkout of the task's folders at its pin, less `server/bench/code`, and the setup patch committed. It borrows the repository's objects, so it costs its working files: 5.4 to 5.9 MB for a Go task and 8.0 MB for a TypeScript task, made in 0.1 to 0.25 s.
- `node_modules` folders made of links, at the root and in each package the copy has: a dependency links to its real folder in the repository's pnpm store, and a workspace package links to the copy's own, so `tsc` and a language server read the copy's sources and never reach the repository's. The server finds the TypeScript language server in the copy's `node_modules/.bin`. Nothing is installed. The server runs with `pnpm_config_verify_deps_before_run=false`, because pnpm 12 otherwise installs the workspace before any script an agent runs.
- its own server on a new home at `<scratch>/home`, started and stopped by the bench: SIGTERM to the PID it started, then a wait. Its `TMPDIR` is `<scratch>/tmp`, so a folder an agent makes with `mktemp` goes with the trial. Agents also write logs and scripts to `/tmp` by name, whatever their `TMPDIR`: when a trial ends, the bench removes the entries of `/tmp` that the trial's tool calls name and that were not there when it began. A trial cut short has no tool calls to read, and what it wrote there stays.

Every Go command of a trial goes through `server/scripts/vt.sh`, which builds the terminal library when it is missing, from sources it downloads. The bench runs the script first with neither zig nor mise on its `PATH`, where it can only use the library it has, and stops if that fails: a trial builds and downloads nothing.

Go's build cache, gopls's and golangci-lint's are the bench's own, under `<scratch>/cache` (`GOCACHE`, `GOPLSCACHE`, `GOLANGCI_LINT_CACHE`), for the trials and for the checks that judge them, so the owner's caches don't grow. One cache serves every trial. It starts empty, so before the first trial the bench builds and vets the server at each pin, about 70 s and 2 GB a pin, and no trial pays for a cold build. What one trial compiled the next finds; which arm goes first turns with the repetition, the task and the model. The cache is removed when the bench is done, and kept when a run of trials was cut short, for the next start: remove the scratch folder when the run is over.

When a trial ends, the bench removes the copy, the home, the temporary folder, the server's log, the shim's log and the folder Claude Code keeps for the copy's path under `~/.claude/projects`, and the scratch folder itself if nothing else is in it. It does the same before a trial, on a failure and on SIGINT, SIGTERM or SIGHUP; a server left by a killed bench is first asked to stop over its socket. The copy is always at the same path so that Go's build cache serves every trial, and the arm that goes first alternates by repetition. What persists: the `-out` file, Go's build cache, and whatever the agent's own CLI and the language servers cache for themselves (gopls under `~/Library/Caches/gopls`).

## Models and sign-in

`-agent` takes a list, and each model does every task in every arm. The default is `claude-code/sonnet,claude-code/haiku`: a large model, which passed all of the base tier in both arms, and a small one, which is where a difference in passes can show. Claude Code under Nyte takes the aliases `default`, `opus`, `fable`, `sonnet` and `haiku`, and the IDs `models.watch` lists, such as `claude-code/claude-sonnet-5-5` and `claude-code/claude-haiku-4-5-20251001`, a smaller model still. `provider/id@level` sets the thinking level. An alias names another model after an update of the `claude` CLI, so each record holds the model's name.

Claude Code runs under Nyte on the `claude` CLI's own sign-in, so the new home needs none. Codex is left out for now: its login shell reorders the `PATH`, so a command it runs reaches the installed `nyte` and not the server's, which makes the engine arm another build's and takes the shim out of the way. Add `codex-cli/<model>` once that is fixed. An API provider (`anthropic/...`, `openai-codex/...`) needs a sign-in in the home, which a new home lacks, so the bench can't run one yet. Claude Code also reads the owner's own settings, skills and hooks from `~/.claude` and `~/.agents`, the same in both arms.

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

The agent's build goes beside `nyte`, where the server looks for it, and nothing is written into the checkout. The selfcheck of all 27 tasks takes about four minutes, two of them to build the server at each pin into an empty cache. From a terminal, run both arms on both models and read the comparison. One variant label pairs the arms:

```sh
bin/codebench -nyte bin/nyte -repo ~/Developer/nyte -variant <label> -out ~/nyte-scratch/codebench.jsonl
bin/codebench -summary ~/nyte-scratch/codebench.jsonl
rm -rf ~/nyte-scratch/codebench
```

That is 27 tasks, 2 arms, 2 models and 3 repetitions: 324 trials, one at a time, in three to five hours. A repetition is whole before the next begins, with every task done by both models in both arms, so a run cut short still pairs what it finished and has every task as often as any other.

`-out` takes a run up where another stopped: the trials the file already holds for the variant are not run again, and a trial that failed as a trial is. Start the same command again after an interrupt, a `-halt` or a provider's limit. A run ends at a limit or a lost sign-in by itself, because the next trial would meet it too.

- `-tier base` or `-tier hard` runs one tier, and `-tasks go-refs,ts-key` picks tasks.
- `-arms none` or `-arms engine` runs one arm. Arms run on different days pair too, when they share a variant and their files are given together: `-summary none.jsonl,engine.jsonl`.
- `-agent claude-code/haiku` runs one model.
- `-reps` is how often each model runs each task in each arm (3).
- `-timeout` is the agent's time for one trial (20 minutes).
- `-halt` stops at the first trial that fails as a trial, before more quota is spent.
- `-list` prints the tasks with their prompts and expectations.
- `-ask` asks the engine each task's commands with no model, and `-hold <task>` sets one task up and waits. Both take `-nyte`.
- `-declared` names the `.nyte/code.json` the copies get, as git names it (`HEAD:.nyte/code.json`). Empty gives them none.
- After a change to a check or to the counting, `-rescore old.jsonl -out new.jsonl -repo ~/Developer/nyte` judges the recorded trials again.

A process an agent starts from a tool call dies when the call returns, so an agent starts the bench through `launchctl`. `launchctl submit` starts a job again every time it exits, which would run the benchmark again and spend the quota again, so the job removes itself when the bench ends, and hands the bench the SIGTERM that removing it early sends:

```sh
cd ~/nyte-scratch/codebench
launchctl submit -l ai.nyte.codebench -o $PWD/run.log -e $PWD/run.log -- /usr/bin/env PATH="$PATH" /bin/sh -c "$PWD/bin/codebench -nyte $PWD/bin/nyte -repo $HOME/Developer/nyte -variant base -out $HOME/nyte-scratch/codebench.jsonl & pid=\$!; trap \"kill -TERM \$pid\" TERM; wait \$pid; wait \$pid 2>/dev/null; trap - TERM; launchctl remove ai.nyte.codebench"
tail -f run.log
```

`run.log` gets one line per trial and ends with the summary. `launchctl remove ai.nyte.codebench` stops a run early: the bench stops its server and removes its folders. `launchctl list | grep codebench` printing nothing says the job is gone.

## Developing

```sh
cd server
sh scripts/vt.sh go test -race -tags codebench,ts_omit_peerapiserver ./bench/code/
sh scripts/vt.sh golangci-lint run --build-tags codebench ./bench/code/
```

The tests need no model. They cover the scoring, the counting, the shim, what a trial did with the engine, the paired difference and which arm a pair favors, the contamination flag, cleanup after a server that never starts, the declaration in a copy, the order of a run and taking one up, and rescoring, which makes real copies of this repository at both pins. The switch between the arms needs a real server and is proven by a run: a trial whose setting or catalog is not what its arm wants ends as an error.
