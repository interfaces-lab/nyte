import { collapsesPaste, pastedText, pasteSize, unixLines } from "@nyte-ai/sdk/view";
import type { Span } from "../lib/mentions.ts";

/** The pastes a draft shows collapsed: each one's text, by the label that stands for it in the draft. */
export type Pastes = ReadonlyMap<string, string>;

/** The {@link Pastes} of a draft with no collapsed pastes. */
export const NO_PASTES: Pastes = new Map();

/** A paste as the composer took it: its text, and the range of the textarea's text it replaces. */
export interface Paste {
  /** What was pasted, with terminal escape sequences and control characters other than tabs and line breaks taken out. */
  readonly text: string;
  /** The textarea's text when the paste arrived. */
  readonly draft: string;
  readonly from: number;
  readonly to: number;
}

/** What a paste does to the draft: `insert` replaces `from` to `to`, which gives `draft`. */
export interface PasteEdit {
  readonly draft: string;
  /** Where the cursor goes: after the inserted text. */
  readonly cursor: number;
  /** The draft's pastes, with the new label when the paste collapsed. */
  readonly pastes: Pastes;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

interface Placed {
  readonly body: string;
  readonly from: number;
  readonly to: number;
}

function placed(text: string, pastes: Pastes): readonly Placed[] {
  const found: Placed[] = [];

  for (const [label, body] of pastes) {
    for (let from = text.indexOf(label); from !== -1; from = text.indexOf(label, from + 1)) {
      found.push({ body, from, to: from + label.length });
    }
  }

  return found.toSorted((left, right) => left.from - right.from);
}

/** Where the labels of collapsed pastes sit in `text`. */
export function pasteSpans(text: string, pastes: Pastes): readonly Span[] {
  return placed(text, pastes).map(({ from, to }) => ({ from, to, kind: "paste" }));
}

/** `text` with each paste's label replaced by what was pasted. */
export function expandPastes(text: string, pastes: Pastes): string {
  let out = "";
  let at = 0;

  for (const { body, from, to } of placed(text, pastes)) {
    out += text.slice(at, from) + body;
    at = to;
  }

  return out + text.slice(at);
}

function edit(paste: Paste, pastes: Pastes, from: number, to: number, insert: string): PasteEdit {
  return {
    draft: paste.draft.slice(0, from) + insert + paste.draft.slice(to),
    cursor: from + insert.length,
    pastes,
    from,
    to,
    insert,
  };
}

/**
 * A paste goes in as typed text unless it is long, when a label stands for it. Pasting the same
 * text again right after its label, or after the space that follows it, puts the text in its place.
 */
export function pasteInto(pastes: Pastes, paste: Paste): PasteEdit {
  const { draft, from, to } = paste;
  const body = pastedText(paste.text);

  if (!collapsesPaste(body)) return edit(paste, pastes, from, to, unixLines(paste.text));

  if (from === to) {
    const end = draft[from - 1] === " " ? from - 1 : from;
    const again = [...pastes].find(([label, text]) => text === body && draft.endsWith(label, end));

    if (again !== undefined) {
      return edit(paste, pastes, end - again[0].length, from, body + draft.slice(end, from));
    }
  }

  const taken = [draft, body, ...pastes.keys(), ...pastes.values()];
  let number = pastes.size + 1;

  while (taken.some((text) => text.includes(`[Pasted #${String(number)} · `))) number += 1;
  const label = `[Pasted #${String(number)} · ${pasteSize(body)}]`;
  const after = draft[to];
  const spacing = after === undefined || !/\s/u.test(after) ? " " : "";

  return edit(paste, new Map([...pastes, [label, body]]), from, to, label + spacing);
}
