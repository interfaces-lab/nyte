import { setTimeout as sleep } from "node:timers/promises";
import type { BenchApp } from "./bench-app.ts";
import { FOLDER } from "./bench-server.ts";
import {
  click,
  closeWindow,
  launch,
  probe,
  readyWindow,
  setPrefix,
  shotName,
  waitFor,
} from "./bench-driver.ts";
import type { Context } from "./bench-driver.ts";
import { spread } from "./window-report.ts";
import type { Part, RevealTiming, Spread, WindowRecord } from "./window-report.ts";

/** One window's reveal. */
export interface RevealRun {
  /** The name its pictures were given, such as "cold-01". */
  readonly label: string;
  readonly timing: RevealTiming;
  /** The picture taken as the window showed, in the report's folder. */
  readonly shot: string | undefined;
  readonly events: WindowRecord["events"];
}

/**
 * The reveals of several windows of one kind. Each spread sums up the {@link RevealTiming} field
 * of the same name over the runs that measured it.
 */
export interface RevealSummary {
  /** The parts each window had to paint to count as ready. */
  readonly needs: readonly Part[];
  readonly shownNotReadyMs: Spread;
  readonly createdToShowMs: Spread;
  readonly createdToReadyMs: Spread;
  readonly readyToShowToWindowReadyMs: Spread;
  readonly readyToShowToGateMs: Spread;
  readonly gateToReadyMs: Spread;
  readonly gateToHandOverMs: Spread;
  /** Of the runs, how many showed the splash. */
  readonly splashShown: number;
  readonly splashMs: Spread;
  /** Frames on screen, over every run, that lacked a part with no splash over them. */
  readonly emptyFrames: number;
  /** Of the runs, how many showed with each part missing. */
  readonly missingAtShow: Readonly<Partial<Record<Part, number>>>;
  readonly runs: readonly RevealRun[];
}

/** Sums up `runs`, each of which needed the parts in `needs`. */
export function summarize(needs: readonly Part[], runs: readonly RevealRun[]): RevealSummary {
  const missingAtShow: Partial<Record<Part, number>> = {};

  for (const run of runs) {
    for (const part of run.timing.missingAtShow) {
      missingAtShow[part] = (missingAtShow[part] ?? 0) + 1;
    }
  }

  const known = (values: readonly (number | null)[]): number[] =>
    values.filter((value): value is number => value !== null);

  return {
    needs,
    shownNotReadyMs: spread(known(runs.map((run) => run.timing.shownNotReadyMs))),
    createdToShowMs: spread(runs.map((run) => run.timing.createdToShowMs)),
    createdToReadyMs: spread(known(runs.map((run) => run.timing.createdToReadyMs))),
    readyToShowToWindowReadyMs: spread(
      known(runs.map((run) => run.timing.readyToShowToWindowReadyMs)),
    ),
    readyToShowToGateMs: spread(known(runs.map((run) => run.timing.readyToShowToGateMs))),
    gateToReadyMs: spread(known(runs.map((run) => run.timing.gateToReadyMs))),
    gateToHandOverMs: spread(known(runs.map((run) => run.timing.gateToHandOverMs))),
    splashShown: runs.filter((run) => run.timing.splash).length,
    splashMs: spread(known(runs.map((run) => run.timing.splashMs))),
    emptyFrames: runs.reduce((sum, run) => sum + run.timing.emptyFrames, 0),
    missingAtShow,
    runs,
  };
}

/**
 * Launches the app once, opens the first long chat and quits, so the cold launches that follow
 * reopen a saved layout with that chat on screen.
 */
export async function saveLayout(context: Context): Promise<void> {
  const app = await launch(context, "warmup");

  try {
    const chat = context.seeded.long[0];

    if (chat === undefined) throw new Error("The bench needs a long chat");
    const { record } = await readyWindow(app, "warmup", ["sidebar"]);

    await click(app, record.id, `[data-chat-id="${chat}"] [data-slot="row-primary"]`);
    await waitFor(
      async () =>
        (await probe(app, record.id))?.firsts.transcript === undefined ? undefined : true,
      "the long chat's transcript",
    );
    await sleep(1500);
  } finally {
    await app.close();
  }
}

/** Launches the app cold as many times as the options ask, and times each first window's reveal. */
export async function coldLaunches(context: Context): Promise<RevealSummary> {
  const needs: Part[] = ["sidebar", "transcript"];
  const runs: RevealRun[] = [];

  for (let index = 0; index < context.options.coldLaunches; index += 1) {
    const label = `cold-${String(index + 1).padStart(2, "0")}`;
    const app = await launch(context, label);

    try {
      const { timing, record } = await readyWindow(app, label, needs);

      runs.push({ label, timing, shot: shotName(record), events: record.events });
      console.log(`${label}: ${JSON.stringify(timing)}`);
      await sleep(300);
    } finally {
      await app.close();
    }
  }

  return summarize(needs, runs);
}

type NewWindow = "blank" | "chat" | "code";

/**
 * Opens new windows in a running app, from the main window `main`, and times each reveal: blank
 * windows from the New Window menu item, windows that open a long chat, and code windows. It
 * opens as many of each as the options ask and closes each one before the next.
 */
export async function newWindows(
  context: Context,
  app: BenchApp,
  main: number,
): Promise<Readonly<Record<NewWindow, RevealSummary>>> {
  const opens: Readonly<
    Record<NewWindow, { readonly needs: readonly Part[]; readonly open: () => Promise<unknown> }>
  > = {
    blank: {
      needs: ["sidebar", "composer"],
      open: () =>
        app.evaluate(({ Menu }) => {
          const item = Menu.getApplicationMenu()
            ?.items.flatMap((top) => top.submenu?.items ?? [])
            .find((entry) => entry.label === "New Window");

          if (item === undefined) throw new Error("The menu has no New Window");
          item.click();
        }),
    },
    chat: {
      needs: ["sidebar", "transcript"],
      open: async () => {
        const url = new URL(await app.inPage<string>(main, "location.href"));

        url.searchParams.set("open-chat", context.seeded.long[1] ?? "");
        await app.inPage(main, `window.nyteShell.newWindow(${JSON.stringify(url.toString())})`);
      },
    },
    code: {
      needs: ["files"],
      open: () => app.inPage(main, `window.nyteCode.open(${JSON.stringify(FOLDER)})`),
    },
  };
  const measure = async (kind: NewWindow): Promise<RevealSummary> => {
    const { needs, open } = opens[kind];
    const runs: RevealRun[] = [];

    for (let index = 0; index < context.options.newWindows; index += 1) {
      const label = `${kind}-window-${String(index + 1).padStart(2, "0")}`;

      await setPrefix(app, label);
      await open();
      const { record, timing } = await readyWindow(app, label, needs);

      runs.push({ label, timing, shot: shotName(record), events: record.events });
      console.log(`${label}: ${JSON.stringify(timing)}`);
      await sleep(300);
      await closeWindow(app, record.id);
      await sleep(200);
    }

    return summarize(needs, runs);
  };

  return {
    blank: await measure("blank"),
    chat: await measure("chat"),
    code: await measure("code"),
  };
}
