<p align="center">
  <img src="apps/desktop/build/icon.png" alt="" width="128">
</p>

<h1 align="center">Nyte</h1>

<p align="center">
  Claude Code, Codex and any model, side by side in one app.
  <br>
  <a href="https://github.com/interfaces-lab/nyte/releases/latest">Download</a>
  ·
  <a href="https://nyte.sh/docs">Docs</a>
  ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

Nyte is a workspace for coding agents. Run Claude Code, Codex, OpenCode or Nyte's own agent on any model, each in a chat of its own. Agents work in your folders with an editor, terminals, a browser and git, and they hand parts of a big job to other agents.

It all runs on a server on your computer. The Mac app, the `nyte` command and the iPhone app connect to the same server, so you can work at your desk, answer an agent from your phone and drive the same chats from a script.

## Any agent, any model

Pick the agent for each chat.

| Agent | What it needs |
| --- | --- |
| Nyte's agent | A key or sign-in for any provider in the catalog, or your own in `~/.nyte/models.json` |
| Claude Code | `claude`, signed in |
| Codex | `codex`, signed in |
| OpenCode, Antigravity | `opencode` or `agy`, run over the Agent Client Protocol |

Claude Code and Codex run on the accounts you already have. Nyte's agent reads the `AGENTS.md` or `CLAUDE.md` and the `.agents/skills` you already keep, and connects to the MCP servers you add, signing in with OAuth where they ask.

## Agents that split the work

- An agent hands a task to a subagent, which works in a chat of its own. An isolated subagent gets a git worktree, so several can edit at once without stepping on each other. Subagents open beside their parent, and the Agents tray says what each one is doing.
- Press Enter while an agent works and your message joins the run at its next step. Queue messages for when it's done, and reorder or edit them while they wait.
- Edit a message you sent and the chat branches from it, keeping the old branch. Fork any reply into a new chat.
- When an agent needs you, it asks with choices you can answer from any device. When it needs an API key, you paste it into a field and the agent gets the path of a file that holds it, so the key never lands in the chat.
- A run says what it's waiting on and when it'll retry. A failed run says why and offers a fix, and a quota failure says when the quota resets.

## One workspace for you and the agent

**Nyte Code.** An editor window on the chat's folder, with split panes, search, problems, an outline and language servers for completions, diagnostics and rename. Agents ask the same language servers for definitions, references and renames.

**Changes.** Review what a run changed, commit, push, open a pull request and watch its checks.

**Browser.** Agents open pages, click, type and read the console in a browser tab you can watch, and you can take the page over. Design Mode sends an element or an area of a page to the chat with a screenshot.

**Terminals.** An agent's background jobs run in terminals you can see and stop. Terminals keep their scrollback across restarts.

**Canvases.** Agents draw charts, tables and diagrams in the chat, and preview them before you see them.

## On your iPhone

In **Settings › Remote Access**, turn on **Serve over Tailscale**, choose **Pair Device…** and scan the code with the iPhone app. The first time, the server asks you to sign in to Tailscale. `nyte server pair` shows the same code in a terminal.

From the phone you can read and start chats, answer questions and approvals, stop runs, and open terminals, canvases and changes. A Live Activity on the Lock Screen and in the Dynamic Island lists the chats that are working or waiting on you. Tap a `localhost` link an agent wrote and the page opens on the phone, served by your computer.

The server runs its own Tailscale node, so the computer doesn't need the Tailscale app. It answers only the devices you paired, and you pair one by checking that both screens show the same code. Chats, folders and keys stay on the computer, which the server keeps awake while a run is working or a device is connected.

## Script it

`nyte` talks to the same server as the apps. A chat a script starts shows up in the app, and a script can pick up a chat you started there.

1. Ask once and print the answer.

   ```console
   $ nyte -p "What does this folder build?"
   ```

2. Pipe in what the agent should read.

   ```console
   $ { echo "Review this diff."; git diff; } | nyte -p
   ```

3. Give the latest chat more work and check how the run ended. The exit code says the same, 0 when the run completed and 1 when it failed or was stopped.

   ```console
   $ nyte -p --resume --json "Run the tests and fix what fails" | jq -r 'select(.type == "result").outcome'
   completed
   ```

4. Find a chat and follow it as it works, one JSON document per event.

   ```console
   $ CHAT=$(nyte api call chats.list | jq -r '.chats[0].id')
   $ nyte api call turns.watch "{\"chat\":\"$CHAT\"}"
   ```

5. See every method the apps use. The server describes its own API.

   ```console
   $ nyte api list
   $ nyte api describe chats.send
   ```

`nyte` with no command opens the chat in your terminal. Enter steers, Tab queues, and Ctrl+K holds every other command. See [the terminal client](https://nyte.sh/docs/cli).

## Install

Nyte 0.4 runs on Apple silicon Macs. [Download the app](https://github.com/interfaces-lab/nyte/releases/latest), open the disk image and drag Nyte to Applications. The app starts its server at login.

The `nyte` command ships inside the app. To put it on your PATH, choose **Nyte › Install Command-Line Tool…**.

Linux builds aren't in 0.4. Build from source until they are.

Nyte is pre-1.0. [CHANGELOG.md](CHANGELOG.md) lists what each release changed.

## Build from source

You need git, and on macOS the Xcode Command Line Tools. [mise](https://mise.jdx.dev) installs the rest from [mise.toml](mise.toml).

```sh
mise install
pnpm install
pnpm dev:desktop
```

`pnpm dev:desktop` builds the server, runs it in `~/.nyte-dev` so it stays apart from an installed Nyte, and opens the app. `pnpm dev:tui` does the same for the terminal client. Without a `CENTRAL_LICENSE_KEY`, the apps draw Lucide icons in place of Central Icons.

| Folder | What it holds |
| --- | --- |
| `server` | The Go server and the `nyte` command |
| `packages/agent` | Nyte's agent, and the Claude Code, Codex and ACP harnesses |
| `packages/ai` | The model catalog and the worker that builds it |
| `packages/sdk` | The TypeScript client for the server's API |
| `packages/canvas` | The kit agents write canvases with, and the runtime that draws them |
| `packages/ui` | The UI components the apps share |
| `apps/desktop` | The desktop app |
| `apps/tui` | The terminal client, `nyte-tui` |
| `apps/ios` | The iPhone app |
| `apps/web` | nyte.sh and its docs |

`pnpm check` runs format, lint and typecheck. Test one package with `pnpm --dir <package> test`, and the server with `pnpm test:server`. Coding agents follow [AGENTS.md](AGENTS.md).

## License

MIT. See [LICENSE](LICENSE), and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for the projects Nyte builds on.
