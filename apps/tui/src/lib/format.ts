import type { StoreThinking } from "@nyte-ai/sdk/server";
import { GLYPHS } from "./constants.ts";
import { displayWidth } from "./width.ts";

export function lowerFirst(phrase: string): string {
  return `${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}`;
}

/** A span as a tool or a turn shows it: 0.4s, 12s, 3m 5s, 1h 2m. A negative span reads as zero. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;

  if (seconds < 10) return `${seconds.toFixed(1)}s`;

  if (seconds < 60) return `${String(Math.floor(seconds))}s`;
  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) return `${String(minutes)}m ${String(Math.floor(seconds % 60))}s`;

  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

export function resultSummary(text: string): string | undefined {
  const trimmed = text.replace(/\n+$/u, "");

  if (trimmed === "") return undefined;
  const lines = trimmed.split("\n").length;

  return lines === 1 ? undefined : `${String(lines)} lines`;
}

interface Preview {
  readonly text: string;
  readonly omitted: number;
}

export type PreviewCut =
  | { readonly kind: "head"; readonly max: number }
  | { readonly kind: "head-tail"; readonly head: number; readonly tail: number }
  | { readonly kind: "tail"; readonly max: number };

export function previewLines(text: string, cut: PreviewCut): Preview {
  const trimmed = text.replace(/\n+$/u, "");

  if (trimmed === "") return { text: "", omitted: 0 };
  const lines = trimmed.split("\n");
  const kept = cut.kind === "head-tail" ? cut.head + cut.tail : cut.max;

  if (lines.length <= kept) return { text: trimmed, omitted: 0 };
  const omitted = lines.length - kept;

  switch (cut.kind) {
    case "head":
      return { text: [...lines.slice(0, cut.max), omittedLabel(omitted)].join("\n"), omitted };
    case "head-tail":
      return {
        text: [...lines.slice(0, cut.head), omittedLabel(omitted), ...lines.slice(-cut.tail)].join(
          "\n",
        ),
        omitted,
      };
    default:
      return { text: [earlierLinesLabel(omitted), ...lines.slice(-cut.max)].join("\n"), omitted };
  }
}

export function omittedLabel(omitted: number): string {
  return omitted === 1
    ? `${GLYPHS.ellipsis} 1 more line`
    : `${GLYPHS.ellipsis} ${String(omitted)} more lines`;
}

export function earlierLinesLabel(omitted: number): string {
  return omitted === 1
    ? `${GLYPHS.ellipsis} 1 earlier line`
    : `${GLYPHS.ellipsis} ${String(omitted)} earlier lines`;
}

export function unchangedLinesLabel(omitted: number): string {
  return omitted === 1
    ? `${GLYPHS.ellipsis} 1 unchanged line`
    : `${GLYPHS.ellipsis} ${String(omitted)} unchanged lines`;
}

export interface PowerlineState {
  readonly workspace: string;
  readonly branch?: string;
  readonly dirty: boolean;
  readonly model: string;
  readonly effort?: StoreThinking;
  /** How full the chat's context is, such as 12k/200k 6%. */
  readonly context?: string;
  readonly queued: number;
}

type PowerlineTone = "workspace" | "model" | "effort" | "context" | "queue";

export interface PowerlineSegment {
  readonly text: string;
  readonly tone: PowerlineTone;
}

/** A token count the way a footer shows it: 950, 12k, 1.2M. */
export function tokenCount(tokens: number): string {
  if (tokens < 1000) return String(tokens);

  if (tokens < 1_000_000) return `${String(Math.round(tokens / 1000))}k`;

  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/u, "")}M`;
}

export function powerlineSegments(state: Partial<PowerlineState>): PowerlineSegment[] {
  const branch =
    state.dirty === undefined || state.branch === undefined
      ? ""
      : ` ${state.branch}${state.dirty ? "*" : ""}`;

  const segments: PowerlineSegment[] = [
    ...(state.workspace === undefined
      ? []
      : [{ text: `${state.workspace}${branch}`, tone: "workspace" as const }]),
    ...(state.model === undefined ? [] : [{ text: state.model, tone: "model" as const }]),
  ];

  if (state.effort !== undefined) segments.push({ text: state.effort, tone: "effort" });

  if (state.context !== undefined) segments.push({ text: state.context, tone: "context" });

  if (state.queued !== undefined && state.queued > 0) {
    segments.push({ text: `${String(state.queued)} queued`, tone: "queue" });
  }

  return segments;
}

export function joinSegments(segments: readonly PowerlineSegment[]): string {
  return ` ${segments.map((segment) => segment.text).join(` ${GLYPHS.separator} `)}`;
}

export function fitPowerlineSegments(
  segments: readonly PowerlineSegment[],
  maxWidth: number,
): PowerlineSegment[] {
  let kept = [...segments];
  const droppable: readonly PowerlineTone[] = ["workspace", "queue", "effort"];

  for (const tone of droppable) {
    if (displayWidth(joinSegments(kept)) <= maxWidth) break;
    kept = kept.filter((segment) => segment.tone !== tone);
  }

  return kept;
}
