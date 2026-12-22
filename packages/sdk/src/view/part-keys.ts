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

type PartKeyStep = Pick<ChatsStep, "key" | "entry" | "kind">;

const partKeysCache = new WeakMap<
  readonly PartKeyStep[],
  { readonly turn: string; readonly keys: PartKeys }
>();

/**
 * Reads {@linkcode PartKeys} from a turn's steps. `turn` keys the parts of its first message.
 * Reading the same `steps` array again returns the same keys.
 */
export function partKeys(turn: string, steps: readonly PartKeyStep[]): PartKeys {
  const cached = partKeysCache.get(steps);
  if (cached?.turn === turn) return cached.keys;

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
      saved.set(step.key, `${before}+${step.kind}:${String(seen[step.kind]++)}`);
    }
    last = step.key;
  }

  const end = last;
  const keys: PartKeys = { saved, live: (kind, nth) => `${end}+${kind}:${String(nth)}` };
  partKeysCache.set(steps, { turn, keys });

  return keys;
}
