import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { MODEL_MODES } from "../model.ts";
import type { Model } from "../model.ts";
import type { ProviderRow } from "../plugin.ts";

const level = Type.Optional(Type.Union([Type.String(), Type.Null()]));

export const ThinkingLevelMapSchema = Type.Object({
  off: level,
  minimal: level,
  low: level,
  medium: level,
  high: level,
  xhigh: level,
  max: level,
});

const rates = {
  input: Type.Number(),
  output: Type.Number(),
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
};

export const CostSchema = Type.Object({
  ...rates,
  tiers: Type.Optional(Type.Array(Type.Object({ ...rates, inputTokensAbove: Type.Number() }))),
});

const fallback = { provider: Type.String(), model: Type.String() };

const flag = Type.Optional(Type.Boolean());

const compat = {
  supportsDeveloperRole: flag,
  supportsMidConvoSystemMessages: flag,
  supportsMidConvoToolChanges: flag,
  supportsLongCacheRetention: flag,
  supportsStrictMode: flag,
  supportsStrictTools: flag,
  supportsOpenAIGrammarTools: flag,
  supportsAdditionalTools: flag,
  supportsToolSearch: flag,
  supportsExplicitPromptCacheMode: flag,
  supportsEagerToolInputStreaming: flag,
  supportsCacheControlOnTools: flag,
  supportsTemperature: flag,
  supportsToolReferences: flag,
  sendSessionAffinityHeaders: flag,
  forceAdaptiveThinking: flag,
  allowEmptySignature: flag,
};

/** `compat` as a `models.json` writes it: a fallback may leave out its price. */
export const CompatConfigSchema = Type.Object({
  ...compat,
  allowedFallbackModels: Type.Optional(
    Type.Array(Type.Object({ ...fallback, cost: Type.Optional(CostSchema) })),
  ),
});

const HeadersSchema = Type.Record(Type.String(), Type.String());

const InputSchema = Type.Array(Type.Union([Type.Literal("text"), Type.Literal("image")]));

const ModelRecordSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.String(),
  api: Type.String(),
  provider: Type.String(),
  baseUrl: Type.String(),
  family: Type.Optional(Type.String()),
  canonicalId: Type.Optional(Type.String()),
  status: Type.Optional(
    Type.Union([Type.Literal("alpha"), Type.Literal("beta"), Type.Literal("deprecated")]),
  ),
  reasoning: Type.Boolean(),
  modes: Type.Optional(Type.Array(Type.Enum(MODEL_MODES))),
  thinkingLevelMap: Type.Optional(ThinkingLevelMapSchema),
  serviceTiers: Type.Optional(Type.Record(Type.String(), Type.Number())),
  promptCache: Type.Optional(
    Type.Object({ short: Type.Optional(Type.Number()), long: Type.Optional(Type.Number()) }),
  ),
  input: InputSchema,
  cost: CostSchema,
  contextWindow: Type.Number(),
  maxTokens: Type.Number(),
  headers: Type.Optional(HeadersSchema),
  compat: Type.Optional(
    Type.Object({
      ...compat,
      allowedFallbackModels: Type.Optional(
        Type.Array(Type.Object({ ...fallback, cost: CostSchema })),
      ),
    }),
  ),
});

const AgentCommandSchema = Type.Object({
  package: Type.Optional(Type.String()),
  archive: Type.Optional(Type.String()),
  cmd: Type.Optional(Type.String()),
  args: Type.Optional(Type.Array(Type.String())),
  env: Type.Optional(HeadersSchema),
  sha256: Type.Optional(Type.String()),
});

/**
 * How an ACP agent is installed and started, as the ACP registry writes it:
 * through `npx` or `uvx` with a package, or as a binary per platform such as
 * `darwin-aarch64`. https://agentclientprotocol.com/registry
 */
export const AgentLaunchSchema = Type.Object({
  version: Type.String(),
  description: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  distribution: Type.Object({
    npx: Type.Optional(AgentCommandSchema),
    uvx: Type.Optional(AgentCommandSchema),
    binary: Type.Optional(Type.Record(Type.String(), AgentCommandSchema)),
  }),
});

const ProviderRowSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.String(),
  api: Type.Optional(Type.String()),
  address: Type.Optional(Type.String()),
  signIn: Type.Array(
    Type.Union([
      Type.Object({
        method: Type.Literal("api_key"),
        env: Type.Optional(Type.Array(Type.String())),
        key: Type.Optional(Type.String()),
      }),
      Type.Object({ method: Type.Literal("oauth"), flow: Type.String() }),
    ]),
  ),
  headers: Type.Optional(HeadersSchema),
  agent: Type.Optional(AgentLaunchSchema),
});

const CatalogSchema = Type.Object({
  version: Type.Literal(1),
  providers: Type.Array(
    Type.Object({ row: ProviderRowSchema, models: Type.Array(ModelRecordSchema) }),
  ),
});

/**
 * `catalog.json`, the one file Nyte's catalog Worker publishes: a row for
 * every provider and ACP agent, each with its finished model records.
 */
export interface CatalogFile {
  readonly version: 1;
  readonly providers: readonly {
    readonly row: ProviderRow;
    readonly models: readonly Model[];
  }[];
}

/** Reads a published catalog, or undefined when it doesn't fit, so the last good copy stays. */
export function readCatalog(value: unknown): CatalogFile | undefined {
  return Value.Check(CatalogSchema, value) ? value : undefined;
}

/** The launch information of an ACP agent. */
export type AgentLaunch = Static<typeof AgentLaunchSchema>;
