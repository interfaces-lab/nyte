import type { highlightRuntime } from "./highlight.deferred.ts";
import type { mermaidRuntime } from "./mermaid.deferred.ts";

export const deferredEntries = {
  highlight: () => import("./highlight.deferred.ts"),
  mermaid: () => import("./mermaid.deferred.ts"),
} as const;

export interface DeferredRuntimes {
  highlight: typeof highlightRuntime;
  mermaid: typeof mermaidRuntime;
}
