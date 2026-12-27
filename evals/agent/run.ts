import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { agentSetup, runAttempt } from "./lib/attempt.ts";
import type { Attempt } from "./lib/attempt.ts";
import { readBehaviour } from "./lib/behaviour.ts";
import { loadCases } from "./lib/case.ts";
import type { Case } from "./lib/case.ts";
import { closeSessions } from "./lib/claude.ts";
import { neutralFolder, removeResults } from "./lib/folders.ts";
import { systemPrompt } from "./lib/prompt.ts";
import { prepareWorkspace, runHook } from "./lib/workspace.ts";

const RESULTS = path.join(import.meta.dirname, "results");
const USAGE =
  "node evals/agent/run.ts [--case id,id] [--repeat N] [--parallel N] [--model id] [--effort level] [--judge-model id] [--env dir] [--label name] [--dry]";

interface CaseSummary {
  readonly id: string;
  readonly category: string;
  readonly passed: number;
  readonly graded: number;
  readonly errors: number;
  readonly rate: number | null;
  readonly failed: Readonly<Record<string, number>>;
  readonly attempts: readonly Attempt[];
}

const { values: flags } = parseArgs({
  options: {
    case: { type: "string", default: "" },
    repeat: { type: "string", default: "1" },
    parallel: { type: "string", default: "4" },
    model: { type: "string", default: "claude-opus-5-5" },
    effort: { type: "string" },
    "judge-model": { type: "string", default: "sonnet" },
    env: { type: "string", default: path.join(import.meta.dirname, "env") },
    label: { type: "string", default: new Date().toISOString().slice(0, 19).replaceAll(":", "-") },
    dry: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void closeSessions().finally(() => process.exit(1)));
}

if (flags.help) console.log(USAGE);
else if (flags.dry) dry(selectedCases());
else await runAll(selectedCases());

function selectedCases(): Case[] {
  return loadCases(flags.case.split(",").filter(Boolean));
}

function dry(cases: readonly Case[]): void {
  const env = copyEnv();
  for (const evalCase of cases) {
    const place = neutralFolder();
    const workspace = prepareWorkspace(evalCase, place, env);
    runHook(evalCase, "teardown.sh", workspace);
    const setup = agentSetup(evalCase, workspace, { control: place, env, model: flags.model });
    console.log(systemPrompt(setup));
    const tools: { name: string }[] = JSON.parse(
      readFileSync(path.join(env, "tools.json"), "utf8"),
    );
    console.log(`\nTools: ${tools.map(({ name }) => `mcp__nyte__${name}`).join(", ")}`);
    rmSync(place, { recursive: true });
  }
  rmSync(path.dirname(env), { recursive: true });
}

async function runAll(cases: readonly Case[]): Promise<void> {
  const repeat = countFlag("repeat");
  const results = freshResults(flags.label);
  const env = copyEnv();
  symlinkSync(env, path.join(results, "env"));
  const attempts = new Map<string, Attempt[]>(cases.map(({ id }) => [id, []]));
  const queue = Array.from({ length: repeat }, (_, index) =>
    cases.map((evalCase) => ({ evalCase, number: index + 1 })),
  ).flat();

  const work = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const { evalCase, number } = next;
      const { model, effort, "judge-model": judgeModel } = flags;
      const attempt = await runAttempt(evalCase, {
        results: path.join(results, evalCase.id, String(number)),
        env,
        model,
        effort,
        judgeModel,
      });
      attempts.get(evalCase.id)?.push(attempt);
      const cost = `$${attempt.costUsd.toFixed(2)}`;
      console.log(`${attempt.status} ${evalCase.id} #${number} ${attempt.seconds}s ${cost}`);
    }
  };
  await Promise.all(Array.from({ length: countFlag("parallel") }, work));

  const summaries = cases.map((evalCase) => summarize(evalCase, attempts.get(evalCase.id) ?? []));
  const rates = summaries.flatMap(({ rate }) => (rate === null ? [] : [rate]));
  const score =
    rates.length === 0 ? null : rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
  const { model, effort, label } = flags;
  writeFileSync(
    path.join(results, "summary.json"),
    JSON.stringify(
      { label, env: path.resolve(flags.env), model, effort, repeat, score, cases: summaries },
      null,
      2,
    ),
  );
  printTable(summaries, score, results);
}

function summarize({ id, category }: Case, attempts: readonly Attempt[]): CaseSummary {
  const passed = attempts.filter(({ status }) => status === "pass").length;
  const errors = attempts.filter(({ status }) => status === "error").length;
  const graded = attempts.length - errors;
  const failed: Record<string, number> = {};
  for (const { checks } of attempts) {
    for (const { name, pass } of checks) if (!pass) failed[name] = (failed[name] ?? 0) + 1;
  }
  const rate = graded === 0 ? null : passed / graded;
  return { id, category, passed, graded, errors, rate, failed, attempts };
}

function printTable(
  summaries: readonly CaseSummary[],
  score: number | null,
  results: string,
): void {
  const width = Math.max(4, ...summaries.map(({ id }) => id.length));
  console.log(`\n${"case".padEnd(width)}  passed  problems`);
  for (const { id, passed, graded, failed, attempts } of summaries) {
    const problems = [
      ...Object.entries(failed).map(([name, count]) => `${count}x ${name.slice(0, 100)}`),
      ...attempts.flatMap(({ error }) => (error === undefined ? [] : [`error: ${error}`])),
    ];
    console.log(`${id.padEnd(width)}  ${`${passed}/${graded}`.padEnd(6)}  ${problems.join("; ")}`);
  }
  const percent =
    score === null ? "none, every attempt had an error" : `${(score * 100).toFixed(1)}%`;
  console.log(`\nscore ${percent}\n${path.join(results, "summary.json")}`);
}

function freshResults(label: string): string {
  if (!/^\w[\w.-]*$/u.test(label)) throw new Error(`--label ${label}: use letters, digits, . _ -`);
  const results = path.join(RESULTS, label);
  removeResults(results);
  mkdirSync(results, { recursive: true });
  return results;
}

function copyEnv(): string {
  const env = path.join(neutralFolder(), "env");
  cpSync(path.resolve(flags.env), env, { recursive: true });
  readBehaviour(env);
  return env;
}

function countFlag(name: "repeat" | "parallel"): number {
  const count = Number(flags[name]);
  if (!Number.isInteger(count) || count < 1) throw new Error(`--${name} has to be 1 or more`);
  return count;
}
