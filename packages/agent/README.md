# @nyte-ai/agent

The worker `nyte server` starts beside itself. It connects to the server's engine socket, claims queued runs and answers each with an engine. WHY.md says why it is TypeScript and what it will hold.

## What is here

| File | What it does |
| --- | --- |
| `src/manager.ts` | Holds the connection and the claims: `engine.hello`, one `runs.claim` waiting while earlier runs are worked, redial with backoff. Hands each run to the engine that answers its model's provider, as a `Turn`. |
| `src/turn.ts` | The `Turn` an engine writes a run through. Engines never see the server's method names. |
| `src/loop.ts` | The agent loop, which knows no server: ask the model, run its tool calls, take what was steered in, ask again; retry, and compact when the chat outgrows the model. |
| `src/model-engine.ts` | Nyte's own engine: the loop on a `Turn`, calling a model through `@nyte-ai/ai`. Every tool runs on the server. |
| `src/scripted.ts` | An engine with no model, which acts out the lines of a message. Tests and demos use it. |
| `src/accounts.ts` | Publishes the providers, models and accounts for the server to serve, and does what the owner asks of them: sign in, switch, rename, remove, refresh. |
| `src/stores.ts` | Keeps accounts and the model catalog in the server's store, where only the engine reads them. |
| `src/main.ts` | What the server runs: `node main.ts <engine socket>`. |

## How the server runs it

`nyte server run` starts the worker on the Node named by `--node`, or on `node` from its `PATH`, and restarts it when it exits. The desktop app passes its own Electron executable, and the server sets `ELECTRON_RUN_AS_NODE=1` so it runs as Node. It looks for `nyte-agent.cjs` beside its own executable, which is how a release ships it (`pnpm --dir packages/agent build` makes the file in `dist/`), then for `packages/agent/src/main.ts` in the checkout it was built in. Node 24.23 (Electron 45's) or later is required; the bundle targets `node24`.

The worker says its version in `engine.hello`, and the server refuses one that isn't its own. Both take the version from `NYTE_RELEASE_VERSION` when they are built, and are `dev` without it.

To run a worker of your own, start the server with `--engine=false` and run `node packages/agent/src/main.ts $NYTE_HOME/server/engine.sock`.

## Which engine answers

A run is answered with the chat's `model`, or the server's default, which `models.set_default` sets; with neither it fails saying so. The model's provider picks the engine. `scripted/scripted` is the scripted engine, so `nyte api call models.set_default '{"model":{"provider":"scripted","id":"scripted"}}'` gives a server that answers without a model. Every provider with a wire format is Nyte's own engine. Sign in with `accounts.login`, or set the provider's key in the environment the server starts in, such as `ANTHROPIC_API_KEY`.

## Tests

`pnpm --dir packages/agent test` builds the Go server and runs the engines against it, so it needs Go.
