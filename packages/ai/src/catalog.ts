import { APIS, MODEL_MODES, MODEL_THINKING_LEVELS } from "./model.ts";
import type { Api, Model, ModelCost, ThinkingLevelMap, TokenRates } from "./model.ts";
import type { Provider, SignIn } from "./provider.ts";

/** Something `models.json` set that was refused or left out, and why. It never quotes a value. */
export interface Problem {
  /** The provider it is about, absent when it is about the whole file. */
  readonly provider?: string;
  /** What was refused or left out and why, written for the owner. */
  readonly message: string;
}

type Json = Readonly<Record<string, unknown>>;

const SPOKEN = APIS.join(", ");
const FREE: TokenRates = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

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

function spoken(value: unknown): value is Api {
  return APIS.some((api) => api === value);
}

function textMap(value: unknown): Readonly<Record<string, string>> | undefined {
  const raw = record(value);
  const entries = Object.entries(raw ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );

  return raw === undefined || entries.length < Object.keys(raw).length
    ? undefined
    : Object.fromEntries(entries);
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
  const tiers = list(raw["tiers"]).flatMap((each) => {
    const tier = record(each);
    const above = tier?.["inputTokensAbove"];
    return tier === undefined || typeof above !== "number"
      ? []
      : [{ ...rates(tier, FREE), inputTokensAbove: above }];
  });
  const kept = tiers.length > 0 ? tiers : base.tiers;

  return kept === undefined ? rates(raw, base) : { ...rates(raw, base), tiers: kept };
}

function readThinkingLevels(value: unknown): ThinkingLevelMap | undefined {
  const raw = record(value);

  return raw === undefined
    ? undefined
    : Object.fromEntries(
        MODEL_THINKING_LEVELS.flatMap((level) => {
          const mapped = raw[level];
          return typeof mapped === "string" || mapped === null ? [[level, mapped]] : [];
        }),
      );
}

function readServiceTiers(value: unknown): Readonly<Record<string, number>> | undefined {
  const raw = record(value);

  return raw === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(raw).filter(
          (entry): entry is [string, number] => typeof entry[1] === "number",
        ),
      );
}

function newModel(id: string, provider: string, api: Api, baseUrl: string): Model {
  return {
    id,
    name: id,
    provider,
    api,
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: FREE,
    contextWindow: 128_000,
    maxTokens: 16_384,
  };
}

function patchModel(model: Model, changes: Json | undefined): Model {
  if (changes === undefined) return model;
  const { input, reasoning, modes } = changes;
  const levels = readThinkingLevels(changes["thinkingLevelMap"]);

  return {
    ...model,
    name: text(changes["name"]) ?? model.name,
    reasoning: typeof reasoning === "boolean" ? reasoning : model.reasoning,
    thinkingLevelMap:
      levels === undefined ? model.thinkingLevelMap : { ...model.thinkingLevelMap, ...levels },
    input: Array.isArray(input)
      ? input.includes("image")
        ? ["text", "image"]
        : ["text"]
      : model.input,
    cost: readCost(changes["cost"], model.cost),
    contextWindow: size(changes["contextWindow"]) ?? model.contextWindow,
    maxTokens: size(changes["maxTokens"]) ?? model.maxTokens,
    headers: merged(model.headers, textMap(changes["headers"])),
    compat: merged(model.compat, record(changes["compat"])),
    samplingParams: merged(model.samplingParams, record(changes["samplingParams"])),
    modes: Array.isArray(modes) ? MODEL_MODES.filter((mode) => modes.includes(mode)) : model.modes,
    serviceTiers: readServiceTiers(changes["serviceTiers"]) ?? model.serviceTiers,
    status: text(changes["status"]) ?? model.status,
  };
}

function distinct(models: readonly Model[]): readonly Model[] {
  const byId = new Map(models.map((model) => [model.id, model]));

  return byId.size === models.length ? models : [...byId.values()];
}

function readSignIn(value: unknown): SignIn[] {
  return list(value).flatMap((each): SignIn[] => {
    const raw = record(each);
    const flow = text(raw?.["flow"]);

    if (raw?.["method"] === "api_key") {
      return [
        { method: "api_key", env: list(raw["env"]).filter((name) => typeof name === "string") },
      ];
    }
    return raw?.["method"] === "oauth" && flow !== undefined ? [{ method: "oauth", flow }] : [];
  });
}

/**
 * Reads a published `catalog.json` as the providers Nyte calls, or undefined when it isn't one.
 * A provider or model over a wire format this client doesn't speak, or a model without an
 * address, is left out, and a field the client doesn't know is ignored, so a catalog newer than
 * the client still reads.
 */
export function readCatalog(value: unknown): Provider[] | undefined {
  const file = record(value);
  if (file?.["version"] !== 1 || !Array.isArray(file["providers"])) return undefined;

  return file["providers"].flatMap((entry): Provider[] => {
    const row = record(record(entry)?.["row"]);
    const id = text(row?.["id"]);
    const api = row?.["api"];
    if (row === undefined || id === undefined || !spoken(api)) return [];
    const models = list(record(entry)?.["models"]).flatMap((each): Model[] => {
      const raw = record(each);
      const model = text(raw?.["id"]);
      const modelApi = raw?.["api"];
      const baseUrl = text(raw?.["baseUrl"]);
      return raw === undefined || model === undefined || !spoken(modelApi) || baseUrl === undefined
        ? []
        : [patchModel(newModel(model, id, modelApi, baseUrl), raw)];
    });

    return [{ id, name: text(row["name"]) ?? id, api, signIn: readSignIn(row["signIn"]), models }];
  });
}

/**
 * Applies a `models.json`, in Pi's format, to a catalog's providers. It returns the providers
 * Nyte calls, and a problem for each thing in the file it refused or left out.
 *
 * Each key under `providers` is a provider ID. A key the catalog has changes that provider, and
 * any other key adds a provider, which must list its `models`. On a provider:
 *
 * - `baseUrl`, `headers` and `compat` reach all its models.
 * - `models` adds models, or replaces the catalog's model with the same ID.
 * - `modelOverrides` changes models by ID.
 * - `apiKey` is the key used when none is stored, and `authHeader` sends it as
 *   `Authorization: Bearer`.
 * - `api` on a catalog provider replaces its models with the ones listed.
 *
 * A model or an override sets the fields a catalog model has. `cost`, `headers`, `compat`,
 * `thinkingLevelMap` and `samplingParams` merge field by field, and the rest replace.
 *
 * A provider that can't be called is refused, and the catalog's provider with its ID is dropped
 * too. A model that can't be called is left out. `reserved` maps the IDs a custom provider can't
 * take to what holds them, such as an agent: such an ID is refused, and the catalog's provider
 * with it is dropped. A field of the wrong type is ignored.
 */
export function applyModelsJson(
  catalog: readonly Provider[],
  config: unknown,
  reserved: ReadonlyMap<string, string> = new Map(),
): { readonly providers: Provider[]; readonly problems: Problem[] } {
  const problems: Problem[] = [];
  const byId = new Map(
    catalog.flatMap((provider): [string, Provider][] => {
      if (reserved.has(provider.id)) return [];
      const models = distinct(provider.models);
      return [[provider.id, models === provider.models ? provider : { ...provider, models }]];
    }),
  );
  const entries = config === undefined ? {} : record(record(config)?.["providers"]);

  if (entries === undefined) {
    problems.push({
      message: `models.json has no "providers" object, so no custom provider was loaded.`,
    });
  }

  for (const [id, entry] of Object.entries(entries ?? {})) {
    const holder = reserved.get(id);
    const raw = record(entry);
    const configured =
      holder !== undefined || raw === undefined
        ? undefined
        : configureProvider(id, raw, byId.get(id), problems);

    if (holder !== undefined) {
      problems.push({
        provider: id,
        message: `models.json names a provider "${id}", which is the ID of ${holder}. A custom provider is an API provider and can't take an agent's ID, so it was refused. Give it another ID.`,
      });
    } else if (typeof configured === "object") {
      byId.set(id, configured);
    } else {
      byId.delete(id);
      problems.push({
        provider: id,
        message: `models.json: the provider "${id}" ${configured ?? "isn't an object, so it was refused."}`,
      });
    }
  }

  return { providers: [...byId.values()], problems };
}

function configureProvider(
  id: string,
  raw: Json,
  existing: Provider | undefined,
  problems: Problem[],
): Provider | string {
  const configuredApi = raw["api"];
  if (configuredApi !== undefined && !spoken(configuredApi)) {
    return `uses the wire format ${JSON.stringify(configuredApi)}, which Nyte doesn't speak (it speaks ${SPOKEN}), so it was refused.`;
  }
  const api = configuredApi ?? existing?.api;
  const listed = list(raw["models"]);
  const changesFormat = existing !== undefined && api !== existing.api;
  if (changesFormat && listed.length === 0) {
    return `sets the wire format to ${api}, and the catalog's models of this provider speak ${existing.api}, which don't fit it. List its models under "models", or leave "api" out. It was refused.`;
  }
  if (existing === undefined && listed.length === 0) {
    return `is not in the catalog and lists no models, so there is nothing to call. Give it "models".`;
  }
  const baseUrl = text(raw["baseUrl"]);
  const headers = textMap(raw["headers"]);
  const shared = { headers, compat: record(raw["compat"]) };
  const kept = changesFormat ? [] : (existing?.models ?? []);
  const address = baseUrl ?? kept[0]?.baseUrl;
  const added = listed.flatMap((each): Model[] => {
    const model = record(each);
    const modelId = text(model?.["id"]);
    const modelApi = model?.["api"] ?? api;
    const modelUrl = text(model?.["baseUrl"]) ?? address;
    const leftOut = (reason: string): Model[] => {
      problems.push({
        provider: id,
        message:
          modelId === undefined
            ? `models.json: a model of "${id}" has no "id", so it was left out.`
            : `models.json: the model "${modelId}" of "${id}" ${reason}, so it was left out.`,
      });
      return [];
    };

    if (model === undefined || modelId === undefined) return leftOut("");
    if (modelApi === undefined) {
      return leftOut(`has no wire format: set "api" on it or on the provider`);
    }
    if (!spoken(modelApi)) {
      return leftOut(
        `uses the wire format ${JSON.stringify(modelApi)}, which Nyte doesn't speak (it speaks ${SPOKEN})`,
      );
    }
    if (modelUrl === undefined) {
      return leftOut(`has no address: set "baseUrl" on it or on the provider`);
    }
    return [patchModel(patchModel(newModel(modelId, id, modelApi, modelUrl), shared), model)];
  });
  const overrides = record(raw["modelOverrides"]);
  const models = distinct([
    ...kept.map((model) => patchModel({ ...model, baseUrl: baseUrl ?? model.baseUrl }, shared)),
    ...added,
  ]).map((model) => patchModel(model, record(overrides?.[model.id])));
  const first = models[0];
  if (first === undefined) return "has no model Nyte can call, so it was refused.";

  return {
    ...existing,
    id,
    name: text(raw["name"]) ?? existing?.name ?? id,
    api: api ?? first.api,
    signIn: existing?.signIn ?? [{ method: "api_key", env: [] }],
    address: baseUrl ?? existing?.address,
    headers: merged(existing?.headers, headers),
    key: text(raw["apiKey"]) ?? existing?.key,
    authHeader: raw["authHeader"] === true || existing?.authHeader,
    models,
  };
}

/**
 * Why a `models.json` can't be published to everyone, or undefined when it can: a published one
 * may hold no key, and no header that runs a command or reads a variable on a client's machine.
 */
export function unpublishable(config: unknown): string | undefined {
  for (const [id, entry] of Object.entries(record(record(config)?.["providers"]) ?? {})) {
    const provider = record(entry);
    const headers = [
      provider?.["headers"],
      ...list(provider?.["models"]).map((model) => record(model)?.["headers"]),
      ...Object.values(record(provider?.["modelOverrides"]) ?? {}).map(
        (patch) => record(patch)?.["headers"],
      ),
    ].flatMap((each) => Object.values(record(each) ?? {}));

    if (provider?.["apiKey"] !== undefined) return `${id} sets apiKey`;
    if (headers.some((value) => typeof value === "string" && /^!|\$/u.test(value))) {
      return `${id} has a header with a command or a variable`;
    }
  }

  return undefined;
}
