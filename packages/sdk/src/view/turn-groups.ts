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

const lastGroups = new WeakMap<TurnPart, readonly TurnGroup[]>();

function groupParts(group: TurnGroup): readonly TurnPart[] {
  return group.kind === "part" ? [group.part] : group.parts;
}

/**
 * Groups a turn's parts into the {@linkcode TurnGroup} rows the transcript shows. Parts that go in
 * the same kind of group and come in a row share one. Subagents started by a call inside another
 * call, such as a script, join an agents group after it, as the turn's own subagents do.
 *
 * A group whose parts are the ones it had in the turn's last read is the same object, so a
 * streaming turn redraws only the rows that changed.
 */
export function turnGroups(parts: readonly TurnPart[]): readonly TurnGroup[] {
  const [first] = parts;
  if (first === undefined) return [];
  const groups: TurnGroup[] = [];
  let open: OpenGroup | undefined;

  const append = (part: TurnPart): void => {
    const slot = transcriptSlot(part);

    switch (slot.kind) {
      case "await":
        break;
      case "blank":
        if (open?.kind === "agents") open = undefined;
        break;
      case "agents":
        if (open?.kind !== "agents") groups.push((open = { kind: "agents", parts: [] }));
        open.parts.push(slot.part);
        break;
      case "response":
        if (open?.kind !== "response") groups.push((open = { kind: "response", parts: [] }));
        open.parts.push(slot.part);
        break;
      case "step":
        if (open?.kind !== "step") groups.push((open = { kind: "step", parts: [] }));
        open.parts.push(slot.part);
        break;
      case "part":
        open = undefined;
        groups.push(slot);
        break;
    }
  };

  for (const part of parts) {
    append(part);
    if (part.kind !== "tool") continue;
    for (const call of part.calls ?? []) if (transcriptSlot(call).kind === "agents") append(call);
  }

  const before = lastGroups.get(first);
  const shown = groups.map((group, index) => {
    const held = before?.[index];
    if (held?.kind !== group.kind) return group;
    const [was, now] = [groupParts(held), groupParts(group)];

    return was.length === now.length && was.every((part, at) => part === now[at]) ? held : group;
  });
  lastGroups.set(first, shown);

  return shown;
}
