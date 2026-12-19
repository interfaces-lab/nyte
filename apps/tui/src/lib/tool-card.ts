import { pathToFiletype } from "@opentui/core";
import { toolLineText, toolLineWords, toolStatus } from "@nyte-ai/sdk/view";
import type { ToolClass, ToolPart, ToolTone } from "@nyte-ai/sdk/view";
import { GLYPHS } from "./constants.ts";
import { earlierLinesLabel, omittedLabel, previewLines, resultSummary } from "./format.ts";
import type { PreviewCut } from "./format.ts";
import { editDiff } from "./output-diff.ts";
import type { OutputDiff } from "./output-diff.ts";
import { displayWidth } from "./width.ts";

type Role = "running" | "warning" | "ok" | "error" | "user" | "foreground" | "dim" | "tool";

/** A run of a tool card's heading drawn in one theme colour. */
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

/** How {@link toolCard} draws a tool call. */
export interface ToolCardOptions {
  /** Whether to show the output and diff whole instead of a preview. */
  readonly expanded: boolean;
  /** The chat's folder. Paths inside it are shown relative to it. */
  readonly cwd: string;
  /** The whole output, once read, when the server sent it cut. */
  readonly whole?: string;
  /** How many bytes the whole output has, when the server sent it cut. */
  readonly clipped?: number | null;
}

const DIFF_PREVIEW_ROWS = 12;

const INLINE_PREVIEW_MAX = 96;

function text(args: ToolPart["args"], key: string): string | undefined {
  const value = args?.[key];

  return typeof value === "string" ? value : undefined;
}

function inlinePreview(output: string): string | undefined {
  const value = output.trim();

  if (value === "" || value.includes("\n") || displayWidth(value) > INLINE_PREVIEW_MAX) {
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

  return preview.text.replace(omission, `${omission} · ctrl+o expand`);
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
      ? { kind: "tail", max: 3 }
      : cls.kind === "read"
        ? { kind: "head", max: 5 }
        : { kind: "head-tail", head: 3, tail: 3 };
  const preview = toolOutputPreview(output, expanded, cut);
  const cutOff =
    clipped === null
      ? ""
      : `\n${GLYPHS.ellipsis} the output goes on, ${String(clipped)} bytes in all`;

  if (preview === "") return { kind: "none" };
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
    more: left === 0 ? null : `${omittedLabel(left)} · ctrl+o expand`,
  };
}

function editedDiff(path: string, args: ToolPart["args"]): OutputDiff | null {
  const after = text(args, "new") ?? text(args, "new_string") ?? text(args, "content");

  if (after === undefined) return null;

  return editDiff(path, text(args, "old") ?? text(args, "old_string") ?? "", after);
}

function editCounts(call: ToolPart, diff: OutputDiff | null): string | undefined {
  const { edits } = call;

  if (edits.length > 0) {
    const added = edits.reduce((sum, edit) => sum + edit.added, 0);
    const removed = edits.reduce((sum, edit) => sum + edit.removed, 0);

    return `+${String(added)} -${String(removed)}`;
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

/**
 * Draws a tool call as a card: a heading with its status mark, what it did and a short result,
 * then its output or, for an edit that succeeded, its diff.
 */
export function toolCard(call: ToolPart, options: ToolCardOptions): ToolCardModel {
  const { expanded, cwd, whole } = options;
  const status = toolStatus(call);
  const cls = call.class;
  const running = call.phase === "running";
  const output = whole ?? call.output;
  const clipped = running || whole !== undefined ? null : (options.clipped ?? null);

  const title = toolLineText(toolLineWords(cls, status.tense, cwd));
  const mark = markFor(status.tone, running && output !== "");
  const diff =
    cls.kind === "edit" && status.tone === "success" ? editedDiff(cls.path, call.args) : null;
  const inline = diff === null ? inlinePreview(output) : undefined;

  const parts = [
    cls.kind === "edit" ? editCounts(call, diff) : (inline ?? resultSummary(output)),
    status.word,
  ].filter((part): part is string => part !== undefined && part !== "");

  const heading: readonly HeadingChunk[] = [
    { text: mark.glyph, role: mark.role },
    { text: ` ${title}`, role: "foreground" },
    ...(parts.length === 0 ? [] : [{ text: `  ${parts.join(" · ")}`, role: "dim" as const }]),
  ];

  if (diff !== null) return { heading, body: diffBody(diff, expanded) };

  if (inline !== undefined || (cls.kind === "edit" && status.tone === "success")) {
    return { heading, body: { kind: "none" } };
  }

  return {
    heading,
    body: textBody(cls, output, clipped, expanded, status.tone === "failure" ? "error" : "dim"),
  };
}
