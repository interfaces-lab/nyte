import { Type } from "typebox";
import { Value } from "typebox/value";
import { configureModels, configureRows } from "../src/catalog/config.ts";
import type { ModelsConfig } from "../src/catalog/config.ts";
import { AgentLaunchSchema } from "../src/catalog/schemas.ts";
import type { CatalogFile } from "../src/catalog/schemas.ts";
import type { ProviderRow } from "../src/plugin.ts";
import { BUILTIN_PROVIDERS } from "../src/rows.ts";
import { CATALOG_FORMATS, readModel, readProvider } from "./models-dev.ts";
import type { ModelsDevProvider } from "./models-dev.ts";

/** models.dev's whole chat catalog in one file, with the ChatGPT plan's list that it hides by default. */
export const MODELS_DEV_API_URL =
  "https://models.dev/experimental/v2.0/api.json?type=chat&include=openai-codex";

/** The ACP registry's published index. https://agentclientprotocol.com/registry */
export const ACP_REGISTRY_URL =
  "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

const RegistrySchema = Type.Object({
  agents: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), name: Type.String() })),
});

export interface CatalogSources {
  /** models.dev's `api.json`: every provider, keyed by id. */
  readonly modelsDev: unknown;
  /** The ACP registry's `registry.json`. */
  readonly registry: unknown;
  /** Nyte's own `models.json`, already checked with `unpublishable`. */
  readonly config: ModelsConfig;
  readonly now: Date;
}

/**
 * `catalog.json`: a row for every models.dev provider with chat models over
 * a wire format Nyte speaks, with its models and Nyte's `models.json`
 * applied, and a row for every agent in the ACP registry. `problems` says
 * what was left out and why.
 */
export function generateCatalog(sources: CatalogSources): {
  readonly catalog: CatalogFile;
  readonly problems: readonly string[];
} {
  const problems: string[] = [];
  const builtin = new Map(BUILTIN_PROVIDERS.map((row) => [row.id, row]));
  const found = new Map<string, { row: ProviderRow; source: ModelsDevProvider }>();

  for (const [id, entry] of Object.entries(objectOrEmpty(sources.modelsDev))) {
    const source = readProvider(entry);

    if (typeof source === "string") {
      problems.push(`${id}: ${source}`);
      continue;
    }

    const row = builtin.get(id) ?? rowFor(source);

    if (row !== undefined) found.set(id, { row, source });
  }

  const providers = configureRows(
    [...found.values()].map((each) => each.row),
    sources.config,
  ).map((row) => {
    const source = found.get(row.id)?.source;
    const format = CATALOG_FORMATS.find((each) => each.api === row.api);
    const read =
      source === undefined || format === undefined
        ? []
        : source.models.flatMap((entry) => readModel(entry, row, format, sources.now) ?? []);
    const address = row.address ?? read[0]?.baseUrl;
    const located = address === undefined ? row : { ...row, address };

    return { row: located, models: configureModels(read, located, sources.config) };
  });
  const ids = new Set(providers.map((each) => each.row.id));

  return {
    catalog: {
      version: 1,
      providers: [...providers, ...readAgents(sources.registry, ids, problems)],
    },
    problems,
  };
}

function objectOrEmpty(value: unknown): object {
  return typeof value === "object" && value !== null ? value : {};
}

function rowFor(source: ModelsDevProvider): ProviderRow | undefined {
  const served = (api: string) => source.models.filter((model) => api in model.api).length;
  const format = CATALOG_FORMATS.filter((each) => served(each.catalogApi) > 0).toSorted(
    (left, right) => served(right.catalogApi) - served(left.catalogApi),
  )[0];

  return format === undefined
    ? undefined
    : {
        id: source.id,
        name: source.name,
        api: format.api,
        signIn: [{ method: "api_key", env: [...source.env] }],
      };
}

function readAgents(
  value: unknown,
  providers: ReadonlySet<string>,
  problems: string[],
): CatalogFile["providers"] {
  if (!Value.Check(RegistrySchema, value)) {
    problems.push("the ACP registry is not of the expected shape");

    return [];
  }

  return value.agents.flatMap((entry) => {
    if (!Value.Check(AgentLaunchSchema, entry)) {
      problems.push(`agent ${entry.id}: no launch information Nyte can read`);

      return [];
    }

    const { version, description, icon, distribution } = entry;
    const agent = {
      version,
      distribution,
      ...(description === undefined ? {} : { description }),
      ...(icon === undefined ? {} : { icon }),
    };
    const id = providers.has(entry.id) ? `${entry.id}-acp` : entry.id;

    return [{ row: { id, name: entry.name, signIn: [], agent }, models: [] }];
  });
}
