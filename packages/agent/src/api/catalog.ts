import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applyModelsJson, readCatalog } from "@nyte-ai/ai/catalog";
import type { Provider } from "@nyte-ai/ai/provider";
import type { ModelsProblem } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { parseJson, str } from "../read.ts";
import { COMPAT_KEYS } from "./types.ts";

/** The catalog's providers, and why the latest copy couldn't be downloaded when it couldn't. */
export interface CatalogDownload {
  /** The latest catalog, or the cached copy when the download failed, or none without either. */
  readonly providers: readonly Provider[];
  readonly error?: Error;
}

export const CATALOG_URL = "https://nyte-catalog.daniel-fu90.workers.dev/v1/catalog.json";
export const MODELS_JSON = "models.json";

const CATALOG_BLOB_NAME = "api/catalog";
const ENV_VAR_PATTERN = /\$\$|\$!|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/gu;
const COMMAND_TIMEOUT_MS = 10_000;
const execFileAsync = promisify(execFile);

/**
 * Downloads the model catalog, asking only for a copy newer than the one cached in the server's
 * blobs, and caches what it downloads. A failed download falls back to the cached copy and
 * carries the error. It throws only when `signal` aborts.
 */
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
              catalog: {
                version: 1,
                providers: providers.map(({ models, ...row }) => ({
                  row,
                  models: models.map((model) => ({
                    ...model,
                    compat: Object.fromEntries(
                      Object.entries(model.compat ?? {}).filter(([key]) =>
                        COMPAT_KEYS.some((each) => each === key),
                      ),
                    ),
                  })),
                })),
              },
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

/**
 * The catalog's providers after the owner's `models.json`, given as the file's text, with what it
 * set that was refused. A file that isn't JSON loads no custom provider, and its problem says
 * where the fault is without quoting it.
 */
export function configureCatalog(
  catalog: readonly Provider[],
  file: string | undefined,
  reserved: ReadonlyMap<string, string>,
): { readonly providers: readonly Provider[]; readonly problems: readonly ModelsProblem[] } {
  let config: unknown;
  try {
    config = file === undefined || file.trim() === "" ? undefined : JSON.parse(file);
  } catch (error) {
    // WARNING: A parser's message quotes the text around the fault, which can be a key. Only where the fault is goes on.
    const location = /\(line \d+ column \d+\)/u.exec(error instanceof Error ? error.message : "");
    return {
      providers: applyModelsJson(catalog, undefined, reserved).providers,
      problems: [
        {
          message: `${MODELS_JSON} isn't valid JSON${location === null ? "" : ` ${location[0]}`}, so no custom provider was loaded.`,
        },
      ],
    };
  }
  return applyModelsJson(catalog, config, reserved);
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
