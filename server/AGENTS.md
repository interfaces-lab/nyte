# Server guidelines

- Never touch `~/.nyte`. A test server gets a home of its own and a binary built for it, never the `nyte` on PATH. Stop every server you start.
- Never kill by name pattern. Find the PID first.
- A test never puts anything in the owner's Trash.
- Keep anything that must survive out of `/tmp`.
- Ignore `server/_legacy/` except to move or delete it.
- Load the cli-design skill before changing `server/cli`.
- Go style follows Tailscale. No boolean flag parameters, no checks for states the code can't reach, no helper used once.
- A test protects a named contract, goes through the real API on a real socket, and never sleeps for a fixed time.
- Git answers come from the user's git. Tests that touch git go through `gittest` and compare with real git.
