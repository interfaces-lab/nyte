import type { ChatsStep } from "../server/client.ts";

export interface PartKeys {
  readonly saved: ReadonlyMap<string, string>;
  readonly live: (kind: "text" | "thinking", nth: number) => string;
}

type PartKeyStep = Pick<ChatsStep, "key" | "entry" | "kind">;

const partKeysCache = new WeakMap<
  readonly PartKeyStep[],
  { readonly turn: string; readonly keys: PartKeys }
>();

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
