# Why Nyte is built this way

[MANIFESTO.md](MANIFESTO.md) states the vision. This explains the architecture behind it and why each boundary is drawn where it is.

## What the requirements force

Nyte has to do seven things at once:

- Keep agents working with every window closed, and survive a server crash without losing accepted messages or guessing what a half-finished command did.
- Show the same chat in the same order on desktop, terminal, web, and phone, and route an agent's question to whichever device you are holding.
- Run an agent app and a VS Code-style IDE from one process so you and the agent work in the same folders and share git, search, language servers, and terminals.
- Stay permission-full for the owner while recording every action, and making every run stoppable.
- Let extensions add providers, tools, commands, settings, and cross-client UI without modifying the server binary.
- Reach your machine from your other devices over Tailscale with no cloud relay and no password.
- Stay light enough to run all day and small enough for one person to maintain.

These rules force one shape. Work that outlives windows needs a long-lived daemon. One chat in one order needs that daemon to be the sole writer. Shared open buffers and language servers pull the IDE backend and the agent backend into the same process. Clients keep pixels, layout, cursors, and device-only capabilities; one always-on server per machine owns everything shared and durable. The server also computes views every client would otherwise build for itself: diff hunks in the `@pierre/diffs` shape, a terminal's parsed screen, and canvases compiled by esbuild, which runs inside the server as a Go library.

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
| engine | What does the turns of one kind of provider: Nyte's own loop over a model API, a harness agent through its SDK, or a CLI agent over ACP. |
| provider | A source of models. A chat names its model by provider. A provider has one kind, `api`, `harness` or `acp`, and the kind picks the engine. |
| extension | User or third-party code that adds providers, tools, commands, settings, and UI. |
| status record | What a hosted component reports it is doing: `idle`, `working`, `done`, `blocked`, or `error`. |
| act | The owner's answer to a status record, delivered only to whoever holds it. |
| capability | Work only a client can perform: drive a browser page, render a preview, or run a device command. |

## Why Go owns the server and TypeScript owns the worker

Go runs the always-on server as one binary, on macOS first. Linux comes later: the workspace watches files with FSEvents, and has no Linux watcher yet. It owns sockets, identity, SQLite, chats, the tool broker, files, git, open documents, language server processes, terminals, supervision, and Tailscale. Keeping JavaScript out of that hot path means typing in an editor, watching FSEvents, and streaming PTY bytes never pause for a JS runtime or carry its memory footprint all day.

TypeScript runs beside it as a supervised worker (`packages/agent`) and in the clients. A provider plugin that adds a new wire format or sign-in flow has to ship code, and the extension ecosystem writes TypeScript. Putting the model clients, the agent loop, external agents (Claude Code, Codex and Pi as harnesses, Antigravity and OpenCode over ACP), MCP clients built on the official `@modelcontextprotocol/sdk`, and sandboxed extensions in the worker keeps provider logic completely out of Go. Rust stays out of our own code because a third language is not worth the maintenance cost for one person.

Two concrete systems shaped how we build the Go server and the Go to TypeScript boundary: TypeScript 7.1 RC (`typescript@7.1.1-rc`) and Rex (`~/Developer/reference/multiplexer`).

### What we learn from TypeScript 7.1 RC (Go <-> TS)

TypeScript 7 moved the compiler core into a native Go process while keeping a large TypeScript tooling ecosystem calling into it. Its bridge in `typescript@7.1.1-rc` solved the exact problems Nyte hits across `server/` and `packages/agent` / `packages/sdk`:

1. **Generate the wire contract from Go, never maintain two copies.** TypeScript 7 generates its RPC method table, numeric enums, bitflags, and binary node codecs straight from Go sources so the two runtimes cannot drift. Nyte follows the same rule: Go handler types and `google/jsonschema-go` struct tags emit `server/schema.json` offline via `nyte server schema`, and `packages/sdk` generates its TypeScript types directly from that manifest. Hand-written SDK wrappers and duplicate wire enums are forbidden. One copy remains: the control socket's binary frame tags are written out by hand in the SDK, and emitting them into the manifest is planned.
2. **Bind Go-side lifetimes to explicit leases, never GC finalizers or wall-clock TTLs.** TypeScript 7 avoids `FinalizationRegistry` completely. Server resources live behind immutable snapshot IDs and explicit leases released through deterministic disposal (`using` / `Symbol.asyncDispose`), and child shutdown closes `stdin` so Go exits on EOF instead of deadlocking on `SIGTERM`. Nyte applies the same discipline: a claimed run belongs to the open `runs.claim` stream on the worker's connection, with no lease timer that a sleeping laptop can expire, and `supervisor` tears down the worker and every child process group when the server stops.
3. **Keep Go <-> TS RPC symmetric and causally ordered.** TypeScript 7 speaks one symmetric 6-message framing (`request`, `response`, `error`, plus server-to-client `call`, `call_response`, `call_error`) over its channel, allowing re-entrant Go-to-TS callbacks without inventing parallel side channels. Nyte does the same: a connection names the services it serves when it connects (`/api/control?serve=models`), and the server calls their callbacks on it with request frames of its own, which the connection answers with event and response frames and the server can cancel. Callbacks are declared in Go beside the methods, so `schema.json` lists them and the SDK types them. The engine's sign-in steps are one call's events, in order, and canceling a sign-in cancels that call in the worker. Rex does this with an event and a `client.reply` method, with no cancel and a 30 s cap, which suits a short UI action but not a tool or a sign-in that runs for minutes.
4. **Batch chatty calls, page large reads, and keep bulk bytes off JSON.** TypeScript 7 coalesces same-turn calls into `batchRequests` with byte-budgeted `continuationToken` paging, sends large ASTs as flat little-endian binary buffers with lazy JS wrappers instead of base64 JSON, and replaces chatty per-file callbacks with declarative snapshot layers and static sentinels. Nyte keeps bulk bytes off the JSON control socket where it can: files travel as plain HTTP on `/api/files` and `/api/attachments`, and forwarded ports on a binary `/api/data` lane with flow control. Terminal output still goes as JSON text events and `runs.attachment` answers in base64; moving both onto `/api/data` is planned. Chat views are windowed and paged (`chats.watch`, `turns.watch`, `work.watch`, `turns.list`) instead of shipping a full branch history. `runs.claim` sends the run's path from the chat's latest compaction on, the part a model reads. Credentials and the catalog are one blob each, so the worker makes no per-provider reads across the socket.
5. **Tag remote handles with server identity and measure the boundary.** TypeScript 7 embeds an immutable server entity ID inside every remote handle and verifies it on lookup so a changed file at the same path is never silently confused with an old one. It also records client round-trip and byte counts alongside server-side timing lookups without bloating normal payloads. Nyte's chat, work, file, git, document and terminal list watches send a complete view with each event. On reconnect a client replaces its old view with the first snapshot. The cursors on file, git and terminal list events tell a client when a write has appeared. There is no resume cursor. Files show the root and expanded directories, git shows up to 500 dirty files within 64 KiB, and open documents carry the full text, including unsaved edits. The boundary is measured only on the server, which logs each call's duration at the debug level; byte counts and client round-trip times are planned.

### What we learn from Rex (`~/Developer/reference/multiplexer`)

Rex is a single-binary Go daemon (`go.superlogical.com/rex`) with native clients and a self-describing API. Nyte adopts its proven server craft and diverges where an agentic IDE needs different guarantees.

What we adopt from Rex:

- **Two WebSockets on one HTTP server.** `/api/control` carries JSON RPC (`encoding/json/v2` + `jsontext`) with declared `Ordered` and `Local` handler metadata, `Origin` checks (local sockets refuse any `Origin`; the tailnet listener accepts only same-origin WebSockets for its own host), duplicate in-flight ID rejection, and keepalive pings so sleeping phones drop into reconnect grace promptly. `/api/data` carries uncompressed binary streams with compact little-endian handshakes, single-use tickets bound to the connection that asked for them, and flow control. Today it carries forwarded ports; terminal output moves onto it later, so a noisy build never stalls editor keystrokes, and byte-offset `RESUME` is planned with it. The same HTTP server serves the web UI, embedded in the binary, on `GET /` behind the identity check the API uses, so a browser on the tailnet loads the bundle of the server it talks to.
- **Self-describing API from one Go registry.** `google/jsonschema-go` struct tags drive runtime input validation, offline `nyte server schema` codegen, `GET /api/help`, and `nyte api list | describe | call`, generated straight from the registry so API docs never drift from code. A live `GET /llms.txt` is planned.
- **Fail-closed identity on every listener.** Local sockets use `0600` permissions plus kernel peer credentials (`LOCAL_PEERCRED` on macOS, `SO_PEERCRED` on Linux) and refuse any request carrying an `Origin` header. Remote access runs over the owner's tailnet through an embedded `tsnet` node built with `-tags=ts_omit_peerapiserver` that never opens Funnel, and verifies identity through `WhoIs`. A browser can't open a Unix socket, so the Electron shell (`apps/desktop`) runs a loopback proxy on `127.0.0.1`. Electron adds a per-launch credential only to the proxy's exact HTTP and WebSocket origins, including the port. The proxy checks the credential and `Host`, rejects foreign origins, and requires the app's origin on WebSocket upgrades. It strips the credential, `Origin` and cookies before forwarding to the socket. The server serves workspace files and attachments as sandboxed downloads. An unidentified connection always fails closed.
- **Synchronous SQLite durability with OS fencing.** `WAL` mode, `synchronous=FULL`, `BEGIN IMMEDIATE`, `wal_checkpoint(TRUNCATE)` on close and in the hourly maintenance pass, an exclusive OS `flock` whose file records the holder's PID and host, and `user_version` migrations under an `application_id` that refuse a database newer than the binary. A separate `reader_version` so an older binary can still read a newer database is planned. `os.OpenRoot` confines file access to the folder a call names.
- **Real tree teardown.** Process-tree Stop signals each child's process group, then sweeps the owner's processes for the session and the `NYTE_TREE` tag every descendant inherits, so a process that left its group still ends. The server ignores `SIGPIPE`; one started in the background moves its log aside past 16 MiB while it runs and reopens it on `SIGHUP`, while one run in a terminal stops on `SIGHUP`. Planned, not built: `posix_spawn` with macOS TCC responsibility disclaiming (`_responsibility_spawnattrs_setdisclaim`), so agent commands don't inherit `Nyte.app` privacy grants; cgroups v2 on Linux; and `SetMaxThreads`. Go's timers run on the monotonic clock, which stops while the Mac sleeps. Keepalive also compares it with the wall clock: a ping left unanswered, or a write left stalled, across a sleep gets another window, so a connection isn't dropped as the lid opens while the network comes back. Runs paused for sleep stay paused after a wake until macOS reports a usable network path, 45 seconds at most. The check asks the system's path monitor, which sends no packets and needs no list of providers, which only the worker knows; the worker's retries cover a provider that is still unreachable once the path is up.

Where Nyte deliberately diverges from Rex:

- **No server-owned window or split layout.** Clients own windows, tabs, splits, focus, cursors, and IME. Keeping mux layout out of Go deletes thousands of lines of server state.
- **No embedded Lua VM.** TypeScript already runs the worker, providers, and extensions. Adding Lua inside Go would split the extension story in two.
- **No SSH tunneling, askpass, or PAM login broker.** Tailscale handles private reach between your own devices.
- **Write-ahead commits, not debounced snapshots.** A terminal mux can lose two seconds of layout state on a crash. An agent server cannot lose a user message or a tool intent. Chats and broker records commit synchronously before the reply goes out.
- **No hard 1 MiB ceiling on control payloads.** Diffs, snapshots, and tool results regularly exceed 1 MiB. The server's messages have no ceiling and go out in 32 KiB fragments; a client's are capped at 16 MiB. Sending large payloads as refs over `/api/data` is planned.
- **Offline schema emission.** Primary clients are TypeScript and Swift, so `nyte server schema` runs at build time with no daemon. Persistence is SQLite through the `store` package's own functions; putting it behind an interface so Postgres could be added is planned, not built.

## Pieces and boundaries

| Module | Runs in | Owns | Survives server crash |
| --- | --- | --- | --- |
| `connections`, `api`, `webui` | Go | Identity, origin checks, schema manifest, RPC dispatch, streaming, the embedded web UI | Rebuilt on start |
| `chats` | Go | Chats, entry trees, runs, inboxes, status records | Yes (SQLite) |
| `broker` | Go | Server-run tools, delegation, Stop | Yes (SQLite) |
| `workspace` | Go | Shared open documents, files, search, git and its diff hunks, LSPs | No: unsaved text is held in memory, and a recovery log is planned; caches rebuilt |
| `terminals` | Go | PTY ownership, raw output, and each terminal's parsed screen | No |
| `store` | Go | Single writer under OS lock (SQLite) and named engine blobs updated with compare-and-swap | Yes |
| `supervisor` | Go | Worker and tool child processes and their full process trees | Rebuilt on start |
| `tailscale` | Go | Optional owner-only HTTPS listener on the tailnet | Identity persisted |
| `packages/agent` | TS worker | The three provider engines, the catalog, sign-in, agent loops, extensions | Reconnects on start |
| Clients | The server's web UI in the Electron shell or a browser; TUI; iOS | Windows, layout, cursors, drafts, device capabilities | Client-owned |

Three boundaries keep the system clean:

1. **Workspace never touches the store.** Typing in an open file never waits behind a chat commit.
2. **Engines and extensions reach the world only through the server API.** The worker holds no backdoor to SQLite or the filesystem; secrets live in engine-only store blobs unreachable from client sockets.
3. **Connections and supervision live in Go.** Clients stay attached and child processes stay accounted for across a worker crash or restart.

## Core design decisions

1. **One writer, committed on disk before reply.** Every accepted chat message and tool intent commits through SQLite with `synchronous=FULL` before the server acknowledges it. Writes that arrive while one is committing join its transaction, each in its own savepoint, and every one returns only after their shared `COMMIT`. A single writer under an OS `flock` prevents split-brain writes.
2. **Never guess after a crash.** A non-idempotent tool call left open when its run or server dies gets the outcome `unknown`. It is never silently retried and never marked failed.
3. **Branch, don't revert.** A chat goes back by editing a message or moving to an earlier entry, which starts another branch; the files a run changed are not put back. Each run keeps a snapshot of its folder from before and after it, so its changes can be reviewed. Snapshots are kept for `storage.snapshot_days`, 30 by default, after a run ends. An hourly maintenance pass removes the snapshot objects that no live run, no run that ended within that window, and no edit saved within it names; uploads older than a week that no message or cut tool output carries; and the indexes of repositories no longer followed. An older run keeps its change card's files and line counts, but its trees are gone, so it can no longer be diffed. Maintenance leaves chats and isolated worktrees alone. It scans committed references before pruning uploads, with no writes allowed during that step. A tool result over 64 KB keeps its first 64 KB in the chat and the rest in a file beside the uploads, which lives as long as the chat. The database uses incremental vacuum: each pass returns up to 1,024 free pages and truncates the write-ahead log. A database made before that setting is rebuilt once with a full `VACUUM` when the server starts. The rebuild goes through a temporary file, and if it fails, on a full disk for example, the database stays as it was, maintenance reports it every hour, and the next start tries again. Windows editing an open file share one server-ordered document. Parallel runs that would collide on disk get isolated working copies (git worktrees).
4. **Three engines, two tiers.** A provider belongs to one engine, named by its kind. The `api` engine is Nyte's own loop: it proposes tool calls and the Go broker executes them. The `harness` engine (Claude Code, Codex, Pi) and the `acp` engine (Antigravity, OpenCode) drive an agent that runs its own loop and its own tools in full-access mode, and report its tool calls and results back to the server. A chat that may use only some tools is refused by both, because Nyte can't hold an agent's tools back.
5. **Permission-full by default, with uniform status records and acts.** The server holds no hardcoded approval policy. Anything the server hosts reports a status record (`idle`, `working`, `done`, `blocked`, `error`) under an ID its open call holds. Today the broker's jobs report one, as does whatever the engine reports through `activity.notify`; terminals and language servers are planned. The owner answers a record with an `act` routed only to the call that holds it. Questions, approvals, secrets, and guardrails are all the same mechanism: a `blocked` record waiting for an act. A `secret` record takes the typed value as text or lets the owner decline it. The owner can set a lifetime of 1 to 30 days. The server removes expired files while running and checks again on startup and wake.
6. **API providers are data, and all provider code lives in the worker.** An API provider is a row describing wire format, base URL, sign-in and models. Nyte's catalog Worker publishes them as one cached file so the binary carries no stale model tables, and the owner's `models.json` adds custom providers or replaces a catalog one by its ID. A harness or ACP provider is an agent found on this machine, listed with the models the agent itself reports. A model is listed only when a turn with it can be done. Sign-in flows stream steps over the server with re-attachable IDs so mobile clients can switch to Safari and resume without losing state. Credentials and cached catalogs sit in versioned engine-only blobs updated with compare-and-swap.
7. **Stop has one path.** Stopping a run halts its writes immediately, then interrupts it and every run it delegated to at once: their claims end, the server's own tools have their process groups killed, and each harness the worker holds with `runs.hold` gets one interrupt. A harness confirms by releasing its hold, and the server then ends whatever still carries its `NYTE_TREE` tag. The run saves any streamed draft text, marks unrecorded tool calls `unknown`, and reports `stopped` once every hold is released and every process it waited on has exited; its after snapshot is taken after that. A run that hasn't confirmed within 10 seconds reports `unresponsive`, and nothing is killed until the owner forces the stop, which kills every process under the run's `NYTE_TREE` tags and says it was forced. The server records each tree it starts, and each tree a hold names, before it starts, so a server restarted after a crash ends what its predecessor left running. Stop reaches only this machine: a model's response in flight, a remote MCP server or any cloud agent finishes or fails on its own side, and Stop neither waits for it nor can promise what it does. For a local stdio MCP server on macOS or Linux, canceling a tool stops its process group. Other calls interrupted on that server receive `unknown`. The worker reconnects the registration without retrying interrupted calls.
8. **One hop for terminals.** The server owns each PTY and feeds its output into a libghostty emulator. It commits a changed resume command before publishing it to watchers. `terminals.attach` still ships the output unprocessed, as JSON text events until terminals move onto `/api/data`. An attach that starts fresh opens with a libghostty snapshot of the screen and scrollback, for a client that runs its own emulator. `terminals.screen` sends the parsed screen, cursor, colors, input modes, and a window of scrollback, so a client can paint a terminal with no emulator at all. Rows group adjacent text by style and link, with column counts for positioning. There is no size lease. `terminals.resize` sets one size for every client.
9. **Delegation is a server tool.** `delegate` starts a child chat linked to its parent run and tool call. It can block for the child's report or return immediately and deliver the report to the parent's inbox later. Stopping the parent stops its children with it, and a stopped child cannot wake its parent: one the owner stopped directly sends its parent no report.

## Promises

Every test and code change defends seven guarantees:

1. An accepted message is never lost.
2. An interrupted action reruns only if rerunning is known to be safe.
3. Stop has one path. The local work has exited before it reports `stopped`; work that doesn't confirm reports `unresponsive` until a forced stop kills it. Work on other machines is outside Stop's reach.
4. Work that cannot continue says why.
5. Clients render committed state and mark uncommitted state clearly.
6. You and the agent share one workspace.
7. Your work stays on your machine, and you decide who connects. An unidentified connection fails closed.
