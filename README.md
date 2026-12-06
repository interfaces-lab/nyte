<h1 align="center">
  <img src="./apps/desktop/build/icon.svg" alt="Nyte" width="128">
  <br>Nyte
</h1>

<p align="center">
  Coding agents that keep working after you close the window.
  <br />
  A desktop app, a terminal client and an iOS app, all on one host.
  <br />
  <a href="#about">About</a>
  ·
  <a href="https://nyte.sh/docs">Download</a>
  ·
  <a href="https://nyte.sh/docs">Documentation</a>
  ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

## About

Nyte runs coding agents. In most agent tools a chat dies with the window that shows it. In Nyte every chat lives in a host, a background process on your machine that keeps running when no client is open. The desktop app, the `nyte` terminal client, the web app and the iOS app all attach to that host. Start a chat in the terminal and it's already in the desktop app.

## Download

The desktop app runs on macOS with Apple silicon and on Linux x64. Download it from the [installation guide](https://nyte.sh/docs). The terminal client runs on macOS with Apple silicon, Linux x64 and Linux arm64:

```sh
curl -fsSL https://nyte.sh/install | sh
nyte login
nyte
```

Older versions are on the [releases page](https://github.com/interfaces-lab/nyte/releases).

## Documentation

See the [documentation](https://nyte.sh/docs) on the Nyte website.

## Contributing and developing

To report a bug or send a pull request, read [CONTRIBUTING.md](CONTRIBUTING.md). It covers setup, the packages, the checks and the commit format. [PACKAGES.md](PACKAGES.md) maps the repository. Coding agents follow [AGENTS.md](AGENTS.md).

## Roadmap and status

Nyte is pre-1.0. The current release is v0.3.2.

| # | Step | Status |
| :-: | --- | :-: |
| 1 | Chats that outlive the client | ✅ |
| 2 | One host for every client | ✅ |
| 3 | Remote access from a phone or browser | ✅ |
| 4 | Code, the editor window | ✅ |
| 5 | Studio, the design board | 🚧 |
| 6 | Windows | ❌ |

#### Chats that outlive the client

On macOS the desktop app runs the host as a login agent. Quit the app and the agents keep going. Open it again and it reconnects to the same chats. The host keeps every session in SQLite at `~/.nyte/nyte.db`.

#### One host for every client

The host is the Go `nyte server`. `nyte` in a terminal attaches to the host the desktop app started. Without the app, the first `nyte` starts the host in the background, and it keeps running after you quit.

#### Remote access from a phone or browser

The host runs its own Tailscale node, so the computer doesn't need the Tailscale app. The iOS app or a browser on the same tailnet connects to it. The work, the folders and the model credentials stay on the computer. The host admits callers by their Tailscale identity, with no password, and you choose between your own devices only or anyone on the tailnet. Claude Code, Codex and other outside agents can connect over MCP at `/mcp` with OAuth. See [remote access](https://nyte.sh/docs/remote-access).

#### Code, the editor window

The desktop app opens two kinds of window on a project. Nyte is for chat. Code puts the editor in the middle, terminals and browsers in a bottom dock, and Files, Search and Changes in the sidebar. Both windows share one host, so a chat is the same in either. In Code the host runs language servers for completions, diagnostics, code actions and rename, and downloads a missing server when you ask.

#### Studio, the design board

Only a build from source offers Studio.

## Troubleshooting

Run `nyte doctor` to check the install. Run `nyte triage` to start an agent on what `nyte doctor` finds.

## License

MIT. See [LICENSE](LICENSE) and the upstream licenses in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
