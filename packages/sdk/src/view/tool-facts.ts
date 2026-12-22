import { toolStatus } from "./tool-words.ts";
import type { ToolStatus, ToolVerbs } from "./tool-words.ts";
import type { ToolPart } from "./step-parts.ts";

export interface ToolFacts {
  readonly status: ToolStatus;
  readonly running: boolean;
  readonly output: string;
  readonly durationMs: number | undefined;
  readonly verb: string | undefined;
}

export type OutputPolicy = "ended" | "progress";

export function toolFacts(
  call: ToolPart,
  { verbs, output = "ended" }: { readonly verbs?: ToolVerbs; readonly output?: OutputPolicy } = {},
): ToolFacts {
  const status = toolStatus(call);
  const running = status.tense === "running";

  return {
    status,
    running,
    output: running && output === "ended" ? "" : call.output,
    durationMs: call.endedAt === undefined ? undefined : call.endedAt - call.at,
    verb: status.tense === "none" ? undefined : verbs?.[status.tense],
  };
}

export function fileUrl(path: string, cwd: string | undefined): string | undefined {
  const absolute = path.startsWith("/") ? path : cwd === undefined ? undefined : `${cwd}/${path}`;

  if (absolute === undefined) return undefined;
  const url = new URL("file:///");
  url.pathname = absolute;

  return url.href;
}

export function pathLeaf(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? path;
}
