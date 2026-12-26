import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
/* oxlint-disable nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages. */
import type { TranscriptItem } from "../../apps/ios/src/chat/transcript-items.ts";
import { open } from "../../packages/sdk/src/connect/index.ts";
import type { Connection } from "../../packages/sdk/src/connect/index.ts";
import { subscribeSnapshot } from "../../packages/sdk/src/react/use-feed.ts";
import type { IdChat } from "../../packages/sdk/src/server/client.ts";
/* oxlint-enable nyte-code/no-cross-package-relative-imports */
import {
  createDerivationTracker,
  createPhone,
  highestMarker,
  highestMarkerInSnapshot,
  median,
  newEntryId,
  percentile,
  sleep,
  sum,
  tokenDelta,
} from "./phone.ts";
import type { Phone } from "./phone.ts";
import { openLink } from "./link.ts";
import { printReport } from "./report.ts";
import type {
  BenchReport,
  DeltaMetric,
  OpenMetric,
  ReconnectMetric,
  RoamMetric,
  StallMetric,
} from "./report.ts";
import { claimLiveRun, startServer } from "./server.ts";
import type { BenchServer, SeededChat } from "./server.ts";

interface TurnsUpdate {
  readonly items: readonly TranscriptItem[];
  readonly marker: number;
  readonly deriveMs: number;
  readonly jsMs: number;
  readonly at: number;
}

interface Session {
  readonly phone: Phone;
  readonly conn: Connection;
  readonly startedAt: number;
  close(): Promise<void>;
}

const waiting = new Set<() => void>();

function until(check: () => boolean, ms: number): Promise<boolean> {
  return new Promise((done) => {
    const test = () => {
      if (!check()) return;
      clearTimeout(timer);
      waiting.delete(test);
      done(true);
    };
    const timer = setTimeout(() => {
      waiting.delete(test);
      done(false);
    }, ms);
    waiting.add(test);
    test();
  });
}

function changed(): void {
  for (const test of waiting) test();
}

async function* tap<T>(stream: AsyncIterable<T>, each: (value: T) => void): AsyncIterable<T> {
  for await (const value of stream) {
    each(value);
    yield value;
  }
}

async function watchTurns(
  server: BenchServer,
  chat: IdChat,
  onTurns: (update: TurnsUpdate) => void,
  background: (conn: Connection, signal: AbortSignal) => AsyncIterable<unknown>[] = () => [],
): Promise<Session> {
  const phone = createPhone(server.nyteSocket);
  const conn = open(phone.dial);
  const startedAt = performance.now();
  const ac = new AbortController();
  const tracker = createDerivationTracker();
  let yieldedAt = 0;
  let stop = (): void => undefined;
  const ready = new Promise<void>((resolve, fail) => {
    stop = subscribeSnapshot(
      (signal) =>
        tap(conn.watch("turns.watch", { chat, brief: true }, { signal }), () => {
          yieldedAt = performance.now();
        }),
      (state) => {
        if (state.status === "error") fail(new Error(state.message));
        if (state.status !== "ready") return;
        const { items, deriveMs } = tracker.derive(state.data);
        const at = performance.now();
        onTurns({
          items,
          deriveMs,
          jsMs: at - yieldedAt,
          at,
          marker: highestMarkerInSnapshot(state.data),
        });
        changed();
        resolve();
      },
    );
  });
  const drained = background(conn, ac.signal).map(async (stream) => {
    for await (const _ of stream);
  });
  await ready;

  return {
    phone,
    conn,
    startedAt,
    async close() {
      stop();
      ac.abort();
      conn.close();
      await Promise.allSettled(drained);
    },
  };
}

async function measureOpen(server: BenchServer, seeded: SeededChat): Promise<OpenMetric> {
  const ms: number[] = [];
  const compressed: number[] = [];
  const raw: number[] = [];
  let items = 0;
  for (let trial = 0; trial < 3; trial++) {
    const session = await watchTurns(
      server,
      seeded.id,
      (update) => {
        items = update.items.length;
      },
      (conn, signal) => [
        conn.watch("chats.watch", {}, { signal }),
        conn.watch("activity.watch", {}, { signal }),
        conn.watch("canvas.watch", { chat: seeded.id }, { signal }),
      ],
    );
    ms.push(performance.now() - session.startedAt);
    compressed.push(session.phone.stats.compressedFrameBytes);
    raw.push(session.phone.stats.rawSocketBytes);
    await session.close();
  }
  return {
    turns: seeded.turns,
    ms: median(ms),
    compressedBytes: Math.round(median(compressed)),
    rawSocketBytes: Math.round(median(raw)),
    items,
  };
}

async function measureDelta(
  server: BenchServer,
  seeded: SeededChat,
  kind: "progress" | "append",
  count: number,
): Promise<DeltaMetric> {
  const run = await claimLiveRun(server, seeded.id);
  let turnsMarker = 0;
  let workMarker = 0;
  let measuring = false;
  let framesMs = 0;
  const deriveMs: number[] = [];
  const jsMs: number[] = [];
  const updateMs: number[] = [];
  const session = await watchTurns(
    server,
    seeded.id,
    (update) => {
      if (measuring) {
        const frames = sum(stats.inflateMs) + sum(stats.patchDecodeMs);

        deriveMs.push(update.deriveMs);
        jsMs.push(update.jsMs);
        updateMs.push(frames - framesMs + update.jsMs);
        framesMs = frames;
      }
      turnsMarker = Math.max(turnsMarker, update.marker);
    },
    (conn, signal) => [
      tap(
        conn.watch("work.watch", { chat: seeded.id, turn: run.turnId, brief: true }, { signal }),
        (snap) => {
          const texts = [
            ...(snap.live?.items.map((item) => item.text) ?? []),
            ...snap.steps.map((step) => step.text),
          ];
          workMarker = Math.max(workMarker, highestMarker(texts));
          changed();
        },
      ),
      conn.watch("chats.watch", {}, { signal }),
      conn.watch("activity.watch", {}, { signal }),
    ],
  );
  const { stats } = session.phone;
  const reach = async (marker: number): Promise<void> => {
    if (!(await until(() => turnsMarker >= marker && workMarker >= marker, 15_000))) {
      throw new Error(
        `timed out waiting for marker ${marker} (turns=${turnsMarker}, work=${workMarker})`,
      );
    }
  };

  for (let w = 1; w <= 3; w++) {
    if (kind === "progress") {
      await run.engine.call("runs.progress", {
        run: run.runId,
        item: "warm",
        kind: "text",
        text: `Warmup chunk «#${w}» testing streaming pipeline.\n`,
      });
    } else {
      await run.engine.call("runs.append", {
        run: run.runId,
        id: newEntryId(),
        parts: [{ type: "text", text: `Warmup assistant step «#${w}» for bench.` }],
        usage: { input: 15_000, output: 40, cache_read: 12_000, cost: 0.001 },
      });
    }
  }
  await reach(3);

  stats.inflateMs.length = 0;
  stats.patchDecodeMs.length = 0;
  const wireBefore = stats.compressedFrameBytes;
  const socketBefore = stats.rawSocketBytes;
  const framesBefore = stats.frames;
  const serverBefore = await server.stats();
  measuring = true;

  const baseMarker = 10;
  const startedAt = performance.now();
  for (let i = 1; i <= count; i++) {
    const marker = baseMarker + i;
    if (kind === "progress") {
      const wait = startedAt + (i - 1) * 20 - performance.now();
      if (wait > 1) await sleep(wait);
      await run.engine.call("runs.progress", {
        run: run.runId,
        item: "stream_text",
        kind: "text",
        text: tokenDelta(marker),
      });
    } else {
      await run.engine.call("runs.append", {
        run: run.runId,
        id: newEntryId(),
        parts: [
          { type: "thinking", text: `Evaluating step ${i} for the transcript optimization.` },
          {
            type: "text",
            text: `Committed step «#${marker}»: checked socket framing, patch diffing, and client derivation.`,
          },
        ],
        usage: { input: 15_000 + i * 30, output: 85, cache_read: 12_000, cost: 0.001 },
      });
      await reach(marker);
    }
  }
  await reach(baseMarker + count);
  measuring = false;

  const serverAfter = await server.stats();
  const inflateMs = sum(stats.inflateMs) / count;
  const patchMs = sum(stats.patchDecodeMs) / count;
  const result: DeltaMetric = {
    turns: seeded.turns,
    kind,
    count,
    serverCpuUs: (serverAfter.cpuUs - serverBefore.cpuUs) / count,
    serverAllocBytes: (serverAfter.totalAlloc - serverBefore.totalAlloc) / count,
    wireBytesPerDelta: (stats.compressedFrameBytes - wireBefore) / count,
    wireSocketBytesPerDelta: (stats.rawSocketBytes - socketBefore) / count,
    wireFrames: stats.frames - framesBefore,
    clientInflateMs: inflateMs,
    clientPatchMs: patchMs,
    clientDeriveMs: sum(deriveMs) / count,
    clientTotalMs: inflateMs + patchMs + sum(jsMs) / count,
    clientTotalP99Ms: percentile(updateMs, 99),
  };
  await session.close();
  await run.release();
  return result;
}

async function measureStall(
  server: BenchServer,
  seeded: SeededChat,
  mode: "normal" | "slow-10hz",
  durationSec: number,
): Promise<StallMetric> {
  const run = await claimLiveRun(server, seeded.id);
  const totalDeltas = durationSec * 50;
  const sentAt = new Float64Array(totalDeltas + 1);
  const appliedAt = new Float64Array(totalDeltas + 1);
  let applied = 0;
  let opened = false;
  const session = await watchTurns(
    server,
    seeded.id,
    (update) => {
      if (!opened) {
        opened = true;
        return;
      }
      for (; applied < Math.min(update.marker, totalDeltas); applied++) {
        appliedAt[applied + 1] = update.at;
      }
    },
    (conn, signal) => [
      conn.watch("work.watch", { chat: seeded.id, turn: run.turnId, brief: true }, { signal }),
      conn.watch("chats.watch", {}, { signal }),
      conn.watch("activity.watch", {}, { signal }),
    ],
  );
  const { phone } = session;
  const closesBefore = phone.stats.closes;
  const framesBefore = phone.stats.frames;
  if (mode === "slow-10hz") phone.setSlowReaderHz(10);

  const startedAt = performance.now();
  for (let k = 1; k <= totalDeltas; k++) {
    const wait = startedAt + (k - 1) * 20 - performance.now();
    if (wait > 1) await sleep(wait);
    sentAt[k] = performance.now();
    await run.engine.call("runs.progress", {
      run: run.runId,
      item: `stall_${mode}`,
      kind: "text",
      text: tokenDelta(k),
    });
  }
  await until(() => applied >= totalDeltas, 2000);

  const endedAt = performance.now();
  const lags: number[] = [];
  for (let k = 1; k <= totalDeltas; k++) {
    const sent = sentAt[k] ?? 0;
    const at = appliedAt[k] || endedAt;
    lags.push(Math.max(0, at - sent));
  }
  const result: StallMetric = {
    mode,
    durationSec,
    totalDeltas,
    appliedDeltas: applied,
    p50Ms: percentile(lags, 50),
    p99Ms: percentile(lags, 99),
    maxMs: percentile(lags, 100),
    framesRead: phone.stats.frames - framesBefore,
    disconnects: phone.stats.closes - closesBefore,
  };
  phone.setSlowReaderHz(null);
  await session.close();
  await run.release();
  return result;
}

function reachState(conn: Connection, kind: "open" | "away"): Promise<void> {
  return new Promise((reached, fail) => {
    if (conn.state.get().kind === kind) {
      reached();
      return;
    }
    const timer = setTimeout(() => {
      unsubscribe();
      fail(new Error(`timed out waiting for the connection to be ${kind}`));
    }, 10_000);
    const unsubscribe = conn.state.subscribe(() => {
      if (conn.state.get().kind !== kind) return;
      clearTimeout(timer);
      unsubscribe();
      reached();
    });
  });
}

async function measureIdleReconnectBytes(server: BenchServer, seeded: SeededChat): Promise<number> {
  const session = await watchTurns(server, seeded.id, () => undefined);
  const { phone, conn } = session;
  try {
    await reachState(conn, "open");
    const before = phone.stats.eventCompressedBytes;
    phone.hardDrop();
    await reachState(conn, "away");
    conn.wake();
    await reachState(conn, "open");
    await conn.call("server.version", {});
    await sleep(150);
    return phone.stats.eventCompressedBytes - before;
  } finally {
    await session.close();
  }
}

async function measureRecovery(
  server: BenchServer,
  seeded: SeededChat,
  scenario: "hard" | "background-wake",
): Promise<number> {
  const run = await claimLiveRun(server, seeded.id);
  let marker = 0;
  let armed = false;
  let recoveredAt = 0;
  const session = await watchTurns(server, seeded.id, (update) => {
    marker = Math.max(marker, update.marker);
    if (armed && recoveredAt === 0 && marker >= 2) recoveredAt = update.at;
  });
  const { phone, conn } = session;
  const progress = (text: string) =>
    run.engine.call("runs.progress", { run: run.runId, item: "rc", kind: "text", text });

  await progress("Pre-drop «#1» ");
  await until(() => marker >= 1, 5000);
  armed = true;

  let droppedAt: number;
  if (scenario === "hard") {
    droppedAt = performance.now();
    phone.hardDrop();
    await progress("Post-drop «#2» ");
  } else {
    phone.blackhole();
    await sleep(1200);
    await progress("Post-wake «#2» ");
    droppedAt = performance.now();
    conn.wake();
  }
  if (!(await until(() => recoveredAt > 0, 30_000))) {
    throw new Error(`reconnect (${scenario}) timed out after 30s`);
  }
  await session.close();
  await run.release();
  return recoveredAt - droppedAt;
}

async function measureReconnect(server: BenchServer, seeded: SeededChat): Promise<ReconnectMetric> {
  const idleReconnectBytes = await measureIdleReconnectBytes(server, seeded);
  const hardDropMs = await measureRecovery(server, seeded, "hard");
  const backgroundWakeMs = await measureRecovery(server, seeded, "background-wake");
  return { hardDropMs, backgroundWakeMs, idleReconnectBytes };
}

interface RoamCase {
  readonly name: string;
  readonly freezeMs: number;
  readonly signal: (conn: Connection) => void;
}

const ROAM_TRIALS = 3;
const ROAM_QUIET_MS = 10_500;

const ROAM_CASES: readonly RoamCase[] = [
  { name: "no signal", freezeMs: 1650, signal: () => undefined },
  {
    name: "resume, wake after 0.2 s",
    freezeMs: 400,
    signal: (conn) => {
      conn.resume();
      setTimeout(() => conn.wake(), 200);
    },
  },
  {
    name: "resume, wake after 1.5 s",
    freezeMs: 1650,
    signal: (conn) => {
      conn.resume();
      setTimeout(() => conn.wake(), 1500);
    },
  },
  { name: "path change, wake at once", freezeMs: 1000, signal: (conn) => conn.wake() },
];

async function measureRoaming(
  server: BenchServer,
  seeded: SeededChat,
  dir: string,
): Promise<RoamMetric[]> {
  const run = await claimLiveRun(server, seeded.id);
  const { id: chat } = seeded;
  const ac = new AbortController();
  const { signal } = ac;
  const phones = await Promise.all(
    ROAM_CASES.flatMap((roam, at) =>
      Array.from({ length: ROAM_TRIALS }, async (_, trial) => {
        const link = await openLink(join(dir, `link-${at}-${trial}.sock`), server.nyteSocket, {
          roundTripMs: 160,
          downKbps: 2000,
        });
        const conn = open(createPhone(link.path).dial);
        const phone = { roam, link, conn, marker: 0, heardAt: 0, dropped: false };
        for (const stream of [
          tap(conn.watch("turns.watch", { chat, brief: true }, { signal }), (snap) => {
            const marker = highestMarkerInSnapshot(snap);
            if (marker > phone.marker) phone.heardAt = performance.now();
            phone.marker = Math.max(phone.marker, marker);
            changed();
          }),
          conn.watch("chats.watch", { limit: 50 }, { signal }),
          conn.watch("activity.watch", {}, { signal }),
          conn.watch("canvas.watch", { chat }, { signal }),
          conn.watch("models.watch", {}, { signal }),
          conn.watch("workspaces.watch", {}, { signal }),
          conn.watch("settings.watch", {}, { signal }),
        ]) {
          void (async () => {
            for await (const _event of stream);
          })().catch(() => undefined);
        }
        return phone;
      }),
    ),
  );
  const progress = (marker: number) =>
    run.engine.call("runs.progress", {
      run: run.runId,
      item: "roam",
      kind: "text",
      text: tokenDelta(marker),
    });

  await progress(1);
  if (!(await until(() => phones.every((phone) => phone.marker >= 1), 15_000))) {
    throw new Error("a roaming phone never saw the live run");
  }
  await sleep(ROAM_QUIET_MS);

  const before = phones.map(({ link }) => ({ dials: link.dials(), down: link.downBytes() }));
  const startedAt = performance.now();
  for (const phone of phones) {
    phone.conn.state.subscribe(() => {
      if (!signal.aborted && phone.conn.state.get().kind === "away") phone.dropped = true;
    });
    phone.link.freeze(phone.roam.freezeMs);
    phone.roam.signal(phone.conn);
  }
  await progress(2);
  const arrived = await until(() => phones.every((phone) => phone.marker >= 2), 30_000);
  await sleep(2000);
  const results = ROAM_CASES.map((roam): RoamMetric => {
    const mine = phones.flatMap((phone, at) =>
      phone.roam === roam ? [{ phone, was: before[at] }] : [],
    );

    return {
      name: roam.name,
      freezeMs: roam.freezeMs,
      trials: mine.length,
      lateMs: median(mine.map(({ phone }) => phone.heardAt - startedAt - roam.freezeMs)),
      dropped: mine.filter(({ phone }) => phone.dropped).length,
      extraDials: median(mine.map(({ phone, was }) => phone.link.dials() - (was?.dials ?? 0))),
      downBytes: median(mine.map(({ phone, was }) => phone.link.downBytes() - (was?.down ?? 0))),
    };
  });
  ac.abort();
  for (const { conn, link } of phones) {
    conn.close();
    link.close();
  }
  await run.release();
  if (!arrived) {
    throw new Error("a roaming phone never got the text sent while its link was frozen");
  }
  return results;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const quick = args.includes("--quick");
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const jsonOut = flag("--json");
  const comparePath = flag("--compare");
  const baseline: BenchReport | undefined =
    comparePath === undefined ? undefined : JSON.parse(readFileSync(comparePath, "utf8"));

  const dir = mkdtempSync("/tmp/nyte-mb-");
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] satisfies [NodeJS.Signals, number][]) {
    process.once(signal, () => {
      rmSync(dir, { recursive: true, force: true });
      process.exit(code);
    });
  }

  try {
    console.log(
      "Building and seeding the bench server: chats of 20, 200 and 2000 turns and 30 more...",
    );
    const server = await startServer(dir);
    const chat = (turns: number): SeededChat => {
      const found = server.chats.find((one) => one.turns === turns);
      if (found === undefined) throw new Error(`no seeded chat of ${turns} turns`);
      return found;
    };
    let report: BenchReport;
    try {
      console.log("Measuring Metric 1 (Open)...");
      const open = [
        await measureOpen(server, chat(20)),
        await measureOpen(server, chat(200)),
        await measureOpen(server, chat(2000)),
      ];

      const streamSec = quick ? 10 : 60;
      console.log(`Measuring Metric 5a (Stall - normal reader, ${streamSec}s @ 50/s)...`);
      const stallNormal = await measureStall(server, chat(200), "normal", streamSec);
      console.log(`Measuring Metric 5b (Stall - slow reader 10/s, ${streamSec}s @ 50/s)...`);
      const stallSlow = await measureStall(server, chat(200), "slow-10hz", streamSec);

      console.log("Measuring Metric 6 (Reconnect)...");
      const reconnect = await measureReconnect(server, chat(200));

      console.log("Measuring Metric 7 (Roaming)...");
      const roam = await measureRoaming(server, chat(200), dir);

      const progressCount = quick ? 60 : 150;
      const appendCount = quick ? 15 : 30;
      const delta: DeltaMetric[] = [];
      for (const turns of [200, 2000]) {
        console.log(`Measuring Metrics 2-4 (${turns}-turn progress & append)...`);
        const progress = await measureDelta(server, chat(turns), "progress", progressCount);
        delta.push(progress, await measureDelta(server, chat(turns), "append", appendCount));
      }
      report = { quick, open, delta, stall: [stallNormal, stallSlow], reconnect, roam };
    } finally {
      await server.stop();
    }

    printReport(report, baseline);
    if (jsonOut !== undefined) {
      writeFileSync(jsonOut, JSON.stringify(report, null, 2));
      console.log(`\nSaved JSON report to ${jsonOut}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await main();
