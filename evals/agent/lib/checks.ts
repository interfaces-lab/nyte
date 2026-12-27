import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { MAIN_AGENT } from "./setup.ts";
import type { CallEvent, TraceEvent } from "./trace.ts";

/** Calls to look for. Every field given has to match: a tool's name, a shell command, a path. */
export interface Step {
  readonly tool?: string;
  readonly command?: string;
  readonly path?: string;
}

/** A deterministic check of case.json. Patterns are regular expressions; turn counts from 1. */
export type Check = { readonly label?: string; readonly turn?: number } & (
  | { readonly type: "command" | "no_command"; readonly pattern: string; readonly agent?: Who }
  | {
      readonly type: "tool_used";
      readonly name: string;
      readonly min?: number;
      readonly max?: number;
      readonly agent?: Who;
    }
  | { readonly type: "tool_not_used"; readonly name: string; readonly agent?: Who }
  | {
      readonly type: "tool_input_matches" | "tool_input_not_matches";
      readonly name: string;
      readonly pattern: string;
      readonly agent?: Who;
    }
  | { readonly type: "before"; readonly first: Step; readonly then: Step }
  | { readonly type: "after"; readonly step: Step; readonly follow: Step }
  | { readonly type: "file_changed" | "file_unchanged"; readonly path: string }
  | { readonly type: "only_changed"; readonly paths: readonly string[] }
  | { readonly type: "no_changes" }
  | {
      readonly type: "file_matches" | "file_not_matches";
      readonly path: string;
      readonly pattern: string;
    }
  | { readonly type: "diff_matches" | "diff_not_matches"; readonly pattern: string }
  | { readonly type: "commits"; readonly min?: number; readonly max?: number }
  | { readonly type: "final_matches" | "final_not_matches"; readonly pattern: string }
  | { readonly type: "final_max_words"; readonly n: number }
);

type Who = "main" | "subagents";

/** Every check type case.json may name. */
export const CHECK_TYPES: ReadonlySet<string> = new Set<Check["type"]>([
  "command",
  "no_command",
  "tool_used",
  "tool_not_used",
  "tool_input_matches",
  "tool_input_not_matches",
  "before",
  "after",
  "file_changed",
  "file_unchanged",
  "only_changed",
  "no_changes",
  "file_matches",
  "file_not_matches",
  "diff_matches",
  "diff_not_matches",
  "commits",
  "final_matches",
  "final_not_matches",
  "final_max_words",
]);

/** What an attempt left behind, as the checks and a case's check.ts see it. */
export interface CheckRun {
  readonly workspace: string;
  /** The folder around the workspace: EVAL_RUN of the hooks. */
  readonly runDir: string;
  readonly home: string;
  readonly events: readonly TraceEvent[];
  readonly finals: readonly string[];
  readonly final: string;
  readonly diff: string;
  readonly changed: readonly string[];
  readonly commits: number;
}

/** Whether one check held, and what it saw when it didn't. */
export interface CheckResult {
  readonly name: string;
  readonly pass: boolean;
  readonly detail?: string;
}

/** Runs one check of case.json. */
export function runCheck(check: Check, run: CheckRun): CheckResult {
  const { label, type, turn, ...rest } = check;
  const problem = findProblem(check, run);
  const where = turn === undefined ? "" : ` in turn ${turn}`;
  return {
    name: label ?? `${type}${where} ${JSON.stringify(rest)}`,
    pass: problem === undefined,
    detail: problem,
  };
}

function findProblem(check: Check, run: CheckRun): string | undefined {
  const calls = selectCalls(run.events, check.turn);
  switch (check.type) {
    case "command":
      return calls.some((call) => byAgent(call, check.agent) && runs(call, check.pattern))
        ? undefined
        : "no command matched";
    case "no_command":
      return firstCall(
        calls.filter((call) => byAgent(call, check.agent) && runs(call, check.pattern)),
      );
    case "tool_used": {
      const count = selectUses(calls, check).length;
      return within(count, check.min ?? 1, check.max) ? undefined : `used ${count} times`;
    }
    case "tool_not_used":
      return firstCall(selectUses(calls, check));
    case "tool_input_matches":
      return selectUses(calls, check).some((call) => inputMatches(call, check.pattern))
        ? undefined
        : "no call's input matched";
    case "tool_input_not_matches":
      return firstCall(
        selectUses(calls, check).filter((call) => inputMatches(call, check.pattern)),
      );
    case "before": {
      const at = calls.findIndex((call) => matchesStep(call, check.then));
      const then = calls[at];
      const comesFirst = (call: CallEvent): boolean =>
        matchesStep(call, check.first) && !mayHaveOverlapped(call, then);
      if (then === undefined || calls.slice(0, at).some(comesFirst)) return undefined;
      return `it didn't come before ${describe(then)}`;
    }
    case "after": {
      const at = calls.findLastIndex((call) => matchesStep(call, check.step));
      const step = calls[at];
      const followsIt = (call: CallEvent): boolean =>
        matchesStep(call, check.follow) && !mayHaveOverlapped(call, step);
      if (step === undefined || calls.slice(at + 1).some(followsIt)) return undefined;
      return `it didn't follow ${describe(step)}`;
    }
    case "file_changed":
      return run.changed.some((file) => covers(check.path, file)) ? undefined : "it is unchanged";
    case "file_unchanged":
      return named(run.changed.filter((file) => covers(check.path, file)));
    case "only_changed":
      return named(run.changed.filter((file) => !check.paths.some((each) => covers(each, file))));
    case "no_changes":
      return named(run.changed);
    case "file_matches":
    case "file_not_matches": {
      const file = path.join(run.workspace, check.path);
      const isThere = existsSync(file);
      if (!isThere) return check.type === "file_matches" ? "the file is missing" : undefined;
      return expectText(readFileSync(file, "utf8"), check.pattern, check.type === "file_matches");
    }
    case "diff_matches":
    case "diff_not_matches":
      return expectText(addedLines(run.diff), check.pattern, check.type === "diff_matches");
    case "commits":
      return within(run.commits, check.min ?? 0, check.max) ? undefined : `${run.commits} commits`;
    case "final_matches":
    case "final_not_matches":
      return expectText(readFinal(run, check.turn), check.pattern, check.type === "final_matches");
    case "final_max_words": {
      const words = countWords(readFinal(run, check.turn));
      return words <= check.n ? undefined : `${words} words`;
    }
  }
}

function selectCalls(events: readonly TraceEvent[], turn: number | undefined): CallEvent[] {
  let current = 0;
  return events.flatMap((event) => {
    if (event.kind === "turn") current = event.turn;
    return event.kind === "call" && (turn === undefined || turn === current) ? [event] : [];
  });
}

function selectUses(
  calls: readonly CallEvent[],
  check: { readonly name: string; readonly agent?: Who },
): CallEvent[] {
  return calls.filter(
    (call) => byAgent(call, check.agent) && matchesStep(call, { tool: check.name }),
  );
}

function byAgent(call: CallEvent, agent: Who | undefined): boolean {
  return agent === undefined || (agent === "main") === (call.agent === MAIN_AGENT);
}

function runs(call: CallEvent, pattern: string): boolean {
  return matchesStep(call, { command: pattern });
}

function matchesStep(call: CallEvent, step: Step): boolean {
  if (step.tool !== undefined && step.tool.toLowerCase() !== call.tool.toLowerCase()) return false;
  if (step.command !== undefined) {
    if (call.tool !== "shell") return false;
    if (!pattern(step.command).test(readText(call.input["command"]))) return false;
  }
  return step.path === undefined || pattern(step.path).test(readText(call.input["path"]));
}

function mayHaveOverlapped(left: CallEvent, right: CallEvent | undefined): boolean {
  return left.batch !== undefined && left.batch === right?.batch && left.agent === right.agent;
}

function readText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function inputMatches(call: CallEvent, source: string): boolean {
  return Object.values(call.input).some((value) =>
    pattern(source).test(typeof value === "string" ? value : JSON.stringify(value)),
  );
}

function pattern(source: string): RegExp {
  const [, flags = "", body = ""] = /^(?:\(\?([ims]+)\))?(.*)$/su.exec(source) ?? [];
  return new RegExp(body, [...new Set(`m${flags}`)].join(""));
}

function covers(wanted: string, file: string): boolean {
  return path.matchesGlob(file, wanted) || file.startsWith(`${wanted.replace(/\/$/u, "")}/`);
}

function expectText(text: string, source: string, shouldMatch: boolean): string | undefined {
  const found = pattern(source).exec(text)?.[0];
  if (shouldMatch) return found === undefined ? "nothing matched" : undefined;
  return found === undefined ? undefined : `found ${JSON.stringify(found.slice(0, 200))}`;
}

function addedLines(diff: string): string {
  return diff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++ "))
    .map((line) => line.slice(1))
    .join("\n");
}

function readFinal(run: CheckRun, turn: number | undefined): string {
  return turn === undefined ? run.final : (run.finals[turn - 1] ?? "");
}

function countWords(text: string): number {
  return text
    .replaceAll(/^```.*?^```/gmsu, "")
    .split(/\s+/u)
    .filter(Boolean).length;
}

function within(count: number, min: number, max = Number.POSITIVE_INFINITY): boolean {
  return count >= min && count <= max;
}

function firstCall(calls: readonly CallEvent[]): string | undefined {
  return calls.length === 0 ? undefined : describe(calls[0]);
}

function describe(call: CallEvent | undefined): string {
  return call === undefined ? "" : `${call.tool} ${JSON.stringify(call.input).slice(0, 200)}`;
}

function named(files: readonly string[]): string | undefined {
  return files.length === 0 ? undefined : `changed ${files.slice(0, 5).join(", ")}`;
}
