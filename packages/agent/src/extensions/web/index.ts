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
          description: `Search the web. Answers with URLs and excerpts; web_fetch reads one in full. The year is ${new Date().getFullYear()}.`,
          input: searchParameters,
        },
        {
          name: WEB_FETCH_TOOL,
          title: "Fetch page",
          kind: "fetch",
          subject: "url",
          description:
            "Read a URL as markdown, text or HTML, without running its scripts or signing in. Use it for any link the owner sends. It can't read images or PDFs. For GitHub issues, pull requests and private repositories, use gh in shell.",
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
