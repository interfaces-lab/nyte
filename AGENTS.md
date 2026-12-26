# Agent guidelines

## Product and voice

- **Product.** Nyte is an agent multiplexer and coding harness, designed with restraint and native craft across macOS, terminal, and iOS.
- **Writing.** Keep docs, READMEs, and UI copy terse, technical, and matter-of-fact. Describe concrete behavior and architecture. No marketing fluff, no folksy or literary phrasing, no invented metaphors or taglines, no em dashes, and no exclamation marks.

## Repository workflow

- Use `pnpm`. Never start dev servers.
- Test the files your change covers: `pnpm --dir <package> test <files>`. Run a whole package at most once, before finishing.
- A test run takes seconds to a few minutes. Vitest ends a run after 5 minutes, and `vt.sh go test` a package after 4. A run that gets there is stuck: find what hangs, and don't raise the limit or start it again unchanged.
- Never repeat tests in a loop, wait on one with `sleep`, or start a soak, benchmark or model check to verify an ordinary change. When a lock is busy, report the test as not run.
- One Electron runs at a time on a machine. Tests use `testRenderer` and measurements are sections of `apps/desktop/bench/window`; both queue on `~/.nyte-electron.lock`. Never spawn Electron from a scratch script, and run only the test files your change covers.
- `pnpm check` runs formatting, linting, and typechecking. While iterating, lint modified files with `pnpm exec oxlint --type-check <files>`.
- Run `pnpm guidance` to list the nested `AGENTS.md` files that cover your changed files, and read them before finishing.
- Enforce mechanical rules in code, not prose: add a check whose error message states the fix in `oxlint.config.ts` and `scripts/oxlint/`, or `server/.golangci.yml`. Reserve `AGENTS.md` and skills for judgment and architecture.
- Credit ported or adapted third-party code in `THIRD-PARTY-NOTICES.md`.
- Other sessions share this checkout and its uncommitted changes. Stage only your own files. Never run `git stash`, `git reset`, `git checkout .`, or `git clean`. To test without your edits, revert only your files with `git diff -- <files> | git apply -R`.
