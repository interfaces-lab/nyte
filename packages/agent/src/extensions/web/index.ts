import type { ApiJSON, Extension } from "@nyte-ai/sdk/server";
import { toolInput } from "../../read.ts";
import type { Fetch } from "./body.ts";
import { webFetch } from "./fetch.ts";
import {
  fetchParameters,
  SEARCH_PROVIDER_SETTING,
  searchKeySetting,
  searchParameters,
  searchSections,
  searchSettings,
  WEB_FETCH_TOOL,
  WEB_SEARCH_TOOL,
} from "./schema.ts";
import { webSearch } from "./search.ts";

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
      settings_sections: searchSections,
      tools: [
        {
          name: WEB_SEARCH_TOOL,
          title: "Search web",
          kind: "fetch",
          subject: "query",
          description: `Search the web for current information. Answers with results, each with its URL and an excerpt; read a result in full with web_fetch. This is where to look something up when you don't have its URL. The year is ${new Date().getFullYear()}.`,
          input: searchParameters,
        },
        {
          name: WEB_FETCH_TOOL,
          title: "Fetch page",
          kind: "fetch",
          subject: "url",
          description:
            "Read an http(s) URL as markdown, text or HTML. This is how to open a link: one the owner sends, a web_search result, an article, docs, a GitHub page, a raw file, or a site sent as a design reference, whose html format gives the markup and class names behind the layout. It reads what the server sends, without running the page's scripts or signing in, and cuts long pages. It can't read images or PDFs. For GitHub issues, pull requests and private repositories, the gh command in shell gives more when it is installed.",
          input: fetchParameters,
        },
      ],
    },
    settings(values) {
      settings = values;
    },
    async tool({ tool, input }, { signal }) {
      if (tool === WEB_FETCH_TOOL) {
        return {
          output: await webFetch(fetch, toolInput(input, fetchParameters), signal),
        };
      }
      if (tool === WEB_SEARCH_TOOL) {
        const output = await webSearch({
          query: toolInput(input, searchParameters).query,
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
