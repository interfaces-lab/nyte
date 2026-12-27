import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { startAgent } from "./agent.ts";
import { readBehaviour } from "./behaviour.ts";
import type { Case } from "./case.ts";
import { runCheck } from "./checks.ts";
import type { CheckResult, CheckRun } from "./checks.ts";
import { neutralFolder } from "./folders.ts";
import { judge } from "./judge.ts";
import { writeHistory } from "./replay.ts";
import { MAIN_AGENT } from "./setup.ts";
import type { AgentSetup } from "./setup.ts";
import { addUnfinishedCalls, numberSteps } from "./steps.ts";
import { append, readBackground, readTrace, writeTrace } from "./trace.ts";
import { prepareWorkspace, readChanges, runHook } from "./workspace.ts";
import type { Workspace } from "./workspace.ts";

const POLL_MS = 500;
const LAST_CALL_MS = 5000;
const ARTIFACTS =
  /(?:\.prompt\.md|\.transcript\.jsonl|trace\.jsonl|final\.md|changes\.diff|attempt\.json)$/u;

/** What an attempt is run with, besides its case. */
export interface AttemptOptions {
  readonly results: string;
  readonly env: string;
  readonly model: string;
  readonly effort?: string;
  readonly judgeModel: string;
}

/** How an attempt went; an error is the harness's, and says nothing about the agent. */
export interface Attempt {
  readonly status: "pass" | "fail" | "error";
  readonly checks: readonly CheckResult[];
  readonly error?: string;
  readonly seconds: number;
  readonly costUsd: number;
  readonly calls: number;
}

interface Conversation {
  readonly finals: readonly string[];
  readonly costUsd: number;
  readonly isTimedOut: boolean;
}

class TimeLimitError extends Error {}

class CallLimitError extends Error {}

/** Prepares a workspace, has the agent work through the case's turns, and checks what it did. */
export async function runAttempt(evalCase: Case, options: AttemptOptions): Promise<Attempt> {
  const { results } = options;
  const startedAt = performance.now();
  const place = neutralFolder();
  const control = neutralFolder();
  mkdirSync(results, { recursive: true });
  symlinkSync(path.join(place, evalCase.project), path.join(results, "workspace"));
  symlinkSync(control, path.join(results, "run"));
  let costUsd = 0;
  let checks: CheckResult[] = [];
  let error: string | undefined;
  let workspace: Workspace | undefined;
  const trace = path.join(control, "trace.jsonl");
  try {
    workspace = prepareWorkspace(evalCase, place, options.env);
    const setup = agentSetup(evalCase, workspace, { ...options, control });
    if (evalCase.replay !== undefined && setup.history !== undefined) {
      writeHistory(evalCase.replay, workspace, setup.history);
    }
    const conversation = await converse(evalCase, setup);
    ({ costUsd } = conversation);
    checks = await checkAttempt(evalCase, workspace, conversation, { ...options, control });
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  try {
    if (workspace !== undefined) runHook(evalCase, "teardown.sh", workspace);
  } catch (caught) {
    error ??= caught instanceof Error ? caught.message : String(caught);
  }
  const attempt: Attempt = {
    status: error === undefined ? (checks.every(({ pass }) => pass) ? "pass" : "fail") : "error",
    checks,
    error,
    seconds: Math.round((performance.now() - startedAt) / 1000),
    costUsd,
    calls: readTrace(trace).filter(({ kind }) => kind === "call").length,
  };
  writeFileSync(path.join(control, "attempt.json"), JSON.stringify(attempt, null, 2));
  cpSync(control, results, {
    recursive: true,
    filter: (file) => file === control || ARTIFACTS.test(file),
  });
  for (const folder of [place, control]) {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch (caught) {
      console.error(`Left ${folder}: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }
  return attempt;
}

/** What the main agent of a case runs with. */
export function agentSetup(
  evalCase: Case,
  workspace: Workspace,
  options: Pick<AttemptOptions, "env" | "model" | "effort"> & { readonly control: string },
): AgentSetup {
  return {
    agent: MAIN_AGENT,
    folder: workspace.folder,
    place: workspace.place,
    control: options.control,
    skills: workspace.skills,
    home: workspace.home,
    path: workspace.path,
    env: options.env,
    model: options.model,
    effort: options.effort,
    answers: evalCase.answers,
    search: evalCase.search,
    omitSections: evalCase.omit_sections,
    trace: path.join(options.control, "trace.jsonl"),
    background: path.join(options.control, "background.jsonl"),
    history:
      evalCase.replay === undefined ? undefined : path.join(options.control, "history.jsonl"),
  };
}

async function converse(evalCase: Case, setup: AgentSetup): Promise<Conversation> {
  const deadline = performance.now() + evalCase.timeout_s * 1000;
  let calls = 0;
  let lastCall: NodeJS.Timeout | undefined;
  const session = startAgent(setup, {
    onText: (text) => append(setup.trace, { kind: "said", text }),
    onCall: () => {
      calls += 1;
      if (calls !== evalCase.max_calls) return;
      lastCall = setTimeout(
        () => void session.close(new CallLimitError(`${calls} calls sent`)),
        LAST_CALL_MS,
      );
    },
  });
  const timer = setTimeout(
    () => void session.close(new TimeLimitError(`${evalCase.timeout_s} s passed`)),
    evalCase.timeout_s * 1000,
  );
  const finals: string[] = [];
  const delivered = new Set<number>();
  let costUsd = 0;
  let isTimedOut = false;
  const say = async (turn: number, from: "user" | "background", text: string): Promise<void> => {
    append(setup.trace, { kind: "turn", turn, from, text });
    const result = await session.say(text);
    costUsd += result.costUsd;
    finals[turn - 1] = result.text || (finals[turn - 1] ?? "");
  };
  try {
    for (const [index, text] of evalCase.turns.entries()) {
      await say(index + 1, "user", text);
      for (;;) {
        const report = await nextReport(setup.background, delivered, deadline);
        if (report === undefined) break;
        await say(index + 1, "background", report);
      }
    }
  } catch (error) {
    if (error instanceof TimeLimitError) isTimedOut = true;
    else if (!(error instanceof CallLimitError)) throw error;
  } finally {
    clearTimeout(timer);
    clearTimeout(lastCall);
    await session.close();
  }
  return { finals, costUsd, isTimedOut };
}

async function nextReport(
  file: string,
  delivered: Set<number>,
  deadline: number,
): Promise<string | undefined> {
  for (;;) {
    const running = new Set<string>();
    for (const [index, event] of readBackground(file).entries()) {
      if (event.kind === "started") running.add(event.id);
      else running.delete(event.id);
      if (event.kind === "report" && !delivered.has(index)) {
        delivered.add(index);
        return event.text;
      }
    }
    if (running.size === 0 || performance.now() >= deadline) return undefined;
    await delay(POLL_MS);
  }
}

async function checkAttempt(
  evalCase: Case,
  workspace: Workspace,
  { finals, isTimedOut }: Conversation,
  { control, env, judgeModel }: AttemptOptions & { readonly control: string },
): Promise<CheckResult[]> {
  const changes = readChanges(workspace);
  const trace = path.join(control, "trace.jsonl");
  const events = numberSteps(
    addUnfinishedCalls(readTrace(trace), control),
    control,
    readBehaviour(env).parallel_calls,
  );
  writeTrace(trace, events);
  const run: CheckRun = {
    ...changes,
    workspace: workspace.root,
    runDir: workspace.place,
    home: workspace.home,
    events,
    finals,
    final: finals.at(-1) ?? "",
  };
  writeFileSync(path.join(control, "final.md"), finals.join("\n\n---\n\n"));
  writeFileSync(path.join(control, "changes.diff"), changes.diff);
  const results = [
    ...(isTimedOut
      ? [{ name: "time limit", pass: false, detail: `not done after ${evalCase.timeout_s} s` }]
      : []),
    ...evalCase.checks.map((check) => runCheck(check, run)),
    ...(await customChecks(evalCase, run)),
  ];
  if (evalCase.judge === undefined || isTimedOut) return results;
  try {
    return [...results, await judge(evalCase.judge, run, judgeModel)];
  } catch (error) {
    if (results.every(({ pass }) => pass)) throw error;
    return results;
  }
}

interface CheckModule {
  readonly check: (run: CheckRun) => CheckResult[] | Promise<CheckResult[]>;
}

async function customChecks(evalCase: Case, run: CheckRun): Promise<CheckResult[]> {
  const file = path.join(evalCase.dir, "check.ts");
  if (!existsSync(file)) return [];
  const module: CheckModule = await import(pathToFileURL(file).href);
  return module.check(run);
}
