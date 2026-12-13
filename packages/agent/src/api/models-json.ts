import type { ModelsProblem } from "@nyte-ai/sdk/server";
import { speaks, readCost, readModes, readThinkingLevels } from "./catalog.ts";
import type { ApiProvider } from "./catalog.ts";
import { list, number, record, strings, text } from "./read.ts";
import type { Json } from "./read.ts";
import { APIS } from "./types.ts";
import type { Api, Model } from "./types.ts";

/** The owner's file of custom providers, in the format of Pi's `models.json`. */
export const MODELS_JSON = "models.json";

export interface Configured {
  /** The catalog's providers and the owner's, as the engine can call them. No model ID twice. */
  readonly providers: readonly ApiProvider[];
  /** What the engine refused in the file, each with what to change. Never holds a key. */
  readonly problems: readonly ModelsProblem[];
}

const SPOKEN = APIS.join(", ");

/**
 * Applies the owner's `models.json` to the catalog's providers.
 *
 * Each key under `providers` is a provider ID. One that is a catalog provider's replaces it: every
 * value it sets applies to the provider and to all of its models, such as the base URL, the key
 * and the headers; `models` adds models, and `modelOverrides` changes ones it has. Any other ID
 * adds a provider, which needs a base URL, a wire format and its own models. A custom provider is
 * always an API provider, so one that takes the ID of an agent is refused before its models are
 * read. One that changes a catalog provider's wire format must bring its own models, because the
 * catalog's speak the old format. Of two models with one ID, the file's is used.
 *
 * `file` is the file's text, or undefined when there is none. `reserved` names each agent's
 * provider ID with what the agent is, for the problem that says so.
 */
export function applyModelsJson(
  catalog: readonly ApiProvider[],
  file: string | undefined,
  reserved: ReadonlyMap<string, string>,
): Configured {
  const problems: ModelsProblem[] = [];
  const byId = new Map(catalog.map((provider) => [provider.id, withoutRepeats(provider)]));

  for (const id of reserved.keys()) byId.delete(id);

  for (const [id, entry] of readFile(file, problems)) {
    const agent = reserved.get(id);

    if (agent !== undefined) {
      problems.push({
        provider: id,
        message: `${MODELS_JSON} names a provider "${id}", which is the ID of ${agent}. A custom provider is an API provider and can't take an agent's ID, so it was refused. Give it another ID.`,
      });

      continue;
    }

    const refuse = (why: string): void => {
      byId.delete(id);
      problems.push({ provider: id, message: `${MODELS_JSON}: the provider "${id}" ${why}` });
    };
    const given = record(entry);

    if (given === undefined) {
      refuse("isn't an object, so it was refused.");

      continue;
    }

    const built = configure(id, given, byId.get(id), problems);

    if (typeof built === "string") refuse(built);
    else byId.set(id, built);
  }

  return { providers: [...byId.values()], problems };
}

function readFile(file: string | undefined, problems: ModelsProblem[]): [string, unknown][] {
  if (file === undefined || file.trim() === "") return [];

  let parsed: unknown;

  try {
    parsed = JSON.parse(file);
  } catch (error) {
    // WARNING: A parser's message quotes the text around the fault, which can be a key. Only where the fault is goes on.
    const where = /\(line \d+ column \d+\)/u.exec(error instanceof Error ? error.message : "");

    problems.push({
      message: `${MODELS_JSON} isn't valid JSON${where === null ? "" : ` ${where[0]}`}, so no custom provider was loaded.`,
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

function configure(
  id: string,
  given: Json,
  existing: ApiProvider | undefined,
  problems: ModelsProblem[],
): ApiProvider | string {
  const named = given["api"];

  if (named !== undefined && !speaks(named)) {
    return `uses the wire format ${JSON.stringify(named)}, which Nyte doesn't speak (it speaks ${SPOKEN}), so it was refused.`;
  }

  const api: Api | undefined = speaks(named) ? named : existing?.api;
  const baseUrl = text(given["baseUrl"]);
  const headers = strings(given["headers"]) ?? {};
  const compat = record(given["compat"]) ?? {};
  const listed = list(given["models"]);
  const changesFormat = existing !== undefined && api !== existing.api;

  if (changesFormat && listed.length === 0) {
    return `sets the wire format to ${api}, and the catalog's models of this provider speak ${existing.api}, which don't fit it. List its models under "models", or leave "api" out. It was refused.`;
  }

  if (existing === undefined && listed.length === 0) {
    return `is not in the catalog and lists no models, so there is nothing to call. Give it "models".`;
  }

  const overrides = record(given["modelOverrides"]) ?? {};
  const kept = (changesFormat ? [] : (existing?.models ?? [])).map((model) =>
    patch(
      {
        ...model,
        baseUrl: baseUrl ?? model.baseUrl,
        headers: { ...model.headers, ...headers },
        compat: { ...model.compat, ...compat },
      },
      record(overrides[model.id]),
    ),
  );
  const address = baseUrl ?? (changesFormat ? undefined : existing?.models[0]?.baseUrl);
  const added: Model[] = [];

  for (const entry of listed) {
    const model = record(entry);
    const modelId = text(model?.["id"]);

    if (model === undefined || modelId === undefined || modelId === "") {
      problems.push({
        provider: id,
        message: `${MODELS_JSON}: a model of "${id}" has no "id", so it was left out.`,
      });

      continue;
    }

    const leftOut = (why: string): void => {
      problems.push({
        provider: id,
        message: `${MODELS_JSON}: the model "${modelId}" of "${id}" ${why}, so it was left out.`,
      });
    };
    const ownApi = model["api"];
    const modelApi = ownApi === undefined ? api : ownApi;
    const modelUrl = text(model["baseUrl"]) ?? address;

    if (!speaks(modelApi)) {
      leftOut(
        modelApi === undefined
          ? `has no wire format: set "api" on it or on the provider`
          : `uses the wire format ${JSON.stringify(modelApi)}, which Nyte doesn't speak (it speaks ${SPOKEN})`,
      );

      continue;
    }

    if (modelUrl === undefined || modelUrl === "") {
      leftOut(`has no address: set "baseUrl" on it or on the provider`);

      continue;
    }

    added.push(
      patch(
        {
          id: modelId,
          name: modelId,
          provider: id,
          api: modelApi,
          baseUrl: modelUrl,
          reasoning: false,
          images: false,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 128_000,
          maxTokens: 16_384,
          headers,
          compat,
        },
        model,
      ),
    );
  }

  const models = withoutRepeats({ models: [...kept, ...added] }).models;
  const first = models[0];

  if (first === undefined) {
    return `has no model Nyte can call, so it was refused.`;
  }

  return {
    id,
    name: text(given["name"]) ?? existing?.name ?? id,
    api: api ?? first.api,
    signIn: existing?.signIn ?? [{ method: "api_key", env: [] }],
    key: text(given["apiKey"]) ?? existing?.key,
    bearer: given["authHeader"] === true ? true : existing?.bearer,
    models,
  };
}

function patch(model: Model, changes: Json | undefined): Model {
  if (changes === undefined) return model;
  const input = changes["input"];
  const levels = readThinkingLevels(changes["thinkingLevelMap"]);

  return {
    ...model,
    name: text(changes["name"]) ?? model.name,
    reasoning: typeof changes["reasoning"] === "boolean" ? changes["reasoning"] : model.reasoning,
    thinkingLevels:
      levels === undefined ? model.thinkingLevels : { ...model.thinkingLevels, ...levels },
    images: Array.isArray(input) ? input.includes("image") : model.images,
    cost: readCost(changes["cost"], model.cost),
    contextWindow: positive(changes["contextWindow"]) ?? model.contextWindow,
    maxTokens: positive(changes["maxTokens"]) ?? model.maxTokens,
    headers: { ...model.headers, ...strings(changes["headers"]) },
    compat: { ...model.compat, ...record(changes["compat"]) },
    params: { ...model.params, ...record(changes["samplingParams"]) },
    modes: readModes(changes["modes"]) ?? model.modes,
  };
}

function positive(value: unknown): number | undefined {
  const read = number(value);

  return read !== undefined && read > 0 ? read : undefined;
}

function withoutRepeats<Held extends { readonly models: readonly Model[] }>(held: Held): Held {
  const byId = new Map<string, Model>();

  for (const model of held.models) byId.set(model.id, model);

  return byId.size === held.models.length ? held : { ...held, models: [...byId.values()] };
}
