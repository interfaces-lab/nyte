/** Opening a chat cold on the phone, the median of three tries. */
export interface OpenMetric {
  /** How many turns the chat has. */
  readonly turns: number;
  /** From dialling until the transcript first showed. */
  readonly ms: number;
  /** Message bytes received, before inflating. */
  readonly compressedBytes: number;
  /** Bytes read from the socket, WebSocket framing included. */
  readonly rawSocketBytes: number;
  /** How many transcript rows the phone built. */
  readonly items: number;
}

/** The cost of one streamed change to a live chat, averaged over `count` changes. */
export interface DeltaMetric {
  readonly turns: number;
  /** A `runs.progress` text delta, or a `runs.append` of a finished entry. */
  readonly kind: "progress" | "append";
  readonly count: number;
  /** Server CPU time per change, in microseconds. */
  readonly serverCpuUs: number;
  /** Bytes the server allocated per change. */
  readonly serverAllocBytes: number;
  /** Message bytes per change, before inflating. */
  readonly wireBytesPerDelta: number;
  /** Socket bytes per change, WebSocket framing included. */
  readonly wireSocketBytesPerDelta: number;
  /** How many WebSocket frames arrived over all the changes. */
  readonly wireFrames: number;
  readonly clientInflateMs: number;
  /** How long the SDK took to handle a message. */
  readonly clientPatchMs: number;
  /** How long building the transcript rows took. */
  readonly clientDeriveMs: number;
  /** The phone's whole cost per change: inflating, handling and building rows. */
  readonly clientTotalMs: number;
  readonly clientTotalP99Ms: number;
}

/** How far behind a stream of 50 deltas a second the phone fell. */
export interface StallMetric {
  /** Whether the phone read freely or only 10 frames a second. */
  readonly mode: "normal" | "slow-10hz";
  readonly durationSec: number;
  /** How many deltas the server sent. */
  readonly totalDeltas: number;
  /** How many of them the phone showed. */
  readonly appliedDeltas: number;
  /** Median time from a delta being sent to the phone showing it. */
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly framesRead: number;
  /** How many times the socket closed during the stream. */
  readonly disconnects: number;
}

/** How the phone recovered from losing its connection. */
export interface ReconnectMetric {
  /** From a dropped socket to the phone showing a delta sent after the drop. */
  readonly hardDropMs: number;
  /** From waking a half-open socket, as a backgrounded app does, to the phone showing a new delta. */
  readonly backgroundWakeMs: number;
  /** Event bytes a reconnect to an idle chat received. Missing from older reports. */
  readonly idleReconnectBytes?: number;
}

/** A whole mobile bench run, as `--json` writes it and a baseline is read back. */
export interface BenchReport {
  /** Whether the run used the short `--quick` stream. */
  readonly quick: boolean;
  readonly open: OpenMetric[];
  readonly delta: DeltaMetric[];
  readonly stall: StallMetric[];
  readonly reconnect: ReconnectMetric;
}

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

function ratioStr(before: number, after: number): string {
  if (after <= 0) return "inf";
  return `${(before / after).toFixed(1)}x`;
}

/**
 * Prints a report to the console as markdown tables. With a `baseline`, each row also shows how
 * many times faster or smaller it is than the baseline's.
 */
export function printReport(report: BenchReport, baseline?: BenchReport): void {
  console.log("\n=== Mobile Message Loading Benchmark ===");
  console.log(`Stream mode: ${report.quick ? "quick (10s)" : "full (60s)"}\n`);

  console.log("1. Open (cold, phone patch=1&deflate=1):");
  console.log(
    `| Chat size | Open ms | Compressed B | Socket B | Items |${baseline ? " ms speedup | B speedup |" : ""}`,
  );
  console.log(`|---:|---:|---:|---:|---:|${baseline ? "---:|---:|" : ""}`);
  for (const row of report.open) {
    const base = baseline?.open.find((b) => b.turns === row.turns);
    const cmp = base
      ? ` ${ratioStr(base.ms, row.ms)} | ${ratioStr(base.compressedBytes, row.compressedBytes)} |`
      : "";
    console.log(
      `| ${row.turns} turns | ${fmt(row.ms, 2)} ms | ${fmtBytes(row.compressedBytes)} | ${fmtBytes(row.rawSocketBytes)} | ${row.items} |${cmp}`,
    );
  }

  console.log("\n2, 3, 4. Per Delta (Server CPU/Alloc, Wire B/delta, Client JS ms/event):");
  console.log(
    `| Chat | Op | Server CPU | Server Alloc | Wire B/delta | Client Total (p99) | Inflate | Patch | Derive |${
      baseline ? " CPU x | Alloc x | Wire x | Client x |" : ""
    }`,
  );
  console.log(
    `|---:|---|---:|---:|---:|---:|---:|---:|---:|${baseline ? "---:|---:|---:|---:|" : ""}`,
  );
  for (const row of report.delta) {
    const base = baseline?.delta.find((b) => b.turns === row.turns && b.kind === row.kind);
    const cmp = base
      ? ` ${ratioStr(base.serverCpuUs, row.serverCpuUs)} | ${ratioStr(base.serverAllocBytes, row.serverAllocBytes)} | ${ratioStr(base.wireBytesPerDelta, row.wireBytesPerDelta)} | ${ratioStr(base.clientTotalMs, row.clientTotalMs)} |`
      : "";
    console.log(
      `| ${row.turns} | ${row.kind} | ${fmt(row.serverCpuUs, 1)} us | ${fmtBytes(row.serverAllocBytes)} | ${fmt(row.wireBytesPerDelta, 1)} B | ${fmt(row.clientTotalMs, 3)} ms (${fmt(row.clientTotalP99Ms, 3)}) | ${fmt(row.clientInflateMs, 3)} | ${fmt(row.clientPatchMs, 3)} | ${fmt(row.clientDeriveMs, 3)} |${cmp}`,
    );
  }

  console.log("\n5. Stall (50 deltas/sec stream):");
  console.log(
    `| Mode | Applied | p50 ms | p99 ms | max ms | Frames | Drops |${baseline ? " p99 x | max x |" : ""}`,
  );
  console.log(`|---|---:|---:|---:|---:|---:|---:|${baseline ? "---:|---:|" : ""}`);
  for (const row of report.stall) {
    const base = baseline?.stall.find((b) => b.mode === row.mode);
    const cmp = base
      ? ` ${ratioStr(base.p99Ms, row.p99Ms)} | ${ratioStr(base.maxMs, row.maxMs)} |`
      : "";
    console.log(
      `| ${row.mode} | ${row.appliedDeltas}/${row.totalDeltas} | ${fmt(row.p50Ms, 1)} | ${fmt(row.p99Ms, 1)} | ${fmt(row.maxMs, 1)} | ${row.framesRead} | ${row.disconnects} |${cmp}`,
    );
  }

  console.log("\n6. Reconnect (dropped socket -> live derived transcript):");
  const hardCmp = baseline
    ? ` (${ratioStr(baseline.reconnect.hardDropMs, report.reconnect.hardDropMs)})`
    : "";
  const wakeCmp = baseline
    ? ` (${ratioStr(baseline.reconnect.backgroundWakeMs, report.reconnect.backgroundWakeMs)})`
    : "";
  console.log(`- Hard drop (early): ${fmt(report.reconnect.hardDropMs, 1)} ms${hardCmp}`);
  console.log(
    `- Silent drop + background wake(): ${fmt(report.reconnect.backgroundWakeMs, 1)} ms${wakeCmp}`,
  );
  if (report.reconnect.idleReconnectBytes !== undefined) {
    const idleCmp =
      baseline?.reconnect.idleReconnectBytes !== undefined
        ? ` (${ratioStr(baseline.reconnect.idleReconnectBytes, report.reconnect.idleReconnectBytes)})`
        : "";
    console.log(
      `- Idle reconnect (turns.watch, no changes): ${fmtBytes(report.reconnect.idleReconnectBytes)}${idleCmp}`,
    );
  }
}
