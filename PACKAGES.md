# Package layout

Every JavaScript workspace package is private (`"private": true`). Nothing in this repository is published to npm. Upstream code keeps its own licenses, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Server

| Directory | Purpose |
| --- | --- |
| `server` | Go `nyte` server and CLI binary, wired into Turborepo via `go.work`. Old packages it hasn't adopted yet wait in `server/_legacy` |

## Apps

| Directory | Purpose |
| --- | --- |
| `apps/app` | Shared React renderer and web app (including `src/terminal/vt` WASM binding) |
| `apps/desktop` | Electron desktop wrapper |
| `apps/tui` | Terminal client |
| `apps/ios` | Mobile client |

## Internal packages

| Package directories | Purpose |
| --- | --- |
| `agent` | The worker that claims the server's runs and answers them with an engine. `nyte server` runs it with Node. So far the claim manager, the agent loop, Nyte's own model engine and a scripted engine |
| `ai` | Model providers, authentication and the model catalog |
| `sdk` | Client protocol and stores, until the SDK generated from `nyte server schema` replaces it |
| `canvas` | Inline canvas shell and kit, bundled into the apps |
| `ui` | Shared component library |

## Services

| Directory | Purpose |
| --- | --- |
| `apps/web` | Public site and docs |

## Release

[RELEASING.md](RELEASING.md) covers versioning and the release workflow.
