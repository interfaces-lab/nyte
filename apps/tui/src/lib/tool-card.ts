import { pathToFiletype } from "@opentui/core";
import { toolLineText, toolLineWords, toolOutput, toolStatus } from "@nyte-ai/sdk/view";
import type { ToolClass, ToolMessage, ToolTone } from "@nyte-ai/sdk/view";
import {
  EXPAND_KEY,
  GLYPHS,
  READ_PREVIEW_LINES,
  RESULT_PREVIEW_LINES,
  RESULT_TAIL_LINES,
  RESULT_TAIL_ONLY_LINES,
  TOOL_INLINE_PREVIEW_LENGTH,
} from "./constants.ts";
import { earlierLinesLabel, omittedLabel, previewLines, resultSummary } from "./format.ts";
import type { PreviewCut } from "./format.ts";
import { editDiff } from "./output-diff.ts";
import type { OutputDiff } from "./output-diff.ts";
import { displayWidth } from "./width.ts";

type Role = "running" | "warning" | "ok" | "error" | "user" | "foreground" | "dim" | "tool";

export interface HeadingChunk {
  readonly text: string;
  readonly role: Role;
}

export type CardBody =
  | { readonly kind: "none" }
  | {
      readonly kind: "text";
      readonly text: string;
      readonly role: "dim" | "error";
      readonly filetype: string | undefined;
    }
  | { readonly kind: "diff"; readonly diff: OutputDiff; readonly more: string | null };

export interface ToolCardModel {
  readonly heading: readonly HeadingChunk[];
  readonly body: CardBody;
}

export interface ToolCardOptions {
  readonly expanded: boolean;
  readonly cwd: string;
  readonly whole?: string;
  readonly clipped?: number | null;
}

const NONE: CardBody = { kind: "none" };

const DIFF_PREVIEW_ROWS = 12;

function text(args: ToolMessage["state"]["args"], key: string): string | undefined {
  const value = args?.[key];

  return typeof value === "string" ? value : undefined;
}

function inlinePreview(output: string): string | undefined {
  const value = output.trim();

  if (value === "" || value.includes("\n") || displayWidth(value) > TOOL_INLINE_PREVIEW_LENGTH) {
    return undefined;
  }

  return value;
}

export function toolOutputPreview(output: string, expanded: boolean, cut: PreviewCut): string {
  const trimmed = output.replace(/\n+$/u, "");

  if (expanded || trimmed === "") return trimmed;
  const preview = previewLines(trimmed, cut);

  if (preview.omitted === 0) return preview.text;
  const omission =
    cut.kind === "tail" ? earlierLinesLabel(preview.omitted) : omittedLabel(preview.omitted);

  return preview.text.replace(omission, `${omission} · ${EXPAND_KEY} expand`);
}

function textBody(
  cls: ToolClass,
  output: string,
  clipped: number | null,
  expanded: boolean,
  role: "dim" | "error",
): CardBody {
  const cut: PreviewCut =
    cls.kind === "shell"
      ? { kind: "tail", max: RESULT_TAIL_ONLY_LINES }
      : cls.kind === "read"
        ? { kind: "head", max: READ_PREVIEW_LINES }
        : { kind: "head-tail", head: RESULT_PREVIEW_LINES, tail: RESULT_TAIL_LINES };
  const preview = toolOutputPreview(output, expanded, cut);
  const cutOff =
    clipped === null
      ? ""
      : `\n${GLYPHS.ellipsis} the output goes on, ${String(clipped)} bytes in all`;

  if (preview === "") return NONE;
  const filetype = cls.kind === "read" ? pathToFiletype(cls.path) : undefined;

  return { kind: "text", text: `${preview}${cutOff}`, role, filetype };
}

function diffBody(diff: OutputDiff, expanded: boolean): CardBody {
  if (expanded) {
    return { kind: "diff", diff: { ...diff, sections: [...diff.sections] }, more: null };
  }
  const sections = [];
  let rows = 0;

  for (const section of diff.sections) {
    if (rows + section.rows > DIFF_PREVIEW_ROWS && sections.length > 0) break;
    sections.push(section);
    rows += section.rows;
  }

  const left = diff.sections.slice(sections.length).reduce((sum, section) => sum + section.rows, 0);

  return {
    kind: "diff",
    diff: { ...diff, sections },
    more: left === 0 ? null : `${omittedLabel(left)} · ${EXPAND_KEY} expand`,
  };
}

function editedDiff(path: string, args: ToolMessage["state"]["args"]): OutputDiff | null {
  const after = text(args, "new") ?? text(args, "new_string") ?? text(args, "content");

  if (after === undefined) return null;

  return editDiff(path, text(args, "old") ?? text(args, "old_string") ?? "", after);
}

function editCounts(message: ToolMessage, diff: OutputDiff | null): string | undefined {
  if (message.state.phase === "settled" && message.state.changes !== null) {
    return `+${String(message.state.changes.added)} -${String(message.state.changes.removed)}`;
  }

  return diff === null ? undefined : `+${String(diff.added)} -${String(diff.removed)}`;
}

function markFor(
  tone: ToolTone,
  hasProgress: boolean,
): { readonly glyph: string; readonly role: Role } {
  switch (tone) {
    case "running":
      return { glyph: GLYPHS.bullet, role: hasProgress ? "user" : "running" };
    case "attention":
      return { glyph: GLYPHS.bullet, role: "warning" };
    case "success":
      return { glyph: GLYPHS.check, role: "ok" };
    case "failure":
      return { glyph: GLYPHS.cross, role: "error" };
    case "stopped":
      return { glyph: GLYPHS.cross, role: "dim" };
    default: {
      const _exhaustive: never = tone;

      return _exhaustive;
    }
  }
}

export function toolCard(message: ToolMessage, options: ToolCardOptions): ToolCardModel {
  const { expanded, cwd, whole } = options;
  const status = toolStatus(message);
  const cls = message.state.class;
  const running = message.state.phase === "running";
  const output = running
    ? (message.state.progress?.text ?? "")
    : (whole ?? toolOutput(message.state));
  const clipped = running || whole !== undefined ? null : (options.clipped ?? null);

  const title = toolLineText(toolLineWords(cls, status.tense, cwd));
  const mark = markFor(status.tone, running && output !== "");
  const diff =
    cls.kind === "edit" && status.tone === "success"
      ? editedDiff(cls.path, message.state.args)
      : null;
  const inline = diff === null ? inlinePreview(output) : undefined;

  const parts = [
    cls.kind === "edit" ? editCounts(message, diff) : (inline ?? resultSummary(output)),
    status.word,
  ].filter((part): part is string => part !== undefined && part !== "");

  const heading: readonly HeadingChunk[] = [
    { text: mark.glyph, role: mark.role },
    { text: ` ${title}`, role: "foreground" },
    ...(parts.length === 0 ? [] : [{ text: `  ${parts.join(" · ")}`, role: "dim" as const }]),
  ];

  if (diff !== null) return { heading, body: diffBody(diff, expanded) };

  if (inline !== undefined || (cls.kind === "edit" && status.tone === "success")) {
    return { heading, body: NONE };
  }

  return {
    heading,
    body: textBody(cls, output, clipped, expanded, status.tone === "failure" ? "error" : "dim"),
  };
}
