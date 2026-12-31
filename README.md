<p align="center">
  <img src="apps/desktop/build/icon.png" alt="" width="128">
</p>

<h1 align="center">Nyte</h1>

<p align="center">
  An agent multiplexer and coding harness for macOS, terminal, and iOS.
  <br>
  <a href="https://github.com/interfaces-lab/nyte/releases/latest">Download</a>
  ·
  <a href="https://nyte.sh/docs">Docs</a>
  ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

Nyte multiplexes coding agents and ships its own model-agnostic harness. Run Claude Code, Codex, OpenCode, Antigravity, and Nyte's harness in parallel chats across repositories and git worktrees, with a shared editor, terminals, browser, git review, and canvases.

Everything runs against a single local server on your machine. The macOS app, the `nyte` CLI/TUI, and the iPhone app all connect to that server, so chats stay synchronized across desktop, mobile, and shell scripts.

## Agent multiplexer and harness

Select an agent per chat.

| Agent | Requirements |
| --- | --- |
| Nyte harness | API key or sign-in for any catalog provider, or a custom entry in `~/.nyte/models.json` |
| Claude Code | `claude`, signed in |
| Codex | `codex`, signed in |
| OpenCode, Antigravity | `opencode` or `agy` via the Agent Client Protocol (ACP) |

Claude Code and Codex use your existing subscriptions and accounts. Nyte's harness loads `AGENTS.md` or `CLAUDE.md` context files, discovers `.agents/skills`, and connects to configured MCP servers (including OAuth).

## Parallel execution and control

- **Subagents and worktrees.** Any agent can delegate subtasks to subagents running in separate chats. Isolated subagents run in dedicated git worktrees so parallel edits do not collide. Subagents open alongside their parent chat, with status tracked in the Agents tray.
- **Steer, queue, branch.** Press Enter during an active run to inject a steering message at the next step. Queue follow-up prompts, reorder or edit them before execution, edit an earlier message to branch history without losing the original branch, or fork any reply into a new chat.
- **Structured input and secrets.** Agents ask structured multiple-choice questions answerable from any connected client. Secret prompts write credentials to a temporary file and pass only the file path to the agent, keeping secrets out of the transcript.
- **Explicit run states.** Active runs report what they are waiting on and retry timers. Failures include the root cause and recovery action; quota errors show the reset time.

## Workbench

- **Nyte Code.** Multi-pane editor scoped to the chat directory, with workspace search, diagnostics, symbol outline, and LSP support for completions, definitions, references, and rename. Agents query the same language servers.
- **Changes.** Inspect diffs per chat or per run, commit, push, open pull requests, and monitor CI checks.
- **Browser.** Integrated browser tabs that agents can navigate, click, type into, capture, and read console output from. Take manual control at any time, or use Design Mode to send an element or region with a screenshot directly to the chat.
- **Terminals.** Agent background processes run in visible terminals that you can inspect or stop, with scrollback preserved across restarts.
- **Canvases.** Interactive charts, tables, and diagrams rendered inline in chat.

## Custom desktop frontend

In **Settings › Frontend**, choose a build folder containing `index.html` or connect a local HTTP development server such as `http://localhost:5173`. Use the root URL. Nyte also accepts `127.0.0.1` and `[::1]`. The server must return HTML at `/` without a redirect.

Only open code you trust. The frontend can read chats, change files and run commands on connected computers. Nyte remembers a build folder and asks again before using a development server on the next launch. Switching reopens the chat windows. Each source has separate browser storage. Settings and Nyte Code keep their bundled pages.

The desktop app serves the frontend and the selected host's API on the same origin. Reserve `/api` and its subpaths for Nyte. For a separate project, link the [workspace SDK](packages/sdk/src/connect/index.ts) with `pnpm add link:/path/to/nyte/packages/sdk` after installing Nyte's dependencies. Connect from the browser entry point.

```ts
import { open, webSocketDial } from "@nyte-ai/sdk/connect";

const connection = open(webSocketDial(`ws://${location.host}/api/control`));
window.addEventListener("pagehide", () => connection.close());
const server = await connection.call("server.version", {});
```

Rebuilding a folder reloads the chat windows when `index.html` changes. A development server can use its own live reload socket outside `/api`. If the frontend fails to load, choose **Help › Frontend › Restore Default Frontend** from the menu bar.

## Remote access (iOS)

Enable **Settings › Remote Access › Serve over Tailscale**, choose **Pair Device…**, and scan the QR code in the iOS app (or run `nyte server pair` in a terminal).

From iOS you can read and start chats, answer prompts and approvals, stop runs, and open terminals, canvases, and git diffs. Live Activities on the Lock Screen and Dynamic Island track active and waiting runs. Tapping a `localhost` URL from an agent forwards that port from your Mac to your phone.

The server embeds its own Tailscale node, so your Mac does not need the Tailscale desktop app installed. It accepts connections only from paired devices belonging to your Tailscale account. Chats, repositories, and credentials remain on your Mac, and the server prevents system sleep while runs are active or a remote client is connected.

## CLI and scripting

`nyte` connects to the same local server as the desktop and iOS apps. Chats created from scripts appear in the UI, and scripts can resume chats started interactively.

1. Run a single prompt and print the response:

   ```console
   $ nyte -p "What does this folder build?"
   ```

2. Pipe context on stdin:

   ```console
   $ { echo "Review this diff."; git diff; } | nyte -p
   ```

3. Resume the latest chat with structured JSON output (exit code `0` on completion, `1` on failure or stop):

   ```console
   $ nyte -p --resume --json "Run the tests and fix what fails" | jq -r 'select(.type == "result").outcome'
   completed
   ```

4. Query and stream events from the server API:

   ```console
   $ CHAT=$(nyte api call chats.list | jq -r '.chats[0].id')
   $ nyte api call turns.watch "{\"chat\":\"$CHAT\"}"
   ```

5. Inspect the self-describing server API:

   ```console
   $ nyte api list
   $ nyte api describe chats.send
   ```

Running `nyte` with no subcommand opens the terminal client. Press Enter to steer, Tab to queue, and Ctrl+K for the command palette. See [Terminal client](https://nyte.sh/docs/cli).

## Install

Nyte 0.4 supports Apple silicon Macs. [Download the disk image](https://github.com/interfaces-lab/nyte/releases/latest) and drag Nyte to Applications. The app starts the local server when it opens and stops it when you quit, and paused chats go on when you open Nyte again.

To install the `nyte` CLI on your `PATH`, choose **Nyte › Install Command-Line Tool** in the menu bar.

Prebuilt Linux binaries are not yet included in 0.4; build from source in the meantime. Nyte is pre-1.0. See [CHANGELOG.md](CHANGELOG.md) for release history.

## Build from source

Requires `git` and, on macOS, Xcode Command Line Tools. Install the remaining toolchains via [mise](https://mise.jdx.dev) using [mise.toml](mise.toml):

```sh
mise install
pnpm install
pnpm dev:server
pnpm dev:desktop
```

`pnpm dev:server` builds the server and starts it against `~/.nyte-dev` (isolated from an installed Nyte instance). `pnpm dev:desktop` launches the desktop app against that server without restarting it. `pnpm dev:tui` runs the terminal client and reloads the server on Go changes. Without `CENTRAL_LICENSE_KEY`, the apps fall back to Lucide icons instead of Central Icons.

| Directory | Contents |
| --- | --- |
| `server` | Go server and `nyte` CLI |
| `packages/agent` | Nyte's agent harness and Claude Code, Codex, and ACP adapters |
| `packages/ai` | Model catalog and catalog build worker |
| `packages/sdk` | TypeScript client for the server API |
| `packages/canvas` | Canvas authoring kit and runtime |
| `packages/ui` | Shared UI components and design tokens (`@nyte-ai/ui`) |
| `apps/desktop` | macOS desktop app |
| `apps/tui` | Terminal client (`nyte-tui`) |
| `apps/ios` | iOS companion app |
| `apps/web` | Documentation (`nyte.sh`) and design system site (`design.nyte.sh`) |

Run `pnpm check` for formatting, linting, and typechecking. `pnpm test` runs every package's tests, Go and TypeScript, and skips a package whose inputs have not changed since it last passed. `pnpm test --filter=./apps/desktop` runs one package, and `pnpm --dir <package> test <files>` runs single files. Coding agents should read [AGENTS.md](AGENTS.md).

## License

MIT. See [LICENSE](LICENSE), and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for upstream attributions.
