import { Type } from "typebox";
import { Value } from "typebox/value";
import { parseJson } from "../store/saved.ts";

export type RecoveryReason = "foreground" | "path";

export type RecoveryStep = "node" | "dial" | "socket" | "open" | "feed";

export interface Recovery {
  readonly at: number;
  readonly reason: RecoveryReason;
  readonly awayMs: number;
  readonly steps: Readonly<Partial<Record<RecoveryStep, number>>>;
}

const Recoveries = Type.Array(
  Type.Object({
    at: Type.Number(),
    reason: Type.Union([Type.Literal("foreground"), Type.Literal("path")]),
    awayMs: Type.Number(),
    steps: Type.Partial(
      Type.Object({
        node: Type.Number(),
        dial: Type.Number(),
        socket: Type.Number(),
        open: Type.Number(),
        feed: Type.Number(),
      }),
    ),
  }),
);

export interface RecoveryStorage {
  read(): string | undefined;
  write(text: string): void;
}

export interface RecoveryLog {
  readonly begin: (reason: RecoveryReason, awayMs: number) => void;
  readonly mark: (step: RecoveryStep) => void;
  readonly get: () => readonly Recovery[];
  readonly subscribe: (listener: () => void) => () => void;
}

export const RECOVERIES_KEPT = 50;

export function createRecoveryLog(storage: RecoveryStorage): RecoveryLog {
  const listeners = new Set<() => void>();
  let recoveries = parseRecoveries(storage.read());
  let going = false;

  const keep = (next: readonly Recovery[]): void => {
    recoveries = next;
    storage.write(JSON.stringify(next));
    for (const listener of listeners) listener();
  };

  return {
    begin(reason, awayMs) {
      going = true;
      keep([
        ...recoveries.slice(1 - RECOVERIES_KEPT),
        { at: Date.now(), reason, awayMs, steps: {} },
      ]);
    },
    mark(step) {
      const last = recoveries.at(-1);
      if (!going || last === undefined || last.steps[step] !== undefined) return;
      if (step === "feed") going = false;
      keep([
        ...recoveries.slice(0, -1),
        { ...last, steps: { ...last.steps, [step]: Date.now() - last.at } },
      ]);
    },
    get: () => recoveries,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const STEPS: readonly RecoveryStep[] = ["node", "dial", "socket", "open", "feed"];

export function describeRecovery(recovery: Recovery): string {
  const steps = STEPS.flatMap((step) => {
    const took = recovery.steps[step];

    return took === undefined ? [] : [`${step} ${String(took)} ms`];
  });
  const away = recovery.awayMs > 0 ? ` after ${String(Math.round(recovery.awayMs / 1000))} s` : "";

  return [`${new Date(recovery.at).toISOString()} ${recovery.reason}${away}`, ...steps].join(", ");
}

function parseRecoveries(text: string | undefined): readonly Recovery[] {
  const saved = text === undefined ? undefined : parseJson(text);

  return Value.Check(Recoveries, saved) ? saved : [];
}
