# @nyte-ai/agent

The worker `nyte server` starts beside itself. It connects to the server's engine socket, claims queued runs and answers each with an engine. WHY.md says why it is TypeScript and what it will hold.

## What is here

| Path | What it does |
| --- | --- |
| `src/manager.ts` | Holds the connection and the claims: `engine.hello`, one `runs.claim` waiting while earlier runs are worked, redial with backoff. Hands each run to the engine that answers its model's provider, as a `Turn`. |
| `src/turn.ts` | The `Turn` an engine writes a run through. Engines never see the server's method names. |
| `src/providers/` | The provider layer. `provider.ts` is the contract an engine implements; `registry.ts` makes one list of every engine's providers, keeps a provider ID in one kind, and sends each run, sign-in and account change to the provider's engine. |
| `src/api/` | Engine 1, kind `api`: Nyte runs the loop and calls the model API itself. |
| `src/harness/` | Engine 2, kind `harness`: Claude Code, Codex and Pi run their own loop, and Nyte drives them through their SDK or protocol. |
| `src/acp/` | Engine 3, kind `acp`: Antigravity and OpenCode over the Agent Client Protocol. |
| `src/agents/` | What the harness and ACP engines share: a child process that speaks JSON lines, JSON-RPC over it, finding an agent on this machine, writing an agent's events into a run, session checkpoints, the hold a run is stopped through, and Nyte's tools as an MCP server. |
| `src/scripted.ts` | An engine with no model, which acts out the lines of a message. It is for tests, is no kind, and is offered only when the worker runs with `NYTE_TEST=1`. |
| `src/main.ts` | What the server runs: `node main.ts <engine socket>`. |

## The three engines

A provider is a source of models, and it belongs to one engine. Its `kind` says which, and no provider ID is in two kinds. A company can have a provider in several kinds under different IDs: `anthropic` is the API, `claude-code` is the harness.

An engine lists a model only when it can do a turn with it now. A provider that can't sign a request, and an agent that isn't installed or signed in, lists none.

### API engine

Nyte controls the prompt, the tools and the loop. Every tool runs on the server.

- **Providers** come from Nyte's catalog, one file downloaded with its ETag and kept in the server's store. The engine speaks three wire formats: `anthropic-messages`, `openai-responses` and `openai-completions`. OpenCode's API is the provider `opencode`.
- **Sign-in** is an API key the owner pastes, a key in the environment the server started in (such as `ANTHROPIC_API_KEY`), or the provider's own sign-in for Claude and ChatGPT. Accounts rest in a blob of the server's store that only the engine reads.
- **`models.json`** in the Nyte home (`$NYTE_HOME/models.json`, `~/.nyte/models.json` by default) holds the owner's custom providers, in the format of Pi's `models.json`. It is read when the worker starts and again whenever it changes.
  - A provider with a catalog provider's ID replaces it. Each value it sets, such as `baseUrl`, `apiKey`, `headers` and `compat`, applies to the provider and all of its models.
  - One that changes the wire format (`api`) must list its own `models`: the catalog's speak the old format. Without them it is refused.
  - Of two models with one ID, the file's is used. No ID is listed twice.
  - One that takes the ID of a harness or an ACP agent is refused before its models are read.
  - The file can hold keys. It stays in the engine: a refusal is published as a problem that says what to change, and never quotes the file.

### Harness engine

| Agent | Provider ID | Interface | Full access |
| --- | --- | --- | --- |
| Claude Code | `claude-code` | Claude Agent SDK | `permissionMode: "bypassPermissions"` with `allowDangerouslySkipPermissions: true` |
| Codex | `codex-cli` | `codex app-server` | `sandboxPolicy: { type: "dangerFullAccess" }` and a granular approval policy that keeps only MCP elicitations |
| Pi | `pi-cli` | Pi RPC mode | None: Pi has no approval step for tools. `--approve` is about trusting a project's own Pi files, and Nyte leaves that to Pi's trust list |

The agent keeps its prompt, its tools, its settings and its sign-in. When the worker starts, the engine finds the agents that are installed and signed in, and each becomes a provider with the agent's own models.

### ACP engine

| Agent | Provider ID | Launch |
| --- | --- | --- |
| Antigravity | `antigravity` | `agy acp` |
| OpenCode | `opencode-acp` | `opencode acp` |

One shared client runs both. What differs between them is one small object each in `src/acp/agents.ts`. Models and thinking levels are read from the agent's session. An agent that needs a sign-in is listed signed out, and its sign-in offers the agent's own methods for the owner to choose from.

### What the harness and ACP engines share

- **Full access.** They never stop to ask the owner for approval. Every permission request is answered allow.
- **The agent's own tools.** A chat that may use only some tools is refused, because Nyte can't hold an agent's tools back. Nyte adds its own tools through an MCP server on the loopback, and removes none.
- **Sessions.** One session for each provider and chat, kept under both in the server's store. A chat that changes its agent starts a session with the new one and is given the earlier conversation as text.
- **Stop.** A turn runs under `runs.hold`. On Stop the engine interrupts the agent once and releases the hold when the agent's turn has ended.

## How the server runs it

`nyte server run` starts the worker on the Node named by `--node`, or on `node` from its `PATH`, and restarts it when it exits. The desktop app passes its own Electron executable, and the server sets `ELECTRON_RUN_AS_NODE=1` so it runs as Node. It looks for `nyte-agent.cjs` beside its own executable, which is how a release ships it (`pnpm --dir packages/agent build` makes the file in `dist/`), then for `packages/agent/src/main.ts` in the checkout it was built in. Node 24.23 (Electron 45's) or later is required; the bundle targets `node24`.

The worker says its version in `engine.hello`, and the server refuses one that isn't its own. Both take the version from `NYTE_RELEASE_VERSION` when they are built, and are `dev` without it.

To run a worker of your own, start the server with `--engine=false` and run `node packages/agent/src/main.ts $NYTE_HOME/server/engine.sock`.

## Which engine answers

A run is answered with the chat's `model`, or the server's default, which `models.set_default` sets; with neither it fails saying so. The model's provider picks the engine. In test mode `scripted/scripted` is the scripted engine, so `NYTE_TEST=1` and `nyte api call models.set_default '{"model":{"provider":"scripted","id":"scripted"}}'` give a server that answers without a model.

## Tests

`pnpm --dir packages/agent test` builds the Go server and runs the engines against it, so it needs Go. The harness and ACP engines are tested against fake agents in `test/fixtures`.

`NYTE_LIVE=1 pnpm --dir packages/agent exec vitest --run test/live` runs the real agents installed on this machine, each for one small turn that runs a shell command. It uses the owner's own sign-ins, so it is never part of the default run.
