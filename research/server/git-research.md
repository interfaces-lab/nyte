# Git in pure Go: what it takes

December 2026. Research for the server's git layer. The design that came out of it is in [git-plan.md](git-plan.md).

**Read section 7 first.** The research below asked "how far does pure Go go?" and the answer was "all the way, for 10,400 lines". That engine was built, measured and deleted. The server now asks the user's git for everything, and sections 1 to 6 are kept for what they measured, not for what they recommended.

Four studies ran on this Mac (M4 Pro, macOS 27.3, Go 1.27.4, git 2.54.0): go-git measured against real git, every Go diff library measured against `git diff`, a survey of the tools that live inside git, and file watching on macOS. The go-git study is kept whole in [git-research/go-git.md](git-research/go-git.md). The machine rebooted during the work and wiped `/tmp`, which took the other three full reports and their harnesses; their findings and numbers are below as their authors reported them, and the diff harness was rebuilt as the tests in `server/git/patch`.

Test repositories: `torvalds/linux` at depth 1 (97,391 files), `git/git` in full (83,187 commits), this repository (3,117 tracked files, 318,000 on disk with ignored folders), and scripted ones.

## Short answers

| Question | Answer |
| --- | --- |
| How far does go-git go? | Objects and refs are fine. Status, patches, renames, blame and file history are wrong, slow or both. It can't read reftable, split or sparse indexes, and v5 can't open this repository at all. |
| Can anything in Go match `git diff` byte for byte? | Only git's own algorithm. `go-git/go-xdiff`, a Go port of xdiff, produced git's edit script on 800 of 800 file pairs. Everything else matched on 4 to 12%. |
| What do the tools that live in git do? | Nearly all of them ended up running the git binary for writes and the network, after trying a library. The ones that kept a library use it for reads. |
| What is better written here? | Nothing of git itself. What is written here is the part that makes git feel fast: file events, a status updated for the paths that changed, and snapshot bookkeeping. Section 7 says why. |
| What must go through the user's git? | Everything. |
| How should a watch work? | One FSEvents stream per repository, without cgo, naming the paths that changed, so git is asked only about those. |

## 1. go-git

Tested: v5.19.4 and v6 at one commit past beta 2, in process, one repository opened once, warm, median of several runs. Git's times are whole process starts.

| Item | Result |
| --- | --- |
| Status speed | linux: git 288 ms, v5 1.54 s, v6 1.96 s. Git with its fsmonitor daemon: 44 ms. This repository: git 27 ms, v6 88 ms, v5 8.9 s on a copy. |
| Status output | Differs from git in 11 of 23 edge cases (v5) and 10 (v6): conflicts, staged renames, intent-to-add, type changes, `.git/info/exclude`, `core.excludesFile`, `core.fileMode=false`, case-only and Unicode-form renames. |
| Index | Reads versions 2, 3 and 4. Fails on split and sparse indexes; v5 fails on `index.skipHash`, which `feature.manyFiles` sets. Writing an index drops every extension. |
| Linked work trees | v5 opens one and sees no refs unless a flag is set, and refuses `extensions.worktreeConfig`, which this repository has. v6 creates work trees git rejects when given relative paths. |
| Submodules | Sees a new commit. Misses changes inside. |
| Attributes | Parsed and never used. Line endings, filters, LFS, `binary`, `-diff`: all ignored. Touching an LFS file makes it "modified". |
| Renames | 168 of 200 commits agree with `git diff -M`. Inexact renames: 248 of 294. Executable files: 0 of 28. |
| Blame | 95% of lines agree. 234 to 564 s per file where git takes 34 to 77 ms, and up to 1.5 GB of memory. |
| Log | 83,000 commits: git 76 ms with its commit-graph, v6 1.1 s, v5 2.0 s. The history of one file: git 30 ms, v6 47 s, and a different set of commits. Every `Log` in a shallow clone fails at the boundary. |
| SHA-256, reftable | v5 neither. v6 reads SHA-256; no reftable. |
| Concurrency | Object reads are safe. In v6, 19 of 20 concurrent `Status` calls panicked. |
| Memory | 284 to 637 MB allocated per status of the linux tree. |
| Patches | 19.1% of 643 files byte-identical to `git diff --full-index`. 88.5% once the function name in each hunk header is ignored; the rest are different hunk boundaries. |

Two findings shaped the plan more than the totals:

- **go-git never writes refreshed stat data back, and neither should we.** A file whose mtime moved is hashed again on every call. A server that holds the repository open can keep that cache in memory instead, which a library call can't.
- **Its slow parts are slow by structure.** v5 walks every ignored folder file by file and filters afterwards. v6 spends 82% of status in syscalls behind a path-safety layer. Neither reads git's fsmonitor or untracked-cache extensions.

Forgejo removed go-git in v9.0 (October 2024) citing repository corruption and missing features. Gitea keeps it as an experimental build tag.

## 2. Patches that match git

### What was measured

500 real changed-file pairs (300 from git/git, 200 from this repository) and 300 adversarial ones, each candidate's hunks compared with `git diff` under pinned flags.

| Candidate | Byte-identical, real / adversarial | Same edit script | Why it differs |
| --- | --- | --- | --- |
| git's xdiff compiled to WebAssembly, run in wazero | 100% / 100% | 100% | |
| `go-git/go-xdiff` | 99.6% / 94.7% | 100% / 100% | One step it leaves to the caller: git cuts a hunk heading at the first invalid UTF-8 byte |
| go-git's own encoder (sergi/go-diff) | 11.8% / 7.7% | 83.6% | Wrong heading, different slider positions |
| `znkr.io/diff` with its indent heuristic | 6.2% / 14.3% | 97.4% | No heading |
| `pkg/diff`, `hexops/gotextdiff`, `go-internal/diff` | about 6% | 87 to 90% | No heading, sliders, larger scripts |
| `aymanbagabas/go-udiff` | 4.8% / 6.7% | 68.2% | Sliders, larger scripts |
| `pmezard/go-difflib` | 3.6% / 2.0% | 68.2% | 9.4% of its patches are invalid |

Speed on a 20,000-line file: go-xdiff 2.5 to 11 ms, the WebAssembly module 5 to 22 ms, a git process 14 to 42 ms of which 7 to 17 ms is the process starting.

### What a patch has to reproduce

1. Lines keep their `\n`. A last line without one is not equal to the same text with one.
2. Git's diff is not minimal. Before the search it discards lines that occur too often, which changed the result on 6 of 500 real pairs.
3. The Myers search with git's scan order, tie rules and two cost cut-offs.
4. Sliding each change group to where the indent heuristic scores best.
5. Hunks merge when the gap is at most twice the context. A count of 1 is left out of `@@`. A count of 0 starts one line earlier.
6. `\ No newline at end of file`.
7. The heading after `@@`: the nearest earlier line that starts with a letter, `_` or `$`, cut at 80 bytes, trailing space trimmed, cut again at the first invalid UTF-8 byte. Language-specific headings apply only when `.gitattributes` names a driver.
8. Headers: C-style quoting of paths; a tab after a name with a space on the `---` and `+++` lines; those two lines left out when there are no hunks; the `index` line only when the blobs differ, its mode only when both modes are equal.
9. Binary is a NUL in the first 8,000 bytes. A file that becomes a symlink prints as a deletion and an addition. A submodule prints `Subproject commit`.
10. Renames: exact matches by blob, then same-name pairs at 75%, then a similarity matrix at 50% that keeps four candidates per file, limited to 1,000 by 1,000.
11. The work tree side is the content as git would store it, not the raw file.

Items 1 to 6 are go-xdiff. Items 7 to 10 are `server/git/patch`, written against git's behaviour and tested on 1,007 changed files and 792 renames from this repository's history plus 29 scripted cases, all identical to git. Item 11 is the `git` package's cleaning.

### Flags that pin git's output

The tests use this as the oracle, and it is what "as git diff prints" means everywhere in the server:

```sh
env -u GIT_DIFF_OPTS -u GIT_EXTERNAL_DIFF GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
git -c core.quotePath=true -c diff.suppressBlankEmpty=false diff --no-color --no-ext-diff \
  --no-textconv --diff-algorithm=myers --indent-heuristic -U3 --inter-hunk-context=0 \
  --default-prefix --full-index -M -l1000 -O/dev/null --no-relative --submodule=short
```

`diff.suppressBlankEmpty` matters to the clients: with it on, `@pierre/diffs` rejects blank context lines.

### Licence

- xdiff, and so go-xdiff, is LGPL-2.1+. Nyte is MIT. Linking it into the binary carries the LGPL's duty to let a user relink, which an open-source binary meets. This still wants the owner's decision.
- Git's header and rename code is GPL-2.0-only. `server/git/patch` copies none of it. Its rename scoring had to use git's constants (64-byte spans, a modulus of 107,927, four candidates per file) to give the same scores, and its author took them from memory of how git behaves, not from a document. They are parameters of an algorithm, but a legal review should look at `rename.go` before a release.
- If LGPL is not acceptable, git's xdiff as a 69 KB WebAssembly file is the same licence but replaceable on disk.

## 3. What the tools that live in git do

| Tool | What it does | What it regretted |
| --- | --- | --- |
| gitoxide | Runs three status checks in parallel. 1.85 times faster than git on WebKit, 5 times slower on a cold, clean linux checkout. No push, hooks, sparse checkout, partial clone, reftable, signing or text patches. | "Faster than git" is not automatic for a library. |
| jj | Snapshots the working copy before nearly every command against a `tree_state` file of mtime, size and type. Refuses new files over 1 MiB. Its operation log is content-addressed and needs no locks. | Moved fetch and push from libgit2 to the git binary in 2025 after about 40 SSH and authentication bugs. |
| GitButler | Stores each undo snapshot as a commit in the user's object store, off their branches. Every restore takes a snapshot first. | Its library code ignored commit signing, and hooks took years of fixes. Network operations run the user's git. |
| Zed | Dropped libgit2 in June 2026. Every operation runs git with `--no-optional-locks`. Base texts for gutter diffs come from one long-lived `cat-file --batch`; the diff itself runs in process. | Removed agent checkpoints in November 2026: a snapshot before every prompt hung in large repositories. |
| VS Code | Git binary for everything. Refreshes status 1 s after the last change, at most once per 5 s, only while focused. Gives up past 10,000 entries. | Large repositories. |
| Gitea, Forgejo | Git binary with long-lived `cat-file --batch` processes. | go-git: see section 1. |
| Gitaly | Left libgit2 for spawned git with a cache of `cat-file` processes. | Hidden repeated lookups, and lagging support for new formats. Its write-ahead log is the closest prior art for crash-safe ref updates. |
| Sourcegraph | Replaced "run any git command" with typed operations after it became a remote code execution bug. | Raw arguments. |
| Codex | Ghost commits made with a temporary index. | Undo wiped staged changes and was removed in April 2026. Its desktop app's checkpoint refs left 102 GB of orphan objects in a 5.7 GB project. |
| Cline | A shadow repository; later `stash create` and private refs. | Renamed nested `.git` folders to add their files, and left them renamed after crashes. |
| opencode | A separate git directory that borrows the user's objects through alternates. | A 90 GB snapshot of ignored files, a 533 GB leak of temporary packs, and gc failures when the user's own gc pruned borrowed objects. |
| Claude Code, Cursor | Keep copies of the files their edit tools touched, without git. Shell commands are not covered. | |

For isolation, Claude Code, Cursor and the Codex app all use `git worktree`, and each grew a way to bring ignored files along (`.env`, `node_modules`), because a fresh work tree has none. Copy-on-write clones (`clonefile` on APFS) copy everything in about a second, and carry build caches with absolute paths back to the source.

No client tool was found that records a push before it runs and reconciles afterwards. The pieces exist: `--porcelain` for a per-ref outcome, `ls-remote` to ask the remote, Gitaly's log for the idea.

What they would tell us:

1. Push, fetch and clone go through the user's git.
2. Pin configuration on every git call, and offer typed operations, never raw arguments.
3. A background reader must never take the index lock, and needs its own stat cache.
4. Never put a snapshot in the path of a prompt unless its cost scales with the change.
5. Keep snapshots out of the user's refs, object store and watched folders.
6. Never touch the user's index or rename their `.git`.
7. Cap what a snapshot captures, on every code path.
8. Snapshot before restoring.
9. Drive status from filtered watcher events, and measure cold, clean and huge repositories.
10. Detect formats you can't read and say so.
11. In Go, a library must never write to the user's repository.

## 4. What is written here, and what is taken

This table is the decision the first build followed. Section 7 reverses it.

| Piece | Decision | Why |
| --- | --- | --- |
| Line diff | go-xdiff, pinned | The only code that matches. Porting xdiff again would be the same licence and more risk. |
| Objects, packs, refs, config, history | Written here, about 3,400 lines | go-git's are usable, but they come with its caching, its 55 KB-per-read allocation habits and no alternates without a flag. Ours reads an object in about 40 µs, survives gc and repack under a live process, and is tested against `cat-file` on every object. |
| Index, ignore rules, attributes, cleaning, status | Written here | This is where every library was wrong, and where a long-lived process can do what a library call can't: keep the stat cache. |
| Comparisons, patch headers, renames | Written here | No library prints what git prints. |
| Blame | Written here on go-xdiff | go-git's is ten thousand times slower than git's. |
| Snapshots | Written here | No tool's design survived contact: each one that used git's own index or object store has the bug reports in section 3. |
| Commit-graph, multi-pack-index, bitmaps | Not read | The idx files stay beside a multi-pack-index. A `Log` of 1,000 commits takes 7.6 ms without the commit-graph. Worth revisiting for ahead and behind counts on very long histories. |

Not read yet, and refused by name when a repository is opened: SHA-256 and reftable. Both become defaults for new repositories in git 3.0, so both are near-term work. Partial clones open; a missing object is an error for that one file.

## 5. What goes through the user's git

| Operation | What a library gets wrong |
| --- | --- |
| Fetch, push, clone | Credential helpers (osxkeychain, Git Credential Manager), SSH config (`ProxyJump`, `IdentityAgent`, 1Password's agent), `includeIf` identities. jj and GitButler both moved here. |
| Commit | Hooks (`pre-commit`, `commit-msg`; husky and lefthook through `core.hooksPath`), signing by GPG, SSH or X.509, templates. GitButler's library path ignored signing. |
| Stage, unstage, checkout, discard | Clean and smudge filters, LFS, `autocrlf`, sparse checkout, split index, and the index extensions a library drops. |
| Work trees | The repository's own bookkeeping under `.git/worktrees`, and `post-checkout`. |

These happen at the speed of a click. Reads happen at the speed of typing. That is the line.

## 6. Watching

### What makes a status stale

| Signal | Paths |
| --- | --- |
| Work tree changed | Anything outside `.git`; `.gitignore`, `.gitattributes`, `.gitmodules` anywhere |
| Index changed | The rename onto `index` (`worktrees/<name>/index` in a linked work tree); a new `sharedindex.*` |
| HEAD or branch changed | `HEAD`, `refs/heads/**`, `packed-refs` |
| Other refs changed | `refs/remotes/**`, `refs/tags/**`, `refs/stash` |
| Rules changed | `config`, `config.worktree`, `info/exclude`, `info/sparse-checkout`, the global config, the excludes file |
| An operation started or ended | `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `REBASE_HEAD`, `rebase-merge/`, `rebase-apply/`, `sequencer/`, `BISECT_LOG` |
| Never matters | `*.lock`, `objects/**`, `logs/**`, `ORIG_HEAD`, `FETCH_HEAD`, `COMMIT_EDITMSG`, `fsmonitor--daemon/**` |

`git status` itself writes to `.git` unless `GIT_OPTIONAL_LOCKS=0` is set: it takes `index.lock` and renames it over `index` when it refreshed anything. A server that ran `git status` to learn the status would wake itself.

### How to find out

Measured on the 97,000-file tree with a burst of 10,000 file writes:

| Approach | cgo | Median latency | Burst seen | Notes |
| --- | --- | --- | --- | --- |
| FSEvents through purego | no | 10.9 ms | 10,000 | 5 file descriptors, 11 MB, set up in 3 ms |
| FSEvents through typescript-go's assembly trampoline | no | 62.5 ms, its own debounce | 10,000 | About 880 lines with assembly per CPU |
| FSEvents through cgo libraries | yes | 11.3 ms | 10,000 | One of them lost 15% on a small tree with no signal |
| kqueue (fsnotify and others) | no | fails | fails | One descriptor per file: "too many open files" after 3 to 6 s |

FSEvents reports dropped events with a flag, never silently, as long as the callback only copies and returns. It can exclude up to 8 folders inside the system service.

The walk with no watcher at all, warm:

| | linux, 97,000 files | This repository |
| --- | --- | --- |
| lstat of every tracked file, 8 goroutines | 84 ms | 2.9 ms |
| Read every folder that isn't ignored | 105 to 131 ms | 4.6 ms (608 ms if it enters `node_modules`) |
| `git status --porcelain=v2` | 288 to 358 ms | 27 to 52 ms |
| `git status` with fsmonitor and the untracked cache | 44 ms | |

### Design

- One FSEvents stream per repository through purego, at file level, 20 ms latency. No cgo anywhere in the server.
- Events are classified by the table above. Work tree paths invalidate rows of the repository's table. Paths in `.git` that matter make the repository read its index, refs or config again, which it does by stat anyway. Lock files and `objects/` are ignored.
- A dropped-events flag, or a rescan flag on a folder, invalidates that subtree or everything.
- A status is computed at most once per settle period and only while someone watches. A write or a snapshot flushes the stream first: FSEvents learns of a write up to 50 ms after it happens, so the binding writes a marker file in a private folder and waits for its event.
- Not on the server's own account: the server never runs `git status`, and never refreshes the index.

Linux, later: inotify needs one watch per folder and a walk to place them, and fanotify needs privileges for a whole filesystem. The full walk above is fast enough to poll until then.

## 7. What building it taught

The pure-Go engine was built to the table in section 4, in one session.

| | Result |
| --- | --- |
| Size | 10,400 lines of Go without tests, 5,700 of tests |
| Patch text | Identical to git on 10,600 changed files |
| Status | Identical on 51 scripted repositories and a 160-batch random walk |
| Blame | Identical on 7,063 lines |
| Status after one edit | 0.5 to 2 ms on this repository, 6 ms on the 97,000-file tree |
| Open questions it left | LGPL for the line diff; rename scoring written from memory of git's constants; SHA-256 and reftable refused; filters other than LFS not applied; no commit-graph |

It worked, and it was the wrong thing to have built. The owner's review:

> We looked at go-git as a full reference, but what I want is more like VS Code, where we have super fast server calls to local. That is the layering throughout the whole system. All we are trying to do is make the server feel fast and take advantage of what local has, not recreate a whole local. A local experience is not local in the binary.

The research had the evidence for this and drew the wrong conclusion from it. Section 3 found that nearly every tool that lives in git ended up running the git binary. Section 6 found that git answers a status in 44 ms on the largest tree when something tells it what changed. The brief asked how far pure Go goes, and the work answered that question when it should have asked what the product needs: a server that feels fast, on a machine that already has a fast git.

What the measurements say about asking git, on this machine with the real binary and not the macOS launcher:

| Call | This repository | 97,000-file tree |
| --- | --- | --- |
| `git status`, whole | 19 ms | 263 ms |
| `git status -- <the changed paths>` | 7 ms | 14 ms |
| A patch for one or two paths | 5 ms | 10 ms |
| `git cat-file blob` | 4 ms | |
| `git cat-file --batch`, long-lived, per object | 62 µs | |
| `git hash-object --stdin-paths`, long-lived, per file | 203 µs | |
| `git diff --raw --numstat HEAD`, 1,000 changed files | 68 ms | |
| `git diff-index --cached -M`, `ls-files -o`, `config --list`, `for-each-ref` | 4 to 14 ms | |

The one thing a plain "run git status on every change" design gets wrong is the whole-repository walk, which is why VS Code debounces for a second and throttles to once per five. File events remove that: they name the paths, and a status limited to those paths costs 14 ms whatever the size of the repository. That is the piece of the first build worth keeping, and it is the only one that was.

What went with the engine:

- Both licence questions. Nothing links go-xdiff, and no rename scoring is written here.
- The list of formats refused or half-read: SHA-256, reftable, split and sparse indexes, partial clones, the commit-graph, filters. git reads what git reads.
- 15,000 lines, counting tests whose only job was to prove the engine agreed with git.

What to take from it the next time a brief says "pure X by default": measure the boring alternative first, at the granularity the product would use it.

