import type { Fetch } from "./body.ts";
import { adapters } from "./providers.ts";
import { DEFAULT_PROVIDER, PROVIDERS } from "./schema.ts";
import type { ShippedProvider } from "./schema.ts";

const TIMEOUT_MS = 25_000;

const HIT_CHARS = 1500;

export interface SearchCall {
  readonly query: string;
  readonly provider: unknown;
  readonly key: (provider: ShippedProvider) => string | undefined;
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
}

/**
 * Searches the web with the chosen provider, or the default one when the choice is unknown, and
 * answers with the hits as Markdown. Each hit's text is cut to about 1500 characters. It gives up
 * after 25 seconds.
 */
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

  if (hits.length === 0) return "No search results found. Try a different query.";

  return hits
    .map(({ url, title, content = "", published }) => {
      const heading = title === undefined || title === "" ? url : title;
      const date =
        published !== undefined && Number.isFinite(published)
          ? `\nPublished: ${new Date(published).toISOString()}`
          : "";
      const space = content.lastIndexOf(" ", HIT_CHARS);
      const text =
        content.length <= HIT_CHARS
          ? content
          : `${content
              .slice(0, space > HIT_CHARS / 2 ? space : HIT_CHARS)
              .replace(/\p{Cs}$/u, "")
              .trimEnd()} …`;

      return `## [${heading}](${url})${date}${text === "" ? "" : `\n\n${text}`}`;
    })
    .join("\n\n");
}
