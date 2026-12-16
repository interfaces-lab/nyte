import { createRoot } from "react-dom/client";
import { openPage, scenario } from "./chat-switch-measure.tsx";
import { timeCallbacks } from "./chat-switch-timing.ts";
import type { Page, Run, Visit } from "./chat-switch-measure.tsx";
import { chat } from "./chat-switch-server.ts";
import type { ChatShape } from "./chat-switch-server.ts";

const SIZES = [1, 5, 10, 20, 40] as const;

const WHAT_IFS: readonly { readonly name: string; readonly shape: ChatShape }[] = [
  { name: "plain answers", shape: { turns: 20, answers: "plain", tools: true } },
  { name: "no tool calls", shape: { turns: 20, answers: "markdown", tools: false } },
  { name: "plain answers, no tool calls", shape: { turns: 20, answers: "plain", tools: false } },
];

/** The profile as JSON: cold opens at 0 ms by transcript size, and with lighter turns. */
export interface ProfileReport {
  readonly window: Page["window"];
  readonly warmup: Visit;
  readonly runs: readonly Run[];
  readonly errors: readonly string[];
}

export async function run(): Promise<string> {
  const page = await openPage();
  const callbacks = timeCallbacks(true);
  const plan = { sentinel: page.sentinel, mount: createRoot, delay: 0, callbacks };
  const opens = async (
    name: string,
    key: string,
    shape: ChatShape,
    fromTask = false,
  ): Promise<Run> => {
    const a = chat(`${key}a`, "Alpha", shape);
    const b = chat(`${key}b`, "Bravo", shape);

    return scenario({
      ...plan,
      name,
      fromTask,
      first: a,
      steps: [{ to: b }, { to: a }, { to: b }, { to: a }],
    });
  };
  const warmup = await opens("warmup", "w", { turns: 20, answers: "markdown", tools: true });
  const runs: Run[] = [];

  for (const turns of SIZES) {
    runs.push(
      await opens(`turns ${String(turns)}`, `t${String(turns)}`, {
        turns,
        answers: "markdown",
        tools: true,
      }),
    );
  }

  for (const [index, { name, shape }] of WHAT_IFS.entries()) {
    runs.push(await opens(name, `x${String(index)}`, shape));
  }

  runs.push(
    await opens(
      "turns 20, switched from a task",
      "k",
      { turns: 20, answers: "markdown", tools: true },
      true,
    ),
  );

  const report: ProfileReport = {
    window: page.window,
    warmup: warmup.mount,
    runs,
    errors: page.errors.slice(0, 20),
  };

  return JSON.stringify(report);
}
