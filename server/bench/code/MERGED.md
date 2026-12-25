# The suite merged: tasks from recently merged pull requests

## The rule that picks a task

Written on 2026-12-24, before any list of pull requests was looked at. A script, `merged/select.py`, applies 1 to 6, `-admit` and `-selfcheck` apply 7 and 8, and a reader applies 9. The script logs why each candidate before the one taken was passed over.

1. **Repositories**, in this order: `kubernetes/kubernetes`, `go-gitea/gitea`, and `hashicorp/terraform` if the first two leave a place empty. All are Go, large, and build on macOS.
2. **Merged** into the default branch from 2026-11-01 to 2026-12-24 23:28 UTC, when the list was first taken, so after the training data of every model in the pilot. Not by a bot, and not a backport, a cherry-pick, a revert or an update of a dependency.
3. **Six places**, one for each of the first two repositories and each kind:
   - `fix`: labelled as a bug, 3 to 9 source files.
   - `feature`: labelled as a feature or an enhancement, 3 to 9 source files.
   - `wide`: 10 or more source files, whatever its label.

   A place its repository can't fill goes to the next repository in the list, with the same kind.
4. **A source file** is a Go file that is no test, not generated, not vendored and not in a folder of tests. A pull request has 40 to 1,000 changed lines in them.
5. **Nothing generated**: no file marked as generated, no `go.mod`, `go.sum`, `vendor/` or API description. An agent would need tools that reach a network to make them.
6. **Not one mechanical move**: in at least three source files the removed and the added lines differ by more than names, which is to say they still differ with every identifier masked.
7. **Its own tests**: at least one `_test.go` file outside the folders of end-to-end and integration tests, and in it at least one test that fails without the change and passes with it on this machine, with no network. A graded package takes at most five minutes.
8. **Few names to give away**: the hidden tests need at most ten names or signatures the base lacks. With more, a statement that says them all is a design and not an issue.
9. **A statement can be written** from the issue and the description that a maintainer would accept as the issue, that says every name the tests need, and that nothing in the tests contradicts.
10. **Order**: the latest merged first. The first that meets 1 to 9 is taken, and none is replaced for what a model does on it.

### One amendment

The rule was committed before the first listing, as `342a1db45a`. Two things were added after it: the time in point 2, because pull requests went on being merged while the tasks were made, and this one. It was made on 2026-12-24 after the first candidate of each place was seen, before any was run by a model, and for one reason that has nothing to do with how hard a task is. Point 2 asks when a pull request was merged, to be past the training data. The first Kubernetes candidate for `wide`, #139277, was merged on 2026-11-20 and has been public since 2026-05-25, five months before the training data of two of the three models ends. So:

2a. **Opened** from 2026-11-01 too.

It changes that one place. The first candidates of the other five were all opened in November or December.

## The six tasks

| Task | Place | Pull request | Passed over before it |
| --- | --- | --- | --- |
| `kubernetes-144350` | fix | Flush opportunistic batch between placements | none |
| `kubernetes-144083` | feature | Make opportunistic batching aware of node ranks | none |
| `kubernetes-144040` | wide | Classify kubelet admission rejection types | #139277 (2a), #143760 (7), #144065 (8, 20 names), #143714 (8, 14 names) |
| `gitea-40370` | fix | Check unit access in dashboards and global issue search | none |
| `gitea-41101` | feature | Pin workflows to the top of the workflow list | none |
| `gitea-41119` | wide | Look up runner tokens, invites, OAuth2 codes and sessions by hash | none |

"Passed over" counts the candidates that met 1 to 6. `select.py` logs those that didn't, each with the point it fails.

A task's file, `merged/<id>.json`, is described in [FORMAT.md](merged/FORMAT.md). Its statement marks every passage we wrote, with why. `-list` prints the statements that way, and an agent gets the text alone, followed by the line every task of [promax](PROMAX.md) ends in.

## Proof

`-selfcheck` proves each task before any model:

- The untouched tree and the tree with the official change are each graded three times by the hidden tests, by single test. A test that fails on every run of the first and passes on every run of the second must turn. One that passes on the base must stay passing. One that doesn't answer the same each time is left out and named.
- The compiler builds the hidden tests on the base and says every name they lack. `-admit` refuses a task whose statement doesn't say one of them, or that has a link or names a file of the solution.
- `seen` is how many of the lines the official change writes the tests that must turn run. A trial can get the others wrong and pass.

`-dry` then does it again as a trial, in each arm and with each harness: it grades the copy the agent finds, has a scripted model apply the official change, and grades that.

A trial passes when every test that must turn does and none that must stay passing breaks. When one of them fails, the tree is graded again, up to three times in all, and a test counts as failed when it fails every time: `TestRecordingMetrics` of Kubernetes waits on a clock and failed once on the official change in a dry trial. The rule was made after that and before any Kubernetes trial by a model. A record has the number of gradings and the tests that changed their answer. Beside the verdict a record has what the repository's own linter newly finds, without tests, the files changed outside the official change, and the packages that newly fail to build or vet. They are measures and decide nothing.

### Second grades

Two tasks have a second grade beside the published one. Every report gives both, the published first, and the verdict of a record stays the published one; `swe.second` stands beside it. Each changes one hidden case, named with its reason in the task's file (`second`), and nothing else. The official change has to pass both and the untouched tree to fail both. Both were made on 2026-12-24, **after results were seen**, and apply to every record of the task in all arms.

There will be no third, unless a test contradicts the statement or the product's code and that can be shown without looking at a trial.

**`gitea-41119`.** `TestTokenHashMigrations` puts two invites into a table with an ID and a token alone, so both have team 0 and an empty email. A migration that puts the table's indexes back after SQLite rebuilds it fails there with `UNIQUE constraint failed: team_invite.team_id, team_invite.email`. No real table has two such rows, since the product's own struct has that index. The second grade gives the rows distinct teams and emails. When it was made, two trials with the engine and one without had failed by it. The official change leaves the indexes to `SyncAllTables`, which Gitea runs right after its migrations, so it loses none.

**`kubernetes-144083`.** A case of `TestBatchRankInvalidation` asks for a hint in an ordinary cycle that has the same number as the PodGroup cycle before it. The scheduler doesn't do that. `pkg/scheduler/backend/queue/active_queue.go` at the base commit:

```go
	// schedCycle represents sequence number of scheduling cycle and is incremented
	// when a pod is popped.
	schedCycle int64
```

`unlockedPop` returns an entity only after `unlockedMoveEntityToInFlight`, which ends in `aq.schedCycle++`. `ScheduleOne` pops one entity and schedules it either as a pod or as a PodGroup, and `scheduleOnePod` begins with a new `CycleState`, so an ordinary cycle never has the number of a PodGroup cycle. The statement asks that ranked results are "only used within the PodGroup scheduling cycle that produced them". A batch that compares the numbers does that, and fails the case. The second grade gives the ordinary cycle the next number.

This fault was not found by reading the tests first. The case was read as fair then, and looked at again after all four trials that had written a solution failed it, two in each arm. Whether those four then pass is being measured.

### Limits of the tests

- `kubernetes-144083` wants `scheduler_batch_rescore_attempts_total` at 1 also when ranking leaves the previous node out or fails. The statement doesn't say so, and a solution that ranks before it counts would fail. It is left as it is.
- `gitea-41101` is graded by one test, which runs 15 of the 50 lines of the official change that can be run. A trial can pass it with most of the feature wrong.

## Harnesses

Claude Code runs as in promax. What is said there of the sandbox, the caches, the grading and the scan for attempts holds here. This is what Codex needs beside it:

- **Shell.** Codex runs commands in a login shell. The owner's zsh files put `~/.nyte/bin` first there, which is another nyte than the trial's. `ZDOTDIR` names a folder of the bench's in both arms and both harnesses. It has two one-line files, which put back the `PATH` the server gave after macOS's own `/etc/zprofile` reorders it: that would find Homebrew's Go before the one the tasks were proven with.
- **Settings.** The folder first on the server's `PATH` has a `codex` that runs the owner's with settings that come before `~/.codex/config.toml`: no web search, apps, plugins, hooks, browser, computer use or image generation, none of the owner's MCP servers, the standard service tier, and what Codex has by itself for verbosity, personality and context, where the owner's file has other values. The file is read for the names of the servers and not changed.
- **Prompt.** Nyte gives Codex the section as developer instructions. `-dry` compares the first request of the arms, and the section with Claude Code's.
- **Network.** The gate lets through `chatgpt.com` and `openai.com` for Codex, and Anthropic's hosts for Claude Code.
- **Files.** Codex's lists of chats are the trial's own (`sqlite_home`). Its session files of the copy are copied to `private/transcripts` and removed. The sandbox refuses the owner's other sessions.

## Models

One small and one large model of OpenAI's beside the three of Anthropic's, each at its harness's default effort, which is `medium` for all five. Codex lists the default with the model.

- `gpt-6.3-astra`: the newest and most capable model the owner's Codex offers, and the first in its list.
- `gpt-6-luna`: the cheapest of the current generation it offers.

OpenAI gives 18 May 2026 as the end of what both know. A model that isn't in `trainedTo` doesn't run, and neither does one trained past the day a task was merged.

## Cost

Claude Code reports a cost and Codex reports tokens alone: input, the part of it from the cache, what was written to the cache, output, and the part of it that was reasoning. So a record has two numbers that are never added or put in one column:

- `tokens.cost` is what the harness reports, and nothing for Codex.
- `swe.computed_cost` is the tokens of each request at the published list price of 2026-12-24 (`prices` in `promax_harness.go`), for both harnesses alike. A longer request has its higher price.

The export has a column for each, and the chart takes the computed one. On the eight recorded trials of promax the computed cost is within 0.1% of the reported one for six and 3 to 4% under for two, which had a request that Claude Code's session file doesn't hold. Nobody is billed either on a subscription.

## Arms

- `none`: nothing tells the agent of the engine.
- `called`: the message begins with a link to the skill `nyte-code`, as an owner calls one, and then has the same statement. Nothing else differs.
- `optional`: the first engine trials. A prompt section told the agent of the engine and left the choice to it. They are kept and reported, and not run any more.

The none arm was run once, with the build of `32a85f118f`, and the arm `called` later with another agent beside the same server. The none arm isn't told of the engine, so its trials pair with both. This has to be the same for that:

- **nyte:** the server's binary, byte for byte. The agent beside it is new and lacks the section, the setting `code.skill` and the hook that told subagents. `-dry` compares the first request of the arm `called` with the one kept of the none arm, and fails when more than the link differs.

  Two fields are exempt, and no other:

  - **The three hex digits after the version in Claude Code's billing header** (`cc_version=2.1.354.677`). The version before them must match. They seem to be a checksum of the message. For three statements a request of the none arm and one with the old section in its prompt are kept, and the digits are the same in both: `677` for `kubernetes-144350`, `dd1` for `gitea-40370` and `c7c` for `gitea-41119`. Two other statements have other digits, and so does `kubernetes-144350` with the link (`363`). The code that computes them wasn't found.
  - **`turn_started_at_unix_ms` in Codex's turn metadata**, the time the turn began, which no two requests share.
- **Harnesses:** Claude Code 2.1.354 and codex-cli 0.179.0, with the settings above.
- **Models:** the five, resolved to `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6`, `gpt-6-luna` and `gpt-6.3-astra`, all at the effort `medium`.
- **Tasks:** the files in `merged/`, and the proofs in `selfcheck.json` that name the tests.
- **Grading:** up to three times when a needed test fails.
- **Machine:** go1.27.5, the same modules, the caches warmed the same way, lanes beside each other.

`-pair` joins the arms and refuses a pair whose harness version, models, effort, base commit, `.nyte/code.json`, number of tests that must turn or way of grading differ. git and the reader have to see to the rest.

```sh
bin/codebench -suite merged -pair <none records> -with <called records> -variant called -out called.jsonl
```

What can't be the same is the time, and that is a limit of every number that compares the arm `called` with `none`: the arms of a pair no longer ran one after the other, and a model that its maker changes in between would count as the engine's doing. A record has when the agent was asked (`swe.began`) and the exact IDs of the models that answered (`swe.models`). For Claude Code that is the ID in each response of the API. Codex writes the ID beside each response's usage and doesn't say whether it is the API's or the one asked for. A model changed under the same ID shows in neither.

## Speed of the machine

The pilot runs in lanes at the same time, so wall time is recorded and not compared, and a record has the machine's load at its start and end. A lane is a scratch folder of its own with its own home, caches and records. Both arms of a pair run in one lane, one after the other. Without `-load 0` a trial waits until the load over a minute is under 15.

The harnesses differ in what they do with a long command. Claude Code stops waiting after 120 s, or up to 600 s when the call asks for it, and leaves the command running in the background. Codex ends none: a wait is at most 30 s, and the agent can wait again. `swe.slow` has every shell command that took 30 s or more or met Claude Code's limit, in both arms, with its seconds and whether it ran the engine.

`-probe` times the first `show` and a second one, and one `refs` by a place and by a package's name.

## Limits of the plans

Both plans are also the owner's for work. A record has every window before and after the trial. No trial begins once its harness's weekly window is at 60% (`-week`), a run stops after the trial that got it there, and one stops too when the window isn't told. The same command goes on from there. It also stops at a computed cost of $250 (`-spend`), trials thrown out and the lanes named by `-beside` counted, under 8 GB of free disk, when four trials of the engine arm ended and none called the engine (`-idle`), at an answer by another model or effort than expected, and at a limit of the plan.

## Not built

- **Would a maintainer merge it?** A judge of that would need the diff, the statement and the repository's rules for contributions, without the arm, the model or the official change's authorship; the two diffs of a pair in random order; a second judge of another maker, so that none grades its own family alone; and a set of real review decisions of these repositories to measure the judge against before its word counts. Hidden tests say that a change works and nothing about whether it is wanted in that shape.
- **Other languages.** `runner.kind` `command` is read and checked, and refused at a run.

## Running

macOS only. From `server/`:

```sh
S=~/nyte-scratch/merged
sh bench/code/build-head.sh $S/bin
$S/bin/codebench -suite merged -prepare
$S/bin/codebench -suite merged -selfcheck
$S/bin/codebench -suite merged -admit
$S/bin/codebench -suite merged -probe -nyte $S/bin/nyte
$S/bin/codebench -suite merged -dry -nyte $S/bin/nyte
```

The pilot is six tasks, two arms and five models, once each: 60 trials, one at a time.

```sh
cd ~/nyte-scratch/merged
launchctl submit -l ai.nyte.merged -o $PWD/run.log -e $PWD/run.log -- /usr/bin/env PATH="$PATH" /bin/sh -c "$PWD/bin/codebench -suite merged -nyte $PWD/bin/nyte & pid=\$!; trap \"kill -TERM \$pid\" TERM; wait \$pid; wait \$pid 2>/dev/null; trap - TERM; launchctl remove ai.nyte.merged"
tail -f run.log
```

`launchctl remove ai.nyte.merged` stops it, and the same command goes on from there. The records are in `private/results.jsonl`:

```sh
bin/codebench -suite merged -summary private/results.jsonl
bin/codebench -suite merged -export private/results.jsonl > points.csv
bin/codebench -suite merged -chart private/results.jsonl > chart.svg
```
