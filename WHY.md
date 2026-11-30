# Why Nyte is built this way

[MANIFESTO.md](MANIFESTO.md) explains where Nyte is headed. This document explains the technical choices behind it, and why we made each one. When a choice changes, we update the reason here too.

## What the desktop app needed beyond an agent loop

We started building the desktop app on top of open-source libraries. They gave us an agent loop, which was the easy part. The app still needed six other things, and none of them is an agent loop:

1. A chat that keeps going when you close the window, and survives if the background process crashes.
2. Desktop, terminal, and phone showing the same live chat in the same order.
3. Approvals and questions popping up on whichever device is in your hand.
4. A workspace tied directly to the chat: undo back to any tool call, git worktrees when two agents want the same repo, and only one agent writing to a folder at a time.
5. Files, git, language servers, and terminals over the same connection as the chat.
6. Extensions that add tools and UI across every client at once.

At first, we wrote each of these as glue code between a library and the desktop app. That glue is where almost every bug lived. Desktop windows synced unsaved text over a browser-only channel that the web app, phone, and agent couldn't see. Clients carried extra waiting logic just to catch up with the server. Even the word "plugin" got stretched to mean three unrelated things: built-in features, agent engines, and user extensions.

## What else we looked at

Every existing tool stopped short of something on that list. We ported code from several of them; [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists what came from where.

- **pi.** Nyte's agent loop, provider adapters, sign-in flows, and message types come from pi. pi is built for one person at one terminal, with no shared server for a second device to attach to.
- **pi-durable.** The closest library to how Nyte saves chats. It saves a step before showing it, and only reruns a tool after a crash if that tool explicitly says rerunning is safe. It is experimental, expects one writer per store, and leaves the always-on process, clients, access control, and workspace to you. It could run as an engine inside Nyte, but it can't be the server.
- **libfx.** Vercel's durable agent library, built for serverless functions that might time out mid-reply. You embed it and build everything around the loop yourself, including deciding who is allowed to prompt a chat. Everything Nyte was missing sits outside the loop.
- **Paseo.** The closest product: a background daemon with desktop, web, phone, and terminal clients, plus plugins that draw UI in every client. It runs the agent programs you already have installed, and each agent runs its own tools. Because the agents own their tools, what gets recorded and what reruns after a crash stays out of Paseo's hands.
- **T3 Code.** A control plane for agents you already have installed, with phone apps, Tailscale, and outside agents over MCP. By design, "it is not a harness." That leaves it with the same limit as Paseo.
- **opencode.** Version 2 has one background server with terminal, web, and desktop clients and its own agent loop. It works well as an agent app, but version 2 does not run language servers, so there is nothing for an IDE to stand on.
- **VS Code's Agent Host.** Closest in structure, but it only runs while VS Code is open on your machine, sits apart from editor extensions, and leaves tools to each agent. Because of that, it can't promise what happens to an interrupted action. We match how VS Code behaves as an IDE, without trying to run inside it.
- **Codex and Claude Code remote control.** Lets a phone drive one vendor's agent through that vendor's servers and account. Nyte needs any model, a direct path between your own devices with no company in the middle, and source code you can read.

Two gaps showed up everywhere: clear, tested promises about never losing or quietly repeating work, and one server that powers both an agent app and a full IDE with shared open files and workspace tools.

## What the requirements force us to build

Here is what Nyte has to do:

- Keep working with every window closed, and survive the server crashing.
- Show the same chat in the same order on every device, and send approval prompts to whichever device you're holding.
- Run both an agent app and a VS Code-style IDE from one server.
- Share open files the way Live Share does: the server owns every open file, and every client and agent edits it together.
- Put you and the agent on the same workspace tools: files, git, language servers, and terminals.
- Make every action an agent or extension takes approvable, undoable where possible, and recorded.
- Let extensions add tools, commands, settings, and UI that appear in every client.
- Keep Studio and the built-in browser, while doing JSX compiling and webview rendering inside the client.
- Let your own devices reach the server over Tailscale with no password, and let outside agents connect over MCP with OAuth.
- Stay light on memory because the server runs all day, and keep code completions fast even when agents are busy.
- Stay simple enough for one person to maintain.

Those requirements pretty much draw the architecture for us. If work has to outlive every window, a long-lived process has to hold it. If every device must see one chat in one order, that process has to be the only writer. If you and the agent share open files and language servers, the IDE server and the agent server belong together. If extensions render in every client and Studio compiles in the client, the server never draws UI.

What falls out of that is one always-on server per machine that owns everything saved and everything shared, paired with clients that own pixels, keystrokes, and device-only jobs.

This also answers whether Nyte is an embeddable engine like libfx or "the Deno of agent runtimes." It is neither. An engine is a library you embed before writing the rest of the app yourself; Nyte has one inside, ported from pi and replaceable. A runtime runs a script and exits; Nyte's real job starts the moment you close the window. Its nearest relative is VS Code's remote server, extended with durable chats and agents working right alongside you.

## Shared names

One word per concept, used the same way in code, docs, and the app.

| Name | Means | Replaces |
| --- | --- | --- |
| Nyte | The product as a whole | |
| server | The always-on background processes on your machine, started with `nyte server` | "host", "kernel", "runtime" |
| client | Any app attached to a server: desktop, web, terminal, or phone | |
| Chat, Code, Studio | The three desktop window modes | "Nyte window" for Chat, since Nyte is the product |
| chat | A conversation and its history | "session" in the UI, and Go's window-layout "session" |
| run | One stretch of agent work inside a chat, from your message to the end | |
| workspace | A folder plus everything the server runs for it: files, open documents, git, language servers, terminals | The old split between core workspaces and "local" services |
| document | An open file being edited, shared by every client and agent that has it open | Editor "drafts" |
| built-in | A feature that ships inside Nyte | First-party "plugins" |
| engine | The part that runs an agent loop: Nyte's own, the Claude SDK, or an external ACP agent | "agents as providers" |
| extension | Third-party or user code that adds tools, commands, settings, and UI | User "plugins" |
| capability | Something only a client can do, like driving a browser page, rendering a Studio preview, or running a command on that device | Reverse RPC, `machine-bridge` |

## Following VS Code for the IDE

The Code window follows VS Code's feel and conventions: keybindings, commands, settings, panels, and language features. Its internal pieces map onto VS Code's structure too.

| VS Code | Nyte |
| --- | --- |
| VS Code Server holds files, terminals, and watchers while the UI runs locally | The server's workspace holds them; desktop and web are the UI |
| Open files are mirrored into the extension host so extensions and language servers see unsaved text | Shared documents live in the workspace |
| Extension host runs extensions in a separate process behind an API | Isolated extensions act only through the broker |
| Contributions declare commands, settings, keybindings, and views | The extension API |
| Webviews render extension UI inside a sandbox | Sandboxed extension frames inside each client |
| Live Share lets the host own files while guests edit live | The server owns every document; each client and agent edits as a guest |

## The big picture

Three pieces instead of six:

```mermaid
flowchart TB
    Clients["Clients (Desktop: Chat, Code, Studio / Web / Terminal / Phone)"]
    CLI["nyte api list / describe / call"]

    subgraph Server["nyte server (single Go binary)"]
        direction TB
        API["Self-describing API + JSON Schema emitter"]
        Conn["Connections (Tailscale, OAuth, 3 lanes, broadcast)"]
        MCP["MCP Server (OAuth for outside agents)"]
        Broker["Broker (approvals, folder claims, undo, Stop)"]
        Chats["Chats (history, runs, approvals, built-ins)"]
        Workspace["Workspace (shared docs, files, git, worktrees, LSP, PTYs)"]
        Store["Store (SQLite default, Postgres optional, blobs on disk)"]
        Supervisor["Supervisor (child processes, process trees, restarts)"]

        Conn --> API
        API --> Chats
        API --> Broker
        API --> Workspace
        API --> MCP
        MCP --> Broker
        MCP --> Chats
        Broker --> Chats
        Broker --> Workspace
        Broker --> Supervisor
        Chats --> Store
        Workspace --> Supervisor
    end

    Agent["packages/agent (slim TS worker: @nyte-ai/ai, loop, extension sandbox)"]

    Clients <-->|"One connection: saved history, live edits, file & terminal streams"| Conn
    CLI <--> Conn
    Agent <-->|"Same generated API"| API
```

- **`server/` (Go) is the entire server.** One binary runs on macOS, Linux, Windows, or a remote VM. It owns the API schema, connections, store, chats, broker, shared live documents, workspace tools, supervisor, and MCP.
- **`packages/agent` (TypeScript) shrinks to one job.** Spawned and supervised by the server, it holds only what needs JavaScript: `@nyte-ai/ai` providers, the managed agent loop, JS-only engine adapters, and sandboxed user extensions. It talks to the server over the same generated API as every other caller.
- **`packages/sdk` is generated from `nyte server schema`.** Go emits one JSON Schema manifest of every method, event, stream, and struct. One generator writes the TypeScript SDK (and Swift types for native iOS), leaving only a thin hand-written layer for reconnects, multi-server routing, and optimistic local typing.

Every client talks to the server over one connection split into three lanes:

1. **Saved history.** Snapshots, ordered chat updates, and picking up where a device left off after reconnecting.
2. **Live work.** Cancellable editor requests, co-edited document changes, and file watches. This lane never waits behind saved history.
3. **Bulk streams.** Raw file bytes and terminal output.

Studio and the built-in browser stay on the client side. The server stores Studio's files, gives agents the design tools, and forwards page actions to whichever client can handle them. The server never compiles JSX or renders webviews.

## Who owns what

| State | Owner | Survives a server crash? |
| --- | --- | --- |
| Chats, runs, approvals, tool results, action records | chats (in the store) | Yes |
| Folder claims, git worktrees, running agent jobs and their process IDs | chats (in the store) | Yes |
| Undo points | IDs in the store; saved file snapshots alongside them | Yes |
| Open documents (unsaved shared text, edit history, who wrote what) | workspace, backed by a local recovery log on disk | Yes, recovered from disk; clients also resend their copy |
| Files, search indexes, git status, file watchers, language servers | workspace | Rebuilt on startup |
| Terminals you opened | supervisor | Yes; they outlive a worker restart |
| Terminals and commands an agent started | supervisor, tracked in chats | Stopped and cleaned up on restart |
| Cursors, IME input, unsent drafts, window layout, rendered views | client | Managed by the client |

## Key decisions

1. **One writer saves everything that matters.** Only the chats module writes saved state, and the server never tells your app "got it" until the write is actually on disk. For example, if you send a message from your phone and the server crashes a moment later, your message is still there when it comes back.
2. **Keep saved history separate from live editor work.** Things that can't be rebuilt, like chats, approvals, and undo records, live in small saved records. Things that can be rebuilt, like language servers, search, and file watchers, run on separate workers. When three agents are running tests in the background, autocomplete in your editor stays fast.
3. **Open files are shared and co-edited.** Every window that opens a file, plus any agent editing it, works on the same live document. The server decides the exact order of edits, your editor shows your own typing right away and merges everyone else's changes, and every edit remembers who made it.
4. **Agents edit open files like another person typing.** Suppose you have `auth.ts` open with unsaved changes and ask an agent to fix a bug in it. Instead of overwriting the file on disk behind your back, the agent edits the open document directly. Its changes show up live, labeled as the agent's, so you can undo them without losing your own work. If the file isn't open anywhere, the agent reads from disk and writes through the broker.
5. **Every real-world action goes through the broker.** Whether an agent or an extension wants to edit a file, run a shell command, call an MCP tool, or ask a client to click a browser page, it goes through the broker. The broker checks if approval is needed, verifies the folder claim, saves an undo point when possible, and logs the action before and after it runs.
6. **Never guess after a crash on an action you can't undo.** If the server dies right after running something irreversible like `git push`, before it can save the result, Nyte marks that step as "outcome unknown." It never quietly retries the push, and it never lies and marks it as failed.
7. **Folder claims keep agents out of each other's way.** Only one agent can write to a folder at a time. If Agent A is already editing `packages/core` and you start Agent B on the same repo, Agent B gets its own git worktree instead of colliding with Agent A. People are never locked out; you can always co-edit.
8. **Undo works in two layers, both aware of who edited what.** Editor undo reverses your own edits inside an open file. Workspace undo restores a saved undo point as a fresh step, saves a snapshot first so you can undo the undo, and asks before overwriting a newer edit someone else made.
9. **Two tiers of agent engines.** Managed engines, like Nyte's built-in loop, only propose actions and let the broker execute them. External engines, meaning ACP agents, run their own tools inside a claimed folder. For external agents, the server takes a snapshot before and after each turn and can kill their processes cleanly, without pretending it can replay individual tool calls. External agent profiles are plain config data you can edit, not hardcoded TypeScript.
10. **Stop has one path, and it really stops.** Suppose a test runner ignores a polite cancel signal. When you press Stop, the server immediately blocks any further writes from that run, kills the command along with every child process it spawned, and only releases the folder claim once everything has actually exited.
11. **Built-in features are just built in.** Approvals, questions, secrets, canvases, subagents, triggers, the MCP client and server, engine adapters, and workspace tools live as normal modules, not fake plugins.
12. **Extensions are isolated and cross-client.** Extension code runs isolated inside the `packages/agent` worker and can only touch the world through the server's broker. Extension UI runs inside a sandboxed frame in the client and talks back to its extension through the server. Every extension view also provides a simple structured fallback, made of lists, text, and buttons, so the terminal and phone can still draw it.
13. **The owner controls access.** Your own devices connect by default over Tailscale, and you can let other people on your tailnet in with whatever permissions you choose. One client can attach to several servers, like your laptop and a home Mac Mini, and servers never share a database.
14. **Self-describing API, generated SDKs (the Rex way).** Go defines every method, event, stream, and type once and serves its own JSON Schema (`nyte server schema`). One generator produces `packages/sdk` and native Swift types, while `nyte api list`, `nyte api describe`, and `nyte api call` work live against any running server. Adding one Go handler updates the SDKs, CLI, and agent automation together with no separate protobuf toolchain.
15. **SQLite by default, Postgres optional, blobs outside the database.** Local installs stay zero-config with SQLite behind a small `Store` interface so remote servers can plug in `--database postgres://...` later. Images and large artifacts live as content-addressed files on disk (or object storage on a remote box) instead of bloating the database to 9.9 GB.

### Example: a crash during `git push`

```mermaid
sequenceDiagram
    participant Engine as Agent engine
    participant Broker as Broker
    participant Phone as Your phone
    participant Git as Git remote

    Engine->>Broker: Propose "git push"
    Broker->>Phone: Ask for approval
    Phone->>Broker: Approve
    Broker->>Broker: Record intent before running
    Broker->>Git: Run git push
    Note over Broker: Server crashes before saving result
    Note over Broker,Phone: Server restarts and recovers
    Broker->>Phone: Mark as "outcome unknown" (no retry, not marked failed)
```

## Real scenarios this design has to handle

Every piece of the design exists to handle day-to-day moments like these:

1. You send a message from your phone while the desktop app is already open, and both stay in sync.
2. An agent asks to run `git push`; you approve it on your phone; the server crashes right after the push finishes, before recording the result.
3. You and an agent edit the same open file at the same time while a second window also has it open.
4. Your laptop goes to sleep and your phone reconnects an hour later. Active task timers pause while the laptop sleeps instead of all expiring the second you open the lid.
5. You hit Stop while a stubborn script ignores cancel signals.
6. Autocomplete stays fast while three agents run in the background.
7. An external agent edits files directly and the server crashes mid-turn.
8. The server upgrades or restarts while your terminals and unsaved files are open.
9. An agent in Studio asks the desktop app to render a preview, and the desktop app disconnects halfway through.
10. You open an extension view on both desktop and phone at the same time; desktop renders the full frame while the phone draws the structured fallback.

## Module layout

Each module may only call modules below it. Everything except `engines` and `extensions` lives inside the Go `nyte server` binary; `engines` and `extensions` run in the supervised `packages/agent` TypeScript worker and talk back through the server's API.

```mermaid
flowchart TB
    Connections["connections + api (Go: front door, self-describing schema)"]

    subgraph Entry["Entry & worker layer"]
        direction LR
        MCP["mcp (Go)"]
        Engines["engines (TS worker)"]
    end

    Broker["broker (Go: approvals, claims, undo, Stop)"]

    subgraph Services["Core services"]
        direction LR
        Chats["chats (Go)"]
        Extensions["extensions (TS worker)"]
        Workspace["workspace (Go)"]
    end

    subgraph Foundation["Foundation (Go)"]
        direction LR
        Store["store"]
        Supervisor["supervisor"]
    end

    Connections --> Entry
    Connections --> Broker
    Connections --> Services

    MCP --> Broker
    MCP --> Chats

    Engines --> Broker
    Engines --> Chats
    Engines --> Extensions

    Broker --> Chats
    Broker --> Workspace
    Broker <--> Extensions
    Broker --> Supervisor

    Chats --> Store
    Workspace --> Supervisor
```

| Module | Runtime | Owns | Calls |
| --- | --- | --- | --- |
| connections + api | Go | Identity, access checks, the three lanes, self-describing schema, broadcasting updates | Everything below |
| mcp | Go | Nyte as an MCP server, OAuth, access grants | broker, chats |
| engines | TS (`packages/agent`) | Built-in agent loop, external-engine adapters, `@nyte-ai/ai` model providers | broker, chats, extensions (over API) |
| broker | Go | Approvals, folder claims, undo points, action records, Stop, client capabilities | chats, workspace, extensions, supervisor |
| chats | Go | Chat access, chats, runs, built-in features, triggers, views | store |
| extensions | TS (`packages/agent`) | User extensions and incoming MCP servers, isolated | broker (over API) |
| workspace | Go | Shared documents, files, search, git, worktrees, language servers, terminals | supervisor |
| store | Go | Saved log, small records, `Store` interface (SQLite default, Postgres optional), content-addressed blob directory | Nothing |
| supervisor | Go | Child processes, process trees, restarts (`packages/agent`, PTYs, LSPs) | Nothing |

Three strict boundaries keep this from tangling:

- **Workspace never touches the store**, so typing and code completions never wait on chat writes.
- **Engines and extensions never touch the workspace or the store directly**; everything goes through the broker.
- **Connections and supervisor live in the Go server process**, so your open connections and terminals survive even if the `packages/agent` worker restarts.

## What goes away

Only internal plumbing gets deleted. No user-facing feature is cut.

- `packages/host`, `packages/core`, `packages/schema`, and `packages/plugin` as an internal framework, replaced by Go `server/`, slim `packages/agent`, and generated `packages/sdk`.
- The old proxy split (`internal/runtime`), where a front door owned nothing and forwarded every call to a kernel that owned everything.
- Go's old `blocks` and `session` terminal-multiplexer window layout model.
- "Plugins" as an internal module system: built-ins become normal Go server modules, and user extensions get a real sandbox boundary.
- Images and large artifacts stored inside SQLite.
- Desktop-only unsaved text syncing between windows (`BroadcastChannel`), replaced by shared documents.
- Client code whose only job was waiting for the server to catch up.
- Full-history checkpoints and duplicated inventory lists stored in the database.
- Hardcoded external agent profiles, replaced by editable data files.

## Our promises, and where they stand today

These seven promises are the engineering bar we hold the server to. Here is how each one works, and an honest check of where we are today.

| Promise | How it works | Where it stands today |
| --- | --- | --- |
| 1. An accepted message is never lost | One writer saves the message to disk before telling the client it was accepted. | Survives an app crash today. If your laptop suddenly loses power right after you hit Send, the last few messages can still disappear because the database buffers recent writes in the OS instead of flushing every write straight to physical disk yet. |
| 2. An interrupted action reruns only if safe | Every tool declares whether rerunning is safe, and the broker logs intent before running and outcome after. | Works for tools Nyte runs itself. External agents run their own tools. We don't yet tell apart "interrupted before finishing" from "finished right before the crash." |
| 3. Stop has one path and the work has exited | One Stop path blocks further writes, kills the whole process tree via the supervisor, and releases folder claims only after exit. | Not kept yet. There are still multiple stop paths, and a tool that ignores a cancel signal can keep running after the UI says stopped. |
| 4. Work that can't continue says why | Typed error outcomes everywhere, with no silently swallowed errors. | Partly kept. Core still swallows errors in about 52 places. |
| 5. Clients show committed state and mark the rest | Every action returns its saved position, and reconnecting clients resume from where they left off. | Kept in the shared client library. Nothing automatically verifies what each individual client draws yet. |
| 6. You and the agent share one workspace | Shared documents in the workspace and one instance of every service. | Halfway there. Files, git, and language servers are shared, but unsaved text in your editor isn't yet. |
| 7. Your work stays on your machine; you decide who connects | Tailscale identity checks for connecting devices, plus extensions isolated behind the broker. | Kept for who can connect. Extensions still run inside the server process with full access today. |

Underlying promises 1 and 2 is another rule: two servers can never write to the same run at once. Today we verify that with a model checker and tests against the real SQLite store.

## How we are rebuilding it

On `big-refactor-2`, we do not mind taking a ground-up architectural break. We are replacing the server shape cleanly instead of dragging backward-compatibility layers for the old `host`, `core`, `schema`, and `plugin` split along with us. The clients stay, the model adapters in `@nyte-ai/ai` stay, existing chats stay readable, and no user-facing feature gets dropped.

We build the new Go server next to the old server rather than patching the old shape in place. Swapping parts into the old server forces every new piece into the old tangle — we tried that in October, and the tangle grew right back. Building beside it lets us ship in four clean steps:

1. **Schema and generator spine.** Define the Go API registry (`server/api`), emit JSON Schema (`nyte server schema`), generate `packages/sdk`, and ship `nyte api list | describe | call`.
2. **Core server slice.** Build `store` (SQLite behind a `Store` interface, blobs on disk), `connections` (Tailscale + 3 lanes), `chats`, `broker`, and `supervisor` (real process-tree Stop), gated by crash-and-kill tests.
3. **Workspace and slim `packages/agent`.** Move shared live documents, files, git/worktrees, LSP routing, and terminals into Go; wire `@nyte-ai/ai`, the managed loop, and isolated extensions into the broker over the generated API.
4. **Cutover and purge.** Switch clients onto the generated SDK, verify parity, and delete `packages/host`, `packages/core`, `packages/schema`, and `packages/plugin`.

Three habits keep the new server from bloating back up:

1. The saved core holds only what the promises need, nothing extra.
2. Splitting "plugin" into Go built-ins, TS engines, and sandboxed extensions means a built-in feature never needs a hook jammed into the core just to exist.
3. An automated check enforces the module boundaries, the same way `pnpm layers` enforces package boundaries.

## Which language

We picked languages to fit the requirements, not the other way around.

- **Go owns the entire server.** One binary holds connections, Tailscale (`tsnet`), the self-describing API schema, store, chats, broker, workspace (shared documents, files, git, LSP routing, terminals), supervisor, and MCP. It stays light enough to run all day on a laptop, a Mac Mini, or a small remote VM without carrying a JS runtime or GC pauses in the editor path.
- **TypeScript owns `packages/agent` and the web/desktop/TUI clients.** Keeping `@nyte-ai/ai` (providers and auth), the managed agent loop, JS-only engine adapters, and user extensions in TypeScript avoids rewriting 200+ provider files while keeping extensions in the language developers already write them in. Clients consume a generated TypeScript SDK from `nyte server schema` (and Swift clients generate from the same schema), with no protobuf toolchain.
- **Rust stays out for our own code.** Adding a third language for one maintainer isn't worth it. Calling existing Rust libraries (like `tailscale-rs` once it matures) is a separate question.

Later, if we ever port the core HTTP/SSE providers to Go, `nyte server` won't even need Node installed unless you load JavaScript extensions.

## Open questions

- Whether Code will run any VS Code extensions. We follow VS Code's structure, without promising extension compatibility.
- Exact framing for the binary bulk lane (file transfers and terminal output) alongside the JSON Schema control/live lanes.
- When to add the optional Postgres backend (`--database postgres://...`) behind the `Store` interface once the SQLite schema settles.
- Whether to port core HTTP/SSE model providers to Go later for a zero-Node default install.
