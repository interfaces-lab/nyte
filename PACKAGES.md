# Package layout

Every JavaScript workspace package is private (`"private": true`). Nothing in this repository is published to npm. Upstream code keeps its own licenses, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Server

| Directory | Purpose |
| --- | --- |
| `server` | Go `nyte` server and CLI binary, wired into Turborepo via `go.work` |

## Apps

| Directory | Purpose |
| --- | --- |
| `apps/app` | Shared React renderer and web app (including `src/terminal/vt` WASM binding) |
| `apps/desktop` | Electron desktop wrapper |
| `apps/tui` | Terminal client |
| `apps/ios`, `apps/ios-native` | Mobile clients |

## Internal packages

| Package directories | Purpose |
| --- | --- |
| `schema`, `ai`, `core`, `plugin`, `host`, `sdk` | TypeScript runtime kernel (spawned by `server`) and client protocol/stores |
| `canvas` | Inline canvas shell and kit, bundled into the apps |
| `ui` | Shared component library |
| `bench` | Test fixtures: scripted models, cassettes, scenarios and simulation |
| `lab`, `examples/*` | Experiments and plugin examples |

## Services

| Directory | Purpose |
| --- | --- |
| `apps/web` | Public site and docs |

## Release

[RELEASING.md](RELEASING.md) covers versioning and the release workflow.
