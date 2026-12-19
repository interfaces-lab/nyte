# Server guidelines

- Three layers. The root holds the core: `cmd/nyte`, `cli`, `app`, `api`, `connections`, `client`, `broker`, `chats`, `store` and `workspace`. `modules/` holds the features that `app` registers methods for, one package each. `internal/` holds the plumbing they share and the test helpers (`nytetest`, `gittest`); nothing there imports a module. A new feature gets a package in `modules/`. A new package goes in `internal/` only when it serves several packages and knows no feature.
- Go links libghostty-vt, so run it through `sh scripts/vt.sh` from `server/`: `sh scripts/vt.sh go test -race -tags ts_omit_peerapiserver ./<package>/` and `sh scripts/vt.sh golangci-lint run`. `.golangci.yml` holds the import layering and the CLI's output rules.
- Never touch `~/.nyte`. A server you start gets a home of its own and a binary you built, never the `nyte` on PATH. Stop every server you start.
- Never kill by name pattern. Find the PID first.
- Keep anything that must survive out of `/tmp`.
- Load the cli-design skill before changing `server/cli`.
- Go style follows Tailscale. No boolean flag parameters, no checks for states the code can't reach, no helper used once.
- A test protects a named contract and goes through the real API on a real socket: `nytetest.New` starts a server in a home of its own. It never sleeps for a fixed time; it waits on the server's events, or passes the server's own waits with `Clock().Pass`.
- A test never puts anything in the owner's Trash. `files.remove` runs the `trash` on PATH, so a test that removes files puts a fake one first on PATH.
- Git answers come from the user's git. Tests that touch git make their repo with `gittest` and compare with real git.
