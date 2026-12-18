import { createRoot } from "react-dom/client";
import { GIVE_UP_MS, openPage, QUIET_MS, scenario } from "./chat-switch-measure.tsx";
import type { Page, Run, Visit } from "./chat-switch-measure.tsx";
import { chat, SLOW_TURNS, SLOW_TURNS_MS, TURNS } from "./chat-switch-server.ts";
import type { Chat, ChatShape } from "./chat-switch-server.ts";

export type { Run, Scenario, Visit } from "./chat-switch-measure.tsx";

const DELAYS = [0, 10] as const;

const SHORT: ChatShape = { turns: TURNS, answers: "plain", tools: false };

function pair(prefix: string, delay: number, shape?: ChatShape): readonly [Chat, Chat] {
  return [
    chat(`${prefix}a${String(delay)}`, "Alpha", shape),
    chat(`${prefix}b${String(delay)}`, "Bravo", shape),
  ];
}

/** The whole measurement as JSON: the window, the chats and every visit of every run. */
export interface Report {
  readonly window: Page["window"];
  readonly chat: Readonly<Record<string, number>>;
  readonly warmup: Visit;
  readonly runs: readonly Run[];
  readonly errors: readonly string[];
}

export async function run(): Promise<string> {
  const page = await openPage();
  const { sentinel } = page;
  const plan = { sentinel, mount: createRoot };
  const slowCold = (delay: number): Promise<Run> => {
    const [a, b] = pair("s", delay);

    return scenario({
      ...plan,
      name: "slow-cold",
      delay,
      first: a,
      steps: [{ to: b, answering: SLOW_TURNS }],
    });
  };
  const warm = chat("w", "Warmup");
  const warmup = await scenario({ ...plan, name: "switches", delay: 0, first: warm, steps: [] });
  const runs: Run[] = [];

  for (const delay of DELAYS) {
    if (page.window.reducedMotion) {
      runs.push(await slowCold(delay));
      continue;
    }
    const [a, b] = pair("r", delay);
    const [g, h] = pair("l", delay);
    const [i, j] = pair("t", delay, SHORT);
    const [k, m] = pair("c", delay);

    runs.push(
      await scenario({
        ...plan,
        name: "switches",
        delay,
        first: a,
        steps: [{ to: b }, { to: a }, { to: b }],
      }),
      await scenario({
        ...plan,
        name: "reading",
        delay,
        first: g,
        steps: [{ to: h, leaveReading: true }, { to: g }],
      }),
      await scenario({
        ...plan,
        name: "short",
        delay,
        first: i,
        steps: [{ to: j }, { to: i }, { to: j }],
      }),
      await slowCold(delay),
      await scenario({
        ...plan,
        name: "reconnect",
        delay,
        first: k,
        steps: [{ to: m }, { to: k, answering: SLOW_TURNS }],
      }),
    );
  }

  const report: Report = {
    window: page.window,
    chat: {
      turns: TURNS,
      callsPerTurn: 3,
      quietMs: QUIET_MS,
      giveUpMs: GIVE_UP_MS,
      slowTurnsMs: SLOW_TURNS_MS,
    },
    warmup: warmup.mount,
    runs,
    errors: page.errors.slice(0, 20),
  };

  return JSON.stringify(report);
}
