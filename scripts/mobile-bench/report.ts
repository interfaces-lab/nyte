export interface OpenMetric {
  readonly turns: number;
  readonly ms: number;
  readonly compressedBytes: number;
  readonly rawSocketBytes: number;
  readonly items: number;
}

export interface DeltaMetric {
  readonly turns: number;
  readonly kind: "progress" | "append";
  readonly count: number;
  readonly serverCpuUs: number;
  readonly serverAllocBytes: number;
  readonly wireBytesPerDelta: number;
  readonly wireSocketBytesPerDelta: number;
  readonly wireFrames: number;
  readonly clientInflateMs: number;
  readonly clientPatchMs: number;
  readonly clientDeriveMs: number;
  readonly clientTotalMs: number;
  readonly clientTotalP99Ms: number;
}

export interface StallMetric {
  readonly mode: "normal" | "slow-10hz";
  readonly durationSec: number;
  readonly totalDeltas: number;
  readonly appliedDeltas: number;
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly framesRead: number;
  readonly disconnects: number;
}

export interface ReconnectMetric {
  readonly hardDropMs: number;
  readonly backgroundWakeMs: number;
  readonly idleReconnectBytes?: number;
}

export interface BenchReport {
  readonly quick: boolean;
  readonly open: OpenMetric[];
  readonly delta: DeltaMetric[];
  readonly stall: StallMetric[];
  readonly reconnect: ReconnectMetric;
}

function readObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected JSON object in benchmark report");
  }
  return Object.fromEntries(Object.entries(value));
}

function readArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected JSON array in benchmark report");
  return value;
}

function readNum(obj: Record<string, unknown>, key: string): number {
  const value = obj[key];
  if (typeof value !== "number") throw new Error(`Expected numeric field ${key}`);
  return value;
}

function readOptionalNum(obj: Record<string, unknown>, key: string): number | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number") throw new Error(`Expected numeric field ${key}`);
  return value;
}

function readBool(obj: Record<string, unknown>, key: string): boolean {
  const value = obj[key];
  if (typeof value !== "boolean") throw new Error(`Expected boolean field ${key}`);
  return value;
}

function parseOpenMetric(value: unknown): OpenMetric {
  const obj = readObject(value);
  return {
    turns: readNum(obj, "turns"),
    ms: readNum(obj, "ms"),
    compressedBytes: readNum(obj, "compressedBytes"),
    rawSocketBytes: readNum(obj, "rawSocketBytes"),
    items: readNum(obj, "items"),
  };
}

function parseDeltaMetric(value: unknown): DeltaMetric {
  const obj = readObject(value);
  const kind = obj["kind"];
  if (kind !== "progress" && kind !== "append") {
    throw new Error(`Unexpected delta kind: ${String(kind)}`);
  }
  return {
    turns: readNum(obj, "turns"),
    kind,
    count: readNum(obj, "count"),
    serverCpuUs: readNum(obj, "serverCpuUs"),
    serverAllocBytes: readNum(obj, "serverAllocBytes"),
    wireBytesPerDelta: readNum(obj, "wireBytesPerDelta"),
    wireSocketBytesPerDelta: readNum(obj, "wireSocketBytesPerDelta"),
    wireFrames: readNum(obj, "wireFrames"),
    clientInflateMs: readNum(obj, "clientInflateMs"),
    clientPatchMs: readNum(obj, "clientPatchMs"),
    clientDeriveMs: readNum(obj, "clientDeriveMs"),
    clientTotalMs: readNum(obj, "clientTotalMs"),
    clientTotalP99Ms: readNum(obj, "clientTotalP99Ms"),
  };
}

function parseStallMetric(value: unknown): StallMetric {
  const obj = readObject(value);
  const mode = obj["mode"];
  if (mode !== "normal" && mode !== "slow-10hz") {
    throw new Error(`Unexpected stall mode: ${String(mode)}`);
  }
  return {
    mode,
    durationSec: readNum(obj, "durationSec"),
    totalDeltas: readNum(obj, "totalDeltas"),
    appliedDeltas: readNum(obj, "appliedDeltas"),
    p50Ms: readNum(obj, "p50Ms"),
    p99Ms: readNum(obj, "p99Ms"),
    maxMs: readNum(obj, "maxMs"),
    framesRead: readNum(obj, "framesRead"),
    disconnects: readNum(obj, "disconnects"),
  };
}

export function parseBenchReport(raw: string): BenchReport {
  const root = readObject(JSON.parse(raw));
  const reconnectObj = readObject(root["reconnect"]);
  const idleReconnectBytes = readOptionalNum(reconnectObj, "idleReconnectBytes");
  return {
    quick: readBool(root, "quick"),
    open: readArray(root["open"]).map(parseOpenMetric),
    delta: readArray(root["delta"]).map(parseDeltaMetric),
    stall: readArray(root["stall"]).map(parseStallMetric),
    reconnect: {
      hardDropMs: readNum(reconnectObj, "hardDropMs"),
      backgroundWakeMs: readNum(reconnectObj, "backgroundWakeMs"),
      ...(idleReconnectBytes === undefined ? {} : { idleReconnectBytes }),
    },
  };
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
