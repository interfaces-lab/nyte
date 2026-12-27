# Server

The Go server and the `nyte` CLI. The root [AGENTS.md](../AGENTS.md) applies in full, its Code Style included; this file says how it reads in Go.

## Layout

- A new feature is a package of its own in `modules/`, registered by `app`. The root packages are the core.
- `internal/` is for code that knows no feature and that several packages share, and for the test helpers. It never imports `modules/`.
- `depguard` in `.golangci.yml` enforces who may import whom, and each denial says why. Move the code to the layer it belongs in; don't loosen the rule.

## Principles

- The server owns all shared and saved state. Clients draw it and send requests.
- `chats` writes a chat's saved state and starts no processes; `broker` starts them and never touches the store. `workspace` holds a folder's files and git, and sits below both.
- A module reaches its callers through the methods it registers with `api.Define`, `api.Stream` and `api.SnapshotStream`. The name, description and `jsonschema` tags are the documentation that clients and `nyte api describe` show, so write them for a reader without the source.
- An API change moves the revision. Run `pnpm --dir packages/sdk generate` after any change to a method, param or result; it says what older clients and servers lose. Where a client calls a method or param its types mark with `since`, it checks `connection.supports` and turns the control off when the server lacks it.
- Read `.agents/skills/cli-design/SKILL.md` before changing `cli`.

## Code Style in Go

- Files: one concept per file inside the package: `fork.go`, `usage.go`, `scan_darwin.go`. The file named after the package holds its main type and entry point, and the `// Package` comment.
- Order: imports, exported types, the entry point, then helpers in the order they are used. A method sits in the file of its concept, not in the file of its type.
- States and results: a named string type with one constant per case, and a `switch` over it. Never a set of booleans that can contradict each other.
- `context.Context` comes first, always. Don't keep one in a struct unless it is the lifetime of what the struct runs.
- Errors a client should see are `*api.Error` with a code and a message that says what to do. Wrap others with `%w`. Never drop an error silently.
- Every goroutine has an owner that ends it and waits for it.
- Follow Tailscale's conventions: no boolean flag parameters, no defensive checks for unreachable states, no single-use helpers.

## Tests

- One `_test.go` per source file, in the external package (`chats_test`). A test that needs unexported names goes in `<source>_internal_test.go`.
- A test's name states the behaviour: `TestStoppingAParentStopsItsChildrenAtOnce`. Tests run in parallel.
- Test contracts against the real API over a Unix socket. Reach for a helper before you write a fake:

| Helper | Gives you |
| --- | --- |
| `nytetest.New(t)` | The app on a home of its own, with `Owner()` and `Engine()` clients, JSON assertions, streams, `Restart()` and a fake `Clock()` |
| `nytetest/enginetest`, `nytetest/extensiontest` | A scripted engine, a scripted extension |
| `storetest.Database(t)` | A copy of a database that was migrated once per test binary. Start from an empty path only to test creating or migrating: parallel migrations wait on SQLite's one allocator lock |
| `gittest.New(t)` | A real repository, driven by the host's `git` |
| `lsptest.Install` | A fake language server under a real one's command name. `TestMain` returns when `lsptest.Served()` does. Add new behaviour to this fake, behind a variable, before writing another |
| `shimtest`, `pproftest` | Version manager shims, a saved profile |

- Wait on server events, or move timers with `Clock().Pass`. Never sleep a fixed time.
- `files.remove` runs the `trash` on `PATH`. A test that deletes files puts a fake `trash` first on `PATH`, so nothing lands in the user's Trash.

## Commands

Run these from `server/`. Go commands go through `scripts/vt.sh`, which builds and links libghostty-vt and sets the build tag every build shares. A `go` run without it compiles Tailscale a second time.

- One test: `sh scripts/vt.sh go test ./chats/ -run TestForking`
- One package: `sh scripts/vt.sh go test ./chats/`
- Before finishing, once, on the packages you changed: the same with `-race`. It costs 2 to 10 times the CPU.
- Lint: `sh scripts/vt.sh golangci-lint run ./chats/...`. Format: `golangci-lint fmt`.
- Queries: edit `store/queries.sql` or add a migration in `store/migrations`, then `sqlc generate`. `sqlc diff` fails when the generated code is behind.
- A binary to try by hand: `sh scripts/vt.sh go build -o /tmp/nyte-<topic>/nyte ./cmd/nyte`, run with `--home /tmp/nyte-<topic>/home`. Stop every server you start.
- The whole suite, only when asked: `pnpm test:server`.
