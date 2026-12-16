import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ModelsProblem, StoreThinking } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { list, nonEmpty, num, parseJson, record, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import { THINKING_LEVELS } from "../thinking.ts";
import { APIS, COMPAT_KEYS, MODES } from "./types.ts";
import type { Api, Mode, Model, ModelPricing, ThinkingLevelMap, TokenRates } from "./types.ts";

type SignInMethod =
  | { readonly method: "api_key"; readonly env: readonly string[] }
  | { readonly method: "oauth"; readonly flow: string };

export interface ApiProvider {
  readonly id: string;
  readonly name: string;
  readonly api: Api;
  readonly signIn: readonly SignInMethod[];
  readonly key?: string;
  readonly bearer?: boolean;
  readonly models: readonly Model[];
}

export interface CatalogDownload {
  readonly providers: readonly ApiProvider[];
  readonly error?: Error;
}

export interface ConfiguredCatalog {
  readonly providers: readonly ApiProvider[];
  readonly problems: readonly ModelsProblem[];
}

type ConfigureProviderResult =
  | { readonly kind: "ok"; readonly provider: ApiProvider }
  | { readonly kind: "refused"; readonly reason: string };

export const CATALOG_URL = "https://nyte-catalog.daniel-fu90.workers.dev/v1/catalog.json";
export const MODELS_JSON = "models.json";

const CATALOG_BLOB_NAME = "api/catalog";
const SUPPORTED_APIS_LABEL = APIS.join(", ");
const ZERO_RATES: TokenRates = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const ENV_VAR_PATTERN = /\$\$|\$!|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/gu;
const COMMAND_TIMEOUT_MS = 10_000;
const execFileAsync = promisify(execFile);

function supportsApi(value: unknown): value is Api {
  return APIS.some((api) => api === value);
}

function readStringMap(value: unknown): Record<string, string> | undefined {
  const raw = record(value);
  if (raw === undefined) return undefined;
  const entries = Object.entries(raw);
  if (!entries.every(([, each]) => typeof each === "string")) return undefined;
  return Object.fromEntries(
    entries.flatMap(([key, each]): [string, string][] =>
      typeof each === "string" ? [[key, each]] : [],
    ),
  );
}

function mergeRecord<V>(
  base: Readonly<Record<string, V>> | undefined,
  extra: Readonly<Record<string, V>> | undefined,
): Record<string, V> | undefined {
  return base === undefined && extra === undefined ? undefined : { ...base, ...extra };
}

function readPositiveNumber(value: unknown): number | undefined {
  const parsed = num(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function readPricing(value: unknown, base: ModelPricing = ZERO_RATES): ModelPricing {
  const raw = record(value);
  if (raw === undefined) return base;
  const parseRates = (source: Json, fallback: TokenRates): TokenRates => ({
    input: num(source["input"]) ?? fallback.input,
    output: num(source["output"]) ?? fallback.output,
    cacheRead: num(source["cacheRead"]) ?? fallback.cacheRead,
    cacheWrite: num(source["cacheWrite"]) ?? fallback.cacheWrite,
  });
  const tiers = list(raw["tiers"]).flatMap((tier) => {
    const parsedTier = record(tier);
    const above = num(parsedTier?.["inputTokensAbove"]);
    return parsedTier === undefined || above === undefined
      ? []
      : [{ ...parseRates(parsedTier, ZERO_RATES), inputTokensAbove: above }];
  });
  const merged = parseRates(raw, base);
  const resolvedTiers = tiers.length > 0 ? tiers : base.tiers;
  return resolvedTiers === undefined ? merged : { ...merged, tiers: resolvedTiers };
}

function readThinkingLevels(value: unknown): ThinkingLevelMap | undefined {
  const raw = record(value);
  if (raw === undefined) return undefined;
  const levels: Partial<Record<StoreThinking, string | null>> = {};
  for (const level of THINKING_LEVELS) {
    const mapped = raw[level];
    if (typeof mapped === "string" || mapped === null) levels[level] = mapped;
  }
  return levels;
}

function readModes(value: unknown): Mode[] | undefined {
  const modes = MODES.filter((mode) => list(value).includes(mode));
  return modes.length === 0 ? undefined : modes;
}

function readServiceTiers(value: unknown): Record<string, number> | undefined {
  const raw = record(value);
  if (raw === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(raw).flatMap(([tier, multiplier]): [string, number][] =>
      typeof multiplier === "number" ? [[tier, multiplier]] : [],
    ),
  );
}

function buildBaseModel(
  id: string,
  provider: string,
  api: Api,
  baseUrl: string,
  headers?: Readonly<Record<string, string>>,
  compat?: Json,
): Model {
  return {
    id,
    name: id,
    provider,
    api,
    baseUrl,
    reasoning: false,
    images: false,
    cost: ZERO_RATES,
    contextWindow: 128_000,
    maxTokens: 16_384,
    headers,
    compat,
  };
}

function patchModel(model: Model, changes: Json | undefined): Model {
  if (changes === undefined) return model;
  const input = changes["input"];
  const levels = readThinkingLevels(changes["thinkingLevelMap"]);
  return {
    ...model,
    name: str(changes["name"]) ?? model.name,
    reasoning: typeof changes["reasoning"] === "boolean" ? changes["reasoning"] : model.reasoning,
    thinkingLevels:
      levels === undefined ? model.thinkingLevels : { ...model.thinkingLevels, ...levels },
    images: Array.isArray(input) ? input.includes("image") : model.images,
    cost: readPricing(changes["cost"], model.cost),
    contextWindow: readPositiveNumber(changes["contextWindow"]) ?? model.contextWindow,
    maxTokens: readPositiveNumber(changes["maxTokens"]) ?? model.maxTokens,
    headers: mergeRecord(model.headers, readStringMap(changes["headers"])),
    compat: mergeRecord(model.compat, record(changes["compat"])),
    params: mergeRecord(model.params, record(changes["samplingParams"])),
    modes: readModes(changes["modes"]) ?? model.modes,
    serviceTiers: readServiceTiers(changes["serviceTiers"]) ?? model.serviceTiers,
    status: str(changes["status"]) ?? model.status,
  };
}

function dedupModels(models: readonly Model[]): Model[] {
  return [...new Map(models.map((model) => [model.id, model])).values()];
}

function readCatalog(value: unknown): ApiProvider[] | undefined {
  const file = record(value);
  if (file?.["version"] !== 1 || !Array.isArray(file["providers"])) return undefined;
  return file["providers"].flatMap((entry): ApiProvider[] => {
    const row = record(record(entry)?.["row"]);
    const id = nonEmpty(row?.["id"]);
    const api = row?.["api"];
    if (row === undefined || id === undefined || !supportsApi(api)) return [];
    const models = list(record(entry)?.["models"]).flatMap((item): Model[] => {
      const raw = record(item);
      const modelId = nonEmpty(raw?.["id"]);
      const modelApi = raw?.["api"];
      const baseUrl = nonEmpty(raw?.["baseUrl"]);
      return raw === undefined ||
        modelId === undefined ||
        !supportsApi(modelApi) ||
        baseUrl === undefined
        ? []
        : [patchModel(buildBaseModel(modelId, id, modelApi, baseUrl), raw)];
    });
    const signIn = list(row["signIn"]).flatMap((item): SignInMethod[] => {
      const raw = record(item);
      if (raw?.["method"] === "api_key") {
        return [{ method: "api_key", env: strings(raw["env"]) }];
      }
      const flow = str(raw?.["flow"]);
      return raw?.["method"] === "oauth" && flow !== undefined ? [{ method: "oauth", flow }] : [];
    });
    return [{ id, name: str(row["name"]) ?? id, api, signIn, models }];
  });
}

const MODEL_FIELDS = [
  "id",
  "api",
  "baseUrl",
  "name",
  "reasoning",
  "thinkingLevelMap",
  "input",
  "cost",
  "contextWindow",
  "maxTokens",
  "headers",
  "samplingParams",
  "modes",
  "serviceTiers",
  "status",
];

function rowAsRead(entry: unknown): Json[] {
  const row = record(record(entry)?.["row"]);

  if (!supportsApi(row?.["api"])) return [];
  const models = list(record(entry)?.["models"]).map((item) => {
    const model = record(item) ?? {};
    const compat = record(model["compat"]) ?? {};

    return {
      ...Object.fromEntries(
        MODEL_FIELDS.flatMap((key) => (key in model ? [[key, model[key]]] : [])),
      ),
      compat: Object.fromEntries(
        COMPAT_KEYS.flatMap((key) => (key in compat ? [[key, compat[key]]] : [])),
      ),
    };
  });

  return [{ row, models }];
}

export async function downloadCatalog(
  link: Link,
  options: { readonly url: string; readonly fetch: typeof fetch; readonly signal: AbortSignal },
): Promise<CatalogDownload> {
  const cachedBlob = await link
    .server(options.signal)
    .then((server) =>
      server.call("blobs.read", { name: CATALOG_BLOB_NAME }, { signal: options.signal }),
    )
    .then((blob) => (blob.value === undefined ? undefined : parseJson(blob.value)))
    .catch(() => undefined);
  const cachedEtag = str(cachedBlob?.["etag"]);
  const cachedProviders = readCatalog(
    cachedBlob?.["catalog"] ?? parseJson(str(cachedBlob?.["body"]) ?? ""),
  );
  try {
    const response = await options.fetch(options.url, {
      headers:
        cachedEtag === undefined || cachedProviders === undefined
          ? {}
          : { "if-none-match": cachedEtag },
      signal: options.signal,
    });
    if (response.status === 304 && cachedProviders !== undefined) {
      return { providers: cachedProviders };
    }
    if (!response.ok) throw new Error(`The model catalog answered ${response.status}.`);
    const catalog = parseJson(await response.text());
    const providers = readCatalog(catalog);
    if (catalog === undefined || providers === undefined) {
      throw new Error("The model catalog isn't in a shape Nyte reads.");
    }
    await link
      .server(options.signal)
      .then((server) =>
        server.call(
          "blobs.write",
          {
            name: CATALOG_BLOB_NAME,
            value: JSON.stringify({
              etag: response.headers.get("etag") ?? undefined,
              catalog: { ...catalog, providers: list(catalog["providers"]).flatMap(rowAsRead) },
            }),
          },
          { signal: options.signal },
        ),
      )
      .catch(() => undefined);
    return { providers };
  } catch (error) {
    options.signal.throwIfAborted();
    return {
      providers: cachedProviders ?? [],
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

export function applyModelsJson(
  catalog: readonly ApiProvider[],
  file: string | undefined,
  reserved: ReadonlyMap<string, string>,
): ConfiguredCatalog {
  const problems: ModelsProblem[] = [];
  const providersById = new Map(
    catalog.map((provider) => {
      const models = dedupModels(provider.models);
      return [
        provider.id,
        models.length === provider.models.length ? provider : { ...provider, models },
      ];
    }),
  );
  for (const id of reserved.keys()) providersById.delete(id);
  for (const [id, entry] of parseModelsFile(file, problems)) {
    const agent = reserved.get(id);
    if (agent !== undefined) {
      problems.push({
        provider: id,
        message: `${MODELS_JSON} names a provider "${id}", which is the ID of ${agent}. A custom provider is an API provider and can't take an agent's ID, so it was refused. Give it another ID.`,
      });
      continue;
    }
    const refuse = (reason: string): void => {
      providersById.delete(id);
      problems.push({ provider: id, message: `${MODELS_JSON}: the provider "${id}" ${reason}` });
    };
    const raw = record(entry);
    if (raw === undefined) {
      refuse("isn't an object, so it was refused.");
      continue;
    }
    const result = configureProvider(id, raw, providersById.get(id), problems);
    if (result.kind === "refused") refuse(result.reason);
    else providersById.set(id, result.provider);
  }
  return { providers: [...providersById.values()], problems };
}

function parseModelsFile(file: string | undefined, problems: ModelsProblem[]): [string, unknown][] {
  if (file === undefined || file.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(file);
  } catch (error) {
    // WARNING: A parser's message quotes the text around the fault, which can be a key. Only where the fault is goes on.
    const location = /\(line \d+ column \d+\)/u.exec(error instanceof Error ? error.message : "");
    problems.push({
      message: `${MODELS_JSON} isn't valid JSON${location === null ? "" : ` ${location[0]}`}, so no custom provider was loaded.`,
    });
    return [];
  }
  const providers = record(record(parsed)?.["providers"]);
  if (providers === undefined) {
    problems.push({
      message: `${MODELS_JSON} has no "providers" object, so no custom provider was loaded.`,
    });
    return [];
  }
  return Object.entries(providers);
}

function configureProvider(
  id: string,
  raw: Json,
  existing: ApiProvider | undefined,
  problems: ModelsProblem[],
): ConfigureProviderResult {
  const configuredApi = raw["api"];
  if (configuredApi !== undefined && !supportsApi(configuredApi)) {
    return {
      kind: "refused",
      reason: `uses the wire format ${JSON.stringify(configuredApi)}, which Nyte doesn't speak (it speaks ${SUPPORTED_APIS_LABEL}), so it was refused.`,
    };
  }
  const api: Api | undefined = supportsApi(configuredApi) ? configuredApi : existing?.api;
  const baseUrl = str(raw["baseUrl"]);
  const headers = readStringMap(raw["headers"]);
  const compat = record(raw["compat"]);
  const configuredModels = list(raw["models"]);
  const changesFormat = existing !== undefined && api !== existing.api;
  if (changesFormat && configuredModels.length === 0) {
    return {
      kind: "refused",
      reason: `sets the wire format to ${api}, and the catalog's models of this provider speak ${existing.api}, which don't fit it. List its models under "models", or leave "api" out. It was refused.`,
    };
  }
  if (existing === undefined && configuredModels.length === 0) {
    return {
      kind: "refused",
      reason: `is not in the catalog and lists no models, so there is nothing to call. Give it "models".`,
    };
  }
  const overrides = record(raw["modelOverrides"]) ?? {};
  const retainedModels = (changesFormat ? [] : (existing?.models ?? [])).map((model) =>
    patchModel(
      {
        ...model,
        baseUrl: baseUrl ?? model.baseUrl,
        headers: mergeRecord(model.headers, headers),
        compat: mergeRecord(model.compat, compat),
      },
      record(overrides[model.id]),
    ),
  );
  const fallbackBaseUrl = baseUrl ?? (changesFormat ? undefined : existing?.models[0]?.baseUrl);
  const addedModels: Model[] = [];
  for (const entry of configuredModels) {
    const rawModel = record(entry);
    const modelId = nonEmpty(rawModel?.["id"]);
    if (rawModel === undefined || modelId === undefined) {
      problems.push({
        provider: id,
        message: `${MODELS_JSON}: a model of "${id}" has no "id", so it was left out.`,
      });
      continue;
    }
    const skipModel = (reason: string): void => {
      problems.push({
        provider: id,
        message: `${MODELS_JSON}: the model "${modelId}" of "${id}" ${reason}, so it was left out.`,
      });
    };
    const modelApi = rawModel["api"] ?? api;
    const modelUrl = nonEmpty(rawModel["baseUrl"]) ?? fallbackBaseUrl;
    if (!supportsApi(modelApi)) {
      skipModel(
        modelApi === undefined
          ? `has no wire format: set "api" on it or on the provider`
          : `uses the wire format ${JSON.stringify(modelApi)}, which Nyte doesn't speak (it speaks ${SUPPORTED_APIS_LABEL})`,
      );
      continue;
    }
    if (modelUrl === undefined || modelUrl === "") {
      skipModel(`has no address: set "baseUrl" on it or on the provider`);
      continue;
    }
    addedModels.push(
      patchModel(buildBaseModel(modelId, id, modelApi, modelUrl, headers, compat), rawModel),
    );
  }
  const models = dedupModels([...retainedModels, ...addedModels]);
  const firstModel = models[0];
  if (firstModel === undefined) {
    return { kind: "refused", reason: `has no model Nyte can call, so it was refused.` };
  }
  return {
    kind: "ok",
    provider: {
      id,
      name: str(raw["name"]) ?? existing?.name ?? id,
      api: api ?? firstModel.api,
      signIn: existing?.signIn ?? [{ method: "api_key", env: [] }],
      key: str(raw["apiKey"]) ?? existing?.key,
      bearer: raw["authHeader"] === true ? true : existing?.bearer,
      models,
    },
  };
}

export function expandEnv(value: string, env: NodeJS.ProcessEnv): string | undefined {
  const resolved = value.replaceAll(ENV_VAR_PATTERN, (token, braced?: string, bare?: string) =>
    token === "$$" ? "$" : token === "$!" ? "!" : (env[braced ?? bare ?? ""] ?? ""),
  );
  return resolved === "" ? undefined : resolved;
}

export async function resolveValue(
  value: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (!value.startsWith("!")) return expandEnv(value, env);
  try {
    const { stdout } = await execFileAsync("/bin/sh", ["-c", value.slice(1)], {
      env,
      signal,
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    });
    const trimmed = stdout.trim();
    return trimmed === "" ? undefined : trimmed;
  } catch {
    throw new Error("A command in models.json failed, so its value couldn't be read.");
  }
}

export async function resolveHeaders(
  headers: Readonly<Record<string, string>> | undefined,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const resolvedHeader = await resolveValue(value, env, signal);
    if (resolvedHeader !== undefined) resolved[name] = resolvedHeader;
  }
  return resolved;
}
