import type { ChatsStep } from "../server/client.ts";

/**
 * Keys for a turn's text and thinking parts that hold from the first streamed word to the saved
 * step. The server keys a saved part by its entry, which has no id while it streams, so a part is
 * keyed here by the step before its message and its place among the message's parts of its kind.
 */
export interface PartKeys {
  /** Each saved text or thinking step's key, by the key the server gave it. */
  readonly saved: ReadonlyMap<string, string>;
  /** The key of the streaming message's nth part of a kind, from 0. */
  readonly live: (kind: "text" | "thinking", nth: number) => string;
}

/** Reads {@linkcode PartKeys} from a turn's steps. `turn` keys the parts of its first message. */
export function partKeys(
  turn: string,
  steps: readonly Pick<ChatsStep, "key" | "entry" | "kind">[],
): PartKeys {
  const saved = new Map<string, string>();
  let before = turn;
  let last = turn;
  let entry: string | undefined;
  let seen = { text: 0, thinking: 0 };

  for (const step of steps) {
    if (step.entry !== entry) {
      entry = step.entry;
      before = last;
      seen = { text: 0, thinking: 0 };
    }

    if (step.kind === "text" || step.kind === "thinking") {
      saved.set(step.key, `${before}+${step.kind}:${String(seen[step.kind])}`);
      seen[step.kind] += 1;
    }
    last = step.key;
  }

  return { saved, live: (kind, nth) => `${last}+${kind}:${String(nth)}` };
}
