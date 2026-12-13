import type { Link } from "../link.ts";
import type { ProviderEngine } from "../providers/provider.ts";

export interface HarnessEngineOptions {
  /** The worker's connection outside a run, for the session checkpoints. */
  readonly link?: Link;
  /** The environment agents are found and started in. The worker's own without it. */
  readonly env?: NodeJS.ProcessEnv;
  /** Takes one line about an agent. Lines go to stderr without it. */
  readonly log?: (line: string) => void;
}

/** Built in a later change. Until then the worker offers no agent of this kind. */
export function harnessEngine(_options: HarnessEngineOptions = {}): ProviderEngine {
  return {
    kind: "harness",
    name: "harness",
    owns: () => false,
    list: () => ({ providers: [], problems: [] }),
    watch: () => () => undefined,
    refresh: async () => undefined,
    run: async () => {
      throw new Error("The harness engine isn't built yet.");
    },
    close: async () => undefined,
  };
}
