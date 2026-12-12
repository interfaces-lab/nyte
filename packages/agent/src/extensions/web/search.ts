import type { Fetch } from "./body.ts";
import { adapters } from "./providers.ts";
import { DEFAULT_PROVIDER, PROVIDERS } from "./schema.ts";
import type { SearchResult, ShippedProvider } from "./schema.ts";

const TIMEOUT_MS = 25_000;

export interface SearchCall {
  readonly query: string;
  /** The provider setting's value; anything not shipped falls back to Parallel. */
  readonly provider: unknown;
  readonly key: (provider: ShippedProvider) => string | undefined;
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
}

/** Searches with the chosen provider and answers with the hits as markdown for the model. */
export async function webSearch({
  query,
  provider: chosen,
  key,
  fetch,
  signal,
}: SearchCall): Promise<string> {
  const provider =
    PROVIDERS.find((candidate) => candidate.id === chosen) ??
    PROVIDERS.find((candidate) => candidate.id === DEFAULT_PROVIDER) ??
    PROVIDERS[0];
  const deadline = AbortSignal.timeout(TIMEOUT_MS);

  const hits = await adapters[provider.id]({
    query,
    key: key(provider.id),
    fetch,
    signal: AbortSignal.any([signal, deadline]),
  }).catch((error: unknown) => {
    if (deadline.aborted && !signal.aborted) {
      throw new Error(`${provider.name} didn't answer within ${TIMEOUT_MS / 1000} s.`, {
        cause: error,
      });
    }

    throw error;
  });

  const results = hits.map(clean);

  return results.length === 0
    ? "No search results found. Try a different query."
    : results
        .map((hit) => {
          const published =
            hit.published === undefined
              ? ""
              : `\nPublished: ${new Date(hit.published).toISOString()}`;

          return `## [${hit.title ?? hit.url}](${hit.url})${published}${hit.content === undefined ? "" : `\n\n${hit.content}`}`;
        })
        .join("\n\n");
}

function clean(hit: SearchResult): SearchResult {
  return {
    url: hit.url,
    ...(hit.title !== undefined && hit.title !== "" ? { title: hit.title } : {}),
    ...(hit.content !== undefined && hit.content !== "" ? { content: hit.content } : {}),
    ...(hit.published !== undefined && Number.isFinite(hit.published)
      ? { published: hit.published }
      : {}),
  };
}
