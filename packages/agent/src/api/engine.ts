import { randomUUIDv7 } from "node:crypto";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Model, TokenRates } from "@nyte-ai/ai/model";
import type { Provider } from "@nyte-ai/ai/provider";
import type {
  ModelsLimits,
  ModelsModel,
  ModelsProblem,
  ModelsSignIn,
  ResourcesSection,
} from "@nyte-ai/sdk/server";
import { writeHistory } from "../harness/handoff.ts";
import { summaryInstructions } from "../history.ts";
import type { Link } from "../link.ts";
import { AGENT_NAMES } from "../providers/provider.ts";
import type { Listed, Listing, ProviderEngine, SignIn } from "../providers/provider.ts";
import { errorMessage } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { resolveModes } from "../model-modes.ts";
import { chatTitler } from "../titles.ts";
import type { Turn } from "../turn.ts";
import { accountStore, activeAccount } from "./accounts.ts";
import type { Account, Accounts } from "./accounts.ts";
import {
  CATALOG_URL,
  configureCatalog,
  downloadCatalog,
  expandEnv,
  MODELS_JSON,
  resolveHeaders,
  resolveValue,
} from "./catalog.ts";
import { runLoop } from "./loop.ts";
import type { Clock, LoopHost } from "./loop.ts";
import { OAUTH_FLOWS_BY_ID, RefusedCredentialError } from "./oauth.ts";
import type { OAuthFlow } from "./oauth.ts";
import { probeModels } from "./probe.ts";
import {
  buildTranscript,
  extractSteeredUserMessages,
  summaryMessage,
  toChatsParts,
  toToolResultMessage,
} from "./transcript.ts";
import { extractText, supportedThinkingLevels } from "./types.ts";
import type { AssistantMessage, Auth, DeltaHandler, ModelRequest, Tool } from "./types.ts";
import { failedMessage, modelWire } from "./wire/http.ts";

/** Services used by the API provider engine. */
export interface ApiEngineOptions {
  readonly link: Link;
  readonly home: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly reserved?: ReadonlyMap<string, string>;
  readonly fetch?: typeof fetch;
  readonly catalogUrl?: string;
  readonly clock?: Clock;
  readonly log?: (line: string) => void;
}

type TextRequest =
  | { kind: "title"; system: string; text: string }
  | { kind: "summary"; system: string; text: string; session: string };

const BYTES_PER_TOKEN = 2;
const RELOAD_DEBOUNCE_MS = 100;
const LIMITS_FRESH_MS = 60_000;
const ANTHROPIC_CACHE_MS = 5 * 60_000;
const OTHER_CACHE_MS = 60 * 60_000;
const CACHE_REFRESH_MS = 270_000;
const MAX_CACHE_REFRESHES = 10;

/** Runs the models from the catalog and the local models file. */
export function apiEngine(options: ApiEngineOptions): ProviderEngine {
  const { link, home } = options;
  const env = options.env ?? process.env;
  const fetcher = options.fetch ?? fetch;
  const reserved = options.reserved ?? AGENT_NAMES;
  const log = options.log ?? ((line: string) => console.error(line));
  const store = accountStore(link);
  const watchers = new Set<() => void>();
  const limitsCache = new Map<
    string,
    { readonly fetchedAtMs: number; readonly limits?: ModelsLimits }
  >();
  const shutdownController = new AbortController();
  const nameChat = chatTitler({ signal: shutdownController.signal, log });
  let catalog: readonly Provider[] = [];
  let providers: readonly Provider[] | undefined;
  let listing: Listing = { providers: [], problems: [] };
  let initialLoad: Promise<void> | undefined;
  let fileWatcher: FSWatcher | undefined;
  let reloadTimer: NodeJS.Timeout | undefined;
  let closed = false;

  const wire = modelWire(fetcher);

  const findOAuthFlow = (provider: Provider): OAuthFlow | undefined => {
    const method = provider.signIn.find((each) => each.method === "oauth");
    return method && OAUTH_FLOWS_BY_ID.get(method.flow);
  };

  const findEnvApiKey = (provider: Provider): string | undefined => {
    for (const method of provider.signIn) {
      if (method.method !== "api_key") continue;
      for (const name of method.env) {
        const value = env[name];
        if (value !== undefined && value !== "") return value;
      }
    }
    return undefined;
  };

  const buildListedProviders = (
    accountsByProvider: Readonly<Record<string, Accounts | undefined>>,
  ): Listed[] =>
    (providers ?? []).map((provider): Listed => {
      const accounts = accountsByProvider[provider.id];
      const active = activeAccount(accounts);
      const signedIn =
        active !== undefined ||
        (provider.key !== undefined
          ? provider.key.startsWith("!") || expandEnv(provider.key, env) !== undefined
          : findEnvApiKey(provider) !== undefined);
      return {
        id: provider.id,
        name: provider.name,
        configured: signedIn,
        sign_in: provider.signIn.flatMap((method): ModelsSignIn[] => {
          if (method.method === "api_key") return [{ method: "api_key", name: "API key" }];
          const flow = OAUTH_FLOWS_BY_ID.get(method.flow);
          return flow === undefined
            ? []
            : [{ method: "oauth", name: flow.name, subscription: true }];
        }),
        limits:
          active?.credential.type === "oauth" ? limitsCache.get(provider.id)?.limits : undefined,
        accounts: (accounts?.accounts ?? []).map((account) => ({
          id: account.id,
          label: account.label,
          method: account.credential.type,
          active: account.id === active?.id ? true : undefined,
        })),
        models: signedIn ? provider.models.map(toModelsModel) : [],
        offers: provider.models.length,
      };
    });

  const publish = async (
    problems: readonly ModelsProblem[],
    signal?: AbortSignal,
  ): Promise<void> => {
    const accountsByProvider = await store.all(signal).catch(() => ({}));
    listing = { providers: buildListedProviders(accountsByProvider), problems };
    for (const notify of watchers) notify();
  };

  const publishAndRefreshLimits = async (
    problems: readonly ModelsProblem[],
    signal?: AbortSignal,
  ): Promise<void> => {
    await publish(problems, signal);
    void refreshUsageLimits();
  };

  const reloadModelsConfig = async (signal?: AbortSignal): Promise<void> => {
    const problems: ModelsProblem[] = [];
    let fileContent: string | undefined;
    try {
      fileContent = await readFile(path.join(home, MODELS_JSON), "utf8");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        problems.push({
          message: `${MODELS_JSON} couldn't be read, so no custom provider was loaded: ${errorMessage(error)}`,
        });
      }
    }
    const configured = configureCatalog(catalog, fileContent, reserved);
    providers = configured.providers;
    await publishAndRefreshLimits([...problems, ...configured.problems], signal);
  };

  const watchModelsFile = (): void => {
    if (fileWatcher !== undefined || closed) return;
    try {
      fileWatcher = watch(home, (_event, name) => {
        if (name !== MODELS_JSON) return;
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadModelsConfig().catch((error: unknown) => {
            log(`couldn't reload ${MODELS_JSON}: ${errorMessage(error)}`);
          });
        }, RELOAD_DEBOUNCE_MS);
      });
      fileWatcher.on("error", () => undefined);
    } catch {}
  };

  const refreshCatalog = async (signal: AbortSignal): Promise<void> => {
    const downloaded = await downloadCatalog(link, {
      url: options.catalogUrl ?? CATALOG_URL,
      fetch: fetcher,
      signal,
    });
    catalog = downloaded.providers;
    await reloadModelsConfig(signal);
    watchModelsFile();
    if (downloaded.error !== undefined) {
      throw new Error(
        `The model catalog couldn't be downloaded, so ${catalog.length === 0 ? "only the providers of models.json are listed" : "the last copy is in use"}: ${downloaded.error.message}`,
      );
    }
  };

  const requireProvider = (id: string): Provider => {
    const found = providers?.find((each) => each.id === id);
    if (found === undefined) throw new Error(`There is no provider ${id}.`);
    return found;
  };

  const expiredSignInFailure = (providerName: string): RunFailure =>
    new RunFailure(
      "auth",
      `The sign-in to ${providerName} has run out. Sign in again in Settings, then send again.`,
    );

  const refreshOAuthAccount = async (
    provider: Provider,
    signal: AbortSignal,
    rejectedAccessToken?: string,
  ): Promise<Account | undefined> => {
    const flow = findOAuthFlow(provider);
    if (flow === undefined) return undefined;
    const updated = await store.change(
      provider.id,
      async (current) => {
        const account = activeAccount(current);
        if (current === undefined || account?.credential.type !== "oauth") return undefined;
        const { credential } = account;
        if (credential.expires > Date.now() && credential.access !== rejectedAccessToken) {
          return undefined;
        }
        const refreshed = await flow
          .refresh(credential, fetcher, signal)
          .catch((error: unknown) => {
            signal.throwIfAborted();
            log(`${provider.id}: ${errorMessage(error)}`);
            throw error instanceof RefusedCredentialError
              ? expiredSignInFailure(provider.name)
              : new RunFailure(
                  "network",
                  `The sign-in to ${provider.name} couldn't be renewed: ${errorMessage(error)}`,
                );
          });
        return {
          ...current,
          accounts: current.accounts.map((each) =>
            each.id === account.id
              ? {
                  ...each,
                  credential: {
                    ...refreshed,
                    accountId: refreshed.accountId ?? credential.accountId,
                  },
                }
              : each,
          ),
        };
      },
      signal,
    );
    return activeAccount(updated);
  };

  const resolveAuth = async (
    model: Model,
    signal: AbortSignal,
    rejectedAccessToken?: string,
  ): Promise<Auth> => {
    const provider = requireProvider(model.provider);
    const headers = await resolveHeaders(model.headers, env, signal);
    const stored = activeAccount(await store.read(provider.id, signal));
    if (stored?.credential.type === "api_key") {
      return { via: "api_key", key: stored.credential.key, bearer: provider.authHeader, headers };
    }
    if (stored?.credential.type === "oauth") {
      const account = await refreshOAuthAccount(provider, signal, rejectedAccessToken);
      if (account?.credential.type !== "oauth") throw expiredSignInFailure(provider.name);
      return {
        via: "oauth",
        key: account.credential.access,
        account: account.credential.accountId,
        headers,
      };
    }
    const key =
      provider.key === undefined
        ? findEnvApiKey(provider)
        : await resolveValue(provider.key, env, signal);
    if (key === undefined) {
      throw new RunFailure(
        "auth",
        `Nyte has no key for ${provider.name}. Sign in to it in Settings, then send again.`,
      );
    }
    return { via: "api_key", key, bearer: provider.authHeader, headers };
  };

  const refreshUsageLimits = async (staleMs = LIMITS_FRESH_MS): Promise<void> => {
    let changed = false;
    for (const provider of providers ?? []) {
      const flow = findOAuthFlow(provider);
      const baseUrl = provider.models.at(0)?.baseUrl;
      const cached = limitsCache.get(provider.id);
      if (flow === undefined || baseUrl === undefined) continue;
      if (cached !== undefined && Date.now() - cached.fetchedAtMs < staleMs) continue;
      limitsCache.set(provider.id, { fetchedAtMs: Date.now(), limits: cached?.limits });
      try {
        const credential = (await refreshOAuthAccount(provider, shutdownController.signal))
          ?.credential;
        if (credential?.type !== "oauth") continue;
        const fetchedLimits = await flow.limits(
          baseUrl,
          credential,
          fetcher,
          shutdownController.signal,
        );
        if (fetchedLimits === undefined) continue;
        limitsCache.set(provider.id, { fetchedAtMs: Date.now(), limits: fetchedLimits });
        changed = true;
      } catch {}
    }
    if (changed && !closed) await publish(listing.problems, shutdownController.signal);
  };

  function callerFor(model: Model) {
    let auth: Auth | undefined;

    async function call(
      request: ModelRequest,
      signal: AbortSignal,
      onDelta?: DeltaHandler,
    ): Promise<AssistantMessage> {
      try {
        const used = (auth ??= await resolveAuth(model, signal));
        const response = await wire(model, request, used, signal, onDelta);
        if (response.failure?.class !== "auth") return response;
        auth = undefined;
        auth = await resolveAuth(model, signal, used.via === "oauth" ? used.key : undefined);
        return await wire(model, request, auth, signal, onDelta);
      } catch (error) {
        if (!(error instanceof RunFailure && error.failure === "network")) throw error;
        return failedMessage(model, { class: "network", message: error.message });
      }
    }

    // WARNING: Reasoning can consume a title's 64 tokens before the model writes a word.
    async function text(prompt: TextRequest, signal: AbortSignal): Promise<string> {
      const response = await call(
        {
          system: prompt.system,
          messages: [{ role: "user", content: [{ type: "text", text: prompt.text }] }],
          tools: [],
          thinking: supportedThinkingLevels(model)[0],
          ...(prompt.kind === "title" ? { maxTokens: 64 } : { session: prompt.session }),
        },
        signal,
      );
      const result = extractText(response.content).trim();
      const { failure } = response;
      if (prompt.kind === "summary" && (failure || !result)) {
        throw new RunFailure(
          failure?.class ?? "provider",
          `The chat couldn't be summarized: ${failure?.message ?? "the model wrote no summary"}`,
        );
      }
      if (failure) throw new Error(failure.message);
      return result;
    }

    return { call, text };
  }

  const changeAccounts = async (
    id: string,
    update: (current: Accounts | undefined) => Accounts | undefined,
    signal: AbortSignal,
  ): Promise<void> => {
    requireProvider(id);
    await store.change(id, update, signal);
    await publishAndRefreshLimits(listing.problems, signal);
  };

  return {
    kind: "api",
    name: "api",
    owns: (id) => !reserved.has(id) && (providers?.some((each) => each.id === id) ?? true),
    list: () => listing,
    watch(changed) {
      watchers.add(changed);
      return () => watchers.delete(changed);
    },
    refresh(signal) {
      const refreshPromise = refreshCatalog(signal);
      initialLoad ??= refreshPromise.catch(() => undefined);
      return refreshPromise;
    },
    async signIn(request: SignIn) {
      const provider = requireProvider(request.provider);
      let account: Account;
      if (request.method === "oauth") {
        const flow = findOAuthFlow(provider);
        if (flow === undefined) {
          throw new Error(`${provider.name} has no account sign-in. Use an API key.`);
        }
        account = {
          id: randomUUIDv7(),
          label: request.label ?? flow.name,
          credential: await flow.login(request, fetcher),
        };
      } else {
        if (!provider.signIn.some((method) => method.method === "api_key")) {
          throw new Error(`${provider.name} takes no API key. Sign in with its account.`);
        }
        const key = (
          await request.ask({
            type: "paste",
            message: `Paste your ${provider.name} API key.`,
            secret: true,
          })
        ).trim();
        if (key === "") throw new Error("No key was pasted.");
        const model = provider.models.at(0);
        const checked = await probeModels(
          {
            address: model?.baseUrl ?? "",
            api: model?.api ?? provider.api,
            key,
            bearer: provider.authHeader,
            headers: await resolveHeaders(model?.headers, env, request.signal),
          },
          fetcher,
          request.signal,
        );
        if (checked.kind === "refused") {
          throw new Error(
            `${provider.name} refused that key, so it wasn't saved. Check it and paste it again.`,
          );
        }
        if (checked.kind === "down") {
          request.show({
            type: "waiting",
            message: `${provider.name} couldn't be reached, so the key wasn't checked.`,
          });
        }
        account = {
          id: randomUUIDv7(),
          label: request.label ?? "API key",
          credential: { type: "api_key", key },
        };
      }
      await changeAccounts(
        provider.id,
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
      await initialLoad;
      const target = providers?.find((each) => each.id === turn.model.provider);
      const resolved = target && resolveModes(target.models, turn.model.id);
      if (resolved === undefined) {
        throw new Error(
          `The model ${turn.model.provider}/${turn.model.id} is no longer offered. Choose another, then send again.`,
        );
      }
      const { model, modes } = resolved;
      const caller = callerFor(model);
      const session = turn.chat.id;
      nameChat(turn, (prompt, titleSignal) =>
        caller.text({ kind: "title", ...prompt }, titleSignal),
      );
      let messages = turn.history.map((entry) => entry.message);
      function summarize(stepSignal: AbortSignal) {
        const { text } = writeHistory(messages, model.contextWindow * BYTES_PER_TOKEN);
        return caller.text(
          { kind: "summary", system: summaryInstructions(turn), text, session },
          stepSignal,
        );
      }
      if (turn.compaction) {
        await turn.compact(await summarize(signal));
        return;
      }
      const system = systemPrompt(turn);
      const tools: Tool[] = [];
      const streaming = new Set<string>();
      const sequentialTools = new Set<string>();
      for (const tool of await turn.tools()) {
        if (tool.exposure === "code") continue;
        tools.push(tool);
        if (tool.streams_input) streaming.add(tool.name);
        if (tool.execution_mode === "sequential") sequentialTools.add(tool.name);
      }
      const expiresSoon = model.api === "anthropic-messages";
      const transcript = await buildTranscript(
        turn.history,
        turn,
        expiresSoon ? ANTHROPIC_CACHE_MS : OTHER_CACHE_MS,
      );
      let waiting: AbortController | undefined;
      let refreshCost = 0;
      // WARNING: Anthropic forgets a prompt five minutes after the last request that used it, so a tool that runs longer would have the whole chat written to the cache again. The same request for one token keeps it.
      const keepCached = async (request: ModelRequest, answered: AbortSignal): Promise<void> => {
        for (let refreshes = 0; refreshes < MAX_CACHE_REFRESHES; refreshes += 1) {
          await sleep(CACHE_REFRESH_MS, undefined, { signal: answered });
          const { failure, usage } = await caller.call({ ...request, maxTokens: 1 }, answered);
          if (failure !== undefined) return;
          refreshCost += usage.cost;
        }
      };
      const showDelta: DeltaHandler = (delta) => {
        const { kind, id, text } = delta;
        if (kind === "tool" || kind === "tool_input") {
          if (kind === "tool_input" && !streaming.has(delta.name)) return;
          turn.progress(id, kind, text, { name: delta.name });
        } else turn.progress(id, kind, text);
      };
      const host: LoopHost = {
        respond(messagesSoFar, stepSignal) {
          const request = {
            system,
            messages: messagesSoFar,
            tools,
            thinking: turn.thinking,
            modes,
            session,
          };
          if (expiresSoon && model.compat?.["forceAdaptiveThinking"] === true) {
            waiting?.abort();
            waiting = new AbortController();
            keepCached(request, waiting.signal).catch(() => undefined);
          }
          return caller.call(request, stepSignal, showDelta);
        },
        retrying(attempt, delayMs, reason) {
          turn.retrying(attempt, delayMs, reason);
        },
        async save(message) {
          const parts = toChatsParts(message);
          if (parts.length > 0) {
            const saved = await turn.append(parts, {
              ...tokenRates(message.usage),
              cost: message.usage.cost + refreshCost,
            });
            refreshCost = 0;
            messages.push(saved.message);
          }
        },
        async callTool(call) {
          const result = await turn.callTool(call.id);
          messages.push(result);
          return toToolResultMessage(result, turn);
        },
        async refuseTool(call, reason) {
          const { message } = await turn.result({ call: call.id, text: reason, outcome: "error" });
          messages.push(message);
          return toToolResultMessage(message, turn);
        },
        async takeSteered() {
          const steered = await turn.take();
          messages.push(...steered.map((entry) => entry.message));
          return extractSteeredUserMessages(steered, turn);
        },
        async compact(stepSignal) {
          turn.progress(`compaction_${randomUUIDv7()}`, "compaction", "");
          const summary = await summarize(stepSignal);
          messages = [(await turn.compact(summary)).message];
          return [summaryMessage(summary)];
        },
      };
      try {
        await runLoop(transcript, host, signal, {
          contextWindow: model.contextWindow,
          sequentialTools,
          clock: options.clock,
        });
      } finally {
        waiting?.abort();
        const cached = limitsCache.get(model.provider);
        if (cached !== undefined) {
          limitsCache.set(model.provider, { fetchedAtMs: 0, limits: cached.limits });
        }
        void refreshUsageLimits();
      }
    },
    refreshLimits: () => refreshUsageLimits(0),
    async close() {
      closed = true;
      shutdownController.abort();
      clearTimeout(reloadTimer);
      fileWatcher?.close();
    },
  };
}

function toModelsModel(model: Model): ModelsModel {
  const thinking = supportedThinkingLevels(model);
  const { cost } = model;
  const isFree =
    !cost.input && !cost.output && !cost.cacheRead && !cost.cacheWrite && !cost.tiers?.length;
  return {
    id: model.id,
    name: model.name,
    context_window: model.contextWindow,
    max_tokens: model.maxTokens,
    images: model.input.includes("image") ? true : undefined,
    thinking: thinking.length === 0 ? undefined : thinking,
    modes: model.modes?.slice(),
    steer: true,
    cost: isFree
      ? undefined
      : {
          ...tokenRates(cost),
          tiers: cost.tiers?.map((tier) => ({
            ...tokenRates(tier),
            input_tokens_above: tier.inputTokensAbove,
          })),
        },
    status: model.status,
  };
}

function tokenRates({ input, output, cacheRead, cacheWrite }: TokenRates) {
  return { input, output, cache_read: cacheRead, cache_write: cacheWrite };
}

function systemPrompt(turn: Turn): string {
  const { sections = [], system, append } = turn.instructions ?? {};
  const folder = turn.chat.folder;
  const prompt: ResourcesSection[] = [
    {
      id: "system-prompt",
      order: 0,
      text: "You are a coding agent running inside Nyte, working in the user's workspace.",
    },
  ];
  if (folder !== undefined) {
    prompt.push({
      id: "cwd",
      order: 100,
      text: `The workspace root is ${folder}. Tool paths are relative to it.`,
    });
  }
  prompt.push(...sections);
  const body =
    system ??
    prompt
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .map((section) => {
        const tag = `${String(section.order).padStart(4, "0")}-${section.id}`;
        return `<${tag}>\n${section.text}\n</${tag}>`;
      })
      .join("\n\n");
  return [body, append ?? ""].filter((part) => part !== "").join("\n\n");
}
