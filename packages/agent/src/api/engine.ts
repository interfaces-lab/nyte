import { randomUUIDv7 } from "node:crypto";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Api, Mode, Model } from "@nyte-ai/ai/model";
import type { Provider } from "@nyte-ai/ai/provider";
import type {
  ChatsMessage,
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
import type {
  AddProviderRequest,
  Listed,
  Listing,
  ProbeRequest,
  ProviderEngine,
  SignIn,
} from "../providers/provider.ts";
import { errorMessage, parseJson, record } from "../read.ts";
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
import { failedMessage } from "./wire/http.ts";
import type { OAuthFlow } from "./oauth.ts";
import { probeModels } from "./probe.ts";
import type { Probed } from "./probe.ts";
import {
  buildTranscript,
  extractSteeredUserMessages,
  summaryMessage,
  toChatsParts,
  toToolResultMessage,
} from "./transcript.ts";
import { extractText, supportedThinkingLevels } from "./types.ts";
import type {
  AssistantMessage,
  Auth,
  DeltaHandler,
  Failure,
  ModelRequest,
  Tool,
  Wire,
} from "./types.ts";
import { anthropicWire } from "./wire/anthropic.ts";
import { completionsWire } from "./wire/completions.ts";
import { responsesWire } from "./wire/responses.ts";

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

interface Caller {
  readonly model: Model;
  call(
    request: ModelRequest,
    signal: AbortSignal,
    onDelta?: DeltaHandler,
  ): Promise<AssistantMessage>;
}

const BYTES_PER_TOKEN = 2;
const RELOAD_DEBOUNCE_MS = 100;
const LIMITS_FRESH_MS = 60_000;
const ANTHROPIC_CACHE_MS = 5 * 60_000;
const OTHER_CACHE_MS = 60 * 60_000;
const CACHE_REFRESH_MS = 270_000;
const MAX_CACHE_REFRESHES = 10;

function findModel(
  provider: Provider,
  id: string,
): { readonly model: Model; readonly modes: readonly Mode[] } | undefined {
  return resolveModes(provider.models, id);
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
    modes: model.modes === undefined ? undefined : [...model.modes],
    steer: true,
    cost: isFree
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

function systemPrompt(turn: Turn): string {
  const { sections = [], system, append } = turn.instructions ?? {};
  const folder = turn.chat.folder;
  const builtinSections: ResourcesSection[] = [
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
    [...builtinSections, ...sections]
      .toSorted((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .map((section) => {
        const tag = `${String(section.order).padStart(4, "0")}-${section.id}`;
        return `<${tag}>\n${section.text}\n</${tag}>`;
      })
      .join("\n\n");
  return [body, append ?? ""].filter((part) => part !== "").join("\n\n");
}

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
  let providers: readonly Provider[] = [];
  let listing: Listing = { providers: [], problems: [] };
  let initialLoad: Promise<void> | undefined;
  let fileWatcher: FSWatcher | undefined;
  let reloadTimer: NodeJS.Timeout | undefined;
  let closed = false;
  let configuredOnce = false;

  const wiresByApi: Readonly<Record<Api, Wire>> = {
    "anthropic-messages": anthropicWire(fetcher),
    "openai-responses": responsesWire(fetcher),
    "openai-completions": completionsWire(fetcher),
  };

  const findOAuthFlow = (provider: Provider): OAuthFlow | undefined => {
    const method = provider.signIn.find((each) => each.method === "oauth");
    return method?.method === "oauth" ? OAUTH_FLOWS_BY_ID.get(method.flow) : undefined;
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

  const buildListedProviders = (accountsByProvider: Readonly<Record<string, Accounts>>): Listed[] =>
    providers.map((provider): Listed => {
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
    const accountsByProvider = await store
      .all(signal)
      .catch((): Readonly<Record<string, Accounts>> => ({}));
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
    configuredOnce = true;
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
    const found = providers.find((each) => each.id === id);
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
    for (const provider of providers) {
      const flow = findOAuthFlow(provider);
      const baseUrl = provider.models[0]?.baseUrl;
      const cached = limitsCache.get(provider.id);
      if (flow === undefined || baseUrl === undefined) continue;
      if (cached !== undefined && Date.now() - cached.fetchedAtMs < staleMs) continue;
      limitsCache.set(provider.id, { fetchedAtMs: Date.now(), limits: cached?.limits });
      try {
        const stored = activeAccount(await store.read(provider.id, shutdownController.signal));
        if (stored?.credential.type !== "oauth") continue;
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

  const callerFor = (model: Model): Caller => {
    let auth: Auth | undefined;
    const send = async (
      request: ModelRequest,
      signal: AbortSignal,
      onDelta: DeltaHandler | undefined,
    ): Promise<AssistantMessage> => {
      auth ??= await resolveAuth(model, signal);
      const used = auth;
      const wire = wiresByApi[model.api];
      const response = await wire(model, request, used, signal, onDelta);
      if (response.failure?.class !== "auth") return response;
      auth = undefined;
      auth = await resolveAuth(model, signal, used.via === "oauth" ? used.key : undefined);
      return wire(model, request, auth, signal, onDelta);
    };
    return {
      model,
      call: (request, signal, onDelta) =>
        send(request, signal, onDelta).catch((error: unknown) => {
          if (!(error instanceof RunFailure && error.failure === "network")) throw error;
          return failedMessage(model, { class: "network", message: error.message });
        }),
    };
  };

  // WARNING: Titles and summaries think as little as the model allows, or reasoning can use up a title's 64 tokens before it writes any.
  const completeText = async (
    caller: Caller,
    request: Omit<ModelRequest, "tools" | "thinking">,
    signal: AbortSignal,
  ): Promise<{ readonly text: string; readonly failure?: Failure }> => {
    const thinking = supportedThinkingLevels(caller.model)[0];
    const response = await caller.call({ ...request, tools: [], thinking }, signal);
    return { text: extractText(response.content).trim(), failure: response.failure };
  };

  const summarize = async (
    caller: Caller,
    turn: Turn,
    messages: readonly ChatsMessage[],
    stepSignal: AbortSignal,
  ): Promise<string> => {
    const { text: transcript } = writeHistory(
      messages,
      caller.model.contextWindow * BYTES_PER_TOKEN,
    );
    const { text: summary, failure } = await completeText(
      caller,
      {
        system: summaryInstructions(turn),
        messages: [{ role: "user", content: [{ type: "text", text: transcript }] }],
        session: turn.chat.id,
      },
      stepSignal,
    );
    if (failure !== undefined || summary === "") {
      throw new RunFailure(
        failure?.class ?? "provider",
        `The chat couldn't be summarized: ${failure?.message ?? "the model wrote no summary"}`,
      );
    }
    return summary;
  };

  const changeAccounts = async (
    id: string,
    update: (current: Accounts | undefined) => Accounts | undefined,
    signal: AbortSignal,
  ): Promise<void> => {
    requireProvider(id);
    await store.change(id, update, signal);
    await publishAndRefreshLimits(listing.problems, signal);
  };

  const probeProvider = async (
    provider: Provider,
    key: string | undefined,
    signal: AbortSignal,
  ): Promise<Probed> => {
    const firstModel = provider.models[0];
    const headers = await resolveHeaders(firstModel?.headers, env, signal);
    return probeModels(
      {
        address: firstModel?.baseUrl ?? "",
        api: firstModel?.api ?? provider.api,
        key,
        bearer: provider.authHeader,
        headers,
      },
      fetcher,
      signal,
    );
  };

  const probe = async (request: ProbeRequest, signal: AbortSignal): Promise<readonly string[]> => {
    const key =
      request.key === undefined ? undefined : await resolveValue(request.key, env, signal);
    const target = request.provider === undefined ? undefined : requireProvider(request.provider);
    const probed =
      target === undefined
        ? await probeModels(
            { address: request.address ?? "", api: request.api ?? "openai-completions", key },
            fetcher,
            signal,
          )
        : await probeProvider(target, key, signal);
    const name = target?.name ?? request.address;
    if (probed.kind === "refused") throw new Error(`${name} refused that key.`);
    if (probed.kind === "unreadable") {
      throw new Error(`${name}'s list of models couldn't be read: ${probed.message}.`);
    }
    return probed.models;
  };

  const addProvider = async (
    request: AddProviderRequest,
    signal: AbortSignal,
  ): Promise<{ readonly provider: string; readonly file: string }> => {
    const name = request.name.trim();
    const id = name
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-|-$/gu, "");
    if (id === "") throw new Error("Give the provider a name with a letter or a digit in it.");
    if (
      reserved.has(id) ||
      catalog.some((each) => each.id === id) ||
      providers.some((each) => each.id === id)
    ) {
      throw new Error(`A provider ${id} is already there. Give this one another name.`);
    }
    const file = path.join(home, MODELS_JSON);
    const raw = await readFile(file, "utf8").catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
      throw error;
    });
    const parsed = raw.trim() === "" ? {} : parseJson(raw);
    if (parsed === undefined) {
      throw new Error(
        `${MODELS_JSON} isn't valid JSON, so Nyte won't write to it. Fix it, then add the provider again.`,
      );
    }
    const key = request.key?.trim() ?? "";
    const isKeyReference = key.startsWith("$") || key.startsWith("!");
    const entry = {
      name,
      baseUrl: request.address.trim(),
      api: request.api,
      apiKey: isKeyReference ? key : key === "" ? "none" : undefined,
      models: request.models.map((model) => ({ id: model })),
    };
    const written = { ...parsed, providers: { ...record(parsed["providers"]), [id]: entry } };
    await mkdir(home, { recursive: true });
    await writeFile(file, `${JSON.stringify(written, null, 2)}\n`);
    await reloadModelsConfig(signal);
    if (!isKeyReference && key !== "") {
      await changeAccounts(
        id,
        () => {
          const account: Account = {
            id: randomUUIDv7(),
            label: "API key",
            credential: { type: "api_key", key },
          };
          return { active: account.id, accounts: [account] };
        },
        signal,
      );
    }
    return { provider: id, file };
  };

  return {
    kind: "api",
    name: "api",
    owns: (id) =>
      !reserved.has(id) && (!configuredOnce || providers.some((each) => each.id === id)),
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
        const checked = await probeProvider(provider, key, request.signal);
        if (checked.kind === "refused") {
          throw new Error(
            `${provider.name} refused that key, so it wasn't saved. Check it and paste it again.`,
          );
        }
        if (checked.kind === "unreadable" && checked.down === true) {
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
    offered: (id) => requireProvider(id).models.map(toModelsModel),
    probe,
    addProvider,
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
      const targetProvider = providers.find((each) => each.id === turn.model.provider);
      const resolved =
        targetProvider === undefined ? undefined : findModel(targetProvider, turn.model.id);
      if (resolved === undefined) {
        throw new Error(
          `The model ${turn.model.provider}/${turn.model.id} is no longer offered. Choose another, then send again.`,
        );
      }
      const { model, modes } = resolved;
      const caller = callerFor(model);
      const session = turn.chat.id;
      nameChat(turn, async ({ system, text: asked }, titleSignal) => {
        const { text, failure } = await completeText(
          caller,
          {
            system,
            messages: [{ role: "user", content: [{ type: "text", text: asked }] }],
            maxTokens: 64,
          },
          titleSignal,
        );
        if (failure !== undefined) throw new Error(failure.message);
        return text;
      });
      let messages = turn.history.map((entry) => entry.message);
      if (turn.compaction !== undefined) {
        await turn.compact(await summarize(caller, turn, messages, signal));
        return;
      }
      const system = systemPrompt(turn);
      const offered = (await turn.tools()).filter((tool) => tool.exposure !== "code");
      const tools = offered.map((tool): Tool => ({
        name: tool.name,
        description: tool.description,
        input: tool.input,
      }));
      const streaming = new Set(
        offered.filter((tool) => tool.streams_input === true).map((tool) => tool.name),
      );
      const sequentialTools = new Set(
        offered.filter((tool) => tool.execution_mode === "sequential").map((tool) => tool.name),
      );
      const expiresSoon = model.api === "anthropic-messages";
      const transcript = await buildTranscript(
        turn.history,
        turn,
        expiresSoon ? ANTHROPIC_CACHE_MS : OTHER_CACHE_MS,
      );
      let liveItems = new Map<string, string>();
      let waiting = new AbortController();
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
      const showDelta: DeltaHandler = (kind, index, text, call) => {
        if (call !== undefined) {
          if (text === "") turn.progress(call.id, "tool", "", { name: call.name });
          else if (streaming.has(call.name)) {
            turn.progress(call.id, "tool_input", text, { name: call.name });
          }
          return;
        }
        const blockKey = `${kind}:${index}`;
        const item = liveItems.get(blockKey) ?? `${kind}_${randomUUIDv7()}`;
        liveItems.set(blockKey, item);
        turn.progress(item, kind, text);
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
          waiting.abort();
          waiting = new AbortController();
          if (expiresSoon && model.compat?.["forceAdaptiveThinking"] === true) {
            keepCached(request, waiting.signal).catch(() => undefined);
          }
          return caller.call(request, stepSignal, showDelta);
        },
        retrying(attempt, delayMs, reason) {
          liveItems = new Map();
          turn.retrying(attempt, delayMs, reason);
        },
        async save(message) {
          const parts = toChatsParts(message);
          liveItems = new Map();
          if (parts.length > 0) {
            const saved = await turn.append(parts, {
              input: message.usage.input,
              output: message.usage.output,
              cache_read: message.usage.cacheRead,
              cache_write: message.usage.cacheWrite,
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
          const summary = await summarize(caller, turn, messages, stepSignal);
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
        waiting.abort();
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
