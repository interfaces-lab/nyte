# @nyte-ai/desktop

The Electron desktop app for Nyte. It runs the Nyte host as a background login agent and opens windows onto it. The interface itself is [`@nyte-ai/app`](../app/README.md).

## Nyte, Code and Studio

The desktop app opens three kinds of window on a project. They share one host, so every chat is in all of them. A packaged build offers Nyte and Code. Studio is offered only when you run from source.

- **Nyte** is chat first. It has the chat sidebar and window tabs, and the workbench opens beside the chat.
- **Code** is the IDE. The workbench fills the window and always holds an Editor. The chat sits beside it.
- **Studio** is the design board. It opens on the Design tab, the only tab its workbench offers.

Switch with the app control in the title bar. The other app opens beside the window you are in, on the same project, and lands on what you had selected.

## Run it

From the repository root:

```sh
pnpm dev:desktop
```

## How it works

Main-process code lives in `src/main`, the preload bridge in `src/preload`, and the renderer entry in `src/renderer`. `src/shared` holds code imported by more than one of them. `src/workers` holds the host entry `nyte-host.ts` and the worker entries. Session behavior shared with other clients belongs in core.

The host is the Go `nyte server`, which keeps running after the app quits:

- The server owns processes, terminals, files and Tailscale. It starts the TypeScript runtime as its child: the app's own executable runs `out/main/nyte-host.js` with `ELECTRON_RUN_AS_NODE=1`.
- It starts in your home folder, its default workspace.
- On macOS the server is a launchd login agent. The packaged app ships it as `Contents/Resources/nyte-server` and registers `Contents/Library/LaunchAgents/ai.nyte.desktop.go.host.plist` through SMAppService.
- A macOS development build writes `$NYTE_HOME/ai.nyte.desktop.go.dev.host.plist` and bootstraps it. It points at `server/nyte` and the development Electron and entry. The plist sits outside `~/Library/LaunchAgents`. Launchd then forgets the job at logout and never starts it at login.
- On Linux the app starts the server as a detached process. On Windows the app doesn't start one.
- The server serves `$NYTE_HOME/server/nyte.sock`. Main connects there.

To find the running host:

```sh
pgrep -fl 'nyte-server|nyte-host.js'
```

A window reaches the host over a MessagePort that main bridges to the socket. The window never learns the socket path or a token. Only the host's WebSockets cross the port. When the host restarts, they close like a dropped connection and the SDK reconnects.

Main is also a client on the host's event channel. It offers the agents' browser and canvas previews to the host as client actions. Turn on **Pause agents while asleep** in Settings › General to pause the host's runs while the Mac sleeps.

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `NYTE_HOME` | `~/.nyte`. A development build uses `~/Library/Application Support/Nyte Dev/nyte` | Folder for the host's socket, lock and logs, so a development build's host never competes with the installed app's. The store follows `NYTE_DB`, which `pnpm dev:desktop` sets to `~/.nyte/nyte-dev.db` |
| `NYTE_DESKTOP_HOST_LABEL` | `ai.nyte.desktop.go.dev.host` | launchd label for a development build's host. Packaged builds ignore it |

## Providers and usage

Settings › Providers connects and disconnects model providers. Sign-ins and the model catalog live in `~/.nyte`, so a sign-in made in the desktop or the TUI counts in both.

Settings › Usage shows what Nyte and other tools recorded. The host reads that history locally, with no credentials or network request. It reads Claude Code history from `CLAUDE_CONFIG_DIR`, which defaults to `~/.claude`. It reads Codex history from `CODEX_HOME`, which defaults to `~/.codex`. Dollar figures estimate the recorded tokens at API rates. They aren't subscription charges. Plan limits are the one network request. The page asks Anthropic and OpenAI for the usage windows of the accounts Nyte shares with Claude Code and Codex.

## Connect to a deployed host

Deploy the [Vercel example](../examples/vercel/README.md) with `NYTE_TOKEN` and a model credential. Then test it from this checkout:

1. Run `pnpm dev:desktop` from the repository root.
2. Open Settings › Server and click **Connect to Host…**. Enter the deployment's address and its `NYTE_TOKEN`, then click **Connect**. The desktop saves the connection in `~/.nyte/server.json`.
3. Start a new chat in the **Cloud** environment, send a short message, and confirm that an answer appears.
4. Open another chat, return to the Cloud chat, and confirm its answer is still there.

Cloud chats use the server's provider credentials and models. Local provider settings affect only local chats. Signing in to a provider on the desktop doesn't configure that provider on the server.

## Remote access

Settings › Server lets phones and browsers reach this Mac over Tailscale. The [remote access guide](../web/content/docs/remote-access.mdx) has the user steps.

The `nyte server` runs its own Tailscale node. The Server page drives it through the SDK's `connection.tailscale`, which calls the server's `server.tailscale.*` control methods over the local socket and follows the status the server pushes. It shows sign-in, machine approval, HTTPS readiness and who may connect as separate rows. The pairing QR carries only `nyte://connect?url=<address>`.

## Development

```sh
pnpm --dir apps/desktop test
pnpm --dir apps/desktop typecheck
pnpm --dir apps/desktop build
pnpm --dir apps/desktop package
```

`package` builds installers for the current platform without publishing them. [UPDATES.md](UPDATES.md#build-and-publish) lists the platform-specific packaging scripts. The end-to-end suite is in [e2e/README.md](e2e/README.md).

Read [AGENTS.md](AGENTS.md) before changing the desktop. [UPDATES.md](UPDATES.md) covers updates and [build/ICONS.md](build/ICONS.md) covers icons.
