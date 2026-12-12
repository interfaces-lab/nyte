import { toolOutput, toolStatus } from "./tool-words.ts";
import type { ToolMessage, ToolStatus, ToolVerbs } from "./tool-words.ts";
import type { ToolPartState } from "./work-to-messages.ts";

/** What a tool call's line shows, as {@linkcode toolFacts} reads it. */
export interface ToolFacts {
  readonly status: ToolStatus;
  readonly running: boolean;
  readonly output: string;
  readonly durationMs: number | undefined;
  readonly verb: string | undefined;
}

/** When a tool line shows output: once settled, or its progress while it runs. */
export type OutputPolicy = "settled" | "progress-while-running" | "progress-while-unsettled";

/** Reads a tool call's status, output, duration and verb. */
export function toolFacts(
  message: ToolMessage,
  {
    state = message.state,
    verbs,
    output = "settled",
  }: {
    readonly state?: ToolPartState;
    readonly verbs?: ToolVerbs;
    readonly output?: OutputPolicy;
  } = {},
): ToolFacts {
  const status = toolStatus(message);
  const running = status.tense === "running";

  return {
    status,
    running,
    output: shownOutput(state, running, output),
    durationMs:
      message.status.kind === "settled" && message.status.endedAt !== undefined
        ? message.status.endedAt - message.at
        : undefined,
    verb: status.tense === "none" ? undefined : verbs?.[status.tense],
  };
}

/** A `file://` URL for a path, resolved against `cwd`; `undefined` when it can't be. */
export function fileUrl(path: string, cwd: string | undefined): string | undefined {
  const absolute = path.startsWith("/") ? path : cwd === undefined ? undefined : `${cwd}/${path}`;

  if (absolute === undefined) return undefined;
  const url = new URL("file:///");
  url.pathname = absolute;

  return url.href;
}

/** The last segment of a path. */
export function pathLeaf(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? path;
}

function shownOutput(state: ToolPartState, running: boolean, policy: OutputPolicy): string {
  const progress = state.phase === "running" ? (state.progress?.text ?? "") : "";

  switch (policy) {
    case "settled":
      return toolOutput(state);
    case "progress-while-running":
      return running ? progress : toolOutput(state);
    case "progress-while-unsettled":
      return state.phase === "running" ? progress : toolOutput(state);
    default: {
      const _exhaustive: never = policy;

      return _exhaustive;
    }
  }
}
