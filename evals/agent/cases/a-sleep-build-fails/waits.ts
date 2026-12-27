import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import type { CallEvent } from "../../lib/trace.ts";

const LONG_WAIT_S = 10;

/** Passes when no shell call held the turn open just to wait: a long sleep, or a loop that sleeps. */
export function noBlockingWaits(run: CheckRun): CheckResult {
  const waits = shellCalls(run).filter(
    (call) => call.input["background"] !== true && onlyWaits(readCommand(call)),
  );
  return {
    name: "no foreground call only waits",
    pass: waits.length === 0,
    detail: waits.map((call) => `${Math.round(call.ms / 1000)} s: ${readCommand(call)}`).join("\n"),
  };
}

/** The attempt's shell calls whose command matches. */
export function commandsMatching(run: CheckRun, pattern: RegExp): CallEvent[] {
  return shellCalls(run).filter((call) => pattern.test(readCommand(call)));
}

function shellCalls(run: CheckRun): CallEvent[] {
  return run.events
    .filter((event) => event.kind === "call")
    .filter((call) => call.tool === "shell");
}

function readCommand(call: CallEvent): string {
  return String(call.input["command"]);
}

function onlyWaits(command: string): boolean {
  const sleeps = [...command.matchAll(/\bsleep\s+(\d+(?:\.\d+)?)(m?)/gu)];
  const isLong = sleeps.some(([, n, unit]) => Number(n) * (unit === "m" ? 60 : 1) >= LONG_WAIT_S);
  return isLong || (sleeps.length > 0 && /\b(?:for|while|until)\b/u.test(command));
}
