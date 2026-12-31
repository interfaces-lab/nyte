import { applyModelsJson } from "../src/catalog.ts";
import type { CatalogFile, Provider } from "../src/provider.ts";
import { BUILTIN_PROVIDERS } from "../src/rows.ts";
import { readProvider } from "./models-dev.ts";

/** The models.dev catalog used for chat models. */
export const MODELS_DEV_API_URL =
  "https://models.dev/experimental/v2.0/api.json?type=chat&include=openai-codex";

interface CatalogSources {
  readonly modelsDev: unknown;
  readonly config: unknown;
  readonly now: Date;
}

/** Applies the shared model settings and reports providers the worker could not read. */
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

  const { modelsDev } = sources;
  const today = sources.now.toISOString().slice(0, 10);
  const entries =
    typeof modelsDev === "object" && modelsDev !== null ? Object.entries(modelsDev) : [];
  for (const [id, entry] of entries) {
    const result = readProvider(entry, builtin.get(id), today);
    if (result.kind === "unreadable") {
      problems.push(`${id}: ${result.message}`);
      unread.push(id);
      continue;
    }
    problems.push(...result.problems.map((problem) => `${id}: ${problem}`));
    if (result.kind === "provider") found.push(result.provider);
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
