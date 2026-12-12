import type { ApiJSON, ApiJSONObject, Extension } from "@nyte-ai/sdk/server";
import type { Fetch } from "./body.ts";
import { webFetch } from "./fetch.ts";
import {
  fetchParameters,
  SEARCH_PROVIDER_SETTING,
  searchKeySetting,
  searchParameters,
  searchSettings,
  WEB_FETCH_TOOL,
  WEB_SEARCH_TOOL,
} from "./schema.ts";
import type { FetchInput } from "./schema.ts";
import { webSearch } from "./search.ts";

function parseFetchInput(input: ApiJSONObject): FetchInput {
  const fail = () => new Error(`The input doesn't fit ${WEB_FETCH_TOOL}.`);
  const { url, format, timeout } = input;
  if (Object.keys(input).some((k) => !Object.hasOwn(fetchParameters.properties, k))) throw fail();
  if (typeof url !== "string" || url === "") throw fail();
  if (format !== undefined && format !== "markdown" && format !== "text" && format !== "html") {
    throw fail();
  }
  if (timeout !== undefined) {
    if (typeof timeout !== "number" || !(timeout > 0)) throw fail();
    if (timeout > fetchParameters.properties.timeout.maximum) throw fail();
  }
  return { url, format, timeout };
}

function parseSearchInput(input: ApiJSONObject): string {
  const { query } = input;
  if (Object.keys(input).some((k) => !Object.hasOwn(searchParameters.properties, k))) {
    throw new Error(`The input doesn't fit ${WEB_SEARCH_TOOL}.`);
  }
  if (typeof query !== "string" || query.trim() === "") {
    throw new Error(`The input doesn't fit ${WEB_SEARCH_TOOL}.`);
  }
  return query;
}

/**
 * `web_fetch`, and `web_search` through the provider the setting `web.search.provider` names
 * (Parallel unless set), keyed from that provider's secret setting `web.search.key.<id>` or on its
 * keyless route without one. Both send through `fetch` only.
 */
export const webExtension = (
  fetch: Fetch = (input, init) => globalThis.fetch(input, init),
): Extension => {
  let settings: Readonly<Record<string, ApiJSON>> = {};
  const key = (provider: string): string | undefined => {
    const value = settings[searchKeySetting(provider)];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  };

  return {
    manifest: {
      name: "web",
      title: "Web",
      description: "Lets agents search the web and read pages.",
      settings: searchSettings,
      tools: [
        {
          name: WEB_SEARCH_TOOL,
          title: "Search web",
          kind: "fetch",
          subject: "query",
          description: `Search the web for current information. The year is ${new Date().getFullYear()}.`,
          input: searchParameters,
        },
        {
          name: WEB_FETCH_TOOL,
          title: "Fetch page",
          kind: "fetch",
          subject: "url",
          description: "Fetch an http(s) URL as markdown, text or HTML.",
          input: fetchParameters,
        },
      ],
    },
    settings(values) {
      settings = values;
    },
    async tool({ tool, input }, { signal }) {
      if (tool === WEB_FETCH_TOOL) {
        return { output: await webFetch(fetch, parseFetchInput(input), signal) };
      }
      if (tool === WEB_SEARCH_TOOL) {
        const output = await webSearch({
          query: parseSearchInput(input),
          provider: settings[SEARCH_PROVIDER_SETTING],
          key,
          fetch,
          signal,
        });
        return { output };
      }
      throw new Error(`The web extension has no tool ${tool}.`);
    },
  };
};
