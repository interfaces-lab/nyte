import { QUESTION_TOOL } from "./ask-calls.ts";
import type { TextPart, ThinkingPart, ToolPart, TurnPart } from "./step-parts.ts";

/** A part that shows inside a step group: a thought or a tool call. */
export type StepPart = ThinkingPart | ToolPart;

/**
 * One row of a turn as the transcript groups its parts. `part` stands alone: a question, a
 * compaction or a canvas. `step` holds thoughts and tool calls that come in a row. `agents` holds
 * the subagents the turn started. `response` holds the reply text.
 */
export type TurnGroup =
  | { readonly kind: "part"; readonly part: TurnPart }
  | { readonly kind: "step"; readonly parts: readonly StepPart[] }
  | { readonly kind: "agents"; readonly parts: readonly ToolPart[] }
  | { readonly kind: "response"; readonly parts: readonly TextPart[] };

/**
 * Where one part goes in the transcript's groups; see {@linkcode transcriptSlot}. `await` and
 * `blank` add nothing. A wait on subagents shows in their agents row, and blank text only ends an
 * open agents group.
 */
export type TranscriptSlot =
  | { readonly kind: "await" }
  | { readonly kind: "blank" }
  | { readonly kind: "agents"; readonly part: ToolPart }
  | { readonly kind: "response"; readonly part: TextPart }
  | { readonly kind: "step"; readonly part: StepPart }
  | { readonly kind: "part"; readonly part: TurnPart };

/** Where one part goes in the transcript's groups. */
export function transcriptSlot(part: TurnPart): TranscriptSlot {
  switch (part.kind) {
    case "tool": {
      if (part.name === QUESTION_TOOL) return { kind: "part", part };
      const called = part.class;

      if (called.kind === "delegate" && called.role === "await") return { kind: "await" };

      if (called.kind === "delegate" && (called.role === "task" || called.role === "create")) {
        return { kind: "agents", part };
      }

      return { kind: "step", part };
    }
    case "text":
      return /\S/u.test(part.markdown) ? { kind: "response", part } : { kind: "blank" };
    case "thinking":
      return { kind: "step", part };
    case "compaction":
    case "canvas":
      return { kind: "part", part };
  }
}

type OpenGroup =
  | { readonly kind: "step"; readonly parts: StepPart[] }
  | { readonly kind: "agents"; readonly parts: ToolPart[] }
  | { readonly kind: "response"; readonly parts: TextPart[] };

type SharedOpenGroup = Exclude<TurnGroup, { readonly kind: "part" }>;

interface GroupsPrefixCache {
  readonly turn: readonly TurnPart[];
  readonly display: readonly TurnGroup[];
  readonly displayLen: number[];
  readonly lastGroupLen: number[];
}

const groupsPrefixCache = new WeakMap<TurnPart, GroupsPrefixCache>();

/**
 * Groups a turn's parts into the {@linkcode TurnGroup} rows the transcript shows. Parts that go in
 * the same kind of group and come in a row share one. Subagents started by a call inside another
 * call, such as a script, join an agents group after it, as the turn's own subagents do.
 *
 * Calling it again with an array that starts with the same parts reuses the groups built for them,
 * so a streaming turn groups only its new parts.
 */
export function turnGroups(parts: readonly TurnPart[]): TurnGroup[] {
  const length = parts.length;
  if (length === 0) return [];

  const first = parts[0];
  const prev = first === undefined ? undefined : groupsPrefixCache.get(first);
  let display: TurnGroup[] = [];
  let displayLen: number[] = [];
  let lastGroupLen: number[] = [];
  let open: OpenGroup | undefined;
  let sharedOpen: SharedOpenGroup | undefined;
  let startIndex = 0;

  if (prev !== undefined) {
    const limit = Math.min(length, prev.turn.length);
    let matched = 0;
    while (matched < limit && parts[matched] === prev.turn[matched]) {
      matched += 1;
    }

    if (matched === length && matched === prev.turn.length) {
      return prev.display.slice();
    }

    if (matched > 0) {
      const dLen = prev.displayLen[matched - 1] ?? 0;
      const gLen = prev.lastGroupLen[matched - 1] ?? -1;
      display = prev.display.slice(0, dLen);
      if (dLen > 0 && gLen >= 0) {
        const lastPart = prev.display[dLen - 1];
        if (lastPart !== undefined && lastPart.kind !== "part") {
          if (lastPart.parts.length === gLen) {
            sharedOpen = lastPart;
          } else {
            switch (lastPart.kind) {
              case "step":
                open = { kind: "step", parts: lastPart.parts.slice(0, gLen) };
                break;
              case "agents":
                open = { kind: "agents", parts: lastPart.parts.slice(0, gLen) };
                break;
              case "response":
                open = { kind: "response", parts: lastPart.parts.slice(0, gLen) };
                break;
              default: {
                const _exhaustive: never = lastPart;
                return _exhaustive;
              }
            }
            display[dLen - 1] = open;
          }
        }
      }
      if (first !== undefined) groupsPrefixCache.delete(first);
      displayLen = prev.displayLen;
      displayLen.length = matched;
      lastGroupLen = prev.lastGroupLen;
      lastGroupLen.length = matched;
      startIndex = matched;
    }
  }

  const append = (part: TurnPart): void => {
    const slot = transcriptSlot(part);

    switch (slot.kind) {
      case "await":
        break;
      case "blank":
        if (open?.kind === "agents") open = undefined;
        if (sharedOpen?.kind === "agents") sharedOpen = undefined;
        break;
      case "agents":
        if (open?.kind === "agents") {
          open.parts.push(slot.part);
        } else if (sharedOpen?.kind === "agents") {
          open = { kind: "agents", parts: [...sharedOpen.parts, slot.part] };
          sharedOpen = undefined;
          display[display.length - 1] = open;
        } else {
          sharedOpen = undefined;
          open = { kind: "agents", parts: [slot.part] };
          display.push(open);
        }
        break;
      case "response":
        if (open?.kind === "response") {
          open.parts.push(slot.part);
        } else if (sharedOpen?.kind === "response") {
          open = { kind: "response", parts: [...sharedOpen.parts, slot.part] };
          sharedOpen = undefined;
          display[display.length - 1] = open;
        } else {
          sharedOpen = undefined;
          open = { kind: "response", parts: [slot.part] };
          display.push(open);
        }
        break;
      case "step":
        if (open?.kind === "step") {
          open.parts.push(slot.part);
        } else if (sharedOpen?.kind === "step") {
          open = { kind: "step", parts: [...sharedOpen.parts, slot.part] };
          sharedOpen = undefined;
          display[display.length - 1] = open;
        } else {
          sharedOpen = undefined;
          open = { kind: "step", parts: [slot.part] };
          display.push(open);
        }
        break;
      case "part":
        open = undefined;
        sharedOpen = undefined;
        display.push(slot);
        break;
      default: {
        const _exhaustive: never = slot;
        return _exhaustive;
      }
    }
  };

  for (let i = startIndex; i < length; i++) {
    const part = parts[i];
    if (part !== undefined) {
      append(part);
      if (part.kind === "tool" && part.calls !== undefined) {
        for (let j = 0; j < part.calls.length; j++) {
          const call = part.calls[j];
          if (call !== undefined && transcriptSlot(call).kind === "agents") append(call);
        }
      }
    }
    displayLen.push(display.length);
    const active = open ?? sharedOpen;
    lastGroupLen.push(active === undefined ? -1 : active.parts.length);
  }

  if (first !== undefined) {
    groupsPrefixCache.set(first, {
      turn: parts,
      display: display.slice(),
      displayLen,
      lastGroupLen,
    });
  }

  return display;
}
