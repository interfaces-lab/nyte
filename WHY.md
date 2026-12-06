# Why Nyte is built this way

[MANIFESTO.md](MANIFESTO.md) states the vision. This explains the architecture behind it and why each boundary is drawn where it is.

## What the requirements force

Nyte has to do seven things at once:

- Keep agents working with every window closed, and survive a server crash without losing accepted messages or guessing what a half-finished command did.
- Show the same chat in the same order on desktop, terminal, web, and phone, and route an agent's question to whichever device you are holding.
- Run an agent app and a VS Code-style IDE from one process so you and the agent edit the same open files (unsaved buffers included) and share git, search, language servers, and terminals.
- Stay permission-full for the owner while recording every action, making every run stoppable, and keeping workspace changes undoable.
- Let extensions add providers, tools, commands, settings, and cross-client UI without modifying the server binary.
- Reach your machine from your other devices over Tailscale with no cloud relay and no password.
- Stay light enough to run all day and small enough for one person to maintain.

These rules force one shape. Work that outlives windows needs a long-lived daemon. One chat in one order needs that daemon to be the sole writer. Shared open buffers and language servers pull the IDE backend and the agent backend into the same process. Clients keep pixels, layout, cursors, scrollback, and device-only capabilities; one always-on server per machine owns everything shared and durable.

## Shared names

One word per concept across code, docs, and UI.

| Name | Meaning |
| --- | --- |
| server | The always-on Go daemon on your machine (`nyte server`). |
| client | Any view attached to a server: desktop, web, terminal, phone. |
| chat | A conversation and its tree of entries. |
| run | One stretch of agent work in a chat, from user message to completion. |
| subagent | A child chat started by a parent run's `delegate` tool call. |
| entry | One node in a chat tree, linked to its parent: message, tool result, or compaction. |
| workspace | A folder and what the server runs for it: files, open documents, git, language servers, terminals. |
| document | An open file being edited, shared by every client and agent. |
| engine | What runs an agent loop: Nyte's own loop, Claude Code, or an ACP agent. |
| provider | Who supplies a model or agent. A chat names its model by provider, and the provider picks the engine. |
| extension | User or third-party code that adds providers, tools, commands, settings, and UI. |
| status record | What a hosted component reports it is doing: `idle`, `working`, `done`, `blocked`, or `error`. |
| act | The owner's answer to a status record, delivered only to whoever holds it. |
| capability | Work only a client can perform: drive a browser page, render a preview, or run a device command. |

## Why Go owns the server and TypeScript owns the worker

Go runs the always-on server as one binary for macOS and Linux. It owns sockets, identity, SQLite, chats, the tool broker, files, git, open documents, language server processes, terminals, supervision, and Tailscale. Keeping JavaScript out of that hot path means typing in an editor, watching FSEvents, and streaming PTY bytes never pause for a JS runtime or carry its memory footprint all day.

TypeScript runs beside it as a supervised worker (`packages/agent`) and in the clients. A provider plugin that adds a new wire format or sign-in flow has to ship code, and the extension ecosystem writes TypeScript. Putting `@nyte-ai/ai`, the agent loop, external agent harnesses (Claude Code, `agy acp`), and sandboxed extensions in the worker keeps provider logic completely out of Go. Rust stays out of our own code because a third language is not worth the maintenance cost for one person.

Two concrete systems shaped how we build the Go server and the Go to TypeScript boundary: TypeScript 7.1 RC (`typescript@7.1.1-rc`) and Rex (`~/Developer/reference/multiplexer`).

### What we learn from TypeScript 7.1 RC (Go <-> TS)

TypeScript 7 moved the compiler core into a native Go process while keeping a large TypeScript tooling ecosystem calling into it. Its bridge in `typescript@7.1.1-rc` solved the exact problems Nyte hits across `server/` and `packages/agent` / `packages/sdk`:

1. **Generate the wire contract from Go, never maintain two copies.** TypeScript 7 generates its RPC method table, numeric enums, bitflags, and binary node codecs straight from Go sources so the two runtimes cannot drift. Nyte follows the same rule: Go handler types and `google/jsonschema-go` struct tags emit `server/schema.json` offline via `nyte server schema`, and `packages/sdk` generates its TypeScript types directly from that manifest. Hand-written SDK wrappers and duplicate wire enums are forbidden.
2. **Bind Go-side lifetimes to explicit leases, never GC finalizers or wall-clock TTLs.** TypeScript 7 avoids `FinalizationRegistry` completely. Server resources live behind immutable snapshot IDs and explicit leases released through deterministic disposal (`using` / `Symbol.asyncDispose`), and child shutdown closes `stdin` so Go exits on EOF instead of deadlocking on `SIGTERM`. Nyte applies the same discipline: a claimed run belongs to the open `runs.claim` stream on the worker's connection, with no lease timer that a sleeping laptop can expire, and `supervisor` tears down the worker and every child process group when the server stops.
3. **Keep Go <-> TS RPC symmetric and causally ordered.** TypeScript 7 speaks one symmetric 6-message framing (`request`, `response`, `error`, plus server-to-client `call`, `call_response`, `call_error`) over its channel, allowing re-entrant Go-to-TS callbacks without inventing parallel side channels. In Nyte, dispatching every frame on a connection out of order forces the worker into ad-hoc reverse-RPC streams (`engine.serve` paired with `engine.step` and `engine.reply`) and manual client-side promise chains to keep `runs.progress` ahead of `runs.append` and sign-in steps in order. Declaring ordered methods on the connection and giving the worker first-class bidirectional calls removes an entire class of ordering races and cancellation leaks.
4. **Batch chatty calls, page large reads, and keep bulk bytes off JSON.** TypeScript 7 coalesces same-turn calls into `batchRequests` with byte-budgeted `continuationToken` paging, sends large ASTs as flat little-endian binary buffers with lazy JS wrappers instead of base64 JSON, and replaces chatty per-file callbacks with declarative snapshot layers and static sentinels. For Nyte, the lesson is direct: keep terminal bytes, file transfers, and large blobs off the JSON control socket on a binary `/api/data` lane; window and page chat snapshots instead of shipping a full branch history on `chats.watch` or `runs.claim`; and avoid N+1 per-provider blob reads across the socket.
5. **Tag remote handles with server identity and measure the boundary.** TypeScript 7 embeds an immutable server entity ID inside every remote handle and verifies it on lookup so a changed file at the same path is never silently confused with an old one. It also records client round-trip and byte counts alongside server-side timing lookups without bloating normal payloads. Nyte needs the same guard on cursors and snapshots: attach a store epoch to watch cursors so a restored backup resets cleanly instead of silently dropping writes, and keep boundary latency observable.

### What we learn from Rex (`~/Developer/reference/multiplexer`)

Rex is a single-binary Go daemon (`go.superlogical.com/rex`) with native clients and a self-describing API. Nyte adopts its proven server craft and diverges where an agentic IDE needs different guarantees.

What we adopt from Rex:

- **Two WebSockets on one HTTP server.** `/api/control` carries JSON RPC (`encoding/json/v2` + `jsontext`) with declared `Ordered` and `Local` handler metadata, strict `Origin` checks, duplicate in-flight ID rejection, and keepalive pings so sleeping phones drop into reconnect grace promptly. `/api/data` carries uncompressed binary streams with compact little-endian handshakes, single-use principal-bound tickets, byte-offset `RESUME`, and flow control so a noisy build never stalls editor keystrokes.
- **Self-describing API from one Go registry.** `google/jsonschema-go` struct tags drive runtime input validation, offline `nyte server schema` codegen, `GET /api/help`, `nyte api list | describe | call`, and live `GET /llms.txt` generated straight from the registry so API docs never drift from code.
- **Fail-closed identity on every listener.** Local sockets use `0600` permissions plus kernel peer credentials (`LOCAL_PEERCRED` on macOS, `SO_PEERCRED` on Linux) and refuse any request carrying an `Origin` header. Remote access runs over the owner's tailnet (`tsnet` built with `-tags=ts_omit_peerapiserver`, or host `tailscaled` rejecting Funnel) and verifies identity through `WhoIs`. An unidentified connection always fails closed.
- **Synchronous SQLite durability with OS fencing.** `WAL` mode, `synchronous=FULL`, `BEGIN IMMEDIATE`, `wal_checkpoint(TRUNCATE)` on close, an exclusive OS `flock` recording PID and host ID, dual `user_version` and `reader_version` migrations for safe rollbacks, and `os.OpenRoot` atomic generation directories for large snapshots and blobs.
- **Safe process spawning and real tree teardown.** `posix_spawn` with macOS TCC responsibility disclaiming (`_responsibility_spawnattrs_setdisclaim`) avoids `fork()` deadlocks in a cgo binary and stops agent commands from inheriting `Nyte.app` privacy grants. Process-tree Stop uses `proc_listchildpids` and process groups on macOS and cgroups v2 on Linux, paired with `SIGPIPE` ignoring, `SIGHUP` log reopening, `SetMaxThreads`, and monotonic-vs-wall clock-jump detection so laptop sleep pauses timers instead of expiring them all at wake.

Where Nyte deliberately diverges from Rex:

- **No server-owned window or split layout.** Clients own windows, tabs, splits, focus, cursors, and IME. Keeping mux layout out of Go deletes thousands of lines of server state.
- **No embedded Lua VM.** TypeScript already runs the worker, providers, and extensions. Adding Lua inside Go would split the extension story in two.
- **No SSH tunneling, askpass, or PAM login broker.** Tailscale handles private reach between your own devices.
- **Write-ahead commits, not debounced snapshots.** A terminal mux can lose two seconds of layout state on a crash. An agent server cannot lose a user message, a tool intent, or an undo point. Chats and broker records commit synchronously before the reply goes out.
- **No hard 1 MiB ceiling on control payloads.** Diffs, snapshots, and tool results regularly exceed 1 MiB. Large payloads either fragment cleanly or travel as refs over `/api/data` instead of dropping events.
- **Offline schema emission and a swappable store.** Primary clients are TypeScript and Swift, so `nyte server schema` runs at build time with no daemon. Persistence sits behind a small `Store` interface so SQLite stays the zero-config default while Postgres can be added later.

## Pieces and boundaries

| Module | Runs in | Owns | Survives server crash |
| --- | --- | --- | --- |
| `connections`, `api` | Go | Identity, origin checks, schema manifest, RPC dispatch, streaming | Rebuilt on start |
| `chats` | Go | Chats, entry trees, runs, inboxes, status records | Yes (SQLite) |
| `broker` | Go | Server-run tools, undo snapshots, delegation, Stop | Yes (SQLite + snapshots) |
| `workspace` | Go | Shared open documents (with recovery log), files, search, git, LSPs | Documents yes; caches rebuilt |
| `terminals` | Go | PTY ownership and raw byte streams | No |
| `store` | Go | Single writer under OS lock (SQLite) and content-addressed blobs | Yes |
| `supervisor` | Go | Worker and tool child processes and their full process trees | Rebuilt on start |
| `tailscale` | Go | Optional owner-only HTTPS listener on the tailnet | Identity persisted |
| `packages/agent` | TS worker | `@nyte-ai/ai` providers, catalog, sign-in, agent loops, extensions | Reconnects on start |
| Clients | Desktop, web, TUI, iOS | Windows, layout, cursors, scrollback, drafts, device capabilities | Client-owned |

Three boundaries keep the system clean:

1. **Workspace never touches the store.** Typing in an open file never waits behind a chat commit.
2. **Engines and extensions reach the world only through the server API.** The worker holds no backdoor to SQLite or the filesystem; secrets live in engine-only store blobs unreachable from client sockets.
3. **Connections and supervision live in Go.** Clients stay attached and child processes stay accounted for across a worker crash or restart.

## Core design decisions

1. **One writer, committed on disk before reply.** Every accepted chat message, tool intent, and undo record commits through SQLite with `synchronous=FULL` before the server acknowledges it. A single writer under an OS `flock` prevents split-brain writes.
2. **Never guess after a crash.** A non-idempotent tool call left open when its run or server dies gets the outcome `unknown`. It is never silently retried and never marked failed.
3. **Shared open documents and two-layer undo.** Every window and agent editing an open file operates on one server-ordered document, with each edit tagged by author. Editor undo reverses your own edits; workspace undo restores content-addressed snapshots as a new step. Parallel runs stay lock-free on edits and get isolated working copies (copy-on-write clone or git worktree) only when disk builds would collide.
4. **Two tiers of engine.** Nyte's own loop proposes tool calls and the Go broker executes them. External harnesses (Claude Code, ACP agents) run their own tools and report structured results and file writes back to the server.
5. **Permission-full by default, with uniform status records and acts.** The server holds no hardcoded approval policy. Anything the server hosts (runs, tool calls, terminals, LSPs, extensions) reports a status record (`idle`, `working`, `done`, `blocked`, `error`) under a prefix owned by its open call, and the owner responds with an `act` routed only to that holder. Questions, approvals, and guardrails are all the same mechanism: a `blocked` record waiting for an act.
6. **Providers are data, and all provider code lives in the worker.** Built-in and third-party providers are rows describing wire format, base URL, sign-in flow, and models. Nyte's catalog Worker combines models.dev and the ACP registry into one cached file so the binary carries no stale model tables. Sign-in flows stream steps over the server with re-attachable IDs so mobile clients can switch to Safari and resume without losing state. Credentials and cached catalogs sit in versioned engine-only blobs updated with compare-and-swap.
7. **Stop has one path.** Stopping a run halts its writes immediately, stops delegated child runs first, kills every descendant process group or cgroup, saves any streamed draft text, marks unrecorded tool calls `unknown`, and reports `stopped` only after every child process has exited.
8. **One hop for terminals.** The server owns each PTY and ships raw bytes. Each client runs its own emulator and scrollback, giving native scrolling and direct keybindings; one client holds the active size lease while others letterbox.
9. **Delegation is a server tool.** `delegate` starts a child chat linked to its parent run and tool call. It can block for the child's report or return immediately and deliver the report to the parent's inbox later. Stopping the parent stops its children first, and a stopped child cannot wake its parent.

## Promises

Every test and code change defends seven guarantees:

1. An accepted message is never lost.
2. An interrupted action reruns only if rerunning is known to be safe.
3. Stop has one path, and the work has exited before it returns.
4. Work that cannot continue says why.
5. Clients render committed state and mark uncommitted state clearly.
6. You and the agent share one workspace, including unsaved open files.
7. Your work stays on your machine, and you decide who connects. An unidentified connection fails closed.
