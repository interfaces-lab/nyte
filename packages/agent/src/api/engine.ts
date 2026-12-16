import { randomUUIDv7 } from "node:crypto";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
import type { Turn } from "../turn.ts";
import { accountStore, activeAccount } from "./accounts.ts";
import type { Account, Accounts } from "./accounts.ts";
import {
  applyModelsJson,
  CATALOG_URL,
  downloadCatalog,
  expandEnv,
  MODELS_JSON,
  resolveHeaders,
  resolveValue,
} from "./catalog.ts";
import type { ApiProvider } from "./catalog.ts";
import { runLoop } from "./loop.ts";
import type { Clock, LoopHost } from "./loop.ts";
import { OAUTH_FLOWS_BY_ID } from "./oauth.ts";
import type { OAuthFlow } from "./oauth.ts";
import { probeModels } from "./probe.ts";
import type { Probed } from "./probe.ts";
import {
  buildTranscript,
  extractSteeredUserMessages,
  formatTranscriptForSummary,
  summaryMessage,
  titleChat,
  toChatsParts,
  toToolResultMessage,
} from "./transcript.ts";
import { extractText, supportedThinkingLevels } from "./types.ts";
import type {
  Api,
  AssistantMessage,
  Auth,
  DeltaHandler,
  Failure,
  Message,
  Mode,
  Model,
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

const MODE_NAMES: Readonly<Record<Mode, string>> = { fast: "Fast", daybreak: "Daybreak" };
const CHARACTERS_PER_TOKEN = 2;
const RELOAD_DEBOUNCE_MS = 100;
const LIMITS_FRESH_MS = 60_000;

const SUMMARY_INSTRUCTIONS = `You are summarizing a conversation between a user and a coding agent, because it has grown too long for the agent to keep reading. The agent will go on from your summary alone, so write everything it needs and nothing else.

Write:
- What the user asked for, in their words where they matter, and the latest request in full.
- What has been done: files read, created and changed, with their paths, commands run and what they showed.
- What was decided, and why.
- What is still to do, starting with the very next step.

Write plain text. Do not address the user, and do not call any tool.`;

function modeCombinations(modes: readonly Mode[]): Mode[][] {
  return Array.from({ length: 2 ** modes.length - 1 }, (_, index) =>
    modes.filter((_, bit) => Math.floor((index + 1) / 2 ** bit) % 2 === 1),
  );
}

function variantId(baseId: string, modes: readonly Mode[]): string {
  return [baseId, ...modes].join("-");
}

function findModel(
  provider: ApiProvider,
  id: string,
): { readonly model: Model; readonly modes: readonly Mode[] } | undefined {
  const exact = provider.models.find((model) => model.id === id);
  if (exact !== undefined) return { model: exact, modes: [] };
  for (const model of provider.models) {
    const modes = modeCombinations(model.modes ?? []).find(
      (each) => variantId(model.id, each) === id,
    );
    if (modes !== undefined) return { model, modes };
  }
  return undefined;
}

function toModelsModel(model: Model, modes: readonly Mode[]): ModelsModel {
  const thinking = supportedThinkingLevels(model);
  const { cost } = model;
  const isFree =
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

function toPublishedModels(provider: ApiProvider): ModelsModel[] {
  const existingIds = new Set(provider.models.map((model) => model.id));
  return provider.models.flatMap((model) => [
    toModelsModel(model, []),
    ...modeCombinations(model.modes ?? [])
      .filter((modes) => !existingIds.has(variantId(model.id, modes)))
      .map((modes) => toModelsModel(model, modes)),
  ]);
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
  let catalog: readonly ApiProvider[] = [];
  let providers: readonly ApiProvider[] = [];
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

  const findOAuthFlow = (provider: ApiProvider): OAuthFlow | undefined => {
    const method = provider.signIn.find((each) => each.method === "oauth");
    return method?.method === "oauth" ? OAUTH_FLOWS_BY_ID.get(method.flow) : undefined;
  };

  const findEnvApiKey = (provider: ApiProvider): string | undefined => {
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
        models: signedIn ? toPublishedModels(provider) : [],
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
    const configured = applyModelsJson(catalog, fileContent, reserved);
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

  const requireProvider = (id: string): ApiProvider => {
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
    provider: ApiProvider,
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
            log(`${provider.id}: ${errorMessage(error)}`);
            throw expiredSignInFailure(provider.name);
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
      return { via: "api_key", key: stored.credential.key, bearer: provider.bearer, headers };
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
    return { via: "api_key", key, bearer: provider.bearer, headers };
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

  const callModel = async (
    model: Model,
    request: ModelRequest,
    signal: AbortSignal,
    onDelta?: DeltaHandler,
  ): Promise<AssistantMessage> => {
    const auth = await resolveAuth(model, signal);
    const wire = wiresByApi[model.api];
    const response = await wire(model, request, auth, signal, onDelta);
    if (response.failure?.class !== "auth" || auth.via !== "oauth") return response;
    const refreshedAuth = await resolveAuth(model, signal, auth.key);
    return wire(model, request, refreshedAuth, signal, onDelta);
  };

  // WARNING: Titles and summaries think as little as the model allows, or reasoning can use up a title's 64 tokens before it writes any.
  const completeText = async (
    model: Model,
    request: Omit<ModelRequest, "tools" | "thinking">,
    signal: AbortSignal,
  ): Promise<{ readonly text: string; readonly failure?: Failure }> => {
    const thinking = supportedThinkingLevels(model)[0];
    const response = await callModel(model, { ...request, tools: [], thinking }, signal);
    return { text: extractText(response.content).trim(), failure: response.failure };
  };

  const summarizeTranscript = async (
    model: Model,
    turn: Turn,
    transcript: readonly Message[],
    stepSignal: AbortSignal,
    instructions = "",
  ): Promise<string> => {
    const { text: summary, failure } = await completeText(
      model,
      {
        system:
          instructions === ""
            ? SUMMARY_INSTRUCTIONS
            : `${SUMMARY_INSTRUCTIONS}\n\nThe user asked the summary to: ${instructions}`,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: formatTranscriptForSummary(
                  transcript,
                  model.contextWindow * CHARACTERS_PER_TOKEN,
                ),
              },
            ],
          },
        ],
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
    await turn.compact(summary);
    return summary;
  };

  const buildLoopHost = (
    model: Model,
    modes: readonly Mode[],
    turn: Turn,
    system: string,
    tools: readonly Tool[],
  ): LoopHost => {
    const session = turn.chat.id;
    let liveItems = new Map<string, string>();
    const showDelta: DeltaHandler = (kind, index, text) => {
      const blockKey = `${kind}:${index}`;
      const item = liveItems.get(blockKey) ?? `${kind}_${randomUUIDv7()}`;
      liveItems.set(blockKey, item);
      turn.progress(item, kind, text);
    };
    return {
      respond: (transcript, stepSignal) =>
        callModel(
          model,
          { system, messages: transcript, tools, thinking: turn.thinking, modes, session },
          stepSignal,
          showDelta,
        ),
      retrying(attempt, delayMs, reason) {
        liveItems = new Map();
        turn.retrying(attempt, delayMs, reason);
      },
      async save(message) {
        const parts = toChatsParts(message);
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
      callTool: async (call) => toToolResultMessage(await turn.callTool(call.id), turn),
      async refuseTool(call, reason) {
        const result = await turn.result({ call: call.id, text: reason, outcome: "error" });
        return toToolResultMessage(result.message, turn);
      },
      takeSteered: async () => extractSteeredUserMessages(await turn.take(), turn),
      async compact(transcript, stepSignal) {
        turn.progress(`compaction_${randomUUIDv7()}`, "compaction", "");
        return [summaryMessage(await summarizeTranscript(model, turn, transcript, stepSignal))];
      },
    };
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
    provider: ApiProvider,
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
        bearer: provider.bearer,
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
    offered: (id) => toPublishedModels(requireProvider(id)),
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
      const session = turn.chat.id;
      if (turn.untitled === true && turn.compaction === undefined) {
        void titleChat(turn, async (request, titleSignal) => {
          const { text, failure } = await completeText(model, { ...request, session }, titleSignal);
          if (failure !== undefined) throw new Error(failure.message);
          return text;
        }).catch((error: unknown) => {
          log(`naming ${turn.chat.id} failed: ${errorMessage(error)}`);
        });
      }
      if (turn.compaction !== undefined) {
        await summarizeTranscript(
          model,
          turn,
          await buildTranscript(turn.history, turn),
          signal,
          turn.compaction.instructions,
        );
        return;
      }
      const system = systemPrompt(turn);
      const tools = (await turn.tools())
        .filter((tool) => tool.exposure !== "code")
        .map((tool): Tool => ({
          name: tool.name,
          description: tool.description,
          input: tool.input,
        }));
      try {
        await runLoop(
          await buildTranscript(turn.history, turn),
          buildLoopHost(model, modes, turn, system, tools),
          signal,
          { contextWindow: model.contextWindow, clock: options.clock },
        );
      } finally {
        const cached = limitsCache.get(model.provider);
        if (cached !== undefined) {
          limitsCache.set(model.provider, { fetchedAtMs: 0, limits: cached.limits });
        }
        void refreshUsageLimits();
      }
    },
    async close() {
      closed = true;
      shutdownController.abort();
      clearTimeout(reloadTimer);
      fileWatcher?.close();
    },
  };
}
