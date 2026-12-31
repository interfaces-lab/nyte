import { Type } from "typebox";
import { Value } from "typebox/value";
import { parseJson } from "../store/saved.ts";

export type RecoveryReason = "launch" | "foreground" | "path";

export type RecoveryStep = "node" | "dial" | "socket" | "heard" | "open" | "feed";

export interface ShownStatus {
  readonly label: string;
  readonly ms: number;
}

export interface Recovery {
  readonly at: number;
  readonly reason: RecoveryReason;
  readonly awayMs: number;
  readonly steps: Readonly<Partial<Record<RecoveryStep, number>>>;
  readonly dials: number;
  readonly shown: readonly ShownStatus[];
}

const Recoveries = Type.Array(
  Type.Object({
    at: Type.Number(),
    reason: Type.Union([Type.Literal("launch"), Type.Literal("foreground"), Type.Literal("path")]),
    awayMs: Type.Number(),
    steps: Type.Partial(
      Type.Object({
        node: Type.Number(),
        dial: Type.Number(),
        socket: Type.Number(),
        heard: Type.Number(),
        open: Type.Number(),
        feed: Type.Number(),
      }),
    ),
    dials: Type.Number(),
    shown: Type.Array(Type.Object({ label: Type.String(), ms: Type.Number() })),
  }),
);

export interface RecoveryStorage {
  read(): string | undefined;
  write(text: string): void;
}

export interface RecoveryLog {
  readonly begin: (reason: RecoveryReason, awayMs: number) => void;
  readonly mark: (step: RecoveryStep) => void;
  readonly dialled: () => void;
  readonly showed: (label: string) => void;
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

  const change = (next: (last: Recovery, ms: number) => Recovery): void => {
    const last = recoveries.at(-1);
    if (!going || last === undefined) return;
    keep([...recoveries.slice(0, -1), next(last, Date.now() - last.at)]);
  };

  const mark = (step: RecoveryStep): void => {
    if (recoveries.at(-1)?.steps[step] !== undefined) return;
    change((last, ms) => ({ ...last, steps: { ...last.steps, [step]: ms } }));
    if (step === "feed") going = false;
  };

  return {
    begin(reason, awayMs) {
      going = true;
      keep([
        ...recoveries.slice(1 - RECOVERIES_KEPT),
        { at: Date.now(), reason, awayMs, steps: {}, dials: 0, shown: [] },
      ]);
    },
    mark,
    dialled() {
      mark("dial");
      change((last) => ({ ...last, dials: last.dials + 1 }));
    },
    showed: (label) => change((last, ms) => ({ ...last, shown: [...last.shown, { label, ms }] })),
    get: () => recoveries,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const STEPS: readonly RecoveryStep[] = ["node", "dial", "socket", "heard", "open", "feed"];

export function describeRecovery(recovery: Recovery): string {
  const steps = STEPS.flatMap((step) => {
    const took = recovery.steps[step];

    return took === undefined ? [] : [`${step} ${String(took)} ms`];
  });
  const away = recovery.awayMs > 0 ? ` after ${String(Math.round(recovery.awayMs / 1000))} s` : "";

  const dials = recovery.dials > 1 ? [`${String(recovery.dials)} dials`] : [];
  const shown = recovery.shown.map(({ label, ms }) => `showed ${label} at ${String(ms)} ms`);

  return [
    `${new Date(recovery.at).toISOString()} ${recovery.reason}${away}`,
    ...steps,
    ...dials,
    ...shown,
  ].join(", ");
}

function parseRecoveries(text: string | undefined): readonly Recovery[] {
  const saved = text === undefined ? undefined : parseJson(text);

  return Value.Check(Recoveries, saved) ? saved : [];
}
