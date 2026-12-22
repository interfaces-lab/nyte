import { collapsesPaste, pastedText, pasteSize, unixLines } from "@nyte-ai/sdk/view";
import type { Span } from "../lib/mentions.ts";

export type Pastes = ReadonlyMap<string, string>;

export const NO_PASTES: Pastes = new Map();

export interface Paste {
  readonly text: string;
  readonly draft: string;
  readonly from: number;
  readonly to: number;
}

export interface PasteEdit {
  readonly draft: string;
  readonly cursor: number;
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

export function pasteSpans(text: string, pastes: Pastes): readonly Span[] {
  return placed(text, pastes).map(({ from, to }) => ({ from, to, kind: "paste" }));
}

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
