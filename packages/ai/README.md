# @nyte-ai/ai

Providers, sign-in and the model catalog for Nyte's engine. A provider is a row of data; the catalog comes from models.dev at run time; a plugin can add a provider.

The row format and the plugin interface are in `src/plugin.ts`. How the server and worker share models and sign-in is explained in [WHY.md](../../WHY.md).

## Quick start

```ts
import { createModels, FileCredentialStore } from "@nyte-ai/ai";

const models = createModels({ credentials: new FileCredentialStore(), modelsStore });
await models.refresh();
const available = await models.getAvailable();
```

`createModels` registers the built-in wire formats, sign-ins and providers. Nothing about models is built in: `refresh()` downloads Nyte's catalog, and the host's `ModelsStore` keeps the last good copy.

## Providers

| Row | Wire format | Sign-in |
| --- | --- | --- |
| `anthropic` | `anthropic-messages` | Claude Pro/Max OAuth, or `ANTHROPIC_API_KEY` or a stored key |
| `openai` | `openai-responses` | `OPENAI_API_KEY` or a stored key |
| `openai-codex` | `openai-responses` at the ChatGPT backend | ChatGPT OAuth, in the browser or with a device code |

Anthropic's terms say third-party tools may not collect a Claude.ai login. The OAuth sign-in is kept by the owner's choice.

A plugin adds a provider with `models.addProvider(row)`. It adds a wire format with `models.addApi(api)` and a sign-in with `models.addSignIn(flow)` only when the row names one nothing has registered.

## The catalog

Clients read one file, `catalog.json`, from Nyte's catalog Worker at `https://nyte-catalog.daniel-fu90.workers.dev/v1/`, never models.dev directly. It holds a row for every provider and ACP agent, each with its finished model records. Every `refresh()` asks with `If-None-Match`, so an unchanged catalog costs nothing; a file that fails the shape check leaves the last good copy.

The Worker (`worker/`, one Cloudflare Durable Object) regenerates it at 00:00 and 12:00 UTC from models.dev's chat catalog and the ACP registry, with Nyte's `models.json` applied. Publishing `models.json` regenerates it at once. The owner's own config, in the same shape as Pi's `models.json`, goes in through `models.setModelsConfig(config)` and applies last.

```sh
pnpm --dir packages/ai catalog:deploy    # wrangler deploy
pnpm --dir packages/ai catalog:publish   # PUT models.json, then regenerate
```

`catalog:publish` reads the admin token from `~/.config/nyte/catalog-admin-token`. The Worker refuses a `models.json` with an `apiKey`, or a header that would run a command or read a variable on a client.

## Layout

| Path | What it holds |
| --- | --- |
| `src/plugin.ts` | `ProviderRow`, `SignIn`, `WireApi`, `SignInFlow`: what a plugin registers |
| `src/builtin.ts` | The provider rows, wire formats and sign-ins that ship |
| `src/models.ts` | `createModels`: rows to models, accounts, auth resolution, requests |
| `src/catalog/` | `models.json` and the shape of `catalog.json` |
| `worker/` | The catalog Worker, its Durable Object, and how it reads models.dev |
| `models.json` | Nyte's config, the seed of the Worker's copy; the format is in `src/catalog/config.ts` |
| `src/apis.ts` | The two wire formats as `WireApi`s |
| `src/api/` | The Anthropic Messages and OpenAI Responses adapters, and `openai-codex-*` for the ChatGPT backend's transport |
| `src/auth/` | Credential types and stores, and the OAuth flows under `auth/oauth/` |
| `src/limits/` | Subscription usage windows for Claude and ChatGPT |

## Credential storage

`FileCredentialStore` keeps accounts in `~/.nyte/auth.json` (`NYTE_HOME` moves it). Every change takes `auth.json.lock` and holds it across the read-modify-write, including the OAuth refresh `Models` runs inside `modify`, so a rotating refresh token is spent once. A host with its own store implements `CredentialStore` instead.

## Development

```sh
pnpm --dir packages/ai test
pnpm --dir packages/ai typecheck
```

Tests inject HTTP or WebSocket fixtures at the network boundary and exercise the real adapters. They need no credentials and make no live calls.
