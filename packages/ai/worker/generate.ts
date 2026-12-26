import { applyModelsJson } from "../src/catalog.ts";
import type { CatalogFile, Provider, ProviderRow } from "../src/provider.ts";
import { BUILTIN_PROVIDERS } from "../src/rows.ts";
import { CATALOG_FORMATS, readModel, readProvider } from "./models-dev.ts";
import type { ModelsDevProvider } from "./models-dev.ts";

export const MODELS_DEV_API_URL =
  "https://models.dev/experimental/v2.0/api.json?type=chat&include=openai-codex";

export interface CatalogSources {
  readonly modelsDev: unknown;
  readonly config: unknown;
  readonly now: Date;
}

export function generateCatalog(sources: CatalogSources): {
  readonly catalog: CatalogFile;
  readonly problems: readonly string[];
  readonly refused: readonly string[];
  readonly unread: readonly string[];
} {
  const problems: string[] = [];
  const unread: string[] = [];
  const builtin = new Map(BUILTIN_PROVIDERS.map((row) => [row.id, row]));
  const found: Provider[] = [];

  for (const [id, entry] of Object.entries(objectOrEmpty(sources.modelsDev))) {
    const source = readProvider(entry);

    if (typeof source === "string") {
      problems.push(`${id}: ${source}`);
      unread.push(id);
      continue;
    }
    problems.push(...source.problems.map((problem) => `${id}: ${problem}`));

    const row = builtin.get(id) ?? rowFor(source);
    const format = CATALOG_FORMATS.find((each) => each.api === row?.api);

    if (row?.api === undefined || format === undefined) continue;
    const models = source.models.flatMap(
      (model) => readModel(model, row, format, sources.now) ?? [],
    );
    const address = row.address ?? models[0]?.baseUrl;

    found.push({ ...row, api: row.api, ...(address === undefined ? {} : { address }), models });
  }

  if (found.length === 0) {
    throw new Error(`No provider of models.dev can be read: ${problems.slice(0, 5).join("; ")}`);
  }

  const configured = applyModelsJson(found, sources.config);
  const providers = configured.providers.map(
    ({ id, name, api, address, signIn, headers, models }) => ({
      row: { id, name, api, address, signIn, headers },
      models,
    }),
  );

  return {
    catalog: { version: 1, providers },
    problems,
    refused: configured.problems.map((problem) => problem.message),
    unread,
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
