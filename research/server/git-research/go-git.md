# go-git as the read engine for the Nyte server: where it holds and where it breaks

Scratch dir: `/tmp/nyte-git-research/gogit`. Nothing in `/Users/workgyver/Developer/nyte` was written. The nyte repo was only read: git ran with `--no-optional-locks` there, and the v5 timing ran on an APFS clone (`cp -Rc`) in the scratch dir.

## Setup

- macOS 27.3 arm64, 12 cores, 24 GB. Go 1.27.4. Real git: `/usr/bin/git` 2.54.0 (Apple Git-157).
- go-git v5: `github.com/go-git/go-git/v5 v5.19.4` (latest v5, released 2026-12-02).
- go-git v6: `github.com/go-git/go-git/v6 v6.0.0-beta.2.0.20261202221732-a3c472f21d79` (`@main`, one commit past v6.0.0-beta.2).
- Repos: `torvalds/linux` `--depth 1` (97,391 tracked files, APFS case-insensitive, so 13 case-colliding paths start out modified); `git/git` full clone (83,187 commits from HEAD); the nyte repo (3,117 tracked files, 318k files on disk with ignored dirs, dirty tree, `extensions.worktreeConfig=true`); synthetic repos built with real git.
- go-git timings are in-process and warm: one `*git.Repository` is opened once and the call repeats, as a server would. The first two runs are dropped and the median is reported. git timings are whole process spawns (median of 5–9 after warm-up), because that is what a server shelling out pays.
- Caveat: the machine rebooted midway (during a 10-way parallel go-git blame run) and macOS wiped `/tmp`. Everything was rebuilt and every number below was re-measured after the reboot, except where marked "first run". Blame runs after the reboot were capped at 2 concurrent processes.

## Results

| # | Item | v5.19.4 | v6 main | Headline number |
|---|------|---------|---------|-----------------|
| 1 | Status speed | slow | slow | linux: git 288 ms, v5 1.54 s, v6 1.96 s; git+fsmonitor 44 ms. nyte: git 27 ms, v6 88 ms, v5 cannot open it (8.9 s on a copy) |
| 1 | Status correctness | wrong (11/23 cases) | wrong (10/23 cases) | No unmerged stages, no renames, no intent-to-add, no type change; ignores `.git/info/exclude`, `core.excludesFile`, `core.filemode=false`, `core.ignorecase`, `precomposeunicode`. On nyte v6 matches git except 25 staged renames |
| 2 | Index formats/extensions | reads v2/3/4, TREE, REUC, UNTR, FSMN (skipped); fails split, sparse, skipHash | reads v2/3/4, skipHash; fails split, sparse | Any write drops every extension (TREE, REUC, UNTR, FSMN) |
| 3 | Linked worktrees | works only with `EnableDotGitCommonDir`; plain `PlainOpen` sees 0 refs; v5 also rejects `worktreeConfig` repos | open works; create works only with absolute paths | v6 `wtadd` with relative paths writes `gitdir: main/.git/worktrees/created`, git says "not a git repository" |
| 4 | Submodules | wrong | wrong | Detects new commits / staged gitlink. Misses dirty and untracked content inside the submodule (git: `S.M.`, `S..U`) |
| 5 | .gitattributes | unsupported | unsupported (core.autocrlf only) | eol, filters, LFS, `binary`, `-diff`, diff drivers all ignored; touching an LFS file makes it "modified" |
| 6 | Rename detection | wrong | wrong | 168/200 commits agree; exact renames 1309/1310; inexact 247–248/294; 0/28 inexact renames of executable files |
| 7 | Blame | mostly right, unusably slow | same | 95.0% line agreement on 5 files; 234–564 s per file vs git 34–77 ms; up to 1.5 GB RSS |
| 8 | Log / commit-graph / midx | `Log` ignores commit-graph; midx, bitmaps ignored but harmless; alternates need manual `AlternatesFS` | same | Full walk: git 76 ms (commit-graph) / 407 ms; v6 1.11 s, v5 1.98 s; explicit commitgraph API 246–261 ms. Path log: git 30 ms, v6 47 s, v5 >300 s, and wrong count (2,846 vs 24) |
| 9 | Partial / shallow clones | partial opens; missing blob → `object not found` | same | Shallow: every `Log` fails at the boundary; partial: patch fails, no lazy fetch |
| 10 | SHA-256 | unsupported | works | v5 (even with `-tags sha256`) rejects `extensions.objectformat`; v6 refs and HEAD match git |
| 11 | Reftable / packed-refs | reftable unsupported, packed-refs works | same | reftable: `unknown extension: refstorage`; packed + loose override matches `for-each-ref` (1,030 refs on git/git) |
| 12 | Memory / concurrency | stable, race-free in test | stable; concurrent Status panics | v5 120 MB RSS, 637 MB allocated per linux status; v6 164 MB, 284 MB. v6: 19/20 concurrent `Status` calls panicked |
| 13 | Patch output | wrong | wrong (identical to v5) | 19.1% of 643 files byte-identical to `git diff --full-index`, 0% to default `git diff`; 88.5% if hunk-header context is stripped |

## 1. Status

### Speed

Commands: `sh -c 'bin/status6 -n 9 repos/linux 2>&1 | ./med.sh'`, `bin/bench -n 9 -- /usr/bin/git -C repos/linux status --porcelain=v2`. Raw output: `out/linux-status.txt`, `out/nyte-status.txt`, `out/nytecopy-status.txt`.

| Repo / state | git | go-git v5 | go-git v6 |
|---|---|---|---|
| linux, index fresh (13 collision files modified) | 288 ms | 1,542 ms | 1,956 ms |
| linux, 10 files modified | 285 ms | 1,539 ms | 1,896 ms |
| linux, git with `core.fsmonitor` + `core.untrackedCache` | 44 ms | — | 1,895 ms (FSMN/UNTR present but unused) |
| linux, 5,000 files touched, content unchanged | 503 ms every call with `--no-optional-locks`; 512 ms once then 274 ms (git rewrites the index) | 1,808 ms every call | 2,742 ms every call |
| nyte (3,117 tracked, 318k files on disk) | 27 ms | cannot open | 88 ms |
| nyte APFS clone, `worktreeConfig` removed | 29 ms | 8,874 ms | 85 ms |

- go-git never writes refreshed stat data back to the index. A file whose mtime moved is re-hashed on every call until something else rewrites the index.
- Status is a full serial walk. The v6 profile (`out/linux-profile.txt`): 82% of CPU in syscalls, 74% under `symlinkGuardedFilesystem.ReadDir`, 47% in `validNoLeadingSymlink` Lstat calls, 33% in `os.OpenRoot` per directory. v6's path-safety layer makes it slower than v5 on large trees.
- v5 is slow on nyte because it walks every ignored directory (`node_modules`, nested clones, build output: 318k files on disk for 3k tracked). The profile (`out/nytecopy-profile.txt`) puts 55% of time in `merkletrie.(*Changes).AddRecursiveInsert` → `ReadDir`: v5 lists each untracked subtree file by file and drops ignored paths only afterwards. `gitignore.ReadPatterns` takes another 5%. v6 prunes ignored directories during the walk. This is issue #181.
- Neither version reads the FSMN or UNTR extensions, so the 6.5× git gets from fsmonitor is out of reach.

### Correctness

Nyte (`out/nyte-status.txt`): 1,004 git lines. v6 agrees on every line except the 25 staged renames, which it reports as `A`/`AM`/`AD` plus a `D.` on the old path. v5 cannot open the repo (`core.repositoryformatversion does not support extension: worktreeconfig`). On the clone with the extension removed, v5 also reports 3 extra `??` files inside the ignored `/packages/lab/` tree (a nested `.gitignore` with `!.gitignore` re-includes a file below an excluded directory; git forbids that).

Linux: git reports the 13 case-colliding paths as ` M`; both go-git versions report them as ` D`.

Synthetic cases (`sh cases.sh && sh compare-status.sh`, output `out/status-cases.txt`). git output is `git --no-optional-locks status --porcelain=v2 -z -uall` reduced to `XY path`:

| Case | git | v5 | v6 |
|---|---|---|---|
| untracked dirs (with `-uall`) | match | match | match |
| ignored files, tracked-but-ignored change | match | match | match |
| nested `.gitignore`, anchored patterns | match | match | match |
| negation `build/` + `!build/keep` | `keep.txt`, `logs/important` | extra `?? build/keep` | match |
| `core.excludesFile` (repo config) | hides `a.secret` | shows it | shows it |
| `$HOME/.config/git/ignore` | hides `a.xdg` | shows it | shows it |
| `.git/info/exclude` | hides `a.ex` | shows it | shows it |
| chmod +x | ` M` | match | match |
| chmod +x with `core.filemode=false` | clean | ` M` | ` M` |
| symlink retarget / untracked dir symlink | match | match | match |
| file replaced by symlink | ` T` | ` M` | ` M` |
| intent-to-add (`git add -N`) | ` A` | `AM` | `AM` |
| conflicts | `UU`, `AA`, `DU` | `MM`, ` M`, `AM` | `MM`, ` M`, `AM` |
| staged rename | `R ` | `D ` + `A ` | `D ` + `A ` |
| `core.autocrlf=true`, CRLF worktree, stale stat | ` M` (git quirk: same hash) | ` M` | clean |
| `eol=crlf` attribute, same | ` M` | match | match |
| `text=auto` after CRLF commit | match | match | match |
| racy-clean (entry mtime ≥ index mtime, same size) | `AM` | match | match |
| stat-identical change with old forced mtime | clean (git fooled too) | match | match |
| case-only rename on disk (`File.txt`→`file.txt`) | clean | ` D` + `??` | ` D` + `??` |
| NFD filename committed (precomposeunicode) | clean | ` D` + `??` | ` D` + `??` |
| dir replaced by file, `MM`, `AD` | match | match | match |

- `.git/info/exclude` is read through the Worktree filesystem, which since v5.19.1 rejects any path with a `.git` component: `stat: invalid path component: ".git/info/exclude"` (`bin/ignorecheck5 cases/infoexclude`, `out/ignorecheck.txt`). This is issue #2560.
- go-git has no "collapse untracked directory" mode. git's default `-unormal` prints `?? b/`; go-git always lists every file.
- The `Status` type has one code per side. It cannot express unmerged stages, renames, intent-to-add, type changes or submodule sub-states.

## 2. Index formats and extensions

`sh index-cases.sh`, output `out/index-cases.txt`. `bin/indexext` parses the index file on its own and lists the extensions before and after go-git writes it back with `Storer.SetIndex`.

| Index | v5 read | v6 read | After go-git write |
|---|---|---|---|
| v2 + TREE | ok | ok | TREE dropped |
| v3 (skip-worktree bit) | ok | ok | TREE dropped, version kept |
| v4 (prefix-compressed) | ok | ok | TREE dropped, v4 kept |
| split index (`link`) | `unknown extension` | `index decoder: unknown extension` | — |
| sparse index (`sdir`) | open fails: `worktreeconfig` | `unknown extension` | — |
| untracked cache (UNTR) | ok (skipped) | ok (skipped) | UNTR dropped |
| fsmonitor (FSMN) | ok (skipped) | ok (skipped) | FSMN dropped |
| resolve-undo (REUC) | ok (parsed) | ok (parsed) | REUC dropped |
| `feature.manyFiles` / `index.skipHash` | `invalid checksum` | ok | trailer rewritten |

- COMPATIBILITY.md lists index v3 as ❌. Both versions read it.
- The encoder writes no extensions at all, even the ones it parsed. git recovers (status still agrees after the write), but loses its caches: the next `git status` rebuilds TREE and UNTR, and fsmonitor state is reset.
- `feature.manyFiles=true` is git's recommended setting for big repos. With it set, v5 cannot read the index.

## 3. Linked worktrees

`sh special.sh`, then `bin/probe5 special/linked`, `bin/probe6 special/linked`, `bin/wtplain5 special/linked`, `bin/wtadd6`. Output: `out/probe.txt`, `out/worktree-alt.txt`.

- v5 with `PlainOpenOptions{EnableDotGitCommonDir: true}`: HEAD (`refs/heads/feature`), index, status (1 dirty file), shared refs and objects all match git.
- v5 with plain `PlainOpen`: opens without error, then `Head()` returns `reference not found` and `References()` returns 0 refs (`out/refs-compare.txt`). This fails silently.
- v5 refuses any repo with `extensions.worktreeConfig` (set by `git sparse-checkout` and per-worktree config). That includes the nyte repo. Cause: `extensionsValidForV0` uses camelCase keys, extension names are lowercased first, and `worktreeConfig` is not in `builtinExtensions` (`repository_extensions.go`). Issues #1939 and #2156 are closed, but v5.19.4 still fails.
- v6 `PlainOpen` on a linked worktree works: HEAD, index, status and 7 refs all match git.
- v6 creation (`x/plumbing/worktree.Add`): with absolute paths git accepts the new worktree. With the relative paths `wtadd6 main created`, it writes `gitdir: main/.git/worktrees/created`, `git status` in it fails with `fatal: not a git repository`, and `git worktree list` shows it as prunable at a wrong path.

## 4. Submodules

`sh submodules.sh`, output `out/submodules.txt`.

| State | git porcelain v2 | v5 / v6 |
|---|---|---|
| clean | — | — |
| file modified inside submodule | `.M S.M.` | nothing |
| untracked file inside submodule | `.M S..U` | nothing |
| new commit checked out in submodule | `.M SC..` | ` M sub` |
| new gitlink staged | `M. S...` | `M  sub` |
| deinit'ed | — | — |

Open issue #2559: "Worktree.Status() doesn't report submodules with a dirty worktree". Open issue #2297 says Status can initialise registered but uncloned submodules on disk, so a read writes.

## 5. .gitattributes

`sh attrs.sh` (`out/attrs.txt`) and `sh patch-cases.sh` (`out/patch-cases.txt`). Each status case changes no content, only touches the file so the stat check fails.

| Attribute / config | git | v5 | v6 |
|---|---|---|---|
| `text eol=crlf` | clean | ` M` | ` M` |
| `core.autocrlf=true` | clean | ` M` | clean |
| `filter=up` clean/smudge | clean | ` M` | ` M` |
| git-lfs pointer | clean | ` M` | ` M` |
| `binary` in patch | `Binary files … differ` | text hunk | text hunk |
| `-diff` in patch | `Binary files … differ` | text hunk | text hunk |
| `diff=<driver>` / funcname | driver's hunk header | not used (§13) | not used |
| `export-ignore` | archive only | no archive | not referenced by `archive.go` |

- `plumbing/format/gitattributes` exists as a parser. Nothing in status, diff, checkout or archive calls it. In v6 the only references are path-safety checks for `.gitattributes` symlinks (`grep -rln gitattributes` over the module).
- COMPATIBILITY.md marks `gitattributes` ✅ and `lfs` ❌. The ✅ means "can parse", not "honoured".

## 6. Rename detection

200 most recent non-merge commits of git/git with a rename (`git log --no-merges --diff-filter=R -M`, 333 in total). go-git: `object.DiffTreeWithOptions` with `DefaultDiffTreeOptions` (`RenameScore` 60, and 50 to match git's `-M`). git: `git diff -M --name-status C^ C`. Commands: `bin/patchgen6 -mode namestatus -renames -score 50 …`, `bin/nscmp`, `sh rename-pairs.sh`. Output: `out/rename-summary.txt`, `out/rename-pairs.txt`, `out/nscmp.v*.txt`.

| | v5 s60 | v5 s50 | v6 s60 | v6 s50 |
|---|---|---|---|---|
| commits identical | 167/200 | 168/200 | 167/200 | 168/200 |
| missed rename (git R, go-git A+D) | 30 | 29 | 30 | 29 |
| different pairing | 3 | 3 | 3 | 3 |
| time per commit | 11.4 ms | 11.7 ms | 2.8 ms | 3.1 ms |

Pair level (score 50): git finds 1,310 exact and 294 inexact renames. go-git reports 1,309 of the exact ones and 247 (v5) / 248 (v6) of the inexact ones.

- All 28 inexact renames of executable (100755) files are missed, for example `git-stash.sh → git-legacy-stash.sh` (R097) and `contrib/coccinelle/spatchcache → tools/coccinelle/spatchcache` (R097). Cause: `plumbing/object/rename.go` skips any source or destination whose mode is not `filemode.Regular` in the similarity pass.
- The one missed exact rename also changes mode (100644→100755).
- The 3 pairing disagreements are batch renames of near-identical test fixtures (`t/t5515/fetch.master_* → fetch.main_*`), where go-git pairs by score differently from git.
- `Worktree.Status` does no rename detection at all (§1).

## 7. Blame

20 git/git files, git timings and line→commit lists from `sh git-blame.sh` (`out/blame-git-times.txt`, `out/blame.git/`). go-git: `git.Blame(headCommit, path)` via `sh gogit-blame.sh <5|6> files…` (one file per process, 25-minute cap). Agreement: `sh blamecmp.sh`. Output: `out/blame-gogit-times.txt`, `out/blame-agree.txt`.

| File (lines, commits in path history) | git (commit-graph) | git (no commit-graph) | go-git v5 | go-git v6 | v6 max RSS | Lines agreeing with git |
|---|---|---|---|---|---|---|
| Documentation/RelNotes/2.40.0.adoc (320, 1) | 34 ms | 89 ms | 564 s | 537 s | — | 313/320 (97.8%), v5 same |
| version.c (101, 17) | 37 ms | 417 ms | 313 s | 286 s | 742 MB | 99/101 (98.0%), v5 same |
| hex.c (134, 33) | 56 ms | 286 ms | 249 s | 234 s | 889 MB | 122/134 (91.0%), v5 same |
| README.md (75, 24) | 51 ms | 231 ms | — | 525 s (first run: v5 807 s) | 873 MB | 68/75 (90.7%) |
| Documentation/git-blame.adoc (263, 5) | 77 ms | 292 ms | — | 335 s | 1,510 MB | 246/263 (93.5%) |
| Other 15 files (up to 7,853 lines, 3,299 commits) | 52–432 ms | 151–1,035 ms | not run | not run | | |

Overall v6 agreement on the 5 files: 848/893 lines (95.0%).

- go-git blame took 4–9 minutes and up to 1.5 GB RSS even on files with 1–33 commits in their path history. That is about 4 orders of magnitude slower than git. The time does not track the file's own history: blame loads the path from the tree of every reachable commit and diffs blob versions. Open issue #14, "Blame is very slow", has been open since 2020.
- The other 15 files were not run. Before the reboot, 10 parallel go-git blame processes on the larger files had not finished one file. The machine then restarted; there was a Jetsam memory-pressure event earlier in the session. After the reboot, runs were limited to two processes.
- Disagreements are about where lines are attributed when a diff is ambiguous (go-git's line diff aligns differently from xdiff) and moved lines. For example, on README.md 3 lines git gives to `556b6600` ("sanitize content of README file", 2007), go-git gives to `6ad6d3d3` (2005). go-git does follow the whole-file rename `README` → `README.md`.

## 8. Log, commit-graph, midx, bitmaps, alternates

`bin/logbench6 -n 3 -modes log,ctime,first100,cgraph,objgraph repos/gitgit`. Output: `out/log-nocg.txt`, `out/log-cg.txt`, `out/log-path.txt`.

| Walk over 83,187 commits | git | v5 | v6 |
|---|---|---|---|
| `rev-list HEAD`, no commit-graph | 407 ms | — | — |
| `rev-list HEAD`, commit-graph | 76 ms | — | — |
| `git log --format=%H`, no commit-graph / with | 421 / 85 ms | — | — |
| `Repository.Log` default order, no commit-graph / with | — | 1,995 / 1,984 ms | 1,106 / 1,113 ms |
| `Log` committer-time order, no commit-graph / with | — | 2,477 / 2,489 ms | 1,351 / 1,359 ms |
| `commitgraph.NewGraphCommitNodeIndex` + ctime walk | — | 261 ms | 246 ms |
| same walker without commit-graph (object nodes) | — | 2,471 ms | 1,236 ms |
| first 100 commits | 11 / 9.5 ms | 4 ms | 2 ms |
| `-- README.md` path history | 207 / 30 ms | >300 s (killed) | 47 s |

- `Repository.Log` never reads `objects/info/commit-graph`. The timings with and without it are the same. Only the plumbing `plumbing/object/commitgraph` API uses it, and then it is about 3× slower than git's `rev-list`.
- Bloom filters (`--changed-paths`) are not used (open issue #144). Path-limited log is about 1,500× slower than git with them.
- Path-limited log returns the wrong set: go-git returns 2,846 commits for `README.md`. git returns 24 by default, 2,684 with `--full-history` and 39 with `--full-history --simplify-merges`. go-git matches none of git's modes.
- multi-pack-index: neither version reads it. A repo after `git repack -ad --write-midx`, and one with 4 incremental packs plus `multi-pack-index write --bitmap` then `repack`/`expire`, still open and read correctly, because git keeps a `.idx` per pack. Bitmaps are ignored. v6 reads `.rev` files (COMPATIBILITY.md), v5 does not need them.
- Alternates: `git clone --shared` writes an absolute path to `objects/info/alternates`. `PlainOpen` opens the repo and then every object read fails with `object not found` (status, log, tree, patch). It works when the caller passes `AlternatesFS: osfs.New("/")`, through `PlainOpenOptions` (v6) or `filesystem.Options` (v5) (`bin/alt5`, `bin/alt6`).

## 9. Partial and shallow clones

`out/probe.txt`, `out/partial-diff.txt`.

- Shallow (`--depth 5`): open, refs, index, status, tree and blobs work. `Log` from HEAD fails with `object not found` in v5 and v6 once it reaches the shallow boundary. git stops cleanly there. Open issue #2409. Closed issue #1715 is a related one: committer-time order dropped the first commit.
- Partial `--filter=blob:none`, checked out: open, status, a full log (83,187 commits) and HEAD blobs work. A patch for an older commit (`out/commits300.txt` line 1) fails with `ERROR object not found`. `git diff` on the same commit lazily fetches the blob and prints the diff. Name-status works, because trees are present. v6 COMPATIBILITY.md: "go-git cannot fetch the withheld objects back on demand, so reading one fails rather than backfilling it."
- Partial with `--no-checkout`: `Tree.Files()` fails even to list paths (`object not found`), because `object.File` loads the blob. Listing a tree needs `object.NewTreeWalker`.
- v5 opens partial clones made by git 2.54, because git writes `remote.origin.promisor=true` without `extensions.partialClone`. If the extension is set, v5 rejects the repo the same way it rejects `worktreeConfig`.

## 10. SHA-256

`git init --object-format=sha256` (`special/sha256`).

- v6: open, HEAD, refs, index, status, log, tree, blobs and patch all work. HEAD `d6c0a4ec…5810` and all 4 refs match `git for-each-ref`.
- v5: `open ERR unknown extension: objectformat`. Built with `-tags sha256` (`bin/probe5sha256`) it still rejects the repo, and on a SHA-1 repo it reports HEAD as the SHA-1 padded with 24 zero hex digits.

## 11. Reftable and packed-refs

- `git init --ref-format=reftable`: v5 and v6 both fail with `unknown extension: refstorage`. Open issue #1827 "Add support for reftable", and #1831 "Alignment with Git v3", which makes reftable the default.
- packed-refs with a loose ref overriding a packed one (`special/packed`): v5 and v6 match `for-each-ref`. On git/git (1,030 refs) both match exactly (`out/refs-compare.txt`).

## 12. Memory, caching, goroutine safety

`bin/mem5 -mode status -n 20 repos/linux` (`out/mem-status.txt`). `bin/mem6race -mode concurrent special/partial` (`out/race.txt`, `out/race6.full.txt`, `out/race6-norace.txt`).

| | v5 | v6 |
|---|---|---|
| max RSS after open + 20 linux statuses | 120 MB | 164 MB |
| live heap after GC, run 1 → run 20 | 26 → 26 MB | 71 → 71 MB |
| allocated per status call | 637 MB, 10.7 M mallocs | 284 MB, 4.6 M mallocs |
| 8 goroutines reading log/trees/blobs on one Repository | 8/8 correct, 0 races | 8/8 correct, 0 races |
| 4 goroutines calling `Status` on one Worktree | ok, 0 races | 39 race reports; 19 of 20 calls panicked over 5 runs |

- No growth across 20 runs, and no goroutine leak. The cost is allocation churn: about 640 MB (v5) or 280 MB (v6) of garbage per status of a 97k-file tree. A server polling several times a second spends its time in the GC.
- v6 concurrent `Status` panics with `runtime error: slice bounds out of range [68:64]` and `d.nx != 0`. `IndexStorage` holds one hash (`s.h`), which `index.NewDecoder` shares across concurrent `Index()` calls (`storage/filesystem/index.go:116`). Any concurrent index read on a shared v6 Repository is unsafe.
- Maintainers call go-git "not thread-safe" (issue #773, still open). Other open race reports: #208 (concurrent map write in `idxfile.MemoryIndex`) and #1917 (`Tree.FindEntry`). The clean v5 run is one sample, not a guarantee.

## 13. Patch output

300 non-merge commits of git/git, every 200th from HEAD (`out/commits300.txt`), 643 changed files. go-git: `DiffTreeWithOptions(parent, commit, nil).Patch().String()` (`bin/patchgen6 -mode patch`). git: `git diff --no-color --no-ext-diff [--full-index] --no-renames P C`. Compared per file with `bin/patchcmp`. Output: `out/patchcmp.txt`. v5 and v6 output is byte-identical (`diff -rq out/patch.v5 out/patch.v6`: 0 differences).

| Comparison | Files byte-identical | Commits byte-identical |
|---|---|---|
| vs `git diff --full-index --no-renames` | 123/643 (19.1%) | 32/300 |
| vs `git diff --no-renames` (default abbreviated index line) | 0/643 (0%) | 0/300 |
| function context stripped from both, `--full-index` | 569/643 (88.5%) | — |
| same, git `--no-indent-heuristic` | 575/643 (89.4%) | — |

Kinds of difference (a file can have several):

- Hunk-header function context: 457 files. go-git does not implement funcname. It puts the line just above the hunk in the header, even a comment or an indented line (`@@ -292,6 +292,8 @@ # Behaves the same as …` where git prints `@@ … @@ test_ref_exists () {`). With git's funcname disabled, 472 files differ, because go-git still prints text.
- Hunk boundaries: 63 files. go-git's line diff splits or merges changes differently from xdiff's Myers with indent heuristic.
- Body lines inside identical ranges: 11 files (slider alignment, e.g. `hook.h` in `a8b1ba86`).
- Index line: go-git always prints full 40-hex hashes. git abbreviates by default, so 643/643 files differ there unless `--full-index`.
- Mode lines, `\ No newline at end of file`, binary content, symlink retarget, CRLF content: byte-identical in targeted cases (`sh patch-cases.sh`).
- Wrong in targeted cases:
  - new or deleted empty file: go-git adds `Binary files /dev/null and b/empty differ`
  - `binary` and `-diff` attributes ignored: text hunk instead of `Binary files … differ`
  - rename with edits: the `similarity index 97%` line is missing
  - symlink → regular file: go-git prints `old mode 120000`/`new mode 100644` with a modify hunk; git prints a delete plus an add

## Issue tracker and COMPATIBILITY.md

COMPATIBILITY.md (copies in `COMPAT-v5.md`, `COMPAT-v6.md`):

- v6: "`multi-pack-index` … ❌", "`lfs` … ❌", "index v3 ❌" (it does read v3), "`filter` ⚠️ (partial) … go-git cannot fetch the withheld objects back on demand, so reading one fails rather than backfilling it."
- v6: "`worktree` `add` ⚠️ (partial): Creation and opening of linked worktrees via the `x/plumbing/worktree` package."
- v5: "`git-worktree` ❌ Multiple worktrees are not supported." and "SHA256 `init`/`commit` ✅ Requires building with tag sha256."
- Both mark `gitattributes` ✅. §5 shows nothing consumes it.

Issues (state as of 2026-12-03):

- [#2560](https://github.com/go-git/go-git/issues/2560) open: "Worktree.Status() ignores .git/info/exclude since v5.19.1 … the open is refused and the error is dropped, so files excluded there are reported as untracked." Versions: v5.15.0–v5.19.0 correct, v5.19.1–3 and v6 main wrong. Reproduced here on v5.19.4.
- [#181](https://github.com/go-git/go-git/issues/181) open: "Status() is slow with a large number of untracked files … even if they are ignored by .gitignore. It is much slower than git status."
- [#795](https://github.com/go-git/go-git/issues/795) open: "Global gitignore not read by default." `gitignore.LoadGlobalPatterns` exists but Status never calls it.
- [#436](https://github.com/go-git/go-git/issues/436) open: "Worktree.Status() and git status differ on newlines."
- [#643](https://github.com/go-git/go-git/issues/643) closed: "Status.IsClean fooled by LFS files (and other smudge filters)". Still reproduces (§5). [#89](https://github.com/go-git/go-git/issues/89) open: "Implement smudge and clean filters". [#381](https://github.com/go-git/go-git/issues/381) open: "LFS support?".
- [#2559](https://github.com/go-git/go-git/issues/2559) open: "Worktree.Status() doesn't report submodules with a dirty worktree." [#2297](https://github.com/go-git/go-git/issues/2297) open: "Worktree.Status() initialises registered-but-uncloned submodules on disk — a read operation that writes." [#1896](https://github.com/go-git/go-git/issues/1896) open: "Worktree.Status() descends into nested git worktree directories, reporting false untracked files."
- [#1939](https://github.com/go-git/go-git/issues/1939) and [#2156](https://github.com/go-git/go-git/issues/2156) closed: "`verifyExtensions` rejects standard extensions due to case-mismatched whitelist … `worktreeConfig`, `partialClone`, and `preciousObjects` are rejected". v5.19.4 still rejects `worktreeConfig`.
- [#2196](https://github.com/go-git/go-git/issues/2196) open: "feature.manyFiles / feature.experimental not expanded, so index.skipHash is ignored (invalid checksum on read)". Reproduced on v5.19.4. v6 reads it.
- [#2409](https://github.com/go-git/go-git/issues/2409) open: "Log() and MergeBase() fail with 'object not found' on a shallow repository … no Log() walk can run to completion on a --depth-limited clone".
- [#14](https://github.com/go-git/go-git/issues/14) open: "Blame is very slow … CLI takes around < 1 and go-git takes 35 second."
- [#144](https://github.com/go-git/go-git/issues/144) open: "Add support for Bloom filters in commit graph". [#372](https://github.com/go-git/go-git/issues/372) open: topo-order log.
- [#1971](https://github.com/go-git/go-git/issues/1971) open: "Support for bitmap/midx". [#1821](https://github.com/go-git/go-git/issues/1821) open: "Multi-pack performance improvements". [#2242](https://github.com/go-git/go-git/issues/2242) open: "`object not found` when there is a concurrent repacking happening".
- [#1827](https://github.com/go-git/go-git/issues/1827) open: "Add support for `reftable`".
- [#773](https://github.com/go-git/go-git/issues/773) open: "`go-git` is not thread-safe. In some cases, concurrent reads may lead to repositories becoming corrupted or actions to yield invalid results (e.g. not finding an existing ref)." [#208](https://github.com/go-git/go-git/issues/208) open: "Concurrent map write in idxfile.MemoryIndex". [#1917](https://github.com/go-git/go-git/issues/1917) open: "Race condition in v6 `(*Tree).FindEntry()`".
- [#2584](https://github.com/go-git/go-git/issues/2584) open: "Blame differs from Git when the blamed path changed type".
- [#1580](https://github.com/go-git/go-git/issues/1580) closed: "repo.Head() on a git worktree fails with reference not found". Still the behaviour of plain v5 `PlainOpen` (§3).

## Conclusions

1. Usable in a hot path: reading objects and refs from an already-open repository. That covers ref listing including packed-refs and SHA-256 (v6), commit/tree/blob lookup, first-N-commits log (2–4 ms), and tree-to-tree name-status with exact renames (3 ms per commit in v6). They are correct on every repo tested, as long as the repo has no reftable, no shallow boundary in the walk, no missing promisor objects, and the caller passes `AlternatesFS`. Concurrent object reads were race-free in both versions.
2. Not usable as git's replacement for anything git does: status, blame, patches, rename detection, path history.
   - Status is 5–7× slower than plain git and 40× slower than git with fsmonitor on linux. It allocates 280–640 MB per call, never refreshes the index, and v6 panics under concurrent calls.
   - Status output disagrees with git on conflicts, renames, intent-to-add, excludes files, filemode/ignorecase/unicode config, attributes, filters, LFS and submodule contents.
   - Blame is 4 orders of magnitude slower (4–9 minutes for a 100-line file).
   - Patch text matches git byte for byte for 19% of files.
   - Path-limited log is 230× slower than git without a commit-graph and 1,500× slower with one, and it returns a different commit set.
3. v6 fixes some v5 failures, but not the engine:
   - fixed in v6: the `worktreeConfig`/`partialClone` rejection, linked worktrees, SHA-256, `skipHash` indexes, the ignored-subtree walk, `core.autocrlf` in status
   - still in v6: no split or sparse index, reftable, attributes, filters, funcname, fsmonitor, index refresh or commit-graph in `Log`
   - new in v6: a slower path-guarded filesystem walk and a panic under concurrent `Status`; v6 is still pre-release
   - v5.19.4 cannot open the nyte repo at all.

   Any user repo can carry one of these features. A server that must match `git status`, `git diff` and `git blame` should run real git for those. go-git fits best as an in-process object and ref reader that falls back to git whenever it returns an error.

## Reproduce

All under `/tmp/nyte-git-research/gogit`:

- Programs: `v5/cmd/*/main.go` (v5 module) and `v6/cmd/*/main.go` (v6 module, generated by `build.sh` from the v5 sources plus `alt`, `wtadd`).
  - `status`: timed Status and `XY path` output
  - `gitxy`: git porcelain v2 → `XY path`
  - `bench`: median wall time of a command
  - `indexext`: independent index parser
  - `idx`: go-git index read/write round trip
  - `probe`: per-operation open/HEAD/refs/index/status/log/tree/blobs/patch
  - `refs`, `wtplain`, `ignorecheck`, `alt`, `wtadd`
  - `patchgen`, `patchcmp`, `nscmp`: patches and renames
  - `blame`
  - `logbench`
  - `mem`: memory, allocations, concurrency; `-race` builds
- Build: `sh build.sh`.
- Repos: `git clone https://github.com/git/git repos/gitgit`, `git clone --depth 1 https://github.com/torvalds/linux repos/linux`. `sh cases.sh`, `sh index-cases.sh`, `sh special.sh`, `sh submodules.sh`, `sh attrs.sh`, `sh patch-cases.sh` build the synthetic repos.
- Comparisons: `sh compare-status.sh`, `sh rename-pairs.sh`, `sh git-blame.sh`, `sh gogit-blame.sh 6 <files>`, `sh blamecmp.sh`. The status, log, patch and memory commands are quoted in each section.
- Raw outputs: `out/`.
