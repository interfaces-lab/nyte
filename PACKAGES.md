# Package layout

Every JavaScript workspace package is private (`"private": true`). Nothing in this repository is published to npm. Upstream code keeps its own licenses, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Server

| Directory | Purpose |
| --- | --- |
| `server` | Go `nyte` server and CLI binary, wired into Turborepo via `go.work`. Old packages it hasn't adopted yet wait in `server/_legacy` |

## Apps

| Directory | Purpose |
| --- | --- |
| `apps/desktop` | Electron desktop wrapper |
| `apps/tui` | Terminal client |
| `apps/ios` | Mobile client |

## Internal packages

| Package directories | Purpose |
| --- | --- |
| `agent` | The worker that claims the server's runs and answers them with an engine. `nyte server` runs it with Node. It holds the claim manager and the three provider engines: `api`, `harness` and `acp` |
| `ai` | The catalog Worker that publishes `catalog.json`. Its model clients and sign-in code are the old engine's, kept for reference; the worker no longer uses them |
| `sdk` | Client protocol and stores, until the SDK generated from `nyte server schema` replaces it |
| `canvas` | Inline canvas shell and kit, bundled into the apps |
| `ui` | Shared component library |

## Services

| Directory | Purpose |
| --- | --- |
| `apps/web` | Public site and docs |

## Release

[RELEASING.md](RELEASING.md) covers versioning and the release workflow.
