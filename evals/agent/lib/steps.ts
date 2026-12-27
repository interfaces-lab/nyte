import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runsAtOnce } from "./behaviour.ts";
import type { Behaviour } from "./behaviour.ts";
import type { CheckRun } from "./checks.ts";
import { MAIN_AGENT } from "./setup.ts";
import type { TraceEvent } from "./trace.ts";

/** A tool call of the main agent, and what came back. */
export interface Call {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly isError: boolean;
  /** Calls with the same number may have run at once; a lower one had ended. */
  readonly batch: number;
}

/** The calls one assistant message sent together. */
export interface Step {
  readonly turn: number;
  readonly calls: readonly Call[];
}

interface Line {
  readonly type?: string;
  readonly message?: { readonly id?: string; readonly content?: string | readonly Block[] };
}

interface Block {
  readonly type: string;
  readonly id?: string;
  readonly name?: string;
  readonly input?: Readonly<Record<string, unknown>>;
}

interface Position {
  readonly step: number;
  readonly batch: number;
}

/** Numbers each call with the message that sent it and with the calls it ran beside, from the agents' transcripts. */
export function numberSteps(
  events: readonly TraceEvent[],
  control: string,
  parallelCalls: Behaviour["parallel_calls"],
): TraceEvent[] {
  const agents = new Set(events.flatMap((event) => (event.kind === "call" ? [event.agent] : [])));
  const positions = new Map(
    [...agents].flatMap((agent) => [
      ...readPositions(path.join(control, `${agent}.transcript.jsonl`), parallelCalls),
    ]),
  );
  return events.map((event) =>
    event.kind === "call" ? { ...event, ...positions.get(event.id ?? "") } : event,
  );
}

/** Adds the main agent's calls that were still running when the conversation was ended. */
export function addUnfinishedCalls(events: readonly TraceEvent[], control: string): TraceEvent[] {
  const finished = new Set(events.flatMap((event) => (event.kind === "call" ? [event.id] : [])));
  const unfinished = readBlocks(path.join(control, `${MAIN_AGENT}.transcript.jsonl`)).flatMap(
    ({ block }): TraceEvent[] =>
      block.type !== "tool_use" || block.name === undefined || finished.has(block.id)
        ? []
        : [
            {
              kind: "call",
              agent: MAIN_AGENT,
              id: block.id,
              tool: block.name.replace("mcp__nyte__", ""),
              input: block.input ?? {},
              output: "(the run ended before this call did)",
              outcome: "ok",
              ms: 0,
            },
          ],
  );
  return [...events, ...unfinished];
}

/** Groups the main agent's calls by the message that sent them, in the order they ran. */
export function readSteps(run: Pick<CheckRun, "events">): Step[] {
  const steps = new Map<number, { turn: number; calls: Call[] }>();
  let turn = 0;
  for (const event of run.events) {
    if (event.kind === "turn") ({ turn } = event);
    if (event.kind !== "call" || event.agent !== MAIN_AGENT) continue;
    if (event.step === undefined || event.batch === undefined) continue;
    const step = steps.get(event.step) ?? { turn, calls: [] };
    steps.set(event.step, step);
    step.calls.push({
      tool: event.tool,
      input: event.input,
      isError: event.outcome === "error",
      batch: event.batch,
    });
  }
  return [...steps]
    .toSorted(([left], [right]) => left - right)
    .map(([, { turn: sentIn, calls }]) => ({
      turn: sentIn,
      calls: calls.toSorted((left, right) => left.batch - right.batch),
    }));
}

/** Says whether a call had ended before another began. */
export function endedBefore(first: Call, then: Call): boolean {
  return first.batch < then.batch;
}

/** Says whether a call is a shell command that matches. */
export function runs(call: Call, pattern: RegExp): boolean {
  return call.tool === "shell" && pattern.test(String(call.input["command"]));
}

function readPositions(
  transcript: string,
  parallelCalls: Behaviour["parallel_calls"],
): Map<string, Position> {
  const messages: string[] = [];
  const positions = new Map<string, Position>();
  let batch = 0;
  let last: { readonly message: string; readonly isShared: boolean } | undefined;
  for (const { message, block } of readBlocks(transcript)) {
    if (!messages.includes(message)) messages.push(message);
    if (block.type !== "tool_use" || block.id === undefined) continue;
    const isShared = runsAtOnce((block.name ?? "").replace("mcp__nyte__", ""), parallelCalls);
    if (last?.message !== message || !last.isShared || !isShared) batch += 1;
    last = { message, isShared };
    positions.set(block.id, { step: messages.indexOf(message) + 1, batch });
  }
  return positions;
}

function readBlocks(transcript: string): { message: string; block: Block }[] {
  if (!existsSync(transcript)) return [];
  return readFileSync(transcript, "utf8")
    .split("\n")
    .filter((text) => text.endsWith("}"))
    .flatMap((text) => {
      const { type, message }: Line = JSON.parse(text);
      const id = message?.id;
      if (type !== "assistant" || id === undefined || typeof message?.content === "string") {
        return [];
      }
      return (message?.content ?? []).map((block) => ({ message: id, block }));
    });
}
