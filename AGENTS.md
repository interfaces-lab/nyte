# Agent guidelines

- Use pnpm. Never start dev servers.
- Test one package with `pnpm --dir <package> test`.
- `pnpm check` runs format, lint and typecheck. While iterating, lint what you touched with `pnpm exec oxlint --type-check <files>`.
- `pnpm guidance` names the nested AGENTS.md files that cover your changed files. Read them before you finish.
- A doc can't enforce a mechanical rule. Write a check whose message names the fix, in `oxlint.config.ts` and `scripts/oxlint/`, or `server/.golangci.yml`. Keep AGENTS.md files and skills for judgment and orientation.
- Credit code ported or adapted from another project in `THIRD-PARTY-NOTICES.md`, the one notices file.
- Other chats share this checkout and its uncommitted work. Stage only your files. Never `stash`, `reset`, `checkout .` or `clean`. To test without your change, revert only your files with `git diff -- <files> | git apply -R`.
