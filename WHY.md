# Why Nyte is built this way

[MANIFESTO.md](MANIFESTO.md) explains where Nyte is headed. This document explains the technical choices behind it, and why we made each one. When a choice changes, we update the reason here too.

## What the desktop app needed beyond an agent loop

We started building the desktop app on top of open-source libraries. They gave us an agent loop, which was the easy part. The app still needed six other things, and none of them is an agent loop:

1. A chat that keeps going when you close the window, and survives if the background process crashes.
2. Desktop, terminal, and phone showing the same live chat in the same order.
3. Agent questions and interactive prompts popping up on whichever device is in your hand.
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
- **Cursor.** Its subagents can inherit the parent's model or choose another, and can return a result while the parent waits or finish in the background. Its desktop agent host gives child work its own identity and lets clients pick up an event stream from where they left off. [Cursor subagent docs](https://cursor.com/docs/subagents)
- **Rex.** A terminal multiplexer built on a single Go server with Tailscale access, Unix peer checks, a self-describing JSON Schema API, and live `/llms.txt` docs. Its server craft is close to what Nyte needs, but Rex manages terminal panes and remote shell sessions rather than durable agent chats, a tool broker, and co-edited code.

Two gaps showed up everywhere: clear, tested promises about never losing or quietly repeating work, and one server that powers both an agent app and a full IDE with shared open files and workspace tools.

## What the requirements force us to build

Here is what Nyte has to do:

- Keep working with every window closed, and survive the server crashing.
- Show the same chat in the same order on every device, and send agent questions or optional guardrails to whichever device you're holding.
- Run both an agent app and a VS Code-style IDE from one server.
- Share open files the way Live Share does: the server owns every open file, and every client and agent edits it together.
- Put you and the agent on the same workspace tools: files, git, language servers, and terminals.
- Run permission-full by default for the owner (no nagging approval prompts), while making every action undoable where possible, recorded, and stoppable, with opt-in rules for guests or untrusted extensions.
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
| subagent | A child chat started by a tool call in a parent run | |
| workspace | A folder plus everything the server runs for it: files, open documents, git, language servers, terminals | The old split between core workspaces and "local" services |
| document | An open file being edited, shared by every client and agent that has it open | Editor "drafts" |
| built-in | A feature that ships inside Nyte | First-party "plugins" |
| engine | The part that runs an agent loop: Nyte's own, the Claude SDK, or an external ACP agent | "agents as providers" |
| provider | The service or adapter that supplies a model to Nyte's managed engine | |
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
        API["Self-describing API (JSON Schema, /api/help, /llms.txt)"]
        Conn["Connections (Unix peer auth, Tailscale, OAuth, /api/control + /api/data)"]
        MCP["MCP Server (OAuth for outside agents)"]
        Broker["Broker (execution isolation, undo, Stop, opt-in policies)"]
        Chats["Chats (history, runs, questions, built-ins)"]
        Workspace["Workspace (shared docs, files, git, CoW clones/worktrees, LSP, PTYs)"]
        Store["Store (SQLite default, Postgres optional, CAS fences, lock-free blobs)"]
        Supervisor["Supervisor (child processes, process trees, clock checks, restarts)"]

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

    Clients <-->|"/api/control (history + live) and /api/data (bulk streams)"| Conn
    CLI <--> Conn
    Agent <-->|"Same generated API"| API
```

- **`server/` (Go) is the entire server.** One binary runs on macOS, Linux, Windows, or a remote VM. It owns the API schema, connections, store, chats, broker, shared live documents, workspace tools, supervisor, and MCP.
- **`packages/agent` (TypeScript) shrinks to one job.** Spawned and supervised by the server, it holds only what needs JavaScript: `@nyte-ai/ai` providers, the managed agent loop, JS-only engine adapters, and sandboxed user extensions. It talks to the server over the same generated API as every other caller.
- **Generate `packages/sdk` from `nyte server schema` (target contract).** Go will emit one JSON Schema manifest of every method, event, stream, and struct. One generator will write the TypeScript SDK and Swift types for native iOS, leaving only a thin hand-written layer for reconnects, multi-server routing, and optimistic local typing.

Clients talk to one server address over two WebSocket endpoints, split into three kinds of traffic:

1. **Saved history on `/api/control`.** Snapshots, ordered chat updates, and picking up where a device left off after reconnecting.
2. **Live work on `/api/control`.** Cancellable editor requests, co-edited document changes, and file watches. Live work runs on its own queue so it never waits behind saved history.
3. **Bulk streams on `/api/data`.** Raw file bytes, uploads, and terminal output over uncompressed binary streams (`CompressionDisabled` in `server/internal/data/server.go:33-36`), with explicit flow-control frames (`FrameHello`, `FrameResume`, `FrameAck`, `DataWindow = 2 << 20` in `server/proto/data.go:34-42`) and byte-offset resume validation (`checkPosition` in `server/internal/data/channel.go:149-159`). Keeping bulk bytes on `/api/data` stops a noisy build or big file transfer from stalling typing or chat updates.

   ```go
   // Shipped: server/internal/data/channel.go:87-101 (proto.DataWindow = 2 << 20 in server/proto/data.go:42)
   func (ch *channel) paced(ctx context.Context) bool {
   	for {
   		ch.mu.Lock()
   		ahead := ch.end - ch.acked
   		ch.mu.Unlock()
   		if ahead < proto.DataWindow {
   			return true
   		}
   		select {
   		case <-ch.drained:
   		case <-ctx.Done():
   			return false
   		}
   	}
   }
   ```

Studio and the built-in browser stay on the client side. The server stores Studio's files, gives agents the design tools, and forwards page actions to whichever client can handle them. The server never compiles JSX or renders webviews.

## Who owns what

| State | Owner | Survives a server crash? |
| --- | --- | --- |
| Chats, runs, questions, tool results, action records | chats (in the store) | Yes |
| Active execution sandboxes (CoW clones or git worktrees), running agent jobs and their process IDs | chats (in the store) | Yes |
| Undo points | Compare-and-swap pointers in the store; lock-free incremental file snapshots alongside them | Yes |
| Open documents (unsaved shared text, edit history, who wrote what) | workspace, backed by a local recovery log on disk | Yes, recovered from disk; clients also resend their copy |
| Files, search indexes, git status, file watchers, language servers | workspace | Rebuilt on startup |
| Terminals you opened | supervisor | Yes; they outlive a worker restart |
| Terminals and commands an agent started | supervisor, tracked in chats | Stopped and cleaned up on restart |
| Cursors, IME input, unsent drafts, window layout, rendered views | client | Managed by the client |

## Key decisions

1. **One writer saves everything that matters, fenced with compare-and-swap instead of OS file locks.** Only the chats module writes saved state, and the target Go store flushes every commit straight to disk before telling your app "got it". Rather than relying on an OS file lock, which breaks on network filesystems and doesn't exist in remote Postgres, each chat head, active run, and undo pointer advances through a single compare-and-swap row update in the store. Two processes can never advance the same run at once, locally or remotely, with no stale lock files left after a crash. On clean shutdown, SQLite folds its write-ahead log back into the main database file. If you send a message from your phone and the machine loses power a moment later, your message is still there when it comes back. Today, the TypeScript host ships the CAS ref fence, verified with TLC in `.agents/skills/verify-takeover-fence/TakeoverFence.tla:140-151`. The new Go store will port it and switch SQLite from `synchronous = NORMAL` to full durability:

   ```ts
   // Shipped (TS host, porting to Go store): packages/host/src/store/sqlite.ts:499-529
   database.exec("BEGIN IMMEDIATE");
   // ... load current refs into `before`
   const fenced = fenceNames(updates).find((name) =>
     before.has(name) ? before.get(name) === undefined : ref(name) === null,
   );
   if (fenced !== undefined) {
     database.exec("ROLLBACK");
     return { kind: "fenced", name: fenced };
   }
   const stale = updates.find((update) => !admits(update, before.get(update.name)));
   if (stale !== undefined) {
     database.exec("ROLLBACK");
     return { kind: "stale", name: stale.name, revision: before.get(stale.name)?.revision ?? null };
   }
   ```
2. **Keep saved history separate from live editor work.** Things that can't be rebuilt, like chats, questions, and undo records, live in small saved records. Things that can be rebuilt, like language servers, search, and file watchers, run on separate workers. When three agents are running tests in the background, autocomplete in your editor stays fast.
3. **Open files are shared and co-edited.** Every window that opens a file, plus any agent editing it, works on the same live document. The server decides the exact order of edits, your editor shows your own typing right away and merges everyone else's changes, and every edit remembers who made it.
4. **Agents edit open files like another person typing.** Suppose you have `auth.ts` open with unsaved changes and ask an agent to fix a bug in it. Instead of overwriting the file on disk behind your back, the agent edits the open document directly. Its changes show up live, labeled as the agent's, so you can undo them without losing your own work. If the file isn't open anywhere, the agent reads from disk and writes through the broker.
5. **Permission-full by default; every real-world action goes through the broker.** For you as the owner, Nyte does not pause to ask permission before editing files or running commands. Instead, every action an agent or extension takes still passes through the broker so it can isolate concurrent disk commands, save an incremental undo snapshot when possible, and log the action before and after it runs. Policy gates stay opt-in (for guests you invite onto your server, untrusted extensions, or specific rules you choose to add). The broker makes the one decision for every action, so no other part of Nyte can pause an owner's run with its own prompt. External engines launch in their no-prompt mode for the owner, and the broker answers any permission request they still send. When a gate does ask, it asks as a chat question on the device you're holding, with the same choices everywhere: allow once, always allow for a named scope, or deny. Every grant lives in one list you can review and revoke. Workspace trust, MCP sign-ins, new machines, and certificate exceptions use that same question instead of their own dialogs.
6. **Never guess after a crash on an action you can't undo.** If the server dies right after running something irreversible like `git push`, before it can save the result, Nyte marks that step as "outcome unknown." It never quietly retries the push, and it never lies and marks it as failed.
7. **Parallel changes stay lock-free; isolate only on-disk execution.** Inspired by Anthropic's Scion model, undo points and in-flight edits are immutable, content-addressed snapshots whose cost scales with the files changed instead of the whole repo, with no throwaway git branches or ref sprawl. Two agents editing different files (`auth.ts` and `billing.ts`) write snapshots and apply changes in parallel without locking a whole folder, colliding only if they edit the same file. When two agents need to run builds, tests, or external tools on disk at the same time, the server gives the second run an isolated working copy (using fast copy-on-write clones on macOS/Linux, or a git worktree) instead of sharing one build directory. An isolated run still needs a broker-enforced path-confinement guard so it cannot read, write, or search back into the main workspace or sibling copies (the same boundary Cursor checks in `shouldBlockWorktreePath`). Copy-on-write clones and worktrees isolate workspace directories so parallel builds do not collide; they are distinct from an OS syscall or network sandbox such as Cursor's `cursorsandbox` helper and macOS Seatbelt. People are never locked out; you can always co-edit.
8. **Undo works in two layers, both aware of who edited what.** Editor undo reverses your own edits inside an open file. Workspace undo restores a saved undo point as a fresh step, saves a snapshot first so you can undo the undo, and asks before overwriting a newer edit someone else made.
9. **Two tiers of agent engines.** Managed engines, like Nyte's built-in loop, only propose actions and let the broker execute them. External engines, meaning ACP agents, run their own tools inside an isolated working copy. For external agents, the server takes a lock-free incremental snapshot before and after each turn and can kill their processes cleanly, without pretending it can replay individual tool calls. External agent profiles are plain config data you can edit, not hardcoded TypeScript.
10. **Stop has one path, and it really stops.** Suppose a test runner ignores a polite cancel signal. When you press Stop, the server immediately blocks any further writes from that run, kills the command along with every child process it spawned, and only releases its execution sandbox once everything has actually exited. On macOS, the supervisor starts child processes with `posix_spawn` instead of forking inside a multi-threaded Go binary that links `libghostty`, drops the desktop app's macOS privacy permissions from child shells, and waits until every descendant process group is gone. On Linux, each job runs in its own cgroup so stray child processes cannot escape.
11. **Built-in features are just built in.** Questions, opt-in policy gates, secrets, canvases, subagents, triggers, the MCP client and server, engine adapters, and workspace tools live as normal modules, not fake plugins.
12. **Extensions are isolated and cross-client.** Extension code runs isolated inside the `packages/agent` worker and can only touch the world through the server's broker. Extension UI runs inside a sandboxed frame in the client and talks back to its extension through the server. Every extension view also provides a simple structured fallback, made of lists, text, and buttons, so the terminal and phone can still draw it.
13. **The owner controls access.** Local apps talk over a private Unix socket verified with OS peer credentials (target contract), and browser WebSocket upgrades enforce `Origin` checks so another website cannot reach a local server. Remote access uses an embedded Tailscale node, with optional support for an existing Tailscale daemon on the machine. We plan to pass `-tags ts_omit_peerapiserver` in `server/turbo.json:6` to drop Tailscale's unused peer API server. Unidentified connections fail closed instead of falling back to local owner access. The remote Tailscale gate already fails closed, while the local transport still falls back in `server/proto/tailscale.go:35-40` until the new `connections` layer lands (tracked in Promise #7). One client can attach to several servers, like your laptop and a home Mac Mini, and servers never share a database.

    ```go
    // Shipped (remote Tailscale gate): server/internal/tailscale/gate.go:96-114
    func (g *Gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
    	id, ok := r.Context().Value(callerKey{}).(*connIdentity)
    	if !ok {
    		refuse(w, r, refuseUnknownCaller)
    		return
    	}
    	owns := g.owns(id.nodeUser, id.nodeTagged)
    	if !g.allowMembers.Load() && !owns {
    		refuse(w, r, refuseOwnerOnly)
    		return
    	}
    	if owns == id.principal.Owner {
    		g.next.ServeHTTP(w, r)
    		return
    	}
    	p := id.principal
    	p.Owner = owns
    	g.next.ServeHTTP(w, r.WithContext(proto.WithPrincipal(r.Context(), p)))
    }
    ```

14. **Self-describing API, generated SDKs.** Under the target contract, Go will register every method, event, and stream in one `server/api` manifest: the agent orchestration contract from protobuf descriptors, and the rest from Go structs using `encoding/json/v2` and `google/jsonschema-go`. The registry will validate incoming requests and outgoing replies against those schemas, and `nyte server schema` will emit the manifest for TypeScript and Swift SDK generation, `GET /api/help`, `GET /llms.txt`, and `nyte api list | describe | call`. Today's Go prototype already rejects unknown fields with `encoding/json/v2` and exposes reflection schemas over `help.all`:

    ```go
    // Shipped Go prototype (target: server/api + google/jsonschema-go + proto descriptors)
    // server/internal/control/methods.go:23-43
    func typed[P, R any](name, description string, handle func(context.Context, *client, P) (R, error)) method {
    	return method{
    		schema: proto.MethodSchema{
    			Name: name, Description: description, Ordered: proto.Ordered(name),
    			Params: proto.SchemaFor[P](), Result: proto.SchemaFor[R](),
    		},
    		call: func(ctx context.Context, c *client, payload json.RawMessage) (any, error) {
    			var params P
    			if len(payload) > 0 {
    				if err := jsonv2.Unmarshal(payload, &params, jsonv2.RejectUnknownMembers(true)); err != nil {
    					return nil, proto.NewError(proto.ErrBadRequest, name+": "+err.Error())
    				}
    			}
    			result, err := handle(ctx, c, params)
    			if err != nil {
    				return nil, err
    			}
    			return &result, nil
    		},
    	}
    }
    ```
15. **SQLite by default, Postgres optional, lock-free blobs outside the database.** Local installs stay zero-config with SQLite behind a small `Store` interface so remote servers can plug in `--database postgres://...` later. Forward-compatible schema versions let small additive migrations stay readable if you roll back a build. Images, incremental undo snapshots, and large artifacts live in a scoped, content-addressed directory (or object storage on a remote server) where parallel writes are lock-free and idempotent, a single compare-and-swap row points the store at the new snapshot, and unreferenced files are swept cleanly instead of bloating the database to 9.9 GB.

### Example: a crash during `git push`

```mermaid
sequenceDiagram
    participant Engine as Agent engine
    participant Broker as Broker
    participant Phone as Your phone
    participant Git as Git remote

    Engine->>Broker: Run "git push"
    Broker->>Broker: Record intent before running
    Broker->>Git: Execute git push
    Note over Broker: Server crashes before saving result
    Note over Broker,Phone: Server restarts and recovers
    Broker->>Phone: Mark as "outcome unknown" (no retry, not marked failed)
```

## How subagents run

A parent can delegate several tasks at once. Each child has a chat you can open from any device and a run you can follow or stop. The [agent orchestration schema](server/proto/agent/v1/orchestration.proto) is the target contract for the four orchestration RPCs (`ListTargets`, `SpawnChild`, `StopChild`, and `WatchChildren`, `orchestration.proto:10-15`). It compiles with `protoc` today, and the planned `server/api` registry will expose it on `/api/control` using ProtoJSON. The existing chat API carries prompts after the first one, questions, and transcripts.

1. **Choose the engine and model at admission.** A child inherits the parent's resolved target unless the tool call names a managed provider and model or an external engine profile. The server checks the caller's access and available targets, fails admission if an explicit target is unavailable, and saves `resolved_target` before starting the child. Recovery uses that saved choice. Provider credentials and external engine configuration stay with the server and its adapters.

   ```protobuf
   // Target contract: server/proto/agent/v1/orchestration.proto:17-31
   message ModelRef {
     string provider_id = 1;
     string model_id = 2;
   }

   message EngineProfileRef {
     string profile_id = 1;
   }

   message AgentTarget {
     oneof target {
       ModelRef managed_model = 1;
       EngineProfileRef external_engine = 2;
     }
   }
   ```

   Cursor 3.32.24 splits model resolution across three stages: host-level parameterized resolution on `AgentHostService.ResolveModel` (`cursor-agent-host/dist/3815.js`, byte `75,431` inside the `AgentHostService` block at `74,531`; descriptor in `dist/main.js`, byte `2,716,561`), in-stream custom subagent pin resolution after `runReady` in `resolveCustomSubagentModels` (`dist/121.js`, bytes `82,266..82,979`), and per-invocation alias, inheritance, and policy resolution at `Task` tool-call time (`dist/7764.js`, bytes `1,750,331..1,757,191`). Cursor silently falls back in several paths, such as ignoring an unusable `"fast"` tool argument or falling back to the parent model on an invalid custom pin. Nyte skips alias shims and silent fallbacks so an unavailable override fails admission.

   ```js
   // Cursor 3.32.24 (static, formatted excerpt from minified): cursor-agent-host/dist/121.js (bytes 82,266..82,979)
   resolveCustomSubagentModels: Ie.acceptsSubagentModelResolution
     ? async (requestedModels) => {
         const resolutionId = crypto.randomUUID();
         const reply = new Promise((resolve, reject) => { g.set(resolutionId, { resolve, reject }); });
         const frame = new u.jR({
           message: {
             case: "resolveSubagentModels", // byte 82,555
             value: new u.iv({ resolutionId, requestedModels: [...requestedModels] }),
           },
         });
         const [, resolved] = await Promise.all([F(() => ye(frame)), reply]);
         return new Map(resolved.models.map((m) => [m.requested, {
           resolvedSlug: void 0 === m.resolvedSlug || "" === m.resolvedSlug ? void 0 : m.resolvedSlug,
           ...(void 0 === m.policy ? {} : { policy: { valid: m.policy.valid, blocked: m.policy.blocked, requiresMaxMode: m.policy.requiresMaxMode } }),
         }]));
       }
     : void 0
   ```

2. **Give delegation a stable identity and isolate disk execution.** The server records the child chat and run alongside its direct parent run and originating tool call in `DelegationOrigin`, and the store resolves deeper trees for descendant stop. Each spawn request carries a stable `request_id` scoped to the tool call. Retrying the same request returns its saved receipt. Reusing `request_id` with different input fails. The broker assigns the workspace, allocates an isolated working copy when `isolate_workspace` is set or concurrent disk commands require it, and confines file access to that copy.

   ```protobuf
   // Target contract: server/proto/agent/v1/orchestration.proto:38-69 (excerpt)
   message RunRef {
     string chat_id = 1;
     string run_id = 2;
   }

   message DelegationOrigin {
     RunRef parent = 1;
     string tool_call_id = 2;
   }

   message SpawnChildRequest {
     DelegationOrigin origin = 1;
     string request_id = 2; // Stable across retries and unique within the originating tool call.
     string prompt = 3;
     AgentTarget target_override = 4; // Absent inherits the parent's resolved target.
     ChildReportDelivery report_delivery = 5;
     // optional title = 6, instructions = 7
     bool isolate_workspace = 8;
   }
   ```

   Cursor 3.32.24 keys durable child claims on `(parentSessionId, rootSessionId, parentToolCallId)` in `DurableSubagentInvocationCoordinator.claim` and replays the existing child without rejecting input mismatches on ID reuse. It has no host-level `isolate_workspace` flag for subagents; instead, prompts drive worktree creation and `shouldBlockWorktreePath` blocks reads, writes, and grep from reaching sibling worktrees or `mainWorktreePath`.

   ```js
   // Cursor 3.32.24 (static, formatted excerpt): cursor-agent-host/dist/main.js (bytes 1,703,679..1,704,350)
   const claim = await store.claim({
     parentSessionId: this.options.parentSessionId,
     rootSessionId: this.rootSessionId(),
     parentToolCallId,
     proposedChildSessionId: indexedChildSessionId ?? proposedChildSessionId,
   });
   if (claim.kind === "existing") {
     this.replayByToolCallId.set(parentToolCallId, claim.invocation);
     return { replayResumeAgentId: claim.invocation.childSessionId };
   }
   return { claimedChildSessionId: claim.invocation.childSessionId };
   ```

   ```js
   // Cursor 3.32.24 (static, excerpt): agent-host-daemon/dist/bin/daemon.cjs (byte 2,994,735; 3077:826)
   function shouldBlockWorktreePath({ workspacePaths, mainWorktreePath, targetPath }) {
     if (targetPath === undefined || workspacePaths.length === 0) return false;
     if (!workspacePaths.every(p => isWorktreesPath(p))) return false;
     if (workspacePaths.some(wp => isPathInsideWorkspaceRoot(resolve(wp, targetPath), resolve(wp)))) return false;
     const resolvedTargets = isAbsolute(targetPath) ? [resolve(targetPath)] : workspacePaths.map(wp => resolve(wp, targetPath));
     const worktreeRepoRoots = workspacePaths.map(getWorktreesRepoRoot).filter(Boolean);
     if (resolvedTargets.some(t => isResolvedPathInsideAnyRoot(t, worktreeRepoRoots))) return true;
     if (mainWorktreePath !== undefined && resolvedTargets.some(t => isResolvedPathInsideAnyRoot(t, [mainWorktreePath]))) return true;
     return false;
   }
   ```

3. **Save the result and reserve its delivery together, and keep Stop clean.** The server saves the terminal outcome and reserves a report keyed by child run in the same store commit. `SpawnChildRequest.report_delivery` sets `TOOL_RESULT` or `PARENT_INBOX` at admission. Explicit wait-claim and mid-run detach RPCs are not in `orchestration.proto` yet. A waiting tool call can claim the report once. Otherwise it goes to the parent's inbox, including if the wait timed out and the child finished later, and recovery delivers any receipt still owed. `ChildRun` separates live `ActiveChildState` from terminal `ChildOutcome`, including `outcome_unknown` when a crash interrupts an irreversible step before its result is saved. Stop fences the selected run's writes immediately, records `stopped` after the supervisor confirms exit, and can stop delegated descendants via `include_descendants`. When a user stops a parent or subtree, the server records late child reports in the parent inbox and holds them without waking the stopped parent into a new turn.

   ```protobuf
   // Target contract: server/proto/agent/v1/orchestration.proto:71-111 (excerpt)
   message StopChildRequest {
     RunRef child = 1;
     bool include_descendants = 2;
   }

   message ChildCommit {
     ChildRun child = 1;
     uint64 committed_sequence = 2;
   }

   message ChildOutcome {
     oneof result {
       ChildCompleted completed = 1;
       ChildFailed failed = 2;
       google.protobuf.Empty stopped = 3;
       ChildOutcomeUnknown outcome_unknown = 4;
     }
   }
   ```

   Cursor 3.32.24 writes completion records into `ConversationStateStructure.subagent_runs_by_parent_tool_call_id` (`recordSubagentRunCompletionsOnStructure`, `dist/7764.js`, bytes `1,151,070..1,151,461`) and carries terminal `SubagentRunState` entries (`SUCCESS`, `ERROR`, `ABORTED`, with no `outcome_unknown`) across checkpoint replacements via `carryTerminalSubagentRunsForward` (`dist/7764.js`, bytes `1,151,461..1,151,879`), wired through `saveTurnCheckpoint`. `BackgroundRunEndRecorder` (`dist/main.js`, bytes `1,685,624..1,689,009`) writes background completions asynchronously and drops ends after 3 failed writes, while `BackgroundWakeupCoalescer` queues wakeups separately with a 50-entry cap. On stop, `interruptSessionTree` silences subtree wakeups and `holdWakeupsOnUserStop` (`daemon.cjs`, byte `14,578,161`) holds late completions so dying children do not wake a stopping parent.

   ```js
   // Cursor 3.32.24 (static, formatted): cursor-agent-host/dist/main.js (bytes 1,685,485..1,685,624)
   function saveTurnCheckpoint(helpers, ctx, store, checkpoint) {
     helpers.carryTerminalSubagentRunsForward({
       persisted: store.getConversationState(),
       replacement: checkpoint,
     });
     return store.handleCheckpoint(ctx, checkpoint);
   }
   ```

   ```js
   // Cursor 3.32.24 (static, formatted excerpt): cursor-agent-host/dist/main.js (bytes 1,626,643..1,627,310; interruptSessionTree)
   const subtree = collectSessionSubtree(sessions, sessionId);
   const subtreeIds = new Set(subtree.map(s => s.sessionId));
   for (const owner of subtree) {
     for (const work of owner.backgroundWorkRegistry.listWork({ kind: "subagent", state: "running" })) {
       if (subtreeIds.has(work.id) && work.id !== owner.sessionId) {
         owner.backgroundWorkRegistry.suppress(owner.sessionId, work.id);
         owner.backgroundWorkRegistry.silenceWakeups(work.id);
       }
     }
   }
   for (const s of subtree) {
     if (s.parent !== undefined) s.backgroundWorkRegistry.abortAllWork({ kind: "shell" }, { suppressWakeups: true });
   }
   for (const s of subtree) { if (interruptAllSessionTurns(s, reason, options) > 0) interrupted = true; }
   ```

4. **Resume from committed history.** A client watches the direct children of a parent run. It gets a snapshot with its saved history position, or changes strictly after the last position it applied. If the server can no longer replay from that position, it sends a replacement snapshot. Command receipts (`ChildCommit.committed_sequence`), snapshots (`through_sequence`), and changes (`sequence`) use positions in the same server history. The cursor advances only after the client applies a committed update. Unlike Cursor's binary ConnectRPC transport, Nyte will serve `orchestration.proto` as ProtoJSON on `/api/control`, so `uint64` sequences travel as decimal strings in JSON and keep full precision past `2^53 - 1`. Existing Go `/api/control` frames still emit `Seq` as JSON integers in `server/proto/control.go:72, 79`, and the new registry will align those fields on decimal strings.

   ```protobuf
   // Target contract: server/proto/agent/v1/orchestration.proto:125-148
   message WatchChildrenRequest {
     RunRef parent = 1;
     optional uint64 after_sequence = 2; // Exclusive cursor; missing or expired starts with snapshot.
   }

   message ChildUpdate {
     oneof update {
       ChildrenSnapshot snapshot = 1;
       ChildChange change = 2;
     }
   }

   message ChildrenSnapshot {
     uint64 through_sequence = 1;
     repeated ChildRun children = 2;
   }

   message ChildChange {
     uint64 sequence = 1;
     ChildRun child = 2;
   }
   ```

   Cursor 3.32.24's `attachSession` in `cursor-agent-host/dist/5415.js` (bytes `27,090..27,357`, 1-based line 1 column `27,091`) is an extension-host ConnectRPC proxy forwarding `optional uint64 last_event_id` on `AttachAgentHostSessionRequest` over binary protobuf on HTTP/2 Unix sockets. The workbench client mirror `AgentHostChildSessionMirror` (`out/vs/workbench/workbench.desktop.main.js`, bytes `9,376,733..9,378,499`) advances `lastAppliedEventId` only after `await this._handleAttachEvent(...)` finishes, and the daemon's `attachServingStaleCursorFromCheckpoint` (`daemon.cjs`, bytes `21,988,517..21,989,218`) falls back to the latest checkpoint when a cursor ages out of a 100,000-event in-memory ring buffer. Cursor's `WatchSessions` stream has no cursor and re-sends full snapshots, and command RPCs (`SendMessage`, `CreateSession`, `ForkSession`) return no event ID.

   ```protobuf
   // Reconstructed from Cursor 3.32.24 shipped descriptors (cursor-agent-host/dist/main.js, byte 2,753,049)
   message AttachAgentHostSessionRequest {
     string session_id = 1;
     optional uint64 last_event_id = 2;
     optional bool background_task_completions_only = 3;
     string client_instance_id = 4;
     optional string turn_id = 5;
   }
   ```

   ```js
   // Cursor 3.32.24 (static, formatted from minified): cursor-agent-host/dist/5415.js (bytes 27,090..27,357)
   attachSession(n, s) {
     const o = d.EMf.fromBinary(n);
     return ue(
       t.attachSession(
         new d.EMf({
           sessionId: o.sessionId,
           clientInstanceId: e.clientInstanceId,
           lastEventId: o.lastEventId,
           backgroundTaskCompletionsOnly: o.backgroundTaskCompletionsOnly,
           turnId: o.turnId,
         }),
         { signal: he(s) },
       ),
       s,
     );
   }
   ```

All Cursor 3.32.24 code excerpts and reconstructed `.proto` definitions above come from static inspection of shipped desktop bundles and compact descriptors under `cursor-agent-host/` (with `daemon.cjs` at `cursor-agent-host/dist/agent-host-daemon/dist/bin/daemon.cjs`), not runtime captures. Nyte's delivery, isolation, and crash-recovery rules follow its own store contract:

| Area | Cursor 3.32.24 (static inspection) | Nyte (`orchestration.proto` + `WHY.md`) |
| --- | --- | --- |
| Admission and models | `AgentHostService.ResolveModel` (`dist/3815.js:75,431`, service block `74,531`), in-stream `resolveSubagentModels` (`dist/121.js:82,266..82,979`), and `Task` alias/fallback resolver (`dist/7764.js:1,750,331..1,757,191`); silent fallbacks on unusable `"fast"` args and invalid custom pins | Exact `AgentTarget` oneof (`ModelRef` or `EngineProfileRef`); absent override inherits parent, unavailable explicit target fails admission, saved `resolved_target` reused on recovery |
| Identity and isolation | `DurableSubagentInvocationCoordinator.claim` (`dist/main.js:1,703,679..1,704,350`) keyed by `(parentSessionId, rootSessionId, parentToolCallId)` with no input-mismatch rejection; prompt-driven worktrees fenced by `shouldBlockWorktreePath` (`daemon.cjs:2,994,735`) | `DelegationOrigin` plus per-child `request_id` (same input returns saved receipt, mismatched input fails); broker-managed `isolate_workspace` (CoW clone or worktree) with path confinement |
| Outcome, delivery, and stop | `recordSubagentRunCompletionsOnStructure` and `carryTerminalSubagentRunsForward` (`dist/7764.js:1,151,070..1,151,879`) via `saveTurnCheckpoint` (`dist/main.js:1,685,485`); async `BackgroundRunEndRecorder` drops after 3 failed writes; no `outcome_unknown`; `interruptSessionTree` (`dist/main.js:1,626,643..1,627,310`) + `holdWakeupsOnUserStop` | Atomic commit saves `ChildOutcome` (including `outcome_unknown`) and reserves delivery; Stop fences writes immediately, waits for supervisor process exit, supports `include_descendants`, and holds late inbox reports without waking a stopped parent |
| Resumable history | `attachSession` proxy (`dist/5415.js:27,090..27,357`) forwards `optional uint64 last_event_id` over binary ConnectRPC; `AgentHostChildSessionMirror` advances after apply; `attachServingStaleCursorFromCheckpoint` over a 100k in-memory ring buffer; cursorless `WatchSessions`; no seq on command replies | `WatchChildrenRequest.after_sequence` and `ChildUpdate` (`ChildrenSnapshot` or `ChildChange`) in ProtoJSON decimal strings over committed store history shared with `ChildCommit.committed_sequence` |

## Real scenarios this design has to handle

Every piece of the design exists to handle day-to-day moments like these:

1. You send a message from your phone while the desktop app is already open, and both stay in sync.
2. An agent runs `git push` while you're watching from your phone, and the server crashes right after the push finishes, before recording the result.
3. You and an agent edit the same open file at the same time while a second window also has it open.
4. Your laptop goes to sleep and your phone reconnects an hour later. Active task timers pause while the laptop sleeps instead of all expiring the second you open the lid.
5. You hit Stop while a stubborn script ignores cancel signals.
6. Autocomplete stays fast while three agents run in the background.
7. An external agent edits files directly and the server crashes mid-turn.
8. The server upgrades or restarts while your terminals and unsaved files are open.
9. An agent in Studio asks the desktop app to render a preview, and the desktop app disconnects halfway through.
10. You open an extension view on both desktop and phone at the same time; desktop renders the full frame while the phone draws the structured fallback.
11. You delegate three tasks from the terminal, reconnect from your phone, and stop one child while the others keep working.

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

    Broker["broker (Go: execution isolation, undo, Stop, opt-in policies)"]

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
| connections + api | Go | Identity (Unix peer credentials, Tailscale, OAuth), origin checks, `/api/control` and `/api/data`, self-describing schema and `/llms.txt`, broadcasting updates | Everything below |
| mcp | Go | Nyte as an MCP server, OAuth, access grants | broker, chats |
| engines | TS (`packages/agent`) | Built-in agent loop, external-engine adapters, `@nyte-ai/ai` model providers | broker, chats, extensions (over API) |
| broker | Go | Execution isolation, incremental undo points, action records, Stop, opt-in policies, client capabilities | chats, workspace, extensions, supervisor |
| chats | Go | Chat access, chats, runs, built-in features, triggers, views | store |
| extensions | TS (`packages/agent`) | User extensions and incoming MCP servers, isolated | broker (over API) |
| workspace | Go | Shared documents, files, search, git, CoW clones and worktrees, language servers, terminals | supervisor |
| store | Go | Saved log flushed to disk, compare-and-swap ref fences, small records, `Store` interface (SQLite default, Postgres optional), lock-free content-addressed blob and snapshot directory | Nothing |
| supervisor | Go | Child processes (`posix_spawn` on macOS, cgroups on Linux), full process-tree Stop, sleep/wake clock checks, restarts (`packages/agent`, PTYs, LSPs) | Nothing |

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
- Separate consent dialogs for tool approval, workspace trust, MCP sign-ins, new machines, and certificates, each with its own storage. They become one kind of chat question with one grant list.
- The rule that external engines run in no-prompt mode only when every plugin agrees.

Four Go packages already in `server/` stay and grow into the new server: `files` (native concurrent file scanning and byte reads), `vt` (`libghostty` terminal emulation and snapshots), `data` (resumable binary streams with `FrameAck` flow control), and `tailscale` (the embedded Tailscale controller and identity gate).

```text
server/
  cmd/nyte/            entry point; grows `nyte server schema` and `nyte api`
  proto/
    agent/v1/          target protobuf contract (orchestration.proto)
    *.go               current wire types and reflection schema; moves into server/api
  internal/
    files/             kept: concurrent file scanning and byte reads
    vt/                kept: libghostty terminal emulation and snapshots
    data/              kept: /api/data binary streams, FrameAck pacing, offset resume
    tailscale/         kept: embedded tsnet controller and fail-closed remote gate
    control/           current /api/control WebSocket prototype; replaced by connections + api
    store/             current SQLite store; rebuilt with full durability, CAS fences, and blobs
    registry/          current method table; replaced by server/api manifest
    runtime/           retiring: old front-door proxy to the TS kernel
    session/           retiring: old terminal-multiplexer window layout model
  blocks/              retiring: old agent, plugin, and terminal multiplexer blocks
```

## Our promises, and where they stand today

These seven promises are the engineering bar we hold the server to. Here is how each one works, and an honest check of where we are today.

| Promise | How it works | Where it stands today |
| --- | --- | --- |
| 1. An accepted message is never lost | One writer flushes every commit straight to disk before replying, fences runs and pointers with compare-and-swap rows (no OS file lock needed), and checkpoints the log on shutdown. | Survives an app crash today. If your laptop suddenly loses power right after you hit Send, the last few messages can still disappear because the database still buffers recent writes in the OS instead of flushing every commit to disk. The new Go store fixes this. |
| 2. An interrupted action reruns only if safe | Every tool declares whether rerunning is safe, and the broker logs intent before running and outcome after. | Works for tools Nyte runs itself. External agents run their own tools. We don't yet tell apart "interrupted before finishing" from "finished right before the crash." |
| 3. Stop has one path and the work has exited | One Stop path blocks further writes, kills the whole process tree via the supervisor (`posix_spawn` + descendant tracking on macOS, cgroups on Linux), and releases the execution sandbox only after exit. | Not kept yet. There are still multiple stop paths, terminals still fork inside a cgo binary, and closing a command only cancels the parent process instead of waiting for every child process to exit. |
| 4. Work that can't continue says why | Typed error outcomes everywhere, with no silently swallowed errors. | Partly kept. Core still swallows errors in about 52 places. |
| 5. Clients show committed state and mark the rest | Every action returns its saved position, and reconnecting clients resume from where they left off. | Kept in the shared client library. Nothing automatically verifies what each individual client draws yet. |
| 6. You and the agent share one workspace | Shared documents in the workspace and one instance of every service. | Halfway there. Files, git, and language servers are shared, but unsaved text in your editor isn't yet. |
| 7. Your work stays on your machine; you decide who connects | Fail-closed identity checks on every transport (Unix peer credentials locally, Tailscale remotely), explicit WebSocket `Origin` checks, and extensions isolated behind the broker. | Tailscale remote checks work today (`server/internal/tailscale/gate.go:96-106`), and `coder/websocket.Accept` (`server/internal/control/server.go:114`, `server/internal/data/server.go:33`) already rejects cross-host `Origin` headers with HTTP 403 by default. Four gaps remain: extensions still run inside the server process, missing caller identity falls back to `LocalPrincipal()` (`server/proto/tailscale.go:35-40`), Unix sockets do not yet verify OS peer credentials, and we still need an explicit, tested `Origin` policy covering scheme checks and rejecting browser `Origin` headers on Unix sockets. The new connections layer closes all four. |

Underlying promises 1 and 2 is another rule: two servers can never write to the same run at once. Today we verify that with a model checker and tests against the real SQLite store.

## How we are rebuilding it

On `big-refactor-2`, we do not mind taking a ground-up architectural break. We are replacing the server shape cleanly instead of dragging backward-compatibility layers for the old `host`, `core`, `schema`, and `plugin` split along with us. The clients stay, the model adapters in `@nyte-ai/ai` stay, existing chats stay readable, and no user-facing feature gets dropped.

We build the new Go server next to the old server rather than patching the old shape in place. Swapping parts into the old server forces every new piece into the old tangle. We tried that in October, and the tangle grew right back. Building beside it lets us ship in four clean steps:

1. **Schema and generator spine.** Build the Go API registry (`server/api`) with `encoding/json/v2` and `google/jsonschema-go`. Register the agent orchestration descriptors and emit one offline JSON Schema manifest (`nyte server schema`). Generate `packages/sdk`, serve live `GET /api/help` and `GET /llms.txt`, and ship `nyte api list | describe | call`.
2. **Core server slice.** Build `store` (SQLite flushing every write to disk, compare-and-swap ref fences, lock-free incremental content-addressed blobs on disk), `connections` (fail-closed Unix peer credentials, WebSocket `Origin` checks, lean Tailscale build with `ts_omit_peerapiserver`, `/api/control` and `/api/data`), `chats`, `broker`, and `supervisor` (`posix_spawn` and process-tree or cgroup Stop, plus sleep/wake clock-jump checks), gated by crash-and-kill tests.
3. **Workspace and slim `packages/agent`.** Move shared live documents, files, git, copy-on-write clones and worktrees, LSP routing, and terminals into Go; wire `@nyte-ai/ai`, the managed loop, and isolated extensions into the broker over the generated API.
4. **Cutover and purge.** Switch clients onto the generated SDK, verify parity, and delete `packages/host`, `packages/core`, `packages/schema`, and `packages/plugin`, plus Go's old `blocks`, `session`, and `runtime` proxy packages.

Three habits keep the new server from bloating back up:

1. The saved core holds only what the promises need, nothing extra.
2. Splitting "plugin" into Go built-ins, TS engines, and sandboxed extensions means a built-in feature never needs a hook jammed into the core just to exist.
3. An automated check enforces the module boundaries, the same way `pnpm layers` enforces package boundaries.

## Which language

We picked languages to fit the requirements, not the other way around.

- **Go owns the entire server.** One binary holds connections, Tailscale (`tsnet`), the self-describing API schema, store, chats, broker, workspace (shared documents, files, git, LSP routing, terminals), supervisor, and MCP. It stays light enough to run all day on a laptop, a Mac Mini, or a small remote VM without carrying a JS runtime or GC pauses in the editor path.
- **TypeScript owns `packages/agent` and the web/desktop/TUI clients.** Keeping `@nyte-ai/ai` (providers and auth), the managed agent loop, JS-only engine adapters, and user extensions in TypeScript avoids rewriting 200+ provider files while keeping extensions in the language developers already write them in. Under the target contract, the worker and clients will use SDKs generated from `nyte server schema`, and the server build will use protobuf tooling for the orchestration descriptors.
- **Rust stays out for our own code.** Adding a third language for one maintainer isn't worth it. Calling existing Rust libraries (like `tailscale-rs` once it matures) is a separate question.

Later, if we ever port the core HTTP/SSE providers to Go, `nyte server` won't even need Node installed unless you load JavaScript extensions.

## Open questions

- Whether Code will run any VS Code extensions. We follow VS Code's structure, without promising extension compatibility.
- When to support connecting through an existing Tailscale daemon on the machine alongside the embedded node.
- When to add the optional Postgres backend (`--database postgres://...`) behind the `Store` interface once the SQLite schema settles.
- Whether to port core HTTP/SSE model providers to Go later for a zero-Node default install.
