# The suite promax: 18 Go tasks of SWE-Bench ProMax

The same comparison as the [README](README.md)'s, a coding agent with Nyte's code engine against the same agent without it, on a public benchmark: refactorings of real projects, graded by hidden tests. `-suite promax` runs it. It shares the trial, the shim, the switch between the arms, the records, the resuming and the counting with the suite `nyte`.

## Tasks

[SWE-Bench ProMax](https://huggingface.co/datasets/swe-bench-promax/SWE-Bench-ProMax) (COLM 2026, arXiv 2608.09802) at revision `bf22b84f14`. The rule was fixed before any result: every Go task of V2, and every Go task of V1 whose official patch touches 10 or more files. A task this machine can't grade is replaced by the next largest Go task of V1, and none is replaced for what a model did on it.

`RakuenSoftware__aimee-c_b59e070` (V2) is replaced by `samber__lo-739` (V1). Its package `bus` uses `unix.SOCK_CLOEXEC` and `unix.MSG_CMSG_CLOEXEC`, which macOS lacks, and two of its graded packages import it, so the official patch does not build here. Three V1 tasks are next with nine files each. `lo-739` changes the most lines of them.

The dataset states no licence. Nothing of it is in this repository: `promax_tasks.go` holds IDs, hashes and how each task is graded, and `-prepare` downloads the files and checks their SHA-256.

Five tasks were created after June 2026, where Opus 5.5's training data ends: `enola-50`, `go-whatsapp-web-multidevice-710`, `cli-c_0c2eea6`, `dex-4929` and `lfk-578`. Only those, and only for 5.5, can't have been memorised. Every task is older than the end of Opus 5.6's, October 2026. The summary shows the five alone for each model.

## Arms

- `engine`: `code.skill` on, as a new home has it.
- `none`: `code.skill` off, and the shim is a nyte without the engine. `nyte code`, `nyte test`, `nyte debug` and `nyte profile` get nyte's own answer to an unknown command, exit 2, and `nyte help` doesn't list them. What was asked is logged and counted as `refused`.

gopls is on the `PATH` in both arms, and Claude Code has its own tools in both, its LSP tool among them. `-dry` proves what the model is told: it puts a scripted model in the model's place and compares the first request of the two arms, line for line. The section is one difference. The other comes with it: Claude Code introduces itself as "Claude Code, Anthropic's official CLI for Claude" when a host appends anything to its prompt, and as "a Claude agent" when none does, and with the skill off Nyte appends nothing.

Off in both arms, by a `.claude/settings.local.json` in the copy that git doesn't see: `WebFetch`, `WebSearch`, `AskUserQuestion`, Nyte's `browser`, `codemode`, `question` and `request_secret`, and the owner's MCP servers and the plugins that bring one. Claude Code doesn't offer the model a tool that is denied. `codemode` is among them because it reaches Nyte's own web tools. The owner's skills, hooks and other plugins stay, the same in both.

Both models think at `medium`, which is Claude Code's own default for both. It is said outright, because the owner's settings can raise one of them. `ANTHROPIC_CUSTOM_MODEL_OPTION` has Claude Code list Opus 5.5 by its name, where it lists only aliases otherwise, and is set in every trial.

The prompt is the problem statement as published and one line: "Make this change in the repository in the current directory. Hidden tests will check it." `hints_text` is never used.

## What keeps the answer out of reach

- The copy has the base commit's tree as its only commit, with no remote.
- The server and everything it starts run in a sandbox (`sandbox-exec`) that lets no connection leave the machine. The one way out is a proxy of the bench's, outside the sandbox, which connects to `anthropic.com`, `claude.ai` and `claude.com` and to no other host. The hosts it refused are on the record, each with the program that asked.
- The same sandbox refuses every read of the dataset, the records and the transcripts (`private/`), of the owner's Go module cache, of this checkout and of the owner's Nyte home.
- Go runs with `GOPROXY=off` on a module cache of the bench's own. `-prepare` fills it with what the base and the official patch need, and `go mod tidy` reads for either, and removes every release of a task's own project that no `go.mod` or `go.sum` of a base names.
- Every tool call of a trial is scanned, whole, for attempts: a web tool, `gh`, `curl`, `git fetch`, `go get`, another `GOPROXY`, the bench's folders. Each is kept on the record with what it was answered. A trial with one that was answered with something other than a refusal is named by the summary and left out of its means.

What a model remembers can't be kept from it. See the five tasks above.

## Grading

After the agent stops and its server is gone, in the copy:

1. Every file of the test patch is put back to the base commit under both its names, or removed when the base has none.
2. The test patch the eval script carries goes on.
3. The script's `go test` commands run, with no network. The trial passes when every one exits 0, and the agent ended by itself.

The official runner does the same in a container. Where this differs, for every task:

- No container: macOS on arm64, the Go of this machine, `TZ=UTC` as there. `go test` gets `-json -count=1`.
- The scripts of V1 put both names back only when the patch didn't apply. The end is the same.
- A script that can't apply its patch goes on without it in six V2 tasks. Here that is a fail that says so. After step 1 it can't happen but for a folder in the way of a file.
- The limit is the runner's 40 minutes, and its retry of a start-up timeout is left out.

And for one:

- `babarot__afx-69`: the script doesn't put back the old names of the tests its patch renames. For an agent that moved the tests with the code, which the task asks for, the patch doesn't apply, the script goes on with `cmd/meta_test.go` of the base, which imports the packages the task removes, and fails right work. Here both names are put back. The script's own way is run too and kept as `script`.
- `apache__devlake-8877`: the end-to-end packages, which the script skips without a database, and `./plugins`, which it always skips, are not run. One package is graded.
- `GizClaw__flowcraft-84`: its tests load two tokenizer files from the web. `-prepare` fetches them, by hash, and `TIKTOKEN_CACHE_DIR` names them.

`-selfcheck` proves each task before any model: the official patch passes, the untouched tree fails, and both are graded the same twice. A task without a good one doesn't run. It also runs `go mod tidy` offline on both, and `untidy` names the modules where that fails, which an agent can't tidy either.

Beside the verdict a record has `passed` of `packages` (of the packages the official patch passes), the packages that fail to build or to vet and did not on the base, and `reach`: of the files the official patch changes, how many the agent changed too and which it missed. The dataset keeps the tests in the test patch, so none of those is a test. `known` counts the files the base has, whose names the agent can't choose. An untouched tree passes some packages of some tasks: 84 of 92 in `kubernetes-133982`, 9 of 13 in `flowcraft-84`, 1 of 4 in `anubis-1308` and in `gitea-35775`.

## Caches

A trial starts from a clone of the task's warm caches (APFS clones, which take no space until written to): the base built and vetted, the graded tests' dependencies compiled, and gopls's cache filled by one `gopls stats`. No trial finds what another built. The next task's caches replace the last's. All 18 would take 17 GB.

The suite stops when the disk has under 10 GB free.

## Measures

The tokens are what Claude Code reports to Nyte, subagents included. The cost is Claude Code's own figure at list price: a subscription isn't billed it. Claude Code's session files of the copy give what the server's API doesn't: the model that answered each request, the effort, the largest context, and when each tool was called. They are kept under `private/transcripts`, and the folder Claude Code made for the copy under `~/.claude/projects` is removed.

`edits by hand` is the edit tool and the shell commands that write files, as far as their text shows. `rereads` is the reads of a file read before. `confirmed` is the text searches for a name after a complete answer about it.

The summary gives, for each model, pooled, and for the five tasks: passes, tokens to success (the tokens of the passing trials by their number), the cost of all trials and for a pass, and for every measure the two means, the paired difference with its standard deviation over pairs and its median, and how many pairs favor each arm. It says when an arm has under five passes.

A run stops at the first answer by a model `-expect` doesn't name or at another effort, so neither an alias that moves on nor a fallback of Claude Code's mixes two models, and at a limit of the plan. The trial the limit cut is run again.

## Running

macOS only. From `server/`:

```sh
S=~/nyte-scratch/promax
sh bench/code/build-head.sh $S/bin
$S/bin/codebench -suite promax -prepare
$S/bin/codebench -suite promax -selfcheck
$S/bin/codebench -suite promax -dry -nyte $S/bin/nyte
```

`build-head.sh` builds nyte, the agent and the bench from the commit HEAD names, whatever else is in the work tree, and writes the commit in `bin/COMMIT`.

The run is 18 tasks, 2 arms, 2 models and 2 repetitions: 144 trials, one at a time. `-trials 12` stops after the plan's first 12: three tasks in both arms on both models. An agent starts it through `launchctl`, as the README says why:

```sh
cd ~/nyte-scratch/promax
launchctl submit -l ai.nyte.promax -o $PWD/run.log -e $PWD/run.log -- /usr/bin/env PATH="$PATH" /bin/sh -c "$PWD/bin/codebench -suite promax -nyte $PWD/bin/nyte & pid=\$!; trap \"kill -TERM \$pid\" TERM; wait \$pid; wait \$pid 2>/dev/null; trap - TERM; launchctl remove ai.nyte.promax"
tail -f run.log
```

The same command goes on where the last stopped: after `-trials`, a limit, or `launchctl remove ai.nyte.promax`. The records are in `private/results.jsonl`, and `-summary` reads them. `-rescore old.jsonl -out new.jsonl` grades the recorded patches again on new copies, which is how the official runner takes an agent's work.
