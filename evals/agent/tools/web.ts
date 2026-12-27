// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- evals/ is no workspace package, so it has no dependencies to declare.
import { webFetch } from "../../../packages/agent/src/extensions/web/fetch.ts";
import type { AgentSetup } from "../lib/setup.ts";
import { failed, ok, numberField } from "./result.ts";
import type { Tool } from "./result.ts";

/** web_fetch as Nyte runs it, and web_search with the case's canned answer. */
export function webTools(setup: AgentSetup): { fetch: Tool; search: Tool } {
  return {
    async fetch(input) {
      const request = {
        url: String(input["url"]),
        format: readFormat(input["format"]),
        timeout: numberField(input["timeout"]),
      };
      try {
        return ok(await webFetch(fetch, request, new AbortController().signal));
      } catch (error) {
        return failed(error instanceof Error ? error.message : String(error));
      }
    },
    search: () => ok(setup.search ?? "No results."),
  };
}

function readFormat(value: unknown): "markdown" | "text" | "html" | undefined {
  return value === "markdown" || value === "text" || value === "html" ? value : undefined;
}
