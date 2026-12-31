import { APIS, MODEL_MODES, MODEL_THINKING_LEVELS } from "./model.ts";
import type { Api, Model, ModelCost, ThinkingLevelMap, TokenRates } from "./model.ts";
import type { Provider, SignIn } from "./provider.ts";

interface Problem {
  readonly provider?: string;
  readonly message: string;
}

type Json = Readonly<Record<string, unknown>>;

type Configuration = { kind: "provider"; provider: Provider } | { kind: "refused"; reason: string };

interface Defaults extends Pick<Model, "provider" | "headers" | "compat"> {
  readonly api?: Api;
  readonly baseUrl?: string;
}

/** Reads a catalog file, ignoring providers and models with unsupported formats. */
export function readCatalog(value: unknown): Provider[] | undefined {
  const file = record(value);
  if (file?.version !== 1 || !Array.isArray(file.providers)) return undefined;
  const providers: Provider[] = [];
  for (const entry of file.providers) {
    const source = record(entry);
    const row = record(source?.row);
    const id = text(row?.id);
    const api = format(row?.api);
    if (!row || !id || !api) continue;
    const models = readModels(list(source?.models), { provider: id });
    const signIn = readSignIn(row.signIn);
    providers.push({ id, name: text(row.name) ?? id, api, signIn, models });
  }
  return providers;
}

/** Applies models.json in file order and reports refused providers and models. */
export function applyModelsJson(
  catalog: readonly Provider[],
  config: unknown,
  reserved?: ReadonlyMap<string, string>,
): { readonly providers: Provider[]; readonly problems: Problem[] } {
  const problems: Problem[] = [];
  const byId = new Map<string, Provider>();
  for (const provider of catalog) {
    if (reserved?.has(provider.id)) continue;
    const models = distinct(provider.models);
    byId.set(provider.id, models === provider.models ? provider : { ...provider, models });
  }
  const entries = config === undefined ? {} : record(record(config)?.providers);
  if (!entries) {
    problems.push({
      message: 'models.json has no "providers" object, so no custom provider was loaded.',
    });
  }
  for (const [id, entry] of Object.entries(entries ?? {})) {
    const holder = reserved?.get(id);
    if (holder !== undefined) {
      problems.push({
        provider: id,
        message: `models.json names a provider "${id}", which is the ID of ${holder}. A custom provider is an API provider and can't take an agent's ID, so it was refused. Give it another ID.`,
      });
      continue;
    }
    const result = configureProvider(id, entry, byId.get(id), problems);
    if (result.kind === "provider") byId.set(id, result.provider);
    else {
      byId.delete(id);
      problems.push({
        provider: id,
        message: `models.json: the provider "${id}" ${result.reason}`,
      });
    }
  }
  return { providers: [...byId.values()], problems };
}

/** Reports secrets or dynamic headers that cannot appear in the public catalog. */
export function unpublishable(config: unknown): string | undefined {
  for (const [id, entry] of Object.entries(record(record(config)?.providers) ?? {})) {
    const provider = record(entry);
    if (provider?.apiKey !== undefined) return `${id} sets apiKey`;
    const overrides = Object.values(record(provider?.modelOverrides) ?? {});
    for (const item of [entry, ...list(provider?.models), ...overrides]) {
      const headers = record(record(item)?.headers);
      if (
        headers &&
        Object.values(headers).some((value) => typeof value === "string" && /^!|\$/u.test(value))
      ) {
        return `${id} has a header with a command or a variable`;
      }
    }
  }
  return undefined;
}

function readSignIn(value: unknown): SignIn[] {
  return list(value).flatMap((each): SignIn[] => {
    const raw = record(each);
    if (raw?.method === "api_key") {
      return [{ method: "api_key", env: list(raw.env).filter((name) => typeof name === "string") }];
    }
    const flow = text(raw?.flow);
    return raw?.method === "oauth" && flow ? [{ method: "oauth", flow }] : [];
  });
}

function distinct(models: readonly Model[]): readonly Model[] {
  const byId = new Map<string, Model>();
  for (const model of models) byId.set(model.id, model);
  return byId.size === models.length ? models : [...byId.values()];
}

function refused(reason: string): Configuration {
  return { kind: "refused", reason };
}

function configureProvider(
  id: string,
  entry: unknown,
  existing: Provider | undefined,
  problems: Problem[],
): Configuration {
  const raw = record(entry);
  if (!raw) return refused("isn't an object, so it was refused.");
  const api = raw.api === undefined ? existing?.api : format(raw.api);
  if (raw.api !== undefined && !api) {
    return refused(`${unsupported(raw.api)}, so it was refused.`);
  }
  const listed = list(raw.models);
  const changesFormat = existing !== undefined && api !== existing.api;
  if (!listed.length && changesFormat) {
    return refused(
      `sets the wire format to ${api}, and the catalog's models of this provider speak ${existing.api}, which don't fit it. List its models under "models", or leave "api" out. It was refused.`,
    );
  }
  if (!listed.length && !existing) {
    return refused(
      'is not in the catalog and lists no models, so there is nothing to call. Give it "models".',
    );
  }
  const baseUrl = text(raw.baseUrl);
  const headers = textMap(raw.headers);
  const compat = record(raw.compat);
  const kept = changesFormat ? [] : (existing?.models ?? []);
  const added = readModels(
    listed,
    { provider: id, api, baseUrl: baseUrl ?? kept.at(0)?.baseUrl, headers, compat },
    problems,
  );
  const overrides = record(raw.modelOverrides);
  const models = distinct([
    ...kept.map((model) => ({
      ...model,
      baseUrl: baseUrl ?? model.baseUrl,
      headers: merged(model.headers, headers),
      compat: merged(model.compat, compat),
    })),
    ...added,
  ]).map((model) => patchModel(model, record(overrides?.[model.id])));
  const first = models.at(0);
  if (!first) return refused("has no model Nyte can call, so it was refused.");
  return {
    kind: "provider",
    provider: {
      ...existing,
      id,
      name: text(raw.name) ?? existing?.name ?? id,
      api: api ?? first.api,
      signIn: existing?.signIn ?? [{ method: "api_key", env: [] }],
      address: baseUrl ?? existing?.address,
      headers: merged(existing?.headers, headers),
      key: text(raw.apiKey) ?? existing?.key,
      authHeader: raw.authHeader === true || existing?.authHeader,
      models,
    },
  };
}

const FREE: TokenRates = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const STANDARD = {
  reasoning: false,
  input: ["text"],
  cost: FREE,
  contextWindow: 128_000,
  maxTokens: 16_384,
} as const;

function readModels(
  entries: readonly unknown[],
  defaults: Defaults,
  problems?: Problem[],
): Model[] {
  const models: Model[] = [];
  const { provider, headers, compat } = defaults;
  for (const entry of entries) {
    const raw = record(entry);
    const id = text(raw?.id);
    if (!raw || !id) {
      problems?.push({
        provider,
        message: `models.json: a model of "${provider}" has no "id", so it was left out.`,
      });
      continue;
    }
    const requested = raw.api ?? defaults.api;
    const api = format(requested);
    const baseUrl = text(raw.baseUrl) ?? defaults.baseUrl;
    if (api && baseUrl) {
      const model = { ...STANDARD, id, name: id, provider, api, baseUrl, headers, compat };
      models.push(patchModel(model, raw));
      continue;
    }
    const reason = api
      ? 'has no address: set "baseUrl" on it or on the provider'
      : requested === undefined
        ? 'has no wire format: set "api" on it or on the provider'
        : unsupported(requested);
    problems?.push({
      provider,
      message: `models.json: the model "${id}" of "${provider}" ${reason}, so it was left out.`,
    });
  }
  return models;
}

const SPOKEN = APIS.join(", ");

function unsupported(api: unknown): string {
  return `uses the wire format ${JSON.stringify(api)}, which Nyte doesn't speak (it speaks ${SPOKEN})`;
}

function patchModel(model: Model, changes: Json | undefined): Model {
  if (changes === undefined) return model;
  const { input, reasoning, modes } = changes;

  return {
    ...model,
    name: text(changes.name) ?? model.name,
    reasoning: typeof reasoning === "boolean" ? reasoning : model.reasoning,
    thinkingLevelMap: merged(model.thinkingLevelMap, readThinkingLevels(changes.thinkingLevelMap)),
    input: Array.isArray(input)
      ? input.includes("image")
        ? ["text", "image"]
        : ["text"]
      : model.input,
    cost: readCost(changes.cost, model.cost),
    contextWindow: size(changes.contextWindow) ?? model.contextWindow,
    maxTokens: size(changes.maxTokens) ?? model.maxTokens,
    headers: merged(model.headers, textMap(changes.headers)),
    compat: merged(model.compat, record(changes.compat)),
    samplingParams: merged(model.samplingParams, record(changes.samplingParams)),
    modes: Array.isArray(modes) ? MODEL_MODES.filter((mode) => modes.includes(mode)) : model.modes,
    serviceTiers: readServiceTiers(changes.serviceTiers) ?? model.serviceTiers,
    status: text(changes.status) ?? model.status,
  };
}

function plainObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Json | undefined {
  return plainObject(value) ? value : undefined;
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function size(value: unknown): number | undefined {
  return typeof value === "number" && value > 0 ? value : undefined;
}

function format(value: unknown): Api | undefined {
  return APIS.find((api) => api === value);
}

function textMap(value: unknown): Readonly<Record<string, string>> | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  const entries = Object.entries(raw);
  return entries.every((entry): entry is [string, string] => typeof entry[1] === "string")
    ? Object.fromEntries(entries)
    : undefined;
}

function merged<Value>(
  base: Readonly<Record<string, Value>> | undefined,
  extra: Readonly<Record<string, Value>> | undefined,
): Readonly<Record<string, Value>> | undefined {
  return extra === undefined ? base : { ...base, ...extra };
}

function rates(value: Json, base: TokenRates): TokenRates {
  const rate = (key: keyof TokenRates): number => {
    const each = value[key];
    return typeof each === "number" ? each : base[key];
  };

  return {
    input: rate("input"),
    output: rate("output"),
    cacheRead: rate("cacheRead"),
    cacheWrite: rate("cacheWrite"),
  };
}

function readCost(value: unknown, base: ModelCost): ModelCost {
  const raw = record(value);
  if (raw === undefined) return base;
  const tiers = list(raw.tiers).flatMap((each) => {
    const tier = record(each);
    const above = tier?.inputTokensAbove;
    return tier === undefined || typeof above !== "number"
      ? []
      : [{ ...rates(tier, FREE), inputTokensAbove: above }];
  });
  const kept = tiers.length > 0 ? tiers : base.tiers;

  return kept === undefined ? rates(raw, base) : { ...rates(raw, base), tiers: kept };
}

function readThinkingLevels(value: unknown): ThinkingLevelMap | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  return Object.fromEntries(
    MODEL_THINKING_LEVELS.flatMap((level) => {
      const mapped = raw[level];
      return typeof mapped === "string" || mapped === null ? [[level, mapped]] : [];
    }),
  );
}

function readServiceTiers(value: unknown): Readonly<Record<string, number>> | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, number] => typeof entry[1] === "number"),
  );
}
