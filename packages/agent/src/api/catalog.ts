import type { StoreThinking } from "@nyte-ai/sdk/server";
import { list, number, record, strings, text } from "./read.ts";
import type { Json } from "./read.ts";
import { APIS } from "./types.ts";
import type { Api, Cost, Mode, Model, Rates, ThinkingLevels } from "./types.ts";

/** One way to sign in to a provider. */
export type SignInMethod =
  | {
      readonly method: "api_key";
      /** Variables read, in order, when no key is stored. */
      readonly env: readonly string[];
    }
  | {
      readonly method: "oauth";
      /** Which of the engine's sign-in flows: `anthropic` or `chatgpt`. */
      readonly flow: string;
    };

/** A provider Nyte calls itself, with the models a request can be made to. */
export interface ApiProvider {
  readonly id: string;
  readonly name: string;
  /** The wire format its models speak. */
  readonly api: Api;
  readonly signIn: readonly SignInMethod[];
  /** The key `models.json` gives, to resolve when a request is made. Never published. */
  readonly key?: string;
  /** True when the key goes as `Authorization: Bearer` whatever the wire format's own header is. */
  readonly bearer?: boolean;
  readonly models: readonly Model[];
}

export const CATALOG_URL = "https://nyte-catalog.daniel-fu90.workers.dev/v1/catalog.json";

const THINKING: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const MODES: readonly Mode[] = ["fast", "daybreak"];

export function speaks(value: unknown): value is Api {
  return APIS.some((api) => api === value);
}

function rates(value: Json | undefined): Rates {
  return {
    input: number(value?.["input"]) ?? 0,
    output: number(value?.["output"]) ?? 0,
    cacheRead: number(value?.["cacheRead"]) ?? 0,
    cacheWrite: number(value?.["cacheWrite"]) ?? 0,
  };
}

export function readCost(value: unknown, base?: Cost): Cost {
  const given = record(value);

  if (given === undefined) return base ?? rates(undefined);
  const tiers = list(given["tiers"]).flatMap((tier) => {
    const read = record(tier);
    const above = number(read?.["inputTokensAbove"]);

    return above === undefined ? [] : [{ ...rates(read), inputTokensAbove: above }];
  });
  const merged: Rates = { ...(base ?? rates(undefined)), ...definedRates(given) };

  return tiers.length === 0
    ? base?.tiers === undefined
      ? merged
      : { ...merged, tiers: base.tiers }
    : { ...merged, tiers };
}

function definedRates(value: Json): Partial<Rates> {
  const read: Partial<Record<keyof Rates, number>> = {};

  for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
    const rate = number(value[key]);

    if (rate !== undefined) read[key] = rate;
  }

  return read;
}

export function readThinkingLevels(value: unknown): ThinkingLevels | undefined {
  const given = record(value);

  if (given === undefined) return undefined;
  const levels: Partial<Record<StoreThinking, string | null>> = {};

  for (const level of THINKING) {
    const sent = given[level];

    if (typeof sent === "string" || sent === null) levels[level] = sent;
  }

  return levels;
}

export function readModes(value: unknown): Mode[] | undefined {
  const modes = MODES.filter((mode) => list(value).includes(mode));

  return modes.length === 0 ? undefined : modes;
}

function readServiceTiers(value: unknown): Record<string, number> | undefined {
  const given = record(value);

  if (given === undefined) return undefined;
  const tiers: Record<string, number> = {};

  for (const [tier, factor] of Object.entries(given)) {
    if (typeof factor === "number") tiers[tier] = factor;
  }

  return tiers;
}

function readModel(value: unknown, provider: string): Model | undefined {
  const given = record(value);
  const id = text(given?.["id"]);
  const api = given?.["api"];
  const baseUrl = text(given?.["baseUrl"]);

  if (given === undefined || id === undefined || id === "" || !speaks(api)) return undefined;
  if (baseUrl === undefined || baseUrl === "") return undefined;

  return {
    id,
    name: text(given["name"]) ?? id,
    provider,
    api,
    baseUrl,
    reasoning: given["reasoning"] === true,
    thinkingLevels: readThinkingLevels(given["thinkingLevelMap"]),
    images: list(given["input"]).includes("image"),
    cost: readCost(given["cost"]),
    contextWindow: number(given["contextWindow"]) ?? 128_000,
    maxTokens: number(given["maxTokens"]) ?? 16_384,
    headers: strings(given["headers"]),
    compat: record(given["compat"]),
    modes: readModes(given["modes"]),
    serviceTiers: readServiceTiers(given["serviceTiers"]),
    status: text(given["status"]),
  };
}

function readSignIn(value: unknown): SignInMethod[] {
  return list(value).flatMap((entry): SignInMethod[] => {
    const given = record(entry);

    if (given?.["method"] === "api_key") {
      const env = list(given["env"]).filter((name) => typeof name === "string");

      return [{ method: "api_key", env }];
    }

    const flow = text(given?.["flow"]);

    return given?.["method"] === "oauth" && flow !== undefined ? [{ method: "oauth", flow }] : [];
  });
}

/**
 * Reads `catalog.json`, the file Nyte's catalog publishes: every provider with its finished model
 * records. Answers the providers whose wire format the engine speaks, each with the models it can
 * call, or undefined when the file isn't a catalog, so the last good copy stays. A row for an
 * agent, which has no wire format, is no API provider and is left out.
 */
export function readCatalog(value: unknown): ApiProvider[] | undefined {
  const file = record(value);

  if (file?.["version"] !== 1 || !Array.isArray(file["providers"])) return undefined;

  return file["providers"].flatMap((entry): ApiProvider[] => {
    const row = record(record(entry)?.["row"]);
    const id = text(row?.["id"]);
    const api = row?.["api"];

    if (row === undefined || id === undefined || id === "" || !speaks(api)) return [];
    const models = list(record(entry)?.["models"]).flatMap((model) => {
      const read = readModel(model, id);

      return read === undefined ? [] : [read];
    });

    return [{ id, name: text(row["name"]) ?? id, api, signIn: readSignIn(row["signIn"]), models }];
  });
}

/** What the engine keeps of a download, so an unchanged catalog costs one conditional request. */
export interface KeptCatalog {
  readonly etag?: string;
  readonly body: string;
}

/** Where the last good copy of the catalog rests between downloads. */
export interface CatalogStore {
  read(signal?: AbortSignal): Promise<KeptCatalog | undefined>;
  write(kept: KeptCatalog, signal?: AbortSignal): Promise<void>;
}

export interface CatalogDownload {
  readonly providers: readonly ApiProvider[];
  /** Why the download failed, when it did: the providers are then the last good copy's. */
  readonly error?: Error;
}

/**
 * The catalog as it is now: asked for with the kept copy's ETag, so an unchanged one answers 304.
 * A download that fails or isn't a catalog leaves the kept copy in use and says why.
 */
export async function downloadCatalog(
  store: CatalogStore,
  options: { readonly url: string; readonly fetch: typeof fetch; readonly signal: AbortSignal },
): Promise<CatalogDownload> {
  const kept = await store.read(options.signal).catch(() => undefined);
  const keptProviders = kept === undefined ? undefined : parse(kept.body);

  try {
    const response = await options.fetch(options.url, {
      headers:
        kept?.etag === undefined || keptProviders === undefined
          ? {}
          : { "if-none-match": kept.etag },
      signal: options.signal,
    });

    if (response.status === 304 && keptProviders !== undefined) return { providers: keptProviders };
    if (!response.ok) throw new Error(`The model catalog answered ${response.status}.`);

    const body = await response.text();
    const providers = parse(body);

    if (providers === undefined) throw new Error("The model catalog isn't in a shape Nyte reads.");
    await store
      .write({ etag: response.headers.get("etag") ?? undefined, body }, options.signal)
      .catch(() => undefined);

    return { providers };
  } catch (error) {
    options.signal.throwIfAborted();

    return {
      providers: keptProviders ?? [],
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

function parse(body: string): ApiProvider[] | undefined {
  try {
    return readCatalog(JSON.parse(body));
  } catch {
    return undefined;
  }
}
