import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { hasApi } from "../model-capabilities.ts";
import { MODEL_MODES } from "../model.ts";
import type { AnthropicAllowedFallbackModel, Model } from "../model.ts";
import type { ProviderRow } from "../plugin.ts";
import { CompatConfigSchema, CostSchema, ThinkingLevelMapSchema } from "./schemas.ts";

const fields = {
  name: Type.Optional(Type.String()),
  reasoning: Type.Optional(Type.Boolean()),
  thinkingLevelMap: Type.Optional(ThinkingLevelMapSchema),
  input: Type.Optional(Type.Array(Type.Union([Type.Literal("text"), Type.Literal("image")]))),
  contextWindow: Type.Optional(Type.Number({ minimum: 1 })),
  maxTokens: Type.Optional(Type.Number({ minimum: 1 })),
  modes: Type.Optional(Type.Array(Type.Enum(MODEL_MODES))),
  headers: Type.Optional(Type.Record(Type.String(), Type.String())),
  compat: Type.Optional(CompatConfigSchema),
};

const ModelSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  api: Type.Optional(Type.String()),
  baseUrl: Type.Optional(Type.String()),
  cost: Type.Optional(CostSchema),
  ...fields,
});

const ModelPatchSchema = Type.Object({ cost: Type.Optional(Type.Partial(CostSchema)), ...fields });

const ModelsConfigSchema = Type.Object({
  providers: Type.Record(
    Type.String(),
    Type.Object({
      name: Type.Optional(Type.String()),
      baseUrl: Type.Optional(Type.String()),
      api: Type.Optional(Type.String()),
      apiKey: Type.Optional(Type.String()),
      headers: Type.Optional(Type.Record(Type.String(), Type.String())),
      compat: Type.Optional(CompatConfigSchema),
      models: Type.Optional(Type.Array(ModelSchema)),
      modelOverrides: Type.Optional(Type.Record(Type.String(), ModelPatchSchema)),
    }),
  ),
});

/**
 * Changes to providers and models, in the shape of Pi's `models.json`. Each
 * key under `providers` is a provider id: a known id changes that provider,
 * any other adds one, which needs `baseUrl` and `api`. A provider's `models`
 * adds models, replacing one with the same id; `modelOverrides` changes models
 * it already has, merging `cost`, `compat`, `headers` and `thinkingLevelMap`
 * field by field and replacing every other field. `compat` and `headers` on
 * the provider reach all its models.
 */
export type ModelsConfig = Static<typeof ModelsConfigSchema>;

/** A model added by hand: an id, and any field that differs from the defaults of 128,000 tokens of context and 16,384 of output. */
export type ModelConfig = Static<typeof ModelSchema>;

type ModelPatch = Static<typeof ModelPatchSchema>;

/** Reads a config, or undefined when it doesn't fit. */
export function readModelsConfig(value: unknown): ModelsConfig | undefined {
  return Value.Check(ModelsConfigSchema, value) ? value : undefined;
}

/**
 * Why a config can't be published to everyone, or undefined when it can: a
 * published config may hold no key, and no header that runs a command or
 * reads a variable on the owner's machine.
 */
export function unpublishable(config: ModelsConfig): string | undefined {
  for (const [id, provider] of Object.entries(config.providers)) {
    if (provider.apiKey !== undefined) return `${id} sets apiKey`;
    const headers = [
      provider.headers,
      ...(provider.models ?? []).map((model) => model.headers),
      ...Object.values(provider.modelOverrides ?? {}).map((patch) => patch.headers),
    ].flatMap((each) => Object.values(each ?? {}));

    if (headers.some((value) => value.startsWith("!") || value.includes("$"))) {
      return `${id} has a header with a command or a variable`;
    }
  }

  return undefined;
}

/**
 * The provider rows after `config`: a known id takes the name, address,
 * headers and `apiKey` given, and an unknown id with `api` and `baseUrl` is a
 * new provider. An `apiKey` is used after a key the owner signed in with.
 */
export function configureRows(rows: readonly ProviderRow[], config: ModelsConfig): ProviderRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));

  for (const [id, provider] of Object.entries(config.providers)) {
    const row = byId.get(id);
    const { apiKey, name, baseUrl, headers, api } = provider;

    if (row === undefined && (api === undefined || baseUrl === undefined)) continue;
    const keyed = row?.signIn.find((entry) => entry.method === "api_key");
    const env = keyed?.method === "api_key" ? keyed.env : undefined;

    byId.set(id, {
      id,
      signIn: [],
      ...row,
      name: name ?? row?.name ?? id,
      ...(api === undefined || row !== undefined ? {} : { api }),
      ...(baseUrl === undefined ? {} : { address: baseUrl }),
      ...(headers === undefined ? {} : { headers: { ...row?.headers, ...headers } }),
      ...(apiKey === undefined && row !== undefined
        ? {}
        : {
            signIn: [
              ...(row?.signIn.filter((entry) => entry.method !== "api_key") ?? []),
              {
                method: "api_key",
                ...(env === undefined ? {} : { env }),
                ...(apiKey === undefined ? {} : { key: apiKey }),
              },
            ],
          }),
    });
  }

  return [...byId.values()];
}

/** One provider's models: the catalog's, then the row's own, then `config`. */
export function configureModels(
  catalog: readonly Model[],
  row: ProviderRow,
  config: ModelsConfig,
): Model[] {
  const provider = config.providers[row.id];
  const added = [...(row.models ?? []), ...(provider?.models ?? [])].map((model) =>
    addedModel(model, row),
  );
  const addedIds = new Set(added.map((model) => model.id));
  const result = [...catalog.filter((model) => !addedIds.has(model.id)), ...added];

  if (provider === undefined) return result;
  const shared: ModelPatch = { compat: provider.compat, headers: provider.headers };

  return result.map((model) =>
    patch(patch(model, shared, result), provider.modelOverrides?.[model.id] ?? {}, result),
  );
}

function addedModel(model: ModelConfig, row: ProviderRow): Model {
  const { id, api, baseUrl, cost, ...rest } = model;

  return patch(
    {
      id,
      name: id,
      api: api ?? row.api ?? "agent",
      provider: row.id,
      baseUrl: baseUrl ?? row.address ?? "",
      canonicalId: `${row.id}/${id}`,
      reasoning: false,
      input: ["text"],
      cost: cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: 16_384,
      ...(row.headers === undefined ? {} : { headers: { ...row.headers } }),
    },
    rest,
    [],
  );
}

function patch(model: Model, changes: ModelPatch, models: readonly Model[]): Model {
  const { cost, compat, headers, thinkingLevelMap, ...rest } = changes;
  const patched: Model = {
    ...model,
    ...rest,
    ...(cost === undefined ? {} : { cost: { ...model.cost, ...cost } }),
    ...(headers === undefined ? {} : { headers: { ...model.headers, ...headers } }),
    ...(thinkingLevelMap === undefined
      ? {}
      : { thinkingLevelMap: { ...model.thinkingLevelMap, ...thinkingLevelMap } }),
  };

  if (compat === undefined) return patched;
  const { allowedFallbackModels, ...flags } = compat;

  if (hasApi(patched, "openai-responses")) {
    return { ...patched, compat: { ...patched.compat, ...flags } };
  }

  if (!hasApi(patched, "anthropic-messages")) return patched;
  const fallbacks = allowedFallbackModels?.flatMap((fallback): AnthropicAllowedFallbackModel[] => {
    const cost =
      fallback.cost ??
      models.find(
        (candidate) => candidate.id === fallback.model && candidate.provider === fallback.provider,
      )?.cost;

    return cost === undefined ? [] : [{ provider: fallback.provider, model: fallback.model, cost }];
  });

  return {
    ...patched,
    compat: {
      ...patched.compat,
      ...flags,
      ...(fallbacks === undefined ? {} : { allowedFallbackModels: fallbacks }),
    },
  };
}
