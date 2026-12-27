# Accounts

The model accounts part of the `nyte` command.

- `src/store.ts` keeps accounts in `auth.json` in the Nyte home: `NYTE_HOME`, or `~/.nyte` when it isn't set.
- `src/cli.ts` is the command: `accounts <provider>`, `select <provider> <account>`, `add <provider> <label> <key>`.
- `pnpm test` runs the tests.
