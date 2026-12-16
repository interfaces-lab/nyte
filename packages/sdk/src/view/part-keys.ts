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

/** Reads {@linkcode PartKeys} from a turn's steps. `turn` keys the parts of its first message. */
export function partKeys(turn: string, steps: readonly PartKeyStep[]): PartKeys {
  const cached = partKeysCache.get(steps);
  if (cached !== undefined && cached.turn === turn) return cached.keys;

  const length = steps.length;
  if (length === 0) {
    const keys: PartKeys = {
      saved: EMPTY_SAVED,
      live: (kind, nth) => `${turn}+${kind}:${String(nth)}`,
    };
    partKeysCache.set(steps, { turn, keys });
    return keys;
  }

  const first = steps[0];
  const prev = first === undefined ? undefined : partKeysPrefixCache.get(first);
  if (prev !== undefined && prev.turn === turn && length >= prev.steps.length) {
    const prevSteps = prev.steps;
    const prevLength = prevSteps.length;
    let allMatch = true;
    for (let i = 0; i < prevLength; i++) {
      if (!samePartKeyStep(steps[i], prevSteps[i])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      if (length === prevLength) {
        partKeysCache.set(steps, { turn, keys: prev.keys });
        return prev.keys;
      }

      let before = prev.before;
      let last = prev.last;
      let entry = prev.entry;
      let seenText = prev.seenText;
      let seenThinking = prev.seenThinking;
      let saved: Map<string, string> | undefined;

      for (let i = prevLength; i < length; i++) {
        const step = steps[i];
        if (step === undefined) continue;
        if (step.entry !== entry) {
          entry = step.entry;
          before = last;
          seenText = 0;
          seenThinking = 0;
        }
        if (step.kind === "text") {
          saved ??= new Map(prev.keys.saved);
          saved.set(step.key, `${before}+text:${String(seenText)}`);
          seenText += 1;
        } else if (step.kind === "thinking") {
          saved ??= new Map(prev.keys.saved);
          saved.set(step.key, `${before}+thinking:${String(seenThinking)}`);
          seenThinking += 1;
        }
        last = step.key;
      }

      const endLast = last;
      const keys: PartKeys = {
        saved: saved ?? prev.keys.saved,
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
  }

  let saved: Map<string, string> | undefined;
  let before = turn;
  let last = turn;
  let entry: string | undefined;
  let seenText = 0;
  let seenThinking = 0;

  for (let i = 0; i < length; i++) {
    const step = steps[i];
    if (step === undefined) continue;
    if (step.entry !== entry) {
      entry = step.entry;
      before = last;
      seenText = 0;
      seenThinking = 0;
    }

    if (step.kind === "text") {
      saved ??= new Map();
      saved.set(step.key, `${before}+text:${String(seenText)}`);
      seenText += 1;
    } else if (step.kind === "thinking") {
      saved ??= new Map();
      saved.set(step.key, `${before}+thinking:${String(seenThinking)}`);
      seenThinking += 1;
    }
    last = step.key;
  }

  const endLast = last;
  const keys: PartKeys = {
    saved: saved ?? EMPTY_SAVED,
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
