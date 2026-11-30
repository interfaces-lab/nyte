# @nyte-ai/host

The Node and edge sides of a Nyte host. It serves the host that `composeHost` in `@nyte-ai/core` builds. It supplies the stores, workspaces and plugin loading a machine or a deployment needs.

## Quick start

`openHost` composes a host for this machine:

```ts
import { openHost } from "@nyte-ai/host";

const host = await openHost({});
console.log(host.hostId);
```

By default `openHost` keeps sessions in SQLite under `~/.nyte` and opens the current directory as a local workspace. In Node, `sdk.open` from `@nyte-ai/sdk` is this same `openHost`.

| Variable | Default | What it does |
| --- | --- | --- |
| `NYTE_DB` | `~/.nyte/nyte.db` | Path of the default SQLite store |

## Stores

`sqliteStore` implements core's `Store` over `node:sqlite`. It publishes each change as one transaction with its compare-and-set and log append.

## Workspaces

- `localProvider` serves a folder on this machine. It reads files over `node:fs` and versions them by content. It scans with `.gitignore` rules. It finds and searches files with the ripgrep on `PATH`, else a pinned ripgrep it downloads into `.nyte/language-servers`, and scans when neither runs. It watches for changes and drives git through its CLI. It runs processes over pipes or a pty through `@lydell/node-pty`, which doesn't run under Bun.

## Plugins

`createPluginLoader` imports the core plugins in `.nyte/plugins` directories. It reloads a plugin when a file in its import graph changes. Otherwise it keeps the same plugin.

## Development

```sh
pnpm --dir packages/host test
pnpm --dir packages/host typecheck
```

The store tests run SQLite against one conformance suite.

After you change `@nyte-ai/schema` wire types or core's stored record types, run `pnpm --dir packages/host check:store` and backfill what it reports.
