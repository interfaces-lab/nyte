import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { MODEL_THINKING_LEVELS } from "../src/model.ts";
import type { Model, ModelCost, ModelCostTier, ThinkingLevelMap } from "../src/model.ts";
import type { Provider, ProviderRow } from "../src/provider.ts";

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

const ApiSchema = Type.Object({ base_url: Type.Optional(Type.String()) });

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

type Source =
  | { kind: "unreadable"; message: string }
  | { kind: "unsupported"; problems: string[] }
  | { kind: "provider"; provider: Provider; problems: string[] };

/** Reads supported chat models, preserving the built-in format or preferring Responses on a tie. */
export function readProvider(
  value: unknown,
  builtin: ProviderRow | undefined,
  today: string,
): Source {
  if (!Value.Check(ProviderSchema, value)) {
    return { kind: "unreadable", message: "not a models.dev provider" };
  }
  const problems: string[] = [];
  const responses: ModelsDevModel[] = [];
  const messages: ModelsDevModel[] = [];
  let valid = 0;
  for (const [id, entry] of Object.entries(value.models)) {
    if (entry.type !== "chat") continue;
    if (!Value.Check(ModelSchema, entry)) {
      problems.push(`model ${id} does not have the expected shape`);
      continue;
    }
    valid++;
    if (Object.hasOwn(entry.api, "responses")) responses.push(entry);
    if (Object.hasOwn(entry.api, "messages")) messages.push(entry);
  }
  if (!valid && problems.length) return { kind: "unreadable", message: problems.join("; ") };
  if (!builtin && !responses.length && !messages.length) return { kind: "unsupported", problems };
  const row: ProviderRow = builtin ?? {
    id: value.id,
    name: value.name,
    api: messages.length > responses.length ? "anthropic-messages" : "openai-responses",
    signIn: [{ method: "api_key", env: value.env }],
  };
  const selected = row.api === "anthropic-messages" ? messages : responses;
  const models = selected.flatMap((model) => readModel(model, row, today) ?? []);
  const address = row.address ?? models.at(0)?.baseUrl;
  return { kind: "provider", provider: { ...row, address, models }, problems };
}

function readModel(entry: ModelsDevModel, row: ProviderRow, today: string): Model | undefined {
  const { api, id: provider, headers } = row;
  const anthropic = api === "anthropic-messages";
  const baseUrl = row.address ?? entry.api[anthropic ? "messages" : "responses"].base_url;
  if (baseUrl === undefined) return undefined;
  const serviceTiers = readServiceTiers(entry, today);
  const { reasoning } = entry.capabilities;
  const cost = readCost(entry);
  const fast = entry.experimental?.modes?.fast;
  const free = cost.input === 0 && cost.output === 0;
  const { id, name, family, status } = entry;
  return {
    id,
    name,
    api,
    provider,
    baseUrl,
    canonicalId: entry.canonical_id ?? `${provider}/${id}`,
    reasoning: reasoning?.supported === true,
    input: entry.modalities.input.some((type) => type.startsWith("image"))
      ? ["text", "image"]
      : ["text"],
    cost,
    contextWindow: entry.limit.context,
    maxTokens: entry.limit.output,
    compat: anthropic
      ? { forceAdaptiveThinking: !!reasoning?.effort?.length && reasoning.budget === undefined }
      : undefined,
    family,
    status: status === "alpha" || status === "beta" || status === "deprecated" ? status : undefined,
    thinkingLevelMap: readThinkingLevels(entry),
    serviceTiers: Object.keys(serviceTiers).length ? serviceTiers : undefined,
    modes:
      fast && (free || Object.hasOwn(serviceTiers, fast.service_tier ?? "fast"))
        ? ["fast"]
        : undefined,
    promptCache: readPromptCache(entry),
    headers,
  };
}

function readThinkingLevels(entry: ModelsDevModel): ThinkingLevelMap | undefined {
  const reasoning = entry.capabilities.reasoning;
  const effort = reasoning?.effort ?? [];

  if (reasoning?.supported !== true || effort.length === 0) return undefined;
  const map: { -readonly [Level in keyof ThinkingLevelMap]: ThinkingLevelMap[Level] } = {};

  if (effort.includes("none")) map.off = "none";
  else if (reasoning.toggle !== true) map.off = null;

  for (const level of MODEL_THINKING_LEVELS) {
    if (level !== "off") map[level] = effort.includes(level) ? level : null;
  }

  return map;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

function readServiceTiers(entry: ModelsDevModel, today: string): Record<string, number> {
  const tiers: Record<string, number> = {};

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
  const cache = entry.capabilities.cache;
  const mode = cache && (cache.explicit || cache.implicit);
  if (!mode || mode === true || !mode.ttl?.length) return undefined;
  const seconds = (duration: string) => {
    const match = /^(\d+)([mh])$/u.exec(duration);
    return match ? Number(match[1]) * (match[2] === "h" ? 3600 : 60) : 0;
  };
  const [first] = mode.ttl;
  const short = seconds(first);
  const long = seconds(mode.ttl.at(-1) ?? first);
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
