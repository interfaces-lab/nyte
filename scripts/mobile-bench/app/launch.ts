import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import { dial } from "../../../packages/sdk/src/server/node.ts";
import { claimLiveRun, startServer } from "../server.ts";
import type { BenchServer, SeededChat } from "../server.ts";
import { compareTable, noiseFloors, runTable } from "./compare.ts";
import type { Floors } from "./compare.ts";
import { bootSimulator } from "./simulator.ts";
import type { Simulator } from "./simulator.ts";
import { LINKS, startTailnet } from "./tailnet.ts";
import type { LinkName } from "./tailnet.ts";
import { collectSeries } from "./timeline.ts";
import type { Point } from "./timeline.ts";

const USAGE = `Measures what someone waits for in the iPhone app, in a simulator on a tailnet of its own.

  node launch.ts run <App.app>
  node launch.ts ab <before.app> <after.app>
  node launch.ts compare <before.json> <after.json>
  node launch.ts noise <a.json> <b.json>     how far one build moves against itself

  --link wifi|cellular|slow   the connection between phone and Mac (cellular)
  --launches <n>              launches of each app (20)
  --away <seconds>            how long each launch is left in the background (12)
  --floors <file>             what noise wrote
  --out <dir>                 where results go (/tmp/nyte-launch/results)

Build an app with build.sh <checkout> <dir>.`;

const BLOCK = 5;

const SAVING_MS = 1000;

interface Results {
  readonly link: LinkName;
  readonly launches: readonly (readonly Point[])[];
}

interface Bench {
  readonly phone: Simulator;
  readonly server: BenchServer;
  readonly chat: SeededChat;
  readonly settings: Readonly<Record<string, string>>;
  readonly awayMs: number;
  readonly out: string;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      link: { type: "string", default: "cellular" },
      launches: { type: "string", default: "20" },
      away: { type: "string", default: "12" },
      floors: { type: "string" },
      out: { type: "string", default: "/tmp/nyte-launch/results" },
    },
  });
  const [command, ...files] = positionals;
  const [first, second] = files;
  const { link } = values;
  const floors: Floors =
    values.floors === undefined ? {} : JSON.parse(readFileSync(values.floors, "utf8"));
  if (first === undefined || !namesLink(link) || (command !== "run" && second === undefined)) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }

  switch (command) {
    case "run":
    case "ab": {
      const out = resolve(values.out);
      mkdirSync(out, { recursive: true });
      const measured = await measure(
        files.map((app) => resolve(app)),
        {
          link,
          launches: Number(values.launches),
          awayMs: Number(values.away) * 1000,
          out,
        },
      );
      const [before, after] = measured.map(({ launches }) => collectSeries(launches));
      if (before === undefined) return;
      console.log(after === undefined ? runTable(before) : compareTable(before, after, floors));
      return;
    }
    case "compare":
      console.log(compareTable(...pair(first, second), floors));
      return;
    case "noise":
      console.log(JSON.stringify(noiseFloors(...pair(first, second)), null, 2));
      return;
    default:
      console.log(USAGE);
      process.exitCode = 2;
  }
}

function namesLink(name: string): name is LinkName {
  return Object.hasOwn(LINKS, name);
}

function pair(first: string, second = "") {
  const [a, b] = [first, second].map((file) => {
    const results: Results = JSON.parse(readFileSync(file, "utf8"));

    return { link: results.link, series: collectSeries(results.launches) };
  });
  if (a === undefined || b === undefined || a.link !== b.link) {
    throw new Error("These were measured on different links, so they can't be compared.");
  }

  return [a.series, b.series] as const;
}

async function measure(
  apps: readonly string[],
  options: { link: LinkName; launches: number; awayMs: number; out: string },
): Promise<readonly Results[]> {
  const dir = mkdtempSync("/tmp/nyte-launch-home-");
  const booting = bootSimulator();
  const server = await startServer(dir);
  const tailnet = await startTailnet(dir, server.nyteSocket, options.link);
  const phone = await booting;
  try {
    const chat = server.chats.find(({ turns }) => turns === 20);
    if (chat === undefined) throw new Error("The bench server has no chat of 20 turns.");
    const asked = dial(server.nyteSocket);
    const { id } = await asked.call("server.version", {});
    asked.close();
    const bench: Bench = {
      phone,
      server,
      chat,
      awayMs: options.awayMs,
      out: options.out,
      settings: {
        CONTROL: tailnet.control,
        HOST: JSON.stringify({ id, name: "Bench", address: tailnet.address }),
      },
    };
    console.error("The server, the tailnet and the simulator are up.");
    await phone.install(apps[0] ?? "");
    await phone.clear();
    const launches = apps.map((): (readonly Point[])[] => []);

    const perBlock = Math.min(BLOCK, options.launches);
    for (const block of alternateOrder(apps.length, Math.ceil(options.launches / BLOCK))) {
      const kept = launches[block];
      const app = apps[block];
      if (kept === undefined || app === undefined) continue;
      await phone.install(app);
      await launch(bench);
      for (let trial = 0; trial < perBlock; trial += 1) {
        kept.push(await launch(bench));
        const load = (loadavg()[0] ?? 0).toFixed(1);
        console.error(`app ${block + 1}, launch ${kept.length}, load ${load}`);
        save(options.out, options.link, launches);
      }
    }

    return launches.map((each) => ({ link: options.link, launches: each }));
  } finally {
    await phone.quit();
    await tailnet.stop();
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

function alternateOrder(apps: number, rounds: number): readonly number[] {
  const order = Array.from({ length: apps }, (_, index) => index);

  return Array.from({ length: rounds }, (_, round) =>
    round % 2 === 0 ? order : [...order].reverse(),
  ).flat();
}

function save(out: string, link: LinkName, launches: readonly (readonly (readonly Point[])[])[]) {
  launches.forEach((each, index) => {
    const results: Results = { link, launches: each };
    writeFileSync(join(out, `${index === 0 ? "before" : "after"}.json`), JSON.stringify(results));
  });
}

async function launch(bench: Bench): Promise<readonly Point[]> {
  const { phone, server, chat } = bench;
  await phone.launch(bench.settings);
  await until(bench, "inboxFresh");
  await phone.tap(`Bench ${chat.turns} turns`);
  await until(bench, "chatFresh");

  const run = await claimLiveRun(server, chat.id);
  const say = async (word: string): Promise<Point> => {
    const ms = Date.now();
    await run.engine.call("runs.progress", {
      run: run.runId,
      item: "reply",
      kind: "text",
      text: `${word} `,
    });

    return { name: "wordSent", ms, pid: 0 };
  };
  try {
    const sent = await say("benchword1");
    await until(bench, "benchword1");
    await phone.home();
    await until(bench, "background");
    await pause(SAVING_MS);
    phone.suspend();
    await pause(bench.awayMs);
    await say("benchword2");
    const returned: Point = { name: "returned", ms: Date.now(), pid: 0 };
    await phone.open();
    await until(bench, "benchword2");

    return [...phone.points(), sent, returned];
  } finally {
    await run.release();
  }
}

async function until({ phone, out }: Bench, name: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!phone.points().some((point) => point.name === name)) {
    if (Date.now() > deadline) {
      await phone.screenshot(join(out, "stuck.png"));
      const seen = phone.points().map((point) => point.name);
      throw new Error(`The app never got to ${name}, only ${seen.join(", ")}. See stuck.png.`);
    }
    await pause(25);
  }
}

await main();
