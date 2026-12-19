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

interface CachedPartKeys {
  readonly turn: string;
  readonly keys: PartKeys;
}

interface CachedPartKeysPrefix {
  readonly turn: string;
  readonly steps: readonly PartKeyStep[];
  readonly before: string;
  readonly last: string;
  readonly entry: string | undefined;
  readonly seenText: number;
  readonly seenThinking: number;
  readonly keys: PartKeys;
}

const EMPTY_SAVED: ReadonlyMap<string, string> = new Map();
const partKeysCache = new WeakMap<readonly PartKeyStep[], CachedPartKeys>();
const partKeysPrefixCache = new WeakMap<PartKeyStep, CachedPartKeysPrefix>();

function samePartKeyStep(a: PartKeyStep | undefined, b: PartKeyStep | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a.key === b.key && a.entry === b.entry && a.kind === b.kind;
}

/**
 * Reads {@linkcode PartKeys} from a turn's steps. `turn` keys the parts of its first message.
 * Reading the same `steps` array again returns the same keys, and an array that only adds steps
 * after the ones last read picks up where that read stopped.
 */
export function partKeys(turn: string, steps: readonly PartKeyStep[]): PartKeys {
  const cached = partKeysCache.get(steps);
  if (cached !== undefined && cached.turn === turn) return cached.keys;

  const first = steps[0];
  const prev = first === undefined ? undefined : partKeysPrefixCache.get(first);
  const grows =
    prev !== undefined &&
    prev.turn === turn &&
    steps.length >= prev.steps.length &&
    prev.steps.every((step, i) => samePartKeyStep(steps[i], step));
  if (grows && steps.length === prev.steps.length) {
    partKeysCache.set(steps, { turn, keys: prev.keys });
    return prev.keys;
  }

  let before = grows ? prev.before : turn;
  let last = grows ? prev.last : turn;
  let entry = grows ? prev.entry : undefined;
  let seenText = grows ? prev.seenText : 0;
  let seenThinking = grows ? prev.seenThinking : 0;
  const base = grows ? prev.keys.saved : EMPTY_SAVED;
  let saved: Map<string, string> | undefined;

  for (let i = grows ? prev.steps.length : 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === undefined) continue;
    if (step.entry !== entry) {
      entry = step.entry;
      before = last;
      seenText = 0;
      seenThinking = 0;
    }
    if (step.kind === "text") {
      saved ??= new Map(base);
      saved.set(step.key, `${before}+text:${String(seenText)}`);
      seenText += 1;
    } else if (step.kind === "thinking") {
      saved ??= new Map(base);
      saved.set(step.key, `${before}+thinking:${String(seenThinking)}`);
      seenThinking += 1;
    }
    last = step.key;
  }

  const endLast = last;
  const keys: PartKeys = {
    saved: saved ?? base,
    live: (kind, nth) => `${endLast}+${kind}:${String(nth)}`,
  };
  partKeysCache.set(steps, { turn, keys });
  if (first !== undefined) {
    partKeysPrefixCache.set(first, {
      turn,
      steps,
      before,
      last: endLast,
      entry,
      seenText,
      seenThinking,
      keys,
    });
  }
  return keys;
}
