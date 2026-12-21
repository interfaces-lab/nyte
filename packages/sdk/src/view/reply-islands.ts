import type { CanvasIslandView } from "../server/client.ts";
import { partKey } from "./step-parts.ts";
import type { TextPart } from "./step-parts.ts";

/**
 * A `ui` island in a reply: a fenced code block whose info string is `ui`, which the reply draws in
 * place as a canvas.
 */
export interface IslandSegment {
  readonly kind: "island";
  /** What the island keeps as its text streams and is saved: its part's key and its place in it. */
  readonly key: string;
  readonly source: string;
  /** Its closing fence has arrived. */
  readonly complete: boolean;
  /** While its text streams, the key canvas.watch lists its drafts by; see {@linkcode islandDraftKey}. */
  readonly draft?: string;
  /** Once its text is saved, the call the canvas it is kept as is shown at. */
  readonly call?: string;
}

/** A reply cut at its `ui` islands: Markdown runs and the islands between them, in order. */
export type ReplySegment = { readonly kind: "text"; readonly markdown: string } | IslandSegment;

/** The key of an island draft canvas.watch lists: its live text item and its place in it. */
export function islandDraftKey(view: Pick<CanvasIslandView, "item" | "index">): string {
  return `${view.item}#${String(view.index)}`;
}

const UI_FENCE = /^ {0,3}(?:`{3,}|~{3,})[ \t]*ui(?:[ \t]|$)/mu;

/** Whether `markdown` may hold a `ui` island; false means it holds none. */
export function mayHoldIslands(markdown: string): boolean {
  return UI_FENCE.test(markdown);
}

interface Block {
  readonly kind: "text" | "island";
  readonly text: string;
  readonly complete: boolean;
}

function leadingSpaces(line: string): number {
  let n = 0;
  while (n < line.length && line[n] === " ") n++;
  return n;
}

function countRun(text: string, from: number, char: string): number {
  let n = 0;
  while (from + n < text.length && text[from + n] === char) n++;
  return n;
}

function openingFence(
  line: string,
):
  | { readonly char: string; readonly length: number; readonly indent: number; ui: boolean }
  | undefined {
  const indent = leadingSpaces(line);
  if (indent > 3 || indent === line.length) return undefined;
  const char = line[indent] ?? "";
  if (char !== "`" && char !== "~") return undefined;
  const length = countRun(line, indent, char);
  const info = line.slice(indent + length).trim();
  if (length < 3 || (char === "`" && info.includes("`"))) return undefined;
  return { char, length, indent, ui: info.replaceAll("\t", " ").split(" ")[0] === "ui" };
}

function closingFence(line: string, char: string, length: number): boolean {
  const indent = leadingSpaces(line);
  if (indent > 3) return false;
  const run = countRun(line, indent, char);
  return run >= length && line.slice(indent + run).trim() === "";
}

function islandBlocks(markdown: string): readonly Block[] {
  const blocks: Block[] = [];
  let textStart = 0;
  let open: ReturnType<typeof openingFence>;
  let body = "";
  let at = 0;

  const pushText = (end: number): void => {
    const text = markdown.slice(textStart, end);
    if (/\S/u.test(text)) blocks.push({ kind: "text", text, complete: true });
  };

  while (at < markdown.length) {
    const newline = markdown.indexOf("\n", at);
    const ended = newline >= 0;
    const next = ended ? newline + 1 : markdown.length;
    const line = markdown.slice(at, ended ? newline : markdown.length).replace(/\r$/u, "");
    const start = at;
    at = next;
    if (open === undefined) {
      if (!ended) break;
      open = openingFence(line);
      if (open?.ui === true) {
        pushText(start);
        body = "";
      }
      continue;
    }
    if (closingFence(line, open.char, open.length)) {
      if (open.ui) {
        blocks.push({ kind: "island", text: body, complete: true });
        textStart = next;
      }
      open = undefined;
      continue;
    }
    if (!open.ui) continue;
    const lead = leadingSpaces(line);
    if (!ended && lead <= 3 && countRun(line, lead, open.char) === line.length - lead) continue;
    body += line.slice(Math.min(lead, open.indent)) + (ended ? "\n" : "");
  }
  if (open?.ui === true) blocks.push({ kind: "island", text: body, complete: false });
  else pushText(markdown.length);
  return blocks;
}

type ReplyPart = Pick<TextPart, "id" | "key" | "live" | "markdown" | "step">;

/**
 * Cuts a reply's text parts at their `ui` islands. An island in a part still streaming names the
 * draft canvas.watch lists for it, and one in a saved part the call its canvas is kept at: the
 * message's entry, `#`, and its place among the islands of the message's text. Runs of Markdown
 * next to each other are joined as the reply joins its parts.
 */
export function replySegments(parts: readonly ReplyPart[]): readonly ReplySegment[] {
  const segments: ReplySegment[] = [];
  const seen = new Map<string, number>();
  for (const part of parts) {
    const entry = part.live ? undefined : (part.step?.entry ?? part.id);
    let index = entry === undefined ? 0 : (seen.get(entry) ?? 0);
    let local = 0;
    const blocks = mayHoldIslands(part.markdown)
      ? islandBlocks(part.markdown)
      : [{ kind: "text" as const, text: part.markdown, complete: true }];
    for (const block of blocks) {
      if (block.kind === "text") {
        const last = segments.at(-1);
        if (last?.kind === "text") {
          segments[segments.length - 1] = {
            kind: "text",
            markdown: `${last.markdown}\n\n${block.text}`,
          };
        } else {
          segments.push({ kind: "text", markdown: block.text });
        }
        continue;
      }
      segments.push({
        kind: "island",
        key: `${partKey(part)}:${String(local)}`,
        source: block.text,
        complete: block.complete,
        ...(entry === undefined
          ? { draft: `${part.id}#${String(index)}` }
          : { call: `${entry}#${String(index)}` }),
      });
      index++;
      local++;
    }
    if (entry !== undefined) seen.set(entry, index);
  }
  return segments;
}
