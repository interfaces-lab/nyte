import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import { open } from "../../packages/sdk/src/connect/index.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import { subscribeSnapshot } from "../../packages/sdk/src/react/use-feed.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import type { ChatsChange } from "../../packages/sdk/src/server/client.ts";
import {
  createDerivationTracker,
  createPhoneDial,
  highestMarkerInItems,
  highestMarkerInSnapshot,
  highestMarkerInText,
  mean,
  median,
  newEntryId,
  percentile,
  sleep,
  tokenDelta,
} from "./phone.ts";
import { parseBenchReport, printReport } from "./report.ts";
import type {
  BenchReport,
  DeltaMetric,
  OpenMetric,
  ReconnectMetric,
  StallMetric,
} from "./report.ts";
import {
  claimLiveRun,
  killAllChildren,
  parseSeedOutput,
  readServerStats,
  startInstrumentedServer,
  startRealNyteServer,
} from "./server.ts";
import type { ManagedServer, SeededChat } from "./server.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const SERVER_DIR = join(REPO_ROOT, "server");

async function drainWatch(stream: AsyncIterable<unknown>): Promise<number> {
  let count = 0;
  try {
    for await (const _ of stream) {
      count += 1;
    }
  } catch {
    return count;
  }
  return count;
}

async function measureOpen(nyteSocket: string, seeded: SeededChat): Promise<OpenMetric> {
  const msRuns: number[] = [];
  const compRuns: number[] = [];
  const rawRuns: number[] = [];
  let itemCount = 0;

  for (let trial = 0; trial < 3; trial++) {
    const phone = createPhoneDial(nyteSocket);
    const conn = open(phone.dial);
    const ac = new AbortController();
    const tracker = createDerivationTracker();

    const t0 = performance.now();
    const bgWatches = [
      drainWatch(conn.watch("chats.watch", {}, { signal: ac.signal })),
      drainWatch(conn.watch("activity.watch", {}, { signal: ac.signal })),
      drainWatch(conn.watch("canvas.watch", { chat: seeded.id }, { signal: ac.signal })),
    ];

    let stopTurns = (): void => undefined;
    const firstDone = new Promise<void>((resolveFirst, rejectFirst) => {
      stopTurns = subscribeSnapshot(
        (signal) => conn.watch("turns.watch", { chat: seeded.id, brief: true }, { signal }),
        (state) => {
          if (state.status === "error") {
            rejectFirst(new Error(state.message));
            return;
          }
          if (state.status === "ready") {
            const { items } = tracker.derive(state.data);
            itemCount = items.length;
            resolveFirst();
          }
        },
      );
    });

    await firstDone;
    const elapsedMs = performance.now() - t0;
    const compBytes = phone.stats.compressedFrameBytes;
    const rawBytes = phone.stats.rawSocketBytes;

    stopTurns();
    ac.abort();
    conn.close();
    await Promise.allSettled(bgWatches);

    msRuns.push(elapsedMs);
    compRuns.push(compBytes);
    rawRuns.push(rawBytes);
  }

  return {
    turns: seeded.turns,
    ms: median(msRuns),
    compressedBytes: Math.round(median(compRuns)),
    rawSocketBytes: Math.round(median(rawRuns)),
    items: itemCount,
  };
}

async function measureDeltaServerWireClient(
  server: ManagedServer,
  seeded: SeededChat,
  kind: "progress" | "append",
  count: number,
): Promise<DeltaMetric> {
  if (server.statsSocket === undefined) {
    throw new Error("statsSocket required for delta server measurement");
  }
  const claimed = await claimLiveRun(server.nyteSocket, server.engineSocket, seeded.id);
  const phone = createPhoneDial(server.nyteSocket);
  const conn = open(phone.dial);
  const ac = new AbortController();
  const tracker = createDerivationTracker();

  let latestTurnsMarker = 0;
  let latestWorkMarker = 0;
  let turnsReady = false;
  let workReady = false;
  const deriveMsSamples: number[] = [];
  const totalJsMsSamples: number[] = [];
  let measuring = false;
  let onProgressCheck: (() => void) | null = null;

  let stopTurns = (): void => undefined;
  const watchTurns = new Promise<void>((resolveReady) => {
    let yieldedAt = 0;
    stopTurns = subscribeSnapshot(
      (signal): AsyncIterable<ChatsChange> => {
        const stream = conn.watch("turns.watch", { chat: seeded.id, brief: true }, { signal });
        return {
          async *[Symbol.asyncIterator]() {
            for await (const snap of stream) {
              yieldedAt = performance.now();
              yield snap;
            }
          },
        };
      },
      (state) => {
        if (state.status !== "ready") return;
        const { items, deriveMs } = tracker.derive(state.data);
        const totalAfterYieldMs = performance.now() - yieldedAt;
        if (measuring) {
          deriveMsSamples.push(deriveMs);
          totalJsMsSamples.push(totalAfterYieldMs);
        }
        const m = Math.max(highestMarkerInItems(items), highestMarkerInSnapshot(state.data));
        if (m > latestTurnsMarker) latestTurnsMarker = m;
        if (!turnsReady) {
          turnsReady = true;
          resolveReady();
        }
        onProgressCheck?.();
      },
    );
  });

  const watchWork = new Promise<void>((resolveReady) => {
    void (async () => {
      try {
        for await (const snap of conn.watch(
          "work.watch",
          { chat: seeded.id, turn: claimed.turnId, brief: true },
          { signal: ac.signal },
        )) {
          let m = 0;
          if (snap.live !== undefined) {
            for (const item of snap.live.items) {
              m = Math.max(m, highestMarkerInText(item.text));
            }
          }
          for (const step of snap.steps) {
            if (step.text !== undefined) m = Math.max(m, highestMarkerInText(step.text));
          }
          if (m > latestWorkMarker) latestWorkMarker = m;
          if (!workReady) {
            workReady = true;
            resolveReady();
          }
          onProgressCheck?.();
        }
      } catch {
        resolveReady();
      }
    })();
  });

  const bgWatches = [
    drainWatch(conn.watch("chats.watch", {}, { signal: ac.signal })),
    drainWatch(conn.watch("activity.watch", {}, { signal: ac.signal })),
  ];

  await Promise.all([watchTurns, watchWork]);

  const waitForMarker = (target: number, timeoutMs = 15_000): Promise<void> =>
    new Promise((resolveWait, rejectWait) => {
      if (latestTurnsMarker >= target && latestWorkMarker >= target) {
        resolveWait();
        return;
      }
      const timer = setTimeout(() => {
        onProgressCheck = null;
        rejectWait(
          new Error(
            `timed out waiting for marker ${target} (turns=${latestTurnsMarker}, work=${latestWorkMarker})`,
          ),
        );
      }, timeoutMs);
      onProgressCheck = () => {
        if (latestTurnsMarker >= target && latestWorkMarker >= target) {
          clearTimeout(timer);
          onProgressCheck = null;
          resolveWait();
        }
      };
    });

  for (let w = 1; w <= 3; w++) {
    if (kind === "progress") {
      await claimed.engine.call("runs.progress", {
        run: claimed.runId,
        item: "warm",
        kind: "text",
        text: `Warmup chunk «#${w}» testing streaming pipeline.\n`,
      });
    } else {
      await claimed.engine.call("runs.append", {
        run: claimed.runId,
        id: newEntryId(),
        parts: [{ type: "text", text: `Warmup assistant step «#${w}» for bench.` }],
        usage: { input: 15_000, output: 40, cache_read: 12_000, cost: 0.001 },
      });
    }
  }
  await waitForMarker(3);

  phone.stats.resetSamples();
  const wireBefore = phone.stats.compressedFrameBytes;
  const sockBefore = phone.stats.rawSocketBytes;
  const framesBefore = phone.stats.frames;
  const srvBefore = await readServerStats(server.statsSocket);
  measuring = true;

  const baseMarker = 10;
  const startWall = performance.now();
  for (let i = 1; i <= count; i++) {
    const marker = baseMarker + i;
    if (kind === "progress") {
      const targetAt = startWall + (i - 1) * 20;
      const wait = targetAt - performance.now();
      if (wait > 1) await sleep(wait);
      await claimed.engine.call("runs.progress", {
        run: claimed.runId,
        item: "stream_text",
        kind: "text",
        text: tokenDelta(marker),
      });
    } else {
      await claimed.engine.call("runs.append", {
        run: claimed.runId,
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
      await waitForMarker(marker);
    }
  }

  await waitForMarker(baseMarker + count);
  measuring = false;

  const srvAfter = await readServerStats(server.statsSocket);
  const wireBytes = phone.stats.compressedFrameBytes - wireBefore;
  const sockBytes = phone.stats.rawSocketBytes - sockBefore;
  const wireFrames = phone.stats.frames - framesBefore;

  const avgInflate = mean(phone.stats.inflateMs);
  const avgPatch = mean(phone.stats.patchDecodeMs);
  const avgDerive = mean(deriveMsSamples);
  const totalPerEvent = totalJsMsSamples.map(
    (afterYield, idx) =>
      (phone.stats.inflateMs[idx] ?? avgInflate) +
      (phone.stats.patchDecodeMs[idx] ?? avgPatch) +
      afterYield,
  );

  stopTurns();
  ac.abort();
  conn.close();
  await Promise.allSettled(bgWatches);
  await claimed.release();

  return {
    turns: seeded.turns,
    kind,
    count,
    serverCpuUs: (srvAfter.cpuUs - srvBefore.cpuUs) / count,
    serverAllocBytes: (srvAfter.totalAlloc - srvBefore.totalAlloc) / count,
    wireBytesPerDelta: wireBytes / count,
    wireSocketBytesPerDelta: sockBytes / count,
    wireFrames,
    clientInflateMs: avgInflate,
    clientPatchMs: avgPatch,
    clientDeriveMs: avgDerive,
    clientTotalMs: mean(totalPerEvent),
    clientTotalP99Ms: percentile(totalPerEvent, 99),
  };
}

async function measureStall(
  nyteSocket: string,
  engineSocket: string,
  seeded: SeededChat,
  mode: "normal" | "slow-10hz",
  durationSec: number,
): Promise<StallMetric> {
  const claimed = await claimLiveRun(nyteSocket, engineSocket, seeded.id);
  const phone = createPhoneDial(nyteSocket);
  const conn = open(phone.dial);
  const ac = new AbortController();
  const tracker = createDerivationTracker();

  const totalDeltas = durationSec * 50;
  const sentAt = new Float64Array(totalDeltas + 1);
  const appliedAt = new Float64Array(totalDeltas + 1);
  let lastApplied = 0;
  let ready = false;
  let waitDoneResolve: (() => void) | null = null;

  let stopTurns = (): void => undefined;
  const watchReady = new Promise<void>((resolveReady) => {
    stopTurns = subscribeSnapshot(
      (signal) => conn.watch("turns.watch", { chat: seeded.id, brief: true }, { signal }),
      (state) => {
        if (state.status !== "ready") return;
        const { items } = tracker.derive(state.data);
        const now = performance.now();
        if (!ready) {
          ready = true;
          resolveReady();
          return;
        }
        const seen = Math.max(highestMarkerInItems(items), highestMarkerInSnapshot(state.data));
        if (seen > lastApplied) {
          const cap = Math.min(seen, totalDeltas);
          for (let k = lastApplied + 1; k <= cap; k++) {
            appliedAt[k] = now;
          }
          lastApplied = cap;
          if (lastApplied >= totalDeltas) waitDoneResolve?.();
        }
      },
    );
  });

  const bgWatches = [
    drainWatch(
      conn.watch(
        "work.watch",
        { chat: seeded.id, turn: claimed.turnId, brief: true },
        { signal: ac.signal },
      ),
    ),
    drainWatch(conn.watch("chats.watch", {}, { signal: ac.signal })),
    drainWatch(conn.watch("activity.watch", {}, { signal: ac.signal })),
  ];

  await watchReady;
  const closesBefore = phone.stats.closes;
  const framesBefore = phone.stats.frames;

  if (mode === "slow-10hz") {
    phone.controls.setSlowReaderHz(10);
  }

  const streamStart = performance.now();
  for (let k = 1; k <= totalDeltas; k++) {
    const scheduled = streamStart + (k - 1) * 20;
    const wait = scheduled - performance.now();
    if (wait > 1) await sleep(wait);
    sentAt[k] = performance.now();
    await claimed.engine.call("runs.progress", {
      run: claimed.runId,
      item: `stall_${mode}`,
      kind: "text",
      text: tokenDelta(k),
    });
  }

  if (lastApplied < totalDeltas) {
    await Promise.race([
      new Promise<void>((resolveWait) => {
        waitDoneResolve = resolveWait;
      }),
      sleep(2000),
    ]);
    waitDoneResolve = null;
  }

  const endNow = performance.now();
  const lags: number[] = [];
  for (let k = 1; k <= totalDeltas; k++) {
    const s = sentAt[k] ?? 0;
    const a = appliedAt[k] ?? 0;
    lags.push(a > 0 ? Math.max(0, a - s) : Math.max(0, endNow - s));
  }

  const framesRead = phone.stats.frames - framesBefore;
  const disconnects = phone.stats.closes - closesBefore;

  phone.controls.setSlowReaderHz(null);
  stopTurns();
  ac.abort();
  conn.close();
  await Promise.allSettled(bgWatches);
  await claimed.release();

  return {
    mode,
    durationSec,
    totalDeltas,
    appliedDeltas: lastApplied,
    p50Ms: percentile(lags, 50),
    p99Ms: percentile(lags, 99),
    maxMs: percentile(lags, 100),
    framesRead,
    disconnects,
  };
}

async function waitForConnectionKind(
  conn: ReturnType<typeof open>,
  kind: "open" | "away",
  timeoutMs = 10_000,
): Promise<void> {
  if (conn.state.get().kind === kind) return;
  await new Promise<void>((resolveWait, rejectWait) => {
    const timer = setTimeout(() => {
      unsub();
      rejectWait(new Error(`timed out waiting for connection state ${kind}`));
    }, timeoutMs);
    const unsub = conn.state.subscribe(() => {
      if (conn.state.get().kind === kind) {
        clearTimeout(timer);
        unsub();
        resolveWait();
      }
    });
  });
}

async function measureIdleReconnectBytes(nyteSocket: string, seeded: SeededChat): Promise<number> {
  const phone = createPhoneDial(nyteSocket);
  const conn = open(phone.dial);
  let stopTurns = (): void => undefined;
  const initialPromise = new Promise<void>((resolveInitial, rejectInitial) => {
    stopTurns = subscribeSnapshot(
      (signal) => conn.watch("turns.watch", { chat: seeded.id, brief: true }, { signal }),
      (state) => {
        if (state.status === "ready") resolveInitial();
        if (state.status === "error") rejectInitial(new Error(state.message));
      },
    );
  });

  try {
    await Promise.all([initialPromise, waitForConnectionKind(conn, "open")]);
    const eventBytesBefore = phone.stats.eventCompressedBytes;

    phone.controls.hardDrop();
    await waitForConnectionKind(conn, "away");
    conn.wake();
    await waitForConnectionKind(conn, "open");
    await conn.call("server.version", {});
    await sleep(150);

    return phone.stats.eventCompressedBytes - eventBytesBefore;
  } finally {
    stopTurns();
    conn.close();
  }
}

async function measureReconnect(
  nyteSocket: string,
  engineSocket: string,
  seeded: SeededChat,
): Promise<ReconnectMetric> {
  const idleReconnectBytes = await measureIdleReconnectBytes(nyteSocket, seeded);

  const measureCase = async (scenario: "hard" | "background-wake"): Promise<number> => {
    const claimed = await claimLiveRun(nyteSocket, engineSocket, seeded.id);
    const phone = createPhoneDial(nyteSocket);
    const conn = open(phone.dial);
    const ac = new AbortController();
    const tracker = createDerivationTracker();

    let latestMarker = 0;
    let initialReady = false;
    let resolveInitial: (() => void) | null = null;
    let targetMarker = 0;
    let resolveTarget: ((at: number) => void) | null = null;

    const initialPromise = new Promise<void>((r) => {
      resolveInitial = r;
    });

    const stopTurns = subscribeSnapshot(
      (signal) => conn.watch("turns.watch", { chat: seeded.id, brief: true }, { signal }),
      (state) => {
        if (state.status !== "ready") return;
        const { items } = tracker.derive(state.data);
        const now = performance.now();
        const m = Math.max(highestMarkerInItems(items), highestMarkerInSnapshot(state.data));
        if (m > latestMarker) latestMarker = m;
        if (!initialReady) {
          initialReady = true;
          resolveInitial?.();
          return;
        }
        if (targetMarker > 0 && latestMarker >= targetMarker) {
          const done = resolveTarget;
          resolveTarget = null;
          done?.(now);
        }
      },
    );

    await initialPromise;

    await claimed.engine.call("runs.progress", {
      run: claimed.runId,
      item: "rc",
      kind: "text",
      text: "Pre-drop «#1» ",
    });
    const waitPre = performance.now() + 5000;
    while (latestMarker < 1 && performance.now() < waitPre) await sleep(10);

    targetMarker = 2;
    const recoveredPromise = new Promise<number>((resolveRec, rejectRec) => {
      const timer = setTimeout(
        () => rejectRec(new Error(`reconnect (${scenario}) timed out after 30s`)),
        30_000,
      );
      resolveTarget = (at) => {
        clearTimeout(timer);
        resolveRec(at);
      };
    });

    let droppedAt: number;
    if (scenario === "hard") {
      droppedAt = performance.now();
      phone.controls.hardDrop();
      await claimed.engine.call("runs.progress", {
        run: claimed.runId,
        item: "rc",
        kind: "text",
        text: "Post-drop «#2» ",
      });
    } else {
      phone.controls.blackhole();
      await sleep(1200);
      await claimed.engine.call("runs.progress", {
        run: claimed.runId,
        item: "rc",
        kind: "text",
        text: "Post-wake «#2» ",
      });
      droppedAt = performance.now();
      conn.wake();
    }

    const recoveredAt = await recoveredPromise;
    stopTurns();
    ac.abort();
    conn.close();
    await claimed.release();
    return recoveredAt - droppedAt;
  };

  const hardDropMs = await measureCase("hard");
  const backgroundWakeMs = await measureCase("background-wake");
  return { hardDropMs, backgroundWakeMs, idleReconnectBytes };
}

function requireSeededChat(chats: Record<string, SeededChat>, key: string): SeededChat {
  const chat = chats[key];
  if (chat === undefined) throw new Error(`Seeded chat ${key} missing`);
  return chat;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const quick = args.includes("--quick");
  const jsonIdx = args.indexOf("--json");
  const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : undefined;
  const compareIdx = args.indexOf("--compare");
  const comparePath = compareIdx >= 0 ? args[compareIdx + 1] : undefined;
  const baseline =
    comparePath !== undefined ? parseBenchReport(readFileSync(comparePath, "utf8")) : undefined;

  const tempDir = mkdtempSync("/tmp/nyte-mb-");
  const homeDir = join(tempDir, "home");
  const nyteBin = join(tempDir, "nyte");
  const benchBin = join(tempDir, "mobile-bench");
  const statsSocket = join(tempDir, "stats.sock");

  const cleanup = () => {
    killAllChildren();
    rmSync(tempDir, { recursive: true, force: true });
  };
  process.once("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });

  try {
    console.log("Building isolated server binaries into temp dir...");
    execFileSync(
      "sh",
      [
        "scripts/vt.sh",
        "go",
        "build",
        "-ldflags=-s -w",
        "-tags=ts_omit_peerapiserver",
        `-o=${nyteBin}`,
        "./cmd/nyte",
      ],
      { cwd: SERVER_DIR, stdio: "inherit" },
    );
    execFileSync(
      "sh",
      [
        "scripts/vt.sh",
        "go",
        "build",
        "-ldflags=-s -w",
        "-tags=ts_omit_peerapiserver",
        `-o=${benchBin}`,
        "./bench/mobile",
      ],
      { cwd: SERVER_DIR, stdio: "inherit" },
    );

    console.log("Seeding 20, 200, and 2000-turn chats + 30 background chats...");
    const seedRaw = execFileSync(benchBin, ["seed", "--home", homeDir], { encoding: "utf8" });
    const seeded = parseSeedOutput(seedRaw);
    const chat20 = requireSeededChat(seeded.chats, "20");
    const chat200 = requireSeededChat(seeded.chats, "200");
    const chat2000 = requireSeededChat(seeded.chats, "2000");

    console.log("Starting isolated real nyte server...");
    const realServer = await startRealNyteServer(nyteBin, homeDir);
    let openMetrics: OpenMetric[] = [];
    let stallMetrics: StallMetric[] = [];
    let reconnectMetric: ReconnectMetric;
    try {
      console.log("Measuring Metric 1 (Open)...");
      openMetrics = [
        await measureOpen(realServer.nyteSocket, chat20),
        await measureOpen(realServer.nyteSocket, chat200),
        await measureOpen(realServer.nyteSocket, chat2000),
      ];

      const streamSec = quick ? 10 : 60;
      console.log(`Measuring Metric 5a (Stall - normal reader, ${streamSec}s @ 50/s)...`);
      const stallNormal = await measureStall(
        realServer.nyteSocket,
        realServer.engineSocket,
        chat200,
        "normal",
        streamSec,
      );
      console.log(`Measuring Metric 5b (Stall - slow reader 10/s, ${streamSec}s @ 50/s)...`);
      const stallSlow = await measureStall(
        realServer.nyteSocket,
        realServer.engineSocket,
        chat200,
        "slow-10hz",
        streamSec,
      );
      stallMetrics = [stallNormal, stallSlow];

      console.log("Measuring Metric 6 (Reconnect)...");
      reconnectMetric = await measureReconnect(
        realServer.nyteSocket,
        realServer.engineSocket,
        chat200,
      );
    } finally {
      await realServer.stop();
      rmSync(nyteBin, { force: true });
    }

    console.log("Starting isolated instrumented server for CPU/alloc metrics...");
    const instServer = await startInstrumentedServer(benchBin, homeDir, statsSocket);
    let deltaMetrics: DeltaMetric[] = [];
    try {
      const progressCount = quick ? 60 : 150;
      const appendCount = quick ? 15 : 30;
      console.log("Measuring Metrics 2-4 (200-turn progress & append)...");
      const d200p = await measureDeltaServerWireClient(
        instServer,
        chat200,
        "progress",
        progressCount,
      );
      const d200a = await measureDeltaServerWireClient(instServer, chat200, "append", appendCount);
      console.log("Measuring Metrics 2-4 (2000-turn progress & append)...");
      const d2000p = await measureDeltaServerWireClient(
        instServer,
        chat2000,
        "progress",
        progressCount,
      );
      const d2000a = await measureDeltaServerWireClient(
        instServer,
        chat2000,
        "append",
        appendCount,
      );
      deltaMetrics = [d200p, d200a, d2000p, d2000a];
    } finally {
      await instServer.stop();
    }

    const report: BenchReport = {
      quick,
      open: openMetrics,
      delta: deltaMetrics,
      stall: stallMetrics,
      reconnect: reconnectMetric,
    };

    printReport(report, baseline);
    if (jsonOut !== undefined) {
      writeFileSync(jsonOut, JSON.stringify(report, null, 2));
      console.log(`\nSaved JSON report to ${jsonOut}`);
    }
  } finally {
    cleanup();
  }
}

await main();
