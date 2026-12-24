# Server guidelines

- **Three-layer layout.** Root packages hold the core (`cmd/nyte`, `cli`, `app`, `api`, `connections`, `client`, `broker`, `chats`, `store`, `workspace`). `modules/` holds feature packages registered by `app`, one package per feature. `internal/` holds shared utilities and test helpers (`nytetest`, `gittest`, `lsptest`, `pproftest`) and must never import `modules/`. Put new features in `modules/`; add to `internal/` only for feature-agnostic code shared by multiple packages.
- **libghostty-vt linking.** Run Go commands via `sh scripts/vt.sh` from `server/`: `sh scripts/vt.sh go test -tags ts_omit_peerapiserver ./<package>/` and `sh scripts/vt.sh golangci-lint run`. Add `-race` once, on the packages you changed, before finishing: it costs 2 to 10 times the CPU. Import layering and CLI output rules are enforced in `.golangci.yml`.
- **Isolation.** Never touch `~/.nyte`. Always run self-built binaries with an isolated `--home`, never the `nyte` binary on `PATH`. Stop every server you start.
- **Process cleanup.** Never kill processes by name pattern. Resolve the exact PID first.
- **Scratch storage.** Keep files that must persist out of `/tmp`.
- **API changes.** Run `pnpm --dir packages/sdk generate` after any change to a method, param or result. It moves `api/revision.json` on and says what older clients and servers lose. Never edit that file by hand. Where a client calls a method or param its types mark with `since`, it checks `connection.supports` and turns the control off when the server lacks it.
- **CLI changes.** Read `.agents/skills/cli-design/SKILL.md` before modifying `server/cli`.
- **Go style.** Follow Tailscale conventions: no boolean flag parameters, no defensive checks for unreachable states, no single-use helpers.
- **API tests.** Test named contracts against the real API over a Unix socket using `nytetest.New` with an isolated home directory. Never sleep for fixed durations; wait on server events or advance fake timers with `Clock().Pass`.
- **Database tests.** Open `storetest.Database(t)`, a copy of a database migrated once per test binary. SQLite allocates under one lock, so parallel tests that each run the migrations wait on each other. Start from an empty path only to test creating or migrating.
- **Trash isolation.** `files.remove` invokes the `trash` binary on `PATH`. Tests that delete files must prepend a fake `trash` binary to `PATH` so nothing lands in the host Trash.
- **Language server tests.** A test that needs a language server installs `lsptest`'s fake under a server's command name with `lsptest.Install`, and its `TestMain` returns when `lsptest.Served()` does. Give the fake a new behavior there, behind a variable, before writing another fake.
- **Git tests.** Git operations call the host `git` binary. Construct test repositories with `gittest` and verify behavior against real `git`.
