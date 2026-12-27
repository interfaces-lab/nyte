# Development Rules

## Conversational Style

- Keep answers short and concise
- No emojis in commits, issues, PR comments, or code
- No fluff or cheerful filler text (e.g., "Thanks @user" not "Thanks so much @user!")
- Technical prose only, be direct
- Use concise, clear, simple language. Define unavoidable jargon before using it.
- Explain non-trivial designs and problems as: problem, concrete example or short trace, then solution. State why the solution is necessary and distinguish it from optional complexity.
- Prefer concrete behavior and small illustrations over abstract summaries, dense terminology, or unexplained lists of changes.
- When the user asks a question, answer it first before making edits or running implementation commands.
- When responding to user feedback or an analysis, explicitly say whether you agree or disagree before saying what you changed.
- A summary or catch-up fits on one screen, about 250 words: what it was mostly about in the first two sentences, then a few points grouped by what changed for the user. No commit hashes, file paths or internal names unless asked; offer detail instead of writing it.
- When the user names a window, app or file, find that one in the code and answer for it. If it lacks the thing asked about, say so first; a similar thing elsewhere comes second, named as the other one.
- When the user writes text for a file, put in their words, sentences and order. Fix only spelling, grammar, punctuation and capitals; suggest more in the reply, not in the file.

## Code Quality

- Read files in full before wide-ranging changes, before editing files you have not fully inspected, and when asked to investigate or audit. Do not rely on search snippets for broad changes.
- Before proposing a change to how something works, read why it is so: `git log` on its files and the design notes. Say when the proposal undoes an earlier decision, and name the commit.
- Before recommending a fix design, check how sibling implementations (other adapters, providers, commands) handle the same concern, and follow that pattern. If you deviate, say why.
- No `any` unless absolutely necessary.
- Never tell the members of a typed union apart with `in` (`"report" in entry`): make it a tagged union (a `kind` field) and switch on the tag. `in` is only for values of unknown type at a trust boundary (wire input, files, Node errors), for feature detection, and for stored or frozen wire formats that a version bump would have to change (say so in a `WARNING:` comment).
- No runtime checks of values whose types TypeScript already guarantees (no `typeof`/`instanceof`/`Array.isArray`/shape guards on typed parameters, typed callback results or typed declarations). Validate only at decided trust boundaries (wire input, schema-checked arguments and params).
- Never compare values by serializing them (`JSON.stringify`, canonical JSON, a joined text key): it allocates on every comparison, also when nothing changed. Compare by identity where the value is shared, else field by field (a set of names: same size and each name in the other). Where a text key is unavoidable (a `Map` key), build it once and keep it.
- Inline single-line helpers that have only one call site.
- Check node_modules for external API types; don't guess.
- **No inline imports** (`await import()`, `import("pkg").Type`, dynamic type imports). Top-level imports only. The exceptions are a chunk or entry point that is loaded late on purpose (`deferredComponent` in the desktop renderer, `apps/tui/src/index.ts`) and a test that must stub something before a module loads.
- Never remove or downgrade code to fix type errors from outdated deps; upgrade the dep instead.
- Use only erasable TypeScript syntax (`erasableSyntaxOnly` in `tsconfig.base.json`): no parameter properties, `enum`, `namespace`/`module`, `import =`, `export =`, or other constructs needing JS emit. Use explicit fields with constructor assignments.
- Always ask before removing functionality or code that appears intentional.
- Do not preserve backward compatibility unless the user asks for it.
- Never hardcode key checks in a TUI component. Bind keys in a layer in `apps/tui/src/app/keys.ts`; a key sends one message and `reduce` decides what it does.
- Never edit generated files. Change the source, then regenerate: `pnpm --dir packages/sdk generate` for `server/schema.json`, `server/api/revision.json` and `packages/sdk/src/server/api.gen.ts`; `sqlc generate` in `server/` for `server/store/internal/db`.

## Code Style

Binding for TypeScript and Go, when writing and when reviewing. It applies to the files you add or change; don't sweep the rest. [server/AGENTS.md](server/AGENTS.md) says how it reads in Go.

- Files: one concept per file, named after it; no one-helper files, no grab-bag files. Order: imports, exported types, then the public entry point first and its helpers below it in the order they are used; constants right above their first user. A blank line between top-level declarations. Split files by concept, never by size: one concept may take a long file (up to about 1,000 lines is fine); a second concept in a file is the reason to split.
- Functions: every export has a one-line doc comment saying what it does or guarantees. TypeScript takes no other comment: lint (`nyte-code/no-comments`) allows only directives and a single-line `WARNING:` for a dangerous footgun that recurs, so put meaning in names and rationale in the commit. Short functions with one job (about 40 lines needs a reason; one `switch` over a tagged union is fine). No boolean flag parameters that switch behaviour: two functions or a tagged value. Never write the same lines twice.
- Types and checks: tagged unions for every state and result. Casts only where the language cannot express a decided invariant. Every remaining runtime check names the trust boundary it serves (wire input, files, a process's output). No defensive code against broken callers or our own modules.
- Cost and memory: no hot-path work the change did not ask for (walks, copies, per-call allocations). A cache has an owner and ends with it; no module-level strong caches.
- Names and API: the words the code and the UI already use (`chat`, `run`, `workspace`), no invented synonyms. Export only what another file needs. No dev or test modes, no unrequested options.
- Tests: one test file per source file, named after it, one `describe` or top-level `Test` function per mechanism. A second file for one source is `<source>-<topic>.test.ts` or `<source>_<topic>_test.go`.
- Mechanical rules belong in lint, with a message that states the fix: `oxlint.config.ts` and `scripts/oxlint/` for TypeScript, `server/.golangci.yml` for Go. Guides and skills hold judgment and architecture.
- Before reporting: re-read every changed file top to bottom as a stranger would; each file must be understandable without jumping around. Then run the checks and the tests below.

## Testing

Pushes and pull requests run the checks and the build in CI, not the tests: those run nightly and on release branches. Your run is the one that finds the mistake.

- Every behaviour change comes with a test that fails without it. For a bug, write the failing test first, and see it fail for the reason you expect.
- If you create or modify a test file, run it and iterate on test or implementation until it passes.
- Run the test files your change covers, with the command in the table below.
- Run a whole package at most once, before finishing: `pnpm test --filter=./apps/desktop`, or `--filter=server`. Turbo replays the last pass instead of running when nothing the package reads has changed, so no Electron or server starts.
- `pnpm test` at the root does that for every package, one at a time, Go and TypeScript. Run it only when asked: with a cold cache it is every suite.
- Test through the real thing where the repo offers it: the server over its socket, `git` on a real repository, a component in Electron. Fake only what is outside the repo: model providers, language servers, Trash, Electron's main-process API.
- No real provider APIs, keys, or paid tokens.
- Wait on an event or a state, or move a fake clock. Never wait a fixed time.
- A test leaves nothing behind for the next one: `vi.stubEnv`, `vi.stubGlobal` and `vi.spyOn`, never a direct assignment to `process.env`. Desktop unit tests share worker processes, so a leak there fails another file. A test that passes alone and fails in the full run is almost always such a leak.
- Never weaken, skip or delete a test, or raise a time limit, to get a pass. When a test fails, read the failure and fix the cause before you run it again.
- Report what you ran and what it said. If a test still can't run after you tried, such as one behind a lock that stays busy, say that it did not run.

| Change in | Run | What the repo gives you |
| --- | --- | --- |
| `server` | `sh scripts/vt.sh go test ./<package>/ -run '<Test>'` from `server/` | `nytetest`, `storetest`, `gittest`, `lsptest` and more: [server/AGENTS.md](server/AGENTS.md) |
| `apps/desktop` | `pnpm --dir apps/desktop test <files>` | Component fixtures in a real Electron, a fake Electron for the main process: [apps/desktop/AGENTS.md](apps/desktop/AGENTS.md) |
| `apps/tui` | `bun test ./test/<file>` or `bun test ./e2e` from `apps/tui/` | A scripted engine behind a real server, `pnpm fake`: [apps/tui/AGENTS.md](apps/tui/AGENTS.md) |
| `apps/ios` | `pnpm --dir apps/ios test <files>` | Logic tests in Node, a simulator build: [apps/ios/AGENTS.md](apps/ios/AGENTS.md) |
| `apps/web` | `pnpm --dir apps/web test` | Checks of the design pages: [apps/web/AGENTS.md](apps/web/AGENTS.md) |
| `packages/agent` | `pnpm --dir packages/agent test <files>` | `test/rig.ts` (a real server with the engine linked), `test/fake-agents.ts` |
| `packages/sdk` | `pnpm --dir packages/sdk test <files>` | `test/fake-host.ts` (sockets that die on demand), `@nyte-ai/sdk/server/testing` (a real server and a git repository) |
| `packages/ai`, `packages/canvas` | `pnpm --dir <package> test <files>` | |
| `packages/ui` | `pnpm --dir packages/ui typecheck` | Checks the tokens, the NDS skill and the StyleX probes; it has no test script |
| `scripts` | `node --test <file>` | `pnpm test:scripts` runs them all |

A run ends itself when it is stuck: Vitest after 5 minutes, `vt.sh go test` after 4 minutes a package. Find what hangs, or run fewer files. `pnpm profile:test <package> [files]` ranks the slowest files and tests.

## Commands

- Use `pnpm`. `mise install` and `pnpm install` set up a checkout.
- Checks, tests, builds, generators and a dev server on a home of your own are routine: run them without asking.
- After code changes (not docs), and before every commit: `pnpm check` at the repository root (full output, no tail). It runs formatting, linting and typechecking for TypeScript and Go. Fix all errors and warnings in your files; report one in a file another session is changing. Does not run tests.
- While iterating: `pnpm exec oxlint --type-check <files>` and `pnpm exec oxfmt <files>`.
- `pnpm build:server`, `pnpm build:tui` and `pnpm build:desktop` build one part. Never build to type check or lint: that is `pnpm check`.
- Dev servers: `pnpm dev:server`, `pnpm dev:tui`, `pnpm dev:desktop`, `pnpm dev:web`, `pnpm dev:ios`. Start one when you need to see the change run; it doesn't replace a test. The first three use `~/.nyte-dev`, which belongs to the user, so give yours its own home and stop it when done: `NYTE_HOME=/tmp/nyte-<topic> pnpm dev:server`, then `NYTE_HOME=/tmp/nyte-<topic> pnpm dev:server:stop`.
- Never touch `~/.nyte`, and never run the `nyte` on `PATH` to test a change: both are the user's installed app.
- End only processes you started, by exact PID. Never kill by name pattern: it also matches the user's app and other sessions' servers.
- Subagents only for work that runs in parallel: three at most unless the user asks for more, and say so before starting them. A brief carries the user's own words, links and limits.
- Never wait with `sleep N` for a command to finish: start it in the background, keep its PID and a log, and wait on the effect, always under a timeout, then read the log.
- Benchmarks and soaks run only when the user asks for a measurement: they load the whole machine, and the desktop ones hold the Electron lock that tests wait on.
- For ad-hoc scripts, write them to a temp file, run, edit if needed, remove when done. Don't embed multi-line scripts in shell commands.
- Never commit unless the user asks.

## Dependencies

- Treat dependency and lockfile changes as reviewed code. Say why a new dependency is needed.
- A dependency with an install script needs an explicit entry under `allowBuilds` in `pnpm-workspace.yaml`; never add one silently.
- Patches live in `patches/` and are listed in `pnpm-workspace.yaml`. Upgrading a patched package means checking whether the patch still applies and is still needed.
- Credit ported or adapted third-party code in `THIRD-PARTY-NOTICES.md`.

## Git

Multiple sessions may be running in this cwd at the same time, each modifying different files. Git operations that touch unstaged, staged, or untracked files outside your own changes will stomp on other sessions' work. Follow these rules:

Committing:

- Only commit files YOU changed in THIS session.
- Stage explicit paths (`git add <path1> <path2>`); never `git add -A` / `git add .`.
- Before committing, run `git status` and verify you are only staging your files.
- A commit stands on its own: what you stage, on top of HEAD, passes the checks and tests. If your files need another session's uncommitted work, don't commit them; say what they wait for.
- Message format: `<area>[, <area>]: <what changed>`, such as `server: a rename follows CommonJS exports`. Message is informative and concise.

Never run (destroys other agents' work or bypasses checks):

- `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git add -A`, `git add .`, `git commit --no-verify`.

To test without your edits, take back only your own files with `git diff -- <files> | git apply -R`. If another session has also changed one of them, use a separate worktree instead.

If rebase conflicts occur:

- Resolve conflicts only in files you modified.
- If a conflict is in a file you did not modify, abort and ask the user.
- Never force push.

## Issues and PRs

When reviewing PRs:

- Do not run `gh pr checkout`, `git switch`, or otherwise move the worktree to the PR branch unless the user explicitly asks.
- Use `gh pr view`, `gh pr diff`, `gh api`, and local `git show`/`git diff` against fetched refs to inspect PR metadata, commits, and patches without changing branches.
- When several reviewers report, wait until every report is in, then give one report that covers all of them.

When posting issue/PR comments:

- Write the comment to a temp file and post with `gh issue/pr comment --body-file` (never multi-line markdown via `--body`).
- Keep comments concise, technical, in the user's tone.

When closing issues via commit:

- Include `fixes #<number>` or `closes #<number>` in the message so merging auto-closes the issue. For multiple issues, repeat the keyword per issue (`closes #1, closes #2`).

## Docs, UI Copy and Changelog

- Docs, READMEs and UI copy are terse and matter-of-fact: concrete behaviour and architecture, no marketing, no invented metaphors, no em dashes, no exclamation marks.
- `CHANGELOG.md` at the root covers every app. New entries go under `## Unreleased`, in the subsection of the part they change (`### Desktop`, `### iPhone`, `### Server`). Read the full section first and append to existing subsections; never duplicate them. Write what the user of the app notices.
- Released version sections are immutable; never modify them.

## User Override

If the user's instructions conflict with any rule in this document, ask for explicit confirmation before overriding. Only then execute their instructions.
