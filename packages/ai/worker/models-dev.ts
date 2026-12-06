import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { MODEL_THINKING_LEVELS } from "../src/model.ts";
import type {
  AnthropicMessagesCompat,
  Api,
  Model,
  ModelCost,
  ModelCostTier,
  OpenAIResponsesCompat,
  ThinkingLevelMap,
} from "../src/model.ts";
import type { ProviderRow } from "../src/plugin.ts";

const CacheRatesSchema = Type.Object({
  read: Type.Optional(Type.Number()),
  write: Type.Optional(Type.Union([Type.Number(), Type.Record(Type.String(), Type.Number())])),
});

const PriceSchema = Type.Object({
  price: Type.Number(),
  cache: Type.Optional(CacheRatesSchema),
  overrides: Type.Optional(
    Type.Array(
      Type.Object({
        when: Type.Record(Type.String(), Type.Unknown()),
        price: Type.Optional(Type.Number()),
        cache: Type.Optional(CacheRatesSchema),
      }),
    ),
  ),
});

const CacheSchema = Type.Union([
  Type.Boolean(),
  Type.Object({ ttl: Type.Optional(Type.Array(Type.String())) }),
]);

const ApiSchema = Type.Object({
  base_url: Type.Optional(Type.String()),
  capabilities: Type.Optional(
    Type.Object({
      system_updates: Type.Optional(Type.Boolean()),
      tools: Type.Optional(
        Type.Object({
          strict: Type.Optional(Type.Boolean()),
          search: Type.Optional(Type.Boolean()),
          freeform: Type.Optional(Type.Array(Type.String())),
          updates: Type.Optional(Type.Array(Type.String())),
        }),
      ),
    }),
  ),
});

type ModelsDevApi = Static<typeof ApiSchema>;

const ModelSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  type: Type.String(),
  canonical_id: Type.Optional(Type.String()),
  family: Type.Optional(Type.String()),
  status: Type.Optional(Type.String()),
  modalities: Type.Object({ input: Type.Array(Type.String()) }),
  capabilities: Type.Object({
    reasoning: Type.Optional(
      Type.Object({
        supported: Type.Boolean(),
        effort: Type.Optional(Type.Array(Type.String())),
        toggle: Type.Optional(Type.Boolean()),
        budget: Type.Optional(Type.Unknown()),
      }),
    ),
    temperature: Type.Optional(Type.Boolean()),
    system_updates: Type.Optional(Type.Boolean()),
    cache: Type.Optional(
      Type.Union([
        Type.Literal(false),
        Type.Object({ implicit: Type.Optional(CacheSchema), explicit: Type.Optional(CacheSchema) }),
      ]),
    ),
  }),
  limit: Type.Object({ context: Type.Number(), output: Type.Number() }),
  cost: Type.Optional(
    Type.Object({
      text: Type.Optional(
        Type.Object({ input: Type.Optional(PriceSchema), output: Type.Optional(PriceSchema) }),
      ),
      multipliers: Type.Optional(
        Type.Array(
          Type.Object({ when: Type.Record(Type.String(), Type.Unknown()), factor: Type.Unknown() }),
        ),
      ),
    }),
  ),
  api: Type.Record(Type.String(), ApiSchema),
  experimental: Type.Optional(
    Type.Object({
      modes: Type.Optional(
        Type.Record(Type.String(), Type.Object({ service_tier: Type.Optional(Type.String()) })),
      ),
    }),
  ),
});

type ModelsDevModel = Static<typeof ModelSchema>;

const ProviderSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  env: Type.Array(Type.String()),
  models: Type.Record(Type.String(), Type.Object({ type: Type.String() })),
});

/** One models.dev provider, with only its chat models. */
export interface ModelsDevProvider {
  readonly id: string;
  readonly name: string;
  readonly env: readonly string[];
  readonly models: readonly ModelsDevModel[];
}

/**
 * Reads one provider of models.dev's `api.json`, or explains why it doesn't
 * fit. Every chat model must fit, so a change upstream can't silently drop
 * models: the provider is left out and the problem reported.
 */
export function readProvider(value: unknown): ModelsDevProvider | string {
  if (!Value.Check(ProviderSchema, value)) return "not a models.dev provider";
  const models: ModelsDevModel[] = [];

  for (const [id, entry] of Object.entries(value.models)) {
    if (entry.type !== "chat") continue;

    if (!Value.Check(ModelSchema, entry)) return `model ${id} does not have the expected shape`;
    models.push(entry);
  }

  return { id: value.id, name: value.name, env: value.env, models };
}

/** How a wire format appears in models.dev, and the facts it takes from an entry. */
export interface CatalogFormat {
  readonly api: Api;
  /** The key of models.dev's per-model `api` record, such as `messages`. */
  readonly catalogApi: string;
  compat(entry: ModelsDevModel, api: ModelsDevApi): Model["compat"];
}

function cacheTtl(
  entry: ModelsDevModel,
  side: "implicit" | "explicit",
): readonly string[] | undefined {
  const cache = entry.capabilities.cache;
  const value = cache === undefined || cache === false ? undefined : cache[side];

  return value === true
    ? []
    : value === false || value === undefined
      ? undefined
      : (value.ttl ?? []);
}

function systemUpdates(entry: ModelsDevModel, api: ModelsDevApi): boolean {
  return api.capabilities?.system_updates ?? entry.capabilities.system_updates ?? false;
}

function anthropicCompat(entry: ModelsDevModel, api: ModelsDevApi): AnthropicMessagesCompat {
  const tools = api.capabilities?.tools;
  const reasoning = entry.capabilities.reasoning;

  return {
    supportsMidConvoSystemMessages: systemUpdates(entry, api),
    supportsMidConvoToolChanges: (tools?.updates ?? []).length > 0,
    supportsStrictTools: tools?.strict === true,
    supportsTemperature: entry.capabilities.temperature !== false,
    supportsLongCacheRetention: cacheTtl(entry, "explicit")?.includes("1h") === true,
    forceAdaptiveThinking: (reasoning?.effort ?? []).length > 0 && reasoning?.budget === undefined,
  };
}

function responsesCompat(entry: ModelsDevModel, api: ModelsDevApi): OpenAIResponsesCompat {
  const tools = api.capabilities?.tools;
  const explicit = cacheTtl(entry, "explicit");

  return {
    supportsMidConvoSystemMessages: systemUpdates(entry, api),
    supportsStrictMode: tools?.strict === true,
    supportsOpenAIGrammarTools: (tools?.freeform ?? []).some((format) => format !== "text"),
    supportsAdditionalTools: tools?.updates?.includes("add") === true,
    supportsToolSearch: tools?.search === true,
    supportsExplicitPromptCacheMode: explicit !== undefined,
    supportsLongCacheRetention:
      explicit !== undefined || cacheTtl(entry, "implicit")?.includes("24h") === true,
  };
}

/**
 * The wire formats Nyte speaks, in the order a provider's format is picked
 * when it serves more than one. A provider over any other format is left out
 * until a client can call it.
 */
export const CATALOG_FORMATS: readonly CatalogFormat[] = [
  { api: "openai-responses", catalogApi: "responses", compat: responsesCompat },
  { api: "anthropic-messages", catalogApi: "messages", compat: anthropicCompat },
];

/**
 * The model record for one models.dev entry over `format`, or undefined when
 * it isn't served over that format or has no address. Fast mode is offered
 * where its price is known, or where the model is free, as a subscription's
 * models are.
 */
export function readModel(
  entry: ModelsDevModel,
  row: ProviderRow,
  format: CatalogFormat,
  now: Date,
): Model | undefined {
  const served = entry.api[format.catalogApi];
  const baseUrl = row.address ?? served?.base_url;

  if (served === undefined || baseUrl === undefined) return undefined;
  const serviceTiers = readServiceTiers(entry, now);
  const thinkingLevelMap = readThinkingLevels(entry);
  const cost = readCost(entry);
  const fast = entry.experimental?.modes?.fast;
  const free = cost.input === 0 && cost.output === 0;
  const promptCache = readPromptCache(entry);
  const status = entry.status;

  return {
    id: entry.id,
    name: entry.name,
    api: format.api,
    provider: row.id,
    baseUrl,
    canonicalId: entry.canonical_id ?? `${row.id}/${entry.id}`,
    reasoning: entry.capabilities.reasoning?.supported === true,
    input: entry.modalities.input.some((type) => type.startsWith("image"))
      ? ["text", "image"]
      : ["text"],
    cost,
    contextWindow: entry.limit.context,
    maxTokens: entry.limit.output,
    compat: format.compat(entry, served),
    ...(entry.family === undefined ? {} : { family: entry.family }),
    ...(status === "alpha" || status === "beta" || status === "deprecated" ? { status } : {}),
    ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
    ...(Object.keys(serviceTiers).length === 0 ? {} : { serviceTiers }),
    ...(fast !== undefined && (free || serviceTiers[fast.service_tier ?? "fast"] !== undefined)
      ? { modes: ["fast"] }
      : {}),
    ...(promptCache === undefined ? {} : { promptCache }),
    ...(row.headers === undefined ? {} : { headers: { ...row.headers } }),
  };
}

function readThinkingLevels(entry: ModelsDevModel): ThinkingLevelMap | undefined {
  const reasoning = entry.capabilities.reasoning;
  const effort = reasoning?.effort ?? [];

  if (reasoning?.supported !== true || effort.length === 0) return undefined;
  const map: ThinkingLevelMap = {};

  if (effort.includes("none")) map.off = "none";
  else if (reasoning.toggle !== true) map.off = null;

  for (const level of MODEL_THINKING_LEVELS) {
    if (level !== "off") map[level] = effort.includes(level) ? level : null;
  }

  return map;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

function readServiceTiers(entry: ModelsDevModel, now: Date): Partial<Record<string, number>> {
  const tiers: Partial<Record<string, number>> = {};
  const today = now.toISOString().slice(0, 10);

  for (const { when, factor } of entry.cost?.multipliers ?? []) {
    const { service_tier: tier, date, ...rest } = when;
    const multiple = typeof factor === "number" ? factor : field(factor, "text");
    const name = field(tier, "equals");
    const before = field(date, "lt");
    const from = field(date, "gte");

    if (Object.keys(rest).length > 0 || typeof multiple !== "number" || typeof name !== "string") {
      continue;
    }

    if (typeof before === "string" && today >= before) continue;

    if (typeof from === "string" && today < from) continue;
    tiers[name] = multiple;
  }

  return tiers;
}

function readPromptCache(entry: ModelsDevModel): Model["promptCache"] {
  const ttl = (cacheTtl(entry, "explicit") ?? cacheTtl(entry, "implicit") ?? []).map((text) => {
    const match = /^(\d+)([mh])$/u.exec(text);

    return match === null ? 0 : Number(match[1]) * (match[2] === "h" ? 3600 : 60);
  });
  const short = ttl[0];
  const long = ttl.at(-1);

  if (short === undefined || long === undefined) return undefined;

  return long === short ? { short } : { short, long };
}

function readCost(entry: ModelsDevModel): ModelCost {
  const input = entry.cost?.text?.input;
  const output = entry.cost?.text?.output;
  const base = rates(input?.price, input?.cache, output?.price);
  const tiers = (input?.overrides ?? []).flatMap((override): ModelCostTier[] => {
    const above = contextAbove(override.when);

    if (above === undefined) return [];
    const outputPrice = output?.overrides?.find((each) => contextAbove(each.when) === above);

    return [
      {
        ...rates(
          override.price ?? input?.price,
          override.cache ?? input?.cache,
          outputPrice?.price ?? output?.price,
        ),
        inputTokensAbove: above,
      },
    ];
  });

  return tiers.length === 0 ? base : { ...base, tiers };
}

function contextAbove(when: Readonly<Record<string, unknown>>): number | undefined {
  const { context, ...rest } = when;
  const above = field(context, "gt");
  const from = field(context, "gte");

  if (Object.keys(rest).length > 0) return undefined;

  if (typeof above === "number") return above;

  return typeof from === "number" ? from - 1 : undefined;
}

function rates(
  input: number | undefined,
  cache: Static<typeof CacheRatesSchema> | undefined,
  output: number | undefined,
): Omit<ModelCost, "tiers"> {
  const write = cache?.write;

  return {
    input: input ?? 0,
    output: output ?? 0,
    cacheRead: cache?.read ?? 0,
    cacheWrite: typeof write === "number" ? write : (Object.values(write ?? {})[0] ?? 0),
  };
}
