# Agent guidelines

- Use pnpm. Never start dev servers.
- Test one package with `pnpm --dir <package> test`.
- `pnpm check` runs format, lint and typecheck. While iterating, lint what you touched with `pnpm exec oxlint --type-check <files>`.
- Credit code ported or adapted from another project in `THIRD-PARTY-NOTICES.md`, the one notices file.
- Other chats share this checkout and its uncommitted work. Stage only your files. Never `stash`, `reset`, `checkout .` or `clean`. To test without your change, revert only your files with `git diff -- <files> | git apply -R`.
