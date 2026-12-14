import { randomUUIDv7 } from "node:crypto";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  ModelsLimits,
  ModelsModel,
  ModelsProblem,
  ModelsSignIn,
  ResourcesSection,
} from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { AGENT_NAMES } from "../providers/provider.ts";
import type { Listed, Listing, ProviderEngine, SignIn } from "../providers/provider.ts";
import { RunFailure } from "../run-failure.ts";
import type { Turn } from "../turn.ts";
import { accountStore, activeAccount } from "./accounts.ts";
import type { Account, Accounts, AccountStore } from "./accounts.ts";
import { CATALOG_URL, downloadCatalog } from "./catalog.ts";
import type { ApiProvider, CatalogStore } from "./catalog.ts";
import { chatgptLimits, claudeLimits } from "./limits.ts";
import { runLoop } from "./loop.ts";
import type { AwakeClock } from "./loop.ts";
import { applyModelsJson, MODELS_JSON } from "./models-json.ts";
import { chatgptFlow } from "./oauth/chatgpt.ts";
import { claudeFlow } from "./oauth/claude.ts";
import type { OAuthFlow } from "./oauth/flow.ts";
import { titleChat } from "./titles.ts";
import {
  partsFrom,
  steeredFrom,
  summaryMessage,
  toolResultFrom,
  transcriptFrom,
  transcriptText,
} from "./transcript.ts";
import { thinkingOffered } from "./types.ts";
import type { AssistantMessage, Auth, Message, Mode, Model, Request, Tool } from "./types.ts";
import { resolveHeaders, resolveValue } from "./value.ts";
import { wires } from "./wire/index.ts";

export interface ApiEngineOptions {
  /** The worker's connection outside a run: accounts and the catalog's last copy rest in the server's store. */
  readonly link: Link;
  /** The owner's Nyte home, where `models.json` is. */
  readonly home: string;
  /** Where keys are read from when none is stored. The worker's own environment without it. */
  readonly env?: NodeJS.ProcessEnv;
  /** Each agent's provider ID with what the agent is. No API provider may take one. */
  readonly reserved?: ReadonlyMap<string, string>;
  readonly fetch?: typeof fetch;
  readonly catalogUrl?: string;
  /**
   * The system prompt. Without it, the base sentence and the workspace root are merged with the
   * claim's instructions by order, each in a tag of its order and ID.
   */
  readonly instructions?: (turn: Turn) => string;
  /** What retries are timed by, for a test that mustn't wait. */
  readonly clock?: AwakeClock;
  /** Takes one line about a provider. Lines go to stderr without it. */
  readonly log?: (line: string) => void;
}

const FLOWS: readonly OAuthFlow[] = [claudeFlow, chatgptFlow];

const MODE_NAMES: Readonly<Record<Mode, string>> = { fast: "Fast", daybreak: "Daybreak" };

const CHARACTERS_A_TOKEN = 2;

const RELOAD_AFTER_MS = 100;

const LIMITS_FRESH_MS = 60_000;

const SUMMARY_INSTRUCTIONS = `You are summarizing a conversation between a user and a coding agent, because it has grown too long for the agent to keep reading. The agent will go on from your summary alone, so write everything it needs and nothing else.

Write:
- What the user asked for, in their words where they matter, and the latest request in full.
- What has been done: files read, created and changed, with their paths, commands run and what they showed.
- What was decided, and why.
- What is still to do, starting with the very next step.

Write plain text. Do not address the user, and do not call any tool.`;

function combinations(modes: readonly Mode[]): Mode[][] {
  return Array.from({ length: 2 ** modes.length - 1 }, (_, index) =>
    modes.filter((_, bit) => Math.floor((index + 1) / 2 ** bit) % 2 === 1),
  );
}

function variantId(base: string, modes: readonly Mode[]): string {
  return [base, ...modes].join("-");
}

function findModel(
  provider: ApiProvider,
  id: string,
): { readonly model: Model; readonly modes: readonly Mode[] } | undefined {
  const exact = provider.models.find((model) => model.id === id);

  if (exact !== undefined) return { model: exact, modes: [] };

  for (const model of provider.models) {
    const modes = combinations(model.modes ?? []).find((each) => variantId(model.id, each) === id);

    if (modes !== undefined) return { model, modes };
  }

  return undefined;
}

function published(model: Model, modes: readonly Mode[]): ModelsModel {
  const thinking = thinkingOffered(model);
  const { cost } = model;
  const free =
    !cost.input && !cost.output && !cost.cacheRead && !cost.cacheWrite && !cost.tiers?.length;

  return {
    id: variantId(model.id, modes),
    name: [model.name, ...modes.map((mode) => MODE_NAMES[mode])].join(" "),
    context_window: model.contextWindow,
    max_tokens: model.maxTokens,
    images: model.images ? true : undefined,
    thinking: thinking.length === 0 ? undefined : thinking,
    modes: modes.length === 0 && model.modes !== undefined ? [...model.modes] : undefined,
    variant: modes.length === 0 ? undefined : { base: model.id, modes: [...modes] },
    steer: true,
    cost: free
      ? undefined
      : {
          input: cost.input,
          output: cost.output,
          cache_read: cost.cacheRead,
          cache_write: cost.cacheWrite,
          tiers: cost.tiers?.map((tier) => ({
            input: tier.input,
            output: tier.output,
            cache_read: tier.cacheRead,
            cache_write: tier.cacheWrite,
            input_tokens_above: tier.inputTokensAbove,
          })),
        },
    status: model.status,
  };
}

function publishedModels(provider: ApiProvider): ModelsModel[] {
  const ids = new Set(provider.models.map((model) => model.id));

  return provider.models.flatMap((model) => [
    published(model, []),
    ...combinations(model.modes ?? [])
      .filter((modes) => !ids.has(variantId(model.id, modes)))
      .map((modes) => published(model, modes)),
  ]);
}

function defaultInstructions(turn: Turn): string {
  const { sections = [], system, append } = turn.instructions ?? {};
  const folder = turn.chat.folder;
  const own: ResourcesSection[] = [
    {
      id: "system-prompt",
      order: 0,
      text: "You are a coding agent running inside Nyte, working in the user's workspace.",
    },
    ...(folder === undefined
      ? []
      : [
          {
            id: "cwd",
            order: 100,
            text: `The workspace root is ${folder}. Tool paths are relative to it.`,
          },
        ]),
  ];
  const body =
    system ??
    [...own, ...sections]
      .toSorted((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .map((section) => {
        const tag = `${String(section.order).padStart(4, "0")}-${section.id}`;

        return `<${tag}>\n${section.text}\n</${tag}>`;
      })
      .join("\n\n");

  return [body, append ?? ""].filter((part) => part !== "").join("\n\n");
}

/**
 * Engine 1: Nyte does the agent loop and calls the model API directly. Nyte controls the prompt,
 * the tools and the loop, and every tool runs on the server.
 *
 * Its providers are the catalog's with the owner's `models.json` applied. The owner signs in to
 * one with an API key, or with the provider's own sign-in for Claude and ChatGPT. A provider is
 * listed with models only once a request to it can be signed, so every model listed can do a turn.
 */
export function apiEngine(options: ApiEngineOptions): ProviderEngine {
  const { link, home } = options;
  const env = options.env ?? process.env;
  const fetcher = options.fetch ?? fetch;
  const reserved = options.reserved ?? AGENT_NAMES;
  const log = options.log ?? ((line: string) => console.error(line));
  const store: AccountStore = accountStore(link);
  const watchers = new Set<() => void>();
  let catalog: readonly ApiProvider[] = [];
  let providers: readonly ApiProvider[] = [];
  let listing: Listing = { providers: [], problems: [] };
  let loaded: Promise<void> | undefined;
  let watching: FSWatcher | undefined;
  let reloading: NodeJS.Timeout | undefined;
  let closed = false;
  let configuredOnce = false;
  const limits = new Map<string, { readonly read: number; readonly limits?: ModelsLimits }>();
  const idle = new AbortController();

  const speaks = wires(fetcher, {
    bearer: (model) =>
      providers.find((provider) => provider.id === model.provider)?.bearer === true,
  });

  const catalogStore: CatalogStore = {
    async read(signal) {
      const server = await link.server(signal);
      const blob = await server.call("blobs.read", { name: "api/catalog" }, { signal });

      if (blob.value === undefined) return undefined;
      const kept: unknown = JSON.parse(blob.value);

      if (typeof kept !== "object" || kept === null || !("body" in kept)) return undefined;
      const etag = "etag" in kept && typeof kept.etag === "string" ? kept.etag : undefined;

      return typeof kept.body === "string" ? { etag, body: kept.body } : undefined;
    },

    async write(kept, signal) {
      const server = await link.server(signal);

      await server.call(
        "blobs.write",
        { name: "api/catalog", value: JSON.stringify(kept) },
        { signal },
      );
    },
  };

  const findFlow = (provider: ApiProvider): OAuthFlow | undefined => {
    const method = provider.signIn.find((each) => each.method === "oauth");

    return method?.method === "oauth" ? FLOWS.find((flow) => flow.id === method.flow) : undefined;
  };

  const envKey = (provider: ApiProvider): string | undefined => {
    for (const method of provider.signIn) {
      if (method.method !== "api_key") continue;

      for (const name of method.env) {
        const value = env[name];

        if (value !== undefined && value !== "") return value;
      }
    }

    return undefined;
  };

  const configured = async (
    provider: ApiProvider,
    accounts: Accounts | undefined,
  ): Promise<boolean> => {
    if (activeAccount(accounts) !== undefined) return true;

    if (provider.key !== undefined) {
      if (provider.key.startsWith("!")) return true;

      return (await resolveValue(provider.key, env, AbortSignal.timeout(1000))) !== undefined;
    }

    return envKey(provider) !== undefined;
  };

  const describe = async (signal?: AbortSignal): Promise<Listed[]> => {
    const all = await store.all(signal).catch((): Readonly<Record<string, Accounts>> => ({}));

    return Promise.all(
      providers.map(async (provider): Promise<Listed> => {
        const accounts = all[provider.id];
        const active = activeAccount(accounts);
        const signedIn = await configured(provider, accounts);

        return {
          id: provider.id,
          name: provider.name,
          configured: signedIn,
          sign_in: provider.signIn.flatMap((method): ModelsSignIn[] => {
            if (method.method === "api_key") return [{ method: "api_key", name: "API key" }];
            const flow = FLOWS.find((each) => each.id === method.flow);

            return flow === undefined
              ? []
              : [{ method: "oauth", name: flow.name, subscription: true }];
          }),
          limits: active?.credential.type === "oauth" ? limits.get(provider.id)?.limits : undefined,
          accounts: (accounts?.accounts ?? []).map((account) => ({
            id: account.id,
            label: account.label,
            method: account.credential.type,
            active: account.id === active?.id ? true : undefined,
          })),
          // WARNING: A model is listed only when a turn with it can be done, and without a key none can.
          models: signedIn ? publishedModels(provider) : [],
        };
      }),
    );
  };

  const show = async (problems: readonly ModelsProblem[], signal?: AbortSignal): Promise<void> => {
    listing = { providers: await describe(signal), problems };
    for (const changed of watchers) changed();
    void readLimits();
  };

  const configure = async (signal?: AbortSignal): Promise<void> => {
    const problems: ModelsProblem[] = [];
    let file: string | undefined;

    try {
      file = await readFile(path.join(home, MODELS_JSON), "utf8");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        problems.push({
          message: `${MODELS_JSON} couldn't be read, so no custom provider was loaded: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }

    const applied = applyModelsJson(catalog, file, reserved);

    providers = applied.providers;
    configuredOnce = true;
    await show([...problems, ...applied.problems], signal);
  };

  const followFile = (): void => {
    if (watching !== undefined || closed) return;

    try {
      watching = watch(home, (_event, name) => {
        if (name !== MODELS_JSON) return;
        clearTimeout(reloading);
        reloading = setTimeout(() => {
          configure().catch((error: unknown) => {
            log(
              `couldn't reload ${MODELS_JSON}: ${error instanceof Error ? error.message : String(error)}`,
            );
          });
        }, RELOAD_AFTER_MS);
      });
      watching.on("error", () => undefined);
    } catch {}
  };

  const refresh = async (signal: AbortSignal): Promise<void> => {
    const downloaded = await downloadCatalog(catalogStore, {
      url: options.catalogUrl ?? CATALOG_URL,
      fetch: fetcher,
      signal,
    });

    catalog = downloaded.providers;
    await configure(signal);
    followFile();

    if (downloaded.error !== undefined) {
      throw new Error(
        `The model catalog couldn't be downloaded, so ${catalog.length === 0 ? "only the providers of models.json are listed" : "the last copy is in use"}: ${downloaded.error.message}`,
      );
    }
  };

  const provider = (id: string): ApiProvider => {
    const found = providers.find((each) => each.id === id);

    if (found === undefined) throw new Error(`There is no provider ${id}.`);

    return found;
  };

  const signInAgainWith = (name: string): RunFailure =>
    new RunFailure(
      "auth",
      `The sign-in to ${name} has run out. Sign in again in Settings, then send again.`,
    );

  const oauthToken = async (
    held: ApiProvider,
    signal: AbortSignal,
    spent?: string,
  ): Promise<Account | undefined> => {
    const flow = findFlow(held);

    if (flow === undefined) return undefined;

    const kept = await store.change(
      held.id,
      async (current) => {
        const account = activeAccount(current);

        if (current === undefined || account?.credential.type !== "oauth") return undefined;
        const { credential } = account;

        if (credential.expires > Date.now() && credential.access !== spent) return undefined;

        const fresh = await flow.refresh(credential, fetcher, signal).catch((error: unknown) => {
          log(`${held.id}: ${error instanceof Error ? error.message : String(error)}`);

          throw signInAgainWith(held.name);
        });

        return {
          ...current,
          accounts: current.accounts.map((each) =>
            each.id === account.id
              ? {
                  ...each,
                  credential: { ...fresh, accountId: fresh.accountId ?? credential.accountId },
                }
              : each,
          ),
        };
      },
      signal,
    );

    return activeAccount(kept);
  };

  const authFor = async (model: Model, signal: AbortSignal, spent?: string): Promise<Auth> => {
    const held = provider(model.provider);
    const headers = await resolveHeaders(model.headers, env, signal);
    const stored = activeAccount(await store.read(held.id, signal));

    if (stored?.credential.type === "api_key") {
      return { via: "api_key", key: stored.credential.key, headers };
    }

    if (stored?.credential.type === "oauth") {
      const account = await oauthToken(held, signal, spent);

      if (account?.credential.type !== "oauth") throw signInAgainWith(held.name);

      return {
        via: "oauth",
        key: account.credential.access,
        account: account.credential.accountId,
        headers,
      };
    }

    const key = held.key === undefined ? envKey(held) : await resolveValue(held.key, env, signal);

    if (key === undefined) {
      throw new RunFailure(
        "auth",
        `Nyte has no key for ${held.name}. Sign in to it in Settings, then send again.`,
      );
    }

    return { via: "api_key", key, headers };
  };

  const readLimits = async (stale = LIMITS_FRESH_MS): Promise<void> => {
    let changed = false;

    for (const held of providers) {
      const flow = findFlow(held);
      const base = held.models[0]?.baseUrl;
      const kept = limits.get(held.id);

      if (flow === undefined || base === undefined) continue;
      if (kept !== undefined && Date.now() - kept.read < stale) continue;
      limits.set(held.id, { read: Date.now(), limits: kept?.limits });

      try {
        const stored = activeAccount(await store.read(held.id, idle.signal));

        if (stored?.credential.type !== "oauth") continue;
        const credential = (await oauthToken(held, idle.signal))?.credential;

        if (credential?.type !== "oauth") continue;
        const read =
          flow.id === claudeFlow.id
            ? await claudeLimits(base, credential.access, fetcher, idle.signal)
            : await chatgptLimits(
                base,
                credential.access,
                credential.accountId,
                fetcher,
                idle.signal,
              );

        if (read === undefined) continue;
        limits.set(held.id, { read: Date.now(), limits: read });
        changed = true;
      } catch {}
    }

    if (changed && !closed) {
      listing = { providers: await describe(idle.signal), problems: listing.problems };
      for (const each of watchers) each();
    }
  };

  const complete = async (
    model: Model,
    request: Request,
    signal: AbortSignal,
  ): Promise<AssistantMessage> => {
    const auth = await authFor(model, signal);
    let message: AssistantMessage | undefined;

    for await (const event of speaks[model.api].stream(model, request, auth, signal)) {
      if (event.type === "done") message = event.message;
    }

    if (message === undefined) throw new Error("The model's response ended without a message.");

    return message;
  };

  const said = (message: AssistantMessage): string =>
    message.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("")
      .trim();

  const changeAccounts = async (
    id: string,
    change: (current: Accounts | undefined) => Accounts | undefined,
    signal: AbortSignal,
  ): Promise<void> => {
    provider(id);
    await store.change(id, change, signal);
    await show(listing.problems, signal);
  };

  return {
    kind: "api",
    name: "api",

    // WARNING: Runs are claimed while the catalog is still loading. Until it has, every ID that isn't an agent's is taken here, and `run` waits for the load before it says a model is gone.
    owns: (id) =>
      !reserved.has(id) && (!configuredOnce || providers.some((each) => each.id === id)),
    list: () => listing,

    watch(changed) {
      watchers.add(changed);

      return () => watchers.delete(changed);
    },

    refresh(signal) {
      const looking = refresh(signal);

      loaded ??= looking.catch(() => undefined);

      return looking;
    },

    async signIn(request: SignIn) {
      const held = provider(request.provider);
      const flow = request.method === "oauth" ? findFlow(held) : undefined;
      let account: Account;

      if (request.method === "oauth") {
        if (flow === undefined) {
          throw new Error(`${held.name} has no account sign-in. Use an API key.`);
        }
        account = {
          id: randomUUIDv7(),
          label: request.label ?? flow.name,
          credential: await flow.login(request, fetcher),
        };
      } else {
        if (!held.signIn.some((method) => method.method === "api_key")) {
          throw new Error(`${held.name} takes no API key. Sign in with its account.`);
        }

        const key = (
          await request.ask({
            type: "paste",
            message: `Paste your ${held.name} API key.`,
            secret: true,
          })
        ).trim();

        if (key === "") throw new Error("No key was pasted.");
        account = {
          id: randomUUIDv7(),
          label: request.label ?? "API key",
          credential: { type: "api_key", key },
        };
      }

      await changeAccounts(
        held.id,
        (current) => ({ active: account.id, accounts: [...(current?.accounts ?? []), account] }),
        request.signal,
      );
    },

    selectAccount: ({ provider: id, account }, signal) =>
      changeAccounts(
        id,
        (current) => {
          if (current?.accounts.some((each) => each.id === account) !== true) {
            throw new Error("That account is no longer there.");
          }

          return { ...current, active: account };
        },
        signal,
      ),

    renameAccount: ({ provider: id, account }, label, signal) =>
      changeAccounts(
        id,
        (current) =>
          current === undefined
            ? undefined
            : {
                ...current,
                accounts: current.accounts.map((each) =>
                  each.id === account ? { ...each, label } : each,
                ),
              },
        signal,
      ),

    removeAccount: ({ provider: id, account }, signal) =>
      changeAccounts(
        id,
        (current) => {
          if (current === undefined) return undefined;
          const accounts = current.accounts.filter((each) => each.id !== account);

          return {
            active: current.active === account ? (accounts[0]?.id ?? null) : current.active,
            accounts,
          };
        },
        signal,
      ),

    async run(turn, signal) {
      await loaded;

      if (turn.model === undefined) throw new Error("The run names no model.");
      const held = providers.find((each) => each.id === turn.model?.provider);
      const found = held === undefined ? undefined : findModel(held, turn.model.id);

      if (found === undefined) {
        throw new Error(
          `The model ${turn.model.provider}/${turn.model.id} is no longer offered. Choose another, then send again.`,
        );
      }

      const { model, modes } = found;
      const wire = speaks[model.api];
      const session = turn.chat.id;

      if (turn.untitled === true && turn.compaction === undefined) {
        void titleChat({
          link,
          turn,
          async complete(request, aborting) {
            const written = await complete(model, { ...request, tools: [], session }, aborting);

            if (written.failure !== undefined) throw new Error(written.failure.message);

            return said(written);
          },
        }).catch((error: unknown) => {
          log(
            `naming ${turn.chat.id} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }

      const summarize = async (
        transcript: readonly Message[],
        aborting: AbortSignal,
        asked = "",
      ): Promise<string> => {
        const written = await complete(
          model,
          {
            system:
              asked === ""
                ? SUMMARY_INSTRUCTIONS
                : `${SUMMARY_INSTRUCTIONS}\n\nThe user asked the summary to: ${asked}`,
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: transcriptText(transcript, model.contextWindow * CHARACTERS_A_TOKEN),
                  },
                ],
              },
            ],
            tools: [],
            session,
          },
          aborting,
        );
        const summary = said(written);

        if (written.failure !== undefined || summary === "") {
          throw new RunFailure(
            written.failure?.class ?? "provider",
            `The chat couldn't be summarized: ${written.failure?.message ?? "the model wrote no summary"}`,
          );
        }

        await turn.compact(summary);

        return summary;
      };

      if (turn.compaction !== undefined) {
        await summarize(
          await transcriptFrom(turn.history, turn),
          signal,
          turn.compaction.instructions,
        );

        return;
      }

      const system = (options.instructions ?? defaultInstructions)(turn);
      const tools = (await turn.tools())
        .filter((tool) => tool.exposure !== "code")
        .map((tool): Tool => ({
          name: tool.name,
          description: tool.description,
          input: tool.input,
        }));
      const thinking = turn.thinking;
      let liveItems = new Map<string, string>();
      let sentWith: string | undefined;
      let refused: string | undefined;

      try {
        await runLoop(
          await transcriptFrom(turn.history, turn),
          {
            async *respond(transcript, aborting) {
              const auth = await authFor(model, aborting, refused);

              sentWith = auth.via === "oauth" ? auth.key : undefined;
              refused = undefined;
              yield* wire.stream(
                model,
                { system, messages: transcript, tools, thinking, modes, session },
                auth,
                aborting,
              );
            },

            show(kind, index, text) {
              const block = `${kind}:${index}`;
              const item = liveItems.get(block) ?? `${kind}_${randomUUIDv7()}`;

              liveItems.set(block, item);
              turn.progress(item, kind, text);
            },

            retrying(attempt, delayMs, reason) {
              liveItems = new Map();
              turn.retrying(attempt, delayMs, reason);
            },

            async save(message) {
              const parts = partsFrom(message);

              liveItems = new Map();

              if (parts.length > 0) {
                await turn.append(parts, {
                  input: message.usage.input,
                  output: message.usage.output,
                  cache_read: message.usage.cacheRead,
                  cache_write: message.usage.cacheWrite,
                  cost: message.usage.cost,
                });
              }
            },

            async callTool(call) {
              return toolResultFrom(await turn.callTool(call.id), turn);
            },

            async refuseTool(call, reason) {
              const result = await turn.result({ call: call.id, text: reason, outcome: "error" });

              return toolResultFrom(result.message, turn);
            },

            async takeSteered() {
              return steeredFrom(await turn.take(), turn);
            },

            async reauthorize() {
              refused = sentWith;

              return refused !== undefined;
            },

            async compact(transcript, aborting) {
              turn.progress(`compaction_${randomUUIDv7()}`, "compaction", "");

              return [summaryMessage(await summarize(transcript, aborting))];
            },
          },
          signal,
          { contextWindow: model.contextWindow, clock: options.clock },
        );
      } finally {
        const kept = limits.get(model.provider);

        if (kept !== undefined) limits.set(model.provider, { read: 0, limits: kept.limits });
        void readLimits();
      }
    },

    async close() {
      closed = true;
      idle.abort();
      clearTimeout(reloading);
      watching?.close();
    },
  };
}
