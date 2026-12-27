import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

/** A step of an attempt, as the trace file holds it, one JSON object a line. */
export type TraceEvent = TurnEvent | SaidEvent | CallEvent;

/** A message the agent was sent: the case's next turn, or a report of background work. */
export interface TurnEvent {
  readonly kind: "turn";
  readonly turn: number;
  readonly from: "user" | "background";
  readonly text: string;
}

/** Text the main agent wrote between or after its tool calls. */
export interface SaidEvent {
  readonly kind: "said";
  readonly text: string;
}

/** A finished tool call; agent is "main" or a subagent's chat ID. */
export interface CallEvent {
  readonly kind: "call";
  readonly agent: string;
  readonly id?: string;
  /** Which of the agent's messages sent it; calls with the same number were sent together. */
  readonly step?: number;
  /** Counts up through the agent's calls; those with the same number may have run at once, and a lower one had ended. */
  readonly batch?: number;
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly output: string;
  readonly outcome: "ok" | "error";
  readonly ms: number;
}

/** Background work the runner has to wait for, and its report once it ends. */
export type BackgroundEvent =
  | { readonly kind: "started"; readonly id: string; readonly work: "job" | "subagent" }
  | { readonly kind: "report"; readonly id: string; readonly text: string }
  | { readonly kind: "taken"; readonly id: string };

/** Adds one event to a trace or background file. */
export function append(file: string, event: TraceEvent | BackgroundEvent): void {
  appendFileSync(file, `${JSON.stringify(event)}\n`);
}

/** Replaces a trace file. */
export function writeTrace(file: string, events: readonly TraceEvent[]): void {
  writeFileSync(file, events.map((event) => `${JSON.stringify(event)}\n`).join(""));
}

/** Reads the trace of an attempt. */
export function readTrace(file: string): TraceEvent[] {
  return readLines(file).map((line): TraceEvent => JSON.parse(line));
}

/** Reads the background work of an attempt. */
export function readBackground(file: string): BackgroundEvent[] {
  return readLines(file).map((line): BackgroundEvent => JSON.parse(line));
}

function readLines(file: string): string[] {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  return text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .filter(Boolean);
}
