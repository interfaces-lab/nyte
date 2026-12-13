import { pathToFiletype } from "@opentui/core";
import type { ChatsEditView } from "@nyte-ai/sdk/server";
import {
  EXPAND_KEY,
  GLYPHS,
  READ_PREVIEW_LINES,
  RESULT_PREVIEW_LINES,
  RESULT_TAIL_LINES,
  RESULT_TAIL_ONLY_LINES,
  TOOL_INLINE_PREVIEW_LENGTH,
} from "./constants.ts";
import {
  earlierLinesLabel,
  lowerFirst,
  omittedLabel,
  previewLines,
  resultSummary,
} from "./format.ts";
import type { PreviewCut } from "./format.ts";
import { editDiff } from "./output-diff.ts";
import type { OutputDiff } from "./output-diff.ts";
import { displayWidth } from "./width.ts";

type Role = "running" | "warning" | "ok" | "error" | "user" | "foreground" | "dim" | "tool";

export interface HeadingChunk {
  readonly text: string;
  readonly role: Role;
  readonly code?: "bash";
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

/** One tool call as the transcript knows it: from its step, its output so far and, once read, its input. */
export interface ToolCall {
  readonly name: string;
  readonly label: string;
  readonly input: Readonly<Record<string, unknown>> | null;
  readonly state: "running" | "ok" | "error";
  readonly output: string;
  /** The output's whole length when the server sent only its start. */
  readonly clipped: number | null;
  readonly edits: readonly ChatsEditView[];
}

type Kind = "shell" | "edit" | "read" | "list" | "other";

const VERBS: Readonly<Record<Exclude<Kind, "other">, { running: string; past: string }>> = {
  shell: { running: "Running", past: "Ran" },
  edit: { running: "Editing", past: "Edited" },
  read: { running: "Reading", past: "Read" },
  list: { running: "Listing", past: "Listed" },
};

const KINDS: Readonly<Record<string, Kind>> = {
  shell: "shell",
  bash: "shell",
  edit: "edit",
  write: "edit",
  read: "read",
  ls: "list",
  list: "list",
};

const NONE: CardBody = { kind: "none" };

const DIFF_PREVIEW_ROWS = 12;

function text(input: ToolCall["input"], key: string): string | undefined {
  const value = input?.[key];

  return typeof value === "string" ? value : undefined;
}

function subject(call: ToolCall, kind: Kind, cwd: string): string | undefined {
  if (kind === "shell") {
    return text(call.input, "command") ?? call.label.replace(/^\$ /u, "");
  }

  const path =
    text(call.input, "path") ??
    (call.label.startsWith(`${call.name} `) ? call.label.slice(call.name.length + 1) : undefined);

  return path === undefined ? undefined : tidyPath(path, cwd);
}

export function tidyPath(path: string, cwd: string): string {
  return path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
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

function textBody(call: ToolCall, kind: Kind, expanded: boolean, role: "dim" | "error"): CardBody {
  const cut: PreviewCut =
    kind === "shell"
      ? { kind: "tail", max: RESULT_TAIL_ONLY_LINES }
      : kind === "read"
        ? { kind: "head", max: READ_PREVIEW_LINES }
        : { kind: "head-tail", head: RESULT_PREVIEW_LINES, tail: RESULT_TAIL_LINES };
  const preview = toolOutputPreview(call.output, expanded, cut);
  const cutOff =
    call.clipped === null
      ? ""
      : `\n${GLYPHS.ellipsis} the output goes on, ${String(call.clipped)} bytes in all`;

  if (preview === "") return NONE;
  const filetype = kind === "read" ? pathToFiletype(text(call.input, "path") ?? "") : undefined;

  return { kind: "text", text: `${preview}${cutOff}`, role, filetype };
}

function diffBody(diff: OutputDiff, expanded: boolean): CardBody {
  if (expanded) return { kind: "diff", diff, more: null };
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

function editedDiff(call: ToolCall): OutputDiff | null {
  const path = text(call.input, "path");
  const after = text(call.input, "new") ?? text(call.input, "content");

  if (path === undefined || after === undefined) return null;

  return editDiff(path, text(call.input, "old") ?? "", after);
}

function counts(call: ToolCall, diff: OutputDiff | null): string | undefined {
  if (call.edits.length > 0) {
    const added = call.edits.reduce((sum, edit) => sum + edit.added, 0);
    const removed = call.edits.reduce((sum, edit) => sum + edit.removed, 0);

    return `+${String(added)} -${String(removed)}`;
  }

  return diff === null ? undefined : `+${String(diff.added)} -${String(diff.removed)}`;
}

/** The card a tool call draws: a heading with its mark, what it did and a summary, and a body. */
export function toolCard(call: ToolCall, expanded: boolean, cwd: string): ToolCardModel {
  const kind = KINDS[call.name] ?? "other";
  const named = subject(call, kind, cwd);
  const tense = call.state === "running" ? "running" : "past";
  const verbs = kind === "other" ? null : VERBS[kind];
  const title =
    verbs === null ? call.label : named === undefined ? verbs[tense] : `${verbs[tense]} ${named}`;

  const mark =
    call.state === "running"
      ? { glyph: GLYPHS.bullet, role: "running" as const }
      : call.state === "ok"
        ? { glyph: GLYPHS.check, role: "ok" as const }
        : { glyph: GLYPHS.cross, role: "error" as const };

  const diff = kind === "edit" && call.state === "ok" ? editedDiff(call) : null;
  const inline = diff === null ? inlinePreview(call.output) : undefined;

  const parts = [
    kind === "edit" ? counts(call, diff) : (inline ?? resultSummary(call.output)),
    call.state === "error" ? "failed" : undefined,
  ].filter((part) => part !== undefined && part !== "");

  const shownTitle = lowerFirst(title);
  const command = kind === "shell" ? named : undefined;
  const titled: readonly HeadingChunk[] =
    command !== undefined && shownTitle.endsWith(command)
      ? [
          {
            text: ` ${shownTitle.slice(0, shownTitle.length - command.length)}`,
            role: "foreground",
          },
          { text: command, role: "foreground", code: "bash" },
        ]
      : [{ text: ` ${shownTitle}`, role: "foreground" }];

  const heading: readonly HeadingChunk[] = [
    { text: mark.glyph, role: call.state === "running" && call.output !== "" ? "user" : mark.role },
    ...titled,
    ...(parts.length === 0 ? [] : [{ text: `  ${parts.join(" · ")}`, role: "dim" as const }]),
  ];

  if (diff !== null) return { heading, body: diffBody(diff, expanded) };

  if (inline !== undefined || (kind === "edit" && call.state === "ok")) {
    return { heading, body: NONE };
  }

  return {
    heading,
    body: textBody(call, kind, expanded, call.state === "error" ? "error" : "dim"),
  };
}
