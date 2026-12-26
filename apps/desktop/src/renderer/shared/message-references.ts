import { areaLabel, collapsesPaste, linesSuffix, pastedText } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { ExcerptSourceType } from "./excerpt-source.ts";
import type { ExcerptSource } from "./excerpt-source.ts";
import { mentionFileSchema } from "../lib/use-folder-files.ts";

export {
  CONVERSATION_MENTION,
  fileFromUrl,
  messageParts,
  referenceLabel,
  referenceText,
  shownText,
} from "@nyte-ai/sdk/view";

export const messageReferenceSchema = Type.Union([
  Type.ReadonlyObject(
    Type.Object({
      kind: Type.Literal("file"),
      file: mentionFileSchema,
      lines: Type.Optional(
        Type.ReadonlyObject(Type.Object({ start: Type.Number(), end: Type.Number() })),
      ),
    }),
  ),
  Type.ReadonlyObject(
    Type.Object({ kind: Type.Literal("skill"), name: Type.String(), path: Type.String() }),
  ),
  Type.ReadonlyObject(
    Type.Object({ kind: Type.Literal("mention"), id: Type.Literal("current-conversation") }),
  ),
  Type.ReadonlyObject(Type.Object({ kind: Type.Literal("clipboard"), body: Type.String() })),
  Type.ReadonlyObject(
    Type.Object({ kind: Type.Literal("excerpt"), source: ExcerptSourceType, text: Type.String() }),
  ),
]);

export type MessageReference = Static<typeof messageReferenceSchema>;

type ClipboardReference = Extract<MessageReference, { readonly kind: "clipboard" }>;

export type ExcerptReference = Extract<MessageReference, { readonly kind: "excerpt" }>;

export function clipboardReferenceFromPaste(text: string): ClipboardReference | undefined {
  const body = pastedText(text);

  return collapsesPaste(body) ? { kind: "clipboard", body } : undefined;
}

type BrowserSource = Extract<ExcerptSource, { readonly kind: "browser" }>;

function browserTitle({ part, region, selector, url }: BrowserSource): string {
  if (part === "console") return `Console of ${url}`;

  if (part === "page") return url;

  return region === undefined
    ? `${selector} on ${url}`
    : `${areaLabel(region)} at ${selector} on ${url}`;
}

function excerptTitle(reference: ExcerptReference): string {
  const { source } = reference;

  switch (source.kind) {
    case "diff":
      return `${source.comment === undefined ? "" : "Comment on "}${source.path}${linesSuffix(source)}${source.side === "old" ? " before the change" : ""}`;
    case "terminal":
      return source.command === undefined ? "Terminal output" : `Output of ${source.command}`;
    case "browser":
      return `${source.comment === undefined ? "" : "Comment on "}${browserTitle(source)}`;
    case "chat":
      return `Side chat: ${source.title}`;
    case "design":
      return source.frame === null ? source.path : `${source.frame} in ${source.path}`;
    default: {
      const exhaustive: never = source;

      return exhaustive;
    }
  }
}

export function referenceTitle(reference: MessageReference): string | undefined {
  switch (reference.kind) {
    case "file":
      return `${reference.file.path}${linesSuffix(reference.lines)}`;
    case "skill":
      return reference.path === "" ? undefined : reference.path;
    case "mention":
      return undefined;
    case "clipboard":
      return "Pasted text";
    case "excerpt":
      return excerptTitle(reference);
    default: {
      const exhaustive: never = reference;

      return exhaustive;
    }
  }
}

export type ContentPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "reference"; readonly path: string }
  | { readonly kind: "skill"; readonly name: string; readonly location: string }
  | { readonly kind: "excerpt"; readonly source: ExcerptSource; readonly text: string };

export function referencePart(reference: MessageReference): ContentPart | null {
  switch (reference.kind) {
    case "file":
      return { kind: "reference", path: reference.file.path };
    case "skill":
      return { kind: "skill", name: reference.name, location: reference.path };
    case "clipboard":
      return { kind: "text", text: reference.body };
    case "excerpt":
      return { kind: "excerpt", source: reference.source, text: reference.text };
    case "mention":
      return null;
    default: {
      const exhaustive: never = reference;

      return exhaustive;
    }
  }
}

export function sameReference(left: MessageReference, right: MessageReference): boolean {
  switch (left.kind) {
    case "file":
      return right.kind === "file" && right.file.url === left.file.url;
    case "skill":
      return right.kind === "skill" && right.name === left.name;
    case "mention":
      return right.kind === "mention" && right.id === left.id;
    case "clipboard":
      return right.kind === "clipboard" && right.body === left.body;
    case "excerpt":
      return (
        right.kind === "excerpt" &&
        right.text === left.text &&
        JSON.stringify(right.source) === JSON.stringify(left.source)
      );
    default: {
      const exhaustive: never = left;

      return exhaustive;
    }
  }
}
