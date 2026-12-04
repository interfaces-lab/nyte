# Git in the Nyte server: plan

December 2026. The research is in [git-research.md](git-research.md). [HANDOFF.md](HANDOFF.md) section 2 says what is built.

## The decision, and the one before it

The first version of this plan did every git read in Go: objects and packs, refs, config, the index, ignore rules, status, diff, blame. It was built, it matched git on everything that was compared, and it was 10,400 lines. The owner's answer was that this is the wrong layering:

> What I want is more like VS Code, where we have super fast server calls to local. All we are trying to do is make the server feel fast and take advantage of what local has, not recreate a whole local. A local experience is not local in the binary.

So the server holds no git engine. Every answer comes from the user's own git. What the server adds is what makes those calls feel fast: it stays running, it knows from file events exactly what changed, and it asks git only about that.

The measurements that make this work, on this machine:

| Call | This repository | A 97,000-file tree |
| --- | --- | --- |
| `git status`, whole repository | 19 ms | 263 ms |
| `git status` limited to the paths that changed | 7 ms | 14 ms |
| A patch for one or two paths | 5 ms | 10 ms |
| `git cat-file blob` | 4 ms | |
| `git diff --raw --numstat HEAD`, 1,000 changed files | 68 ms | |

The pure-Go version answered a status after one edit in 2 ms and 6 ms. The difference isn't felt, and it cost 8,000 more lines, two licence questions and every repository format git adds from here on.

## Problem

The server is the one source of git truth for every client: status, change sets, patches the client parses, both sides of a file, refs, history and blame, many times a second while agents edit. On top of that the agents need a folder of their own when two of them write, undo back to any tool call, a change set per run, and a push that is never guessed at after a crash.

Constraints:

- The clients draw with `@pierre/diffs` and `@pierre/trees`. `parsePatchFiles` reads the `diff --git` header, the mode lines, `similarity index`, `rename from`/`to`, the `index` line, `@@` headers and `\ No newline`. The tree takes `{path, status}` entries and a set-and-remove patch.
- A user's repository is theirs: their index, refs, hooks, filters, credentials and signing.
- `WHY.md` puts git in a `workspace` module below the broker that never touches the store, and gives saved state to `chats`.
- macOS is the only target for now.

## Usage

Follow a repository, then read what a view needs:

```sh
nyte api call git.watch '{"folder":"/work/app"}'
# {"cursor":"1733…17","snapshot":true,
#  "repository":{"root":"/work/app","head":"9f2c…","branch":"main","upstream":{"name":"origin/main","ahead":1,"behind":0}},
#  "files":[{"path":"api/user.go","worktree":"modified"},{"path":"notes.md","worktree":"untracked"}]}
# … later, after an agent edits one file:
# {"cursor":"1733…18","files":[{"path":"api/user.go","worktree":"modified"}]}

nyte api call git.changes '{"folder":"/work/app","old":"HEAD","new":"worktree"}'
# {"files":[{"path":"api/user.go","status":"modified","added":4,"removed":1,"id":"c41d…"}, …]}

nyte api call git.patches '{"folder":"/work/app","old":"HEAD","new":"worktree","paths":["api/user.go"]}'
# {"patches":[{"path":"api/user.go","status":"modified","id":"c41d…","added":4,"removed":1,
#   "patch":"diff --git a/api/user.go b/api/user.go\nindex 3b1f…\n--- a/api/user.go\n+++ b/api/user.go\n@@ -10,7 +10,10 @@ func load(…"}]}
```

What a run changed, and taking it back. A run carries `before` and `after`, and a tool result's entry carries `after`:

```sh
nyte api call git.changes '{"folder":"/work/app","old":"<run.before>","new":"<run.after>"}'
nyte api call git.restore '{"folder":"/work/app","to":"<run.before>","from":"<run.after>"}'
# {"cursor":"…","before":"<the state just before the restore>","restored":["api/user.go"],"kept":[]}
```

A write is one call that answers with the cursor to wait for:

```sh
nyte api call git.stage  '{"folder":"/work/app","paths":["api/user.go"]}'   # {"cursor":"…"}
nyte api call git.commit '{"folder":"/work/app","message":"Load users lazily"}'
nyte api call git.push   '{"folder":"/work/app","id":"push_0193…"}'
# {"outcome":"pushed","remote":"origin","ref":"refs/heads/main","old":"9f2c…","new":"a77e…"}
```

## Shape

### Layers

```
cli → app → broker → chats → store
              │
              └────→ workspace ──→ the user's git
                         └──────→ supervisor      (for writes)
```

`workspace` is the whole of it: the `git.*` methods, repositories by folder, the file watcher, the cached status, snapshots, work trees for isolated chats and the push journal. It never touches the store. Two things are saved, each with one owner:

- **Snapshot pointers** are chat history, so `chats` saves them: a run's `before` and `after`, and a tool result's `after`. `chats` gets one function from `app`, `Snapshot(ctx, folder) string`, and calls it when a run is claimed, when a tool result lands and when a run ends.
- **Push records** are a journal file `workspace` owns, because the record has to be on disk before the push starts.

### How a call is made

- **Reads** start git directly, with `GIT_OPTIONAL_LOCKS=0` so git never rewrites the index behind the user, and with the real binary's path looked up once: on macOS the `git` on the PATH is a launcher that costs 7 ms a start.
- **Writes** go through the supervisor, because a hook can start anything and a cancel must end all of it.
- Arguments are typed. A caller's revision is parsed into a value before it reaches git, and a name starting with `-` is refused. "Run git with what the caller sent" is how Sourcegraph got a remote code execution bug.

### What the server keeps, to make git feel fast

1. **A status that is updated, not recomputed.** File events name the paths that changed. Changes in the work tree are answered with `git status -- <those paths>` and merged into the status the server holds, under one rule: a work tree event changes only the work tree side of a file. A change to the index, HEAD, a ref or the config makes the next status a whole one. Past 64 pending paths, also a whole one.
2. **Change lists for one generation.** A generation ends with any file event that matters. Until then `git.changes` for the same two states is answered from memory.
3. **A private index per work tree for snapshots,** so git's own stat cache makes the next snapshot cost what changed.

Nothing else is cached. Patches are not: a client keeps a patch by its `id` and asks again only for an `id` it doesn't have.

### States and comparisons

Everything a client reads about changes is one operation: compare two states of the files. A state is `worktree`, `index`, or a revision git understands: `HEAD`, a branch, a tag, a commit, a tree, a snapshot. `A...B` on the old side is the merge base.

| The view | old | new | git runs |
| --- | --- | --- | --- |
| Unstaged | `index` | `worktree` | `git diff` |
| Staged | `HEAD` | `index` | `git diff --cached HEAD` |
| Uncommitted | `HEAD` | `worktree` | `git diff HEAD` |
| One commit | `<commit>^` | `<commit>` | `git diff a b` |
| A branch since it forked | `main...HEAD` | `HEAD` | `git merge-base`, then `git diff` |
| What a run changed | `run.before` | `run.after` | `git diff a b` |
| What one tool call changed | the `after` of the result before it, or the run's `before` | its result's `after` | `git diff a b` |

A comparison whose new side is the work tree also lists untracked files, as added files that say `untracked`. A commit with no parent is compared against the empty tree, `4b825dc642cb6eb9a060e54bf8d69288fbee4904`.

Patches are what `git diff` prints under flags that pin the output whatever the user's config says:

```sh
git -c core.quotePath=true -c diff.suppressBlankEmpty=false diff --no-color --no-ext-diff \
  --no-textconv --diff-algorithm=myers --indent-heuristic -U3 --inter-hunk-context=0 \
  --default-prefix --full-index -M -l1000 -O/dev/null --no-relative --submodule=short
```

### Snapshots and undo

A snapshot is the work tree as a git tree, made by git itself: `git add -A` into a private index, then `git write-tree`, with the object directory pointed at one the workspace owns and the repository's objects as its alternate. So:

- Nothing is written into the user's repository and their index is never touched.
- Only content the repository doesn't already have is stored.
- The user's ignore rules, filters and line endings apply, because their git applied them.
- Untracked files over 8 MiB are left out. Every agent tool that skipped such a cap has a disk-full bug report.

`git.restore {to, from}` changes only the files that differ between the two snapshots, and each only if it is still as `from` has it. A file changed since is left alone and listed in `kept`. Files are written by `git checkout-index` from a temporary index, so filters, modes and symlinks come back as git would write them. It takes a snapshot first and returns it as `before`, so a restore can be undone. With `from` left out it is a full restore; with a run's `after` as `from` and its `before` as `to` it takes back what the run did and leaves everything else. The same operation applies an isolated chat's work to its parent's folder.

## Wire

Every method takes `folder`, an absolute path anywhere inside a work tree. Paths in answers are relative to the repository's root, which the watch reports.

### Reads

| Method | Params | Answers |
| --- | --- | --- |
| `git.watch` (stream), `git.status` (its first event) | `folder`, `after?` | Events as below |
| `git.changes` | `folder`, `old`, `new`, `ignore_whitespace?` | `{files: [{path, from?, status, untracked?, added, removed, binary?, id}]}` |
| `git.patches` | `folder`, `old`, `new`, `paths`, `ignore_whitespace?` | `{patches: [{path, from?, status, id, patch?, binary?, added, removed, limit?}]}` |
| `git.file` | `folder`, `old`, `new`, `path` | `{old?: {text?, binary?, truncated?}, new?: {…}}` |
| `git.refs` | `folder` | `{head?, branch?, branches: [{name, commit, upstream?}], remotes}` |
| `git.log` | `folder`, `rev?`, `skip?`, `limit?` | `{commits: [{id, parents, author, email, time, subject}], more}` |
| `git.blame` | `folder`, `path` | `{ranges: [{start, count, commit?}], commits: [{id, author, email, time, subject}]}` |

A watch event:

```
{
  cursor,                 // ordered; later events have larger cursors, across restarts too
  snapshot?,              // true: replace everything you hold
  repository?: {root, head?, branch?, upstream?: {name, ahead, behind}, operation?},
  files:   [{path, index?, worktree?, conflict?, from?}],   // new or changed since your last event
  removed: [path]                                            // no longer differing
}
```

- `repository` is whole in every event. It is absent when the folder is in no repository, and the watch stays open and reports when one appears.
- Without `after`, or when `after` isn't the repository's current cursor, the first event is a snapshot. The server keeps no history of statuses: a follower holds the status it last sent, and the next event is the difference.
- A cursor starts from the clock when a repository is first followed and goes up by one per change, so it stays ordered across a server restart.
- A file is sent again when its content changed, even if its states didn't. Any path in `files` or `removed` is a path whose patch a client should read again.
- In `git.patches`, a missing `patch` means it was too large, and `limit` says how large that is. A path that didn't change is left out.
- In `git.blame`, a range with no `commit` is lines not committed yet.

### Writes

All answer `{cursor}`: a watcher that has reached that cursor has seen the write. git's refusal (a hook that failed, nothing staged, a dirty tree on checkout) comes back as a `conflict` carrying what git said.

| Method | Params | Runs |
| --- | --- | --- |
| `git.stage` | `folder`, `paths` | `add -A --` |
| `git.unstage` | `folder`, `paths` | `restore --staged --` |
| `git.discard` | `folder`, `paths` | `restore --worktree --`, and removes untracked files. Takes a snapshot first and answers with it as `before`. |
| `git.commit` | `folder`, `message` | `commit -m`. Commits what is staged; "commit all" is `git.stage` then `git.commit`. |
| `git.branch` | `folder`, `name` | `switch -c` |
| `git.checkout` | `folder`, `branch` | `switch --` |
| `git.restore` | `folder`, `to`, `from?` | Answers `{cursor, before, restored, kept}`. |
| `git.push` | `folder`, `id` | Below. |

### Push

`git.push {folder, id}` pushes the current branch to its upstream, or when it has none, to the only remote, else `origin`, under the same name with the upstream set.

1. Work out the intent: remote, ref, the commit to push (`new`) and what the remote-tracking ref says is there (`old`).
2. Append `{id, intent}` to the journal and sync it to disk.
3. Run `git push --porcelain <remote> <new>:<ref>`.
4. Append `{id, outcome}`.

It answers `{outcome, remote, ref, old, new, detail?}` with the outcome `pushed`, `up_to_date`, `rejected`, `failed` or `unknown`.

- The caller makes the ID. Sending the same ID again never pushes again: it answers with the recorded outcome.
- An intent with no outcome means the server died in between. The same call then asks the remote with `git ls-remote`: at `new` means `pushed`; at `old` means it never arrived, `failed`; anything else, or no answer, stays `unknown` and says what the remote has. The server never retries a push on its own.
- The same ID from another repository is a `conflict`, and so is a second call while the first is still pushing.

### Chats

- A run gains `before` and `after`; a tool result's entry gains `after`. Each is a tree hash, absent when the chat's folder is in no repository. The word `snapshot` stays out of these names because a watch event already uses it to say "this is everything".
- The `delegate` tool gains `isolated`. The child chat's folder is then a work tree of its own (`git worktree add`) that starts from the parent folder's files as they are, uncommitted changes included. When a waiting call ends, the child's changes are applied to the parent's folder with a restore; files the parent changed meanwhile are left alone and named in the result. A work tree that applied cleanly is removed.

## Tests

Through the real API on a real socket, compared with real git: each method's answer once, the watch, the writes, undo of a run, push with both crash cases, the isolated delegate. One more, for the one thing this code decides by itself: a seeded random walk of edits, renames, stages and commits that after every batch compares the server's incrementally updated status with `git status`.

## Tradeoffs accepted

- **A process per question.** 4 to 14 ms each where in-process code took microseconds. It is what the user's machine already does well, and the server asks narrow questions.
- **A whole status on a 97,000-file tree is 263 ms.** It happens when the index, HEAD or a ref changes, or after a burst. Edits in between cost 14 ms.
- **Snapshots borrow the user's objects.** If the user's gc later prunes an object a snapshot points at, that file can't be restored and the restore says so. In exchange a snapshot of a clean tree writes nothing.
- **A snapshot holds content as git would store it.** An LFS file is its pointer. Restoring it asks the user's LFS filter for the content, which works while their LFS cache has it.
- **The watch sends differences, not the whole status.** A status can be thousands of files and changes many times a second.

## Alternatives considered

- **Pure Go for every read.** Built and deleted; see the top of this file and the research's last section.
- **go-git as the engine.** Rejected on measurement: status 5 times slower than git and wrong in 11 of 23 edge cases, patches identical to git's for 19% of files.
- **Run a whole `git status` on every change, as VS Code does.** It needs a 1 s debounce and a 5 s throttle to be bearable on large repositories. Asking only about the changed paths keeps it at 14 ms.
- **Snapshot pointers kept by `workspace` under labels.** It would keep `chats` unchanged, but chat history would live in two places.

## Open questions

- Should an isolated chat's work tree live under `NYTE_HOME` (hidden, as now) or beside the repository where the owner can see it?
- Fetch and pull are not in this plan. The clients never called them.
- A long-lived `git cat-file --batch` per repository would take `git.file` from 4 ms to about 60 µs. Nothing has needed it yet.
