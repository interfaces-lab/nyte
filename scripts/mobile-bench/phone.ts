import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import net from "node:net";
import { performance } from "node:perf_hooks";
import { createInflateRaw, constants as zlibConstants } from "node:zlib";
/* oxlint-disable nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages. */
import { createTranscriptItems } from "../../apps/ios/src/chat/transcript-items.ts";
import type { TranscriptItem } from "../../apps/ios/src/chat/transcript-items.ts";
import { webSocketDial } from "../../packages/sdk/src/connect/index.ts";
import type { WebSocketLike } from "../../packages/sdk/src/connect/index.ts";
import type { FeedState } from "../../packages/sdk/src/react/use-feed.ts";
import type {
  ChatsChange,
  ChatsStep,
  ChatsTurn,
  ChatsWorkChange,
  IdEntry,
} from "../../packages/sdk/src/server/client.ts";
import { transcriptTurns } from "../../packages/sdk/src/view/index.ts";
/* oxlint-enable nyte-code/no-cross-package-relative-imports */

const requireFromSdk = createRequire(new URL("../../packages/sdk/package.json", import.meta.url));
const DEFLATE_TAG = 0x0a;
const TAG_EVENT = 3;
const TAG_PATCH = 9;
const DELTA_RE = /«#(\d+)»/g;

type WsRawData = Buffer | ArrayBuffer | Buffer[];

interface WsSocket {
  readonly readyState: number;
  binaryType: string;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  pause(): void;
  resume(): void;
  on(event: "open", listener: () => void): void;
  on(event: "message", listener: (data: WsRawData, isBinary: boolean) => void): void;
  on(event: "close", listener: (code: number, reason: Buffer) => void): void;
  on(event: "error", listener: () => void): void;
}

type WsConstructor = new (
  url: string,
  options: {
    readonly perMessageDeflate: boolean;
    readonly createConnection: () => net.Socket;
  },
) => WsSocket;

function hasWebSocketStatic(value: unknown): value is WsConstructor {
  return typeof value === "function" && "CONNECTING" in value && "OPEN" in value;
}

function loadWebSocketCtor(): WsConstructor {
  const loaded: unknown = requireFromSdk("ws");
  if (!hasWebSocketStatic(loaded)) {
    throw new Error("Failed to load ws WebSocket constructor from packages/sdk");
  }
  return loaded;
}

const WebSocketCtor = loadWebSocketCtor();

const STREAM_TOKENS = [
  "checking ",
  "socket ",
  "buffer ",
  "state, ",
  "frame ",
  "deflate ",
  "window ",
  "keeps ",
  "history ",
  "intact ",
  "across ",
  "small ",
  "patch ",
  "writes; ",
  "client ",
  "derives ",
  "latest ",
  "turn ",
  "without ",
  "rebuilding ",
  "older ",
  "rows.\n",
  "Next: ",
  "verify ",
  "tailnet ",
  "resume ",
  "latency ",
  "under ",
  "packet ",
  "loss. ",
];

export function tokenDelta(marker: number): string {
  const a = STREAM_TOKENS[(marker * 3) % STREAM_TOKENS.length] ?? "";
  const b = STREAM_TOKENS[(marker * 5 + 7) % STREAM_TOKENS.length] ?? "";
  return `«#${marker}» ${a}${b}`;
}

function uuidv7(): string {
  const bytes = randomBytes(16);
  const ms = BigInt(Date.now());
  bytes[0] = Number((ms >> 40n) & 0xffn);
  bytes[1] = Number((ms >> 32n) & 0xffn);
  bytes[2] = Number((ms >> 24n) & 0xffn);
  bytes[3] = Number((ms >> 16n) & 0xffn);
  bytes[4] = Number((ms >> 8n) & 0xffn);
  bytes[5] = Number(ms & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newEntryId(): IdEntry {
  return `entry_${uuidv7()}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

export function highestMarkerInText(text: string): number {
  let maxId = 0;
  DELTA_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DELTA_RE.exec(text)) !== null) {
    const n = Number(match[1]);
    if (n > maxId) maxId = n;
  }
  return maxId;
}

export function highestMarkerInItems(items: readonly TranscriptItem[]): number {
  let maxId = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const row = items[i]?.row;
    if (row === undefined) continue;
    if (row.kind === "answer") {
      const m = highestMarkerInText(row.text);
      if (m > maxId) maxId = m;
    } else if (row.kind === "work") {
      if (row.words.detail !== undefined) {
        const m = highestMarkerInText(row.words.detail);
        if (m > maxId) maxId = m;
      }
      if (row.words.lead !== undefined) {
        const m = highestMarkerInText(row.words.lead);
        if (m > maxId) maxId = m;
      }
    }
  }
  return maxId;
}

export function highestMarkerInSnapshot(snap: ChatsChange): number {
  let maxId = 0;
  if (snap.live !== undefined) {
    for (const item of snap.live.items) {
      const m = highestMarkerInText(item.text);
      if (m > maxId) maxId = m;
    }
  }
  const latest = snap.turns.at(-1);
  if (latest !== undefined) {
    if (latest.answer !== undefined) {
      const m = highestMarkerInText(latest.answer.text);
      if (m > maxId) maxId = m;
    }
    for (const step of latest.steps) {
      if (step.text !== undefined) {
        const m = highestMarkerInText(step.text);
        if (m > maxId) maxId = m;
      }
    }
  }
  return maxId;
}

export interface DerivationTracker {
  derive(snap: ChatsChange): {
    readonly items: readonly TranscriptItem[];
    readonly deriveMs: number;
  };
}

interface CachedStepFeed {
  readonly earlier: string | undefined;
  readonly state: FeedState<ChatsWorkChange>;
}

export function createDerivationTracker(): DerivationTracker {
  const selectItems = createTranscriptItems();
  const workMapCache = new WeakMap<
    readonly ChatsTurn[],
    ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>
  >();
  const feedCache = new WeakMap<readonly ChatsStep[], CachedStepFeed>();

  const workForTurns = (
    turns: readonly ChatsTurn[],
  ): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> => {
    const cached = workMapCache.get(turns);
    if (cached !== undefined) return cached;
    const work = new Map<IdEntry, FeedState<ChatsWorkChange>>();
    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i];
      if (turn === undefined) continue;
      const hit = feedCache.get(turn.steps);
      if (hit !== undefined && hit.earlier === turn.earlier_steps) {
        work.set(turn.id, hit.state);
        continue;
      }
      const state: FeedState<ChatsWorkChange> = {
        status: "ready",
        data:
          turn.earlier_steps === undefined
            ? { steps: turn.steps }
            : { steps: turn.steps, earlier: turn.earlier_steps },
      };
      feedCache.set(turn.steps, { earlier: turn.earlier_steps, state });
      work.set(turn.id, state);
    }
    workMapCache.set(turns, work);
    return work;
  };

  return {
    derive(snap: ChatsChange) {
      const t0 = performance.now();
      const work = workForTurns(snap.turns);
      const turns = transcriptTurns({
        turns: snap.turns,
        runs: snap.runs,
        work,
        live: snap.live,
      });
      const items = selectItems({
        turns,
        inbox: snap.inbox,
        held: snap.chat.held,
        unsent: [],
        parent: snap.chat.parent?.chat,
        earlier: snap.earlier !== undefined,
        unread: undefined,
        fresh: true,
      });
      const deriveMs = performance.now() - t0;
      return { items, deriveMs };
    },
  };
}

interface SyncZlibHandle {
  writeSync(
    flushFlag: number,
    input: Uint8Array,
    inOff: number,
    inLen: number,
    out: Uint8Array,
    outOff: number,
    outLen: number,
  ): void;
}

interface SyncInflateInternals {
  readonly handle: SyncZlibHandle;
  readonly writeState: Uint32Array;
  readonly outBuffer: Uint8Array;
}

function hasWriteSync(value: unknown): value is SyncZlibHandle {
  return (
    typeof value === "object" &&
    value !== null &&
    "writeSync" in value &&
    typeof value.writeSync === "function"
  );
}

function readSyncInflateInternals(stream: unknown): SyncInflateInternals | undefined {
  if (typeof stream !== "object" || stream === null) return undefined;
  const handle = "_handle" in stream ? stream._handle : undefined;
  const writeState = "_writeState" in stream ? stream._writeState : undefined;
  const outBuffer = "_outBuffer" in stream ? stream._outBuffer : undefined;
  if (
    !hasWriteSync(handle) ||
    !(writeState instanceof Uint32Array) ||
    !(outBuffer instanceof Uint8Array)
  ) {
    return undefined;
  }
  return { handle, writeState, outBuffer };
}

interface InflatedFrame {
  readonly payload: Uint8Array;
  readonly inflateMs: number;
}

class RawFrameInflater {
  private readonly stream = createInflateRaw();
  private readonly sync: SyncInflateInternals | undefined;
  private chain: Promise<void> = Promise.resolve();
  private failed = false;

  constructor() {
    this.stream.on("error", () => {
      this.failed = true;
    });
    this.sync = readSyncInflateInternals(this.stream);
  }

  get canSync(): boolean {
    return this.sync !== undefined;
  }

  inflateSync(frame: Uint8Array): InflatedFrame {
    if (this.failed || this.stream.destroyed) {
      throw new Error("inflater stream poisoned");
    }
    if (frame.byteLength === 0 || frame[0] !== DEFLATE_TAG) {
      return { payload: frame, inflateMs: 0 };
    }
    const sync = this.sync;
    if (sync === undefined) {
      throw new Error("synchronous zlib handle unavailable");
    }
    const t0 = performance.now();
    const input = frame.subarray(1);
    let inOff = 0;
    let availIn = input.byteLength;
    const chunks: Buffer[] = [];
    for (;;) {
      sync.handle.writeSync(
        zlibConstants.Z_SYNC_FLUSH,
        input,
        inOff,
        availIn,
        sync.outBuffer,
        0,
        sync.outBuffer.byteLength,
      );
      if (this.stream.errored !== null) {
        this.failed = true;
        throw this.stream.errored;
      }
      const availOutAfter = sync.writeState[0] ?? 0;
      const availInAfter = sync.writeState[1] ?? 0;
      const produced = sync.outBuffer.byteLength - availOutAfter;
      if (produced > 0) chunks.push(Buffer.from(sync.outBuffer.subarray(0, produced)));
      const consumed = availIn - availInAfter;
      inOff += consumed;
      availIn = availInAfter;
      if (availIn === 0 && availOutAfter > 0) break;
      if (consumed === 0 && produced === 0) break;
    }
    const out = chunks.length === 1 ? (chunks[0] ?? Buffer.alloc(0)) : Buffer.concat(chunks);
    const inflateMs = performance.now() - t0;
    return { payload: new Uint8Array(out.buffer, out.byteOffset, out.byteLength), inflateMs };
  }

  inflateAsync(frame: Uint8Array): Promise<InflatedFrame> {
    const task = this.chain.then(
      () =>
        new Promise<InflatedFrame>((resolveFrame, rejectFrame) => {
          if (this.failed || this.stream.destroyed) {
            rejectFrame(new Error("inflater stream poisoned"));
            return;
          }
          if (frame.byteLength === 0 || frame[0] !== DEFLATE_TAG) {
            resolveFrame({ payload: frame, inflateMs: 0 });
            return;
          }
          const t0 = performance.now();
          const chunks: Buffer[] = [];
          const onData = (chunk: Buffer) => {
            chunks.push(chunk);
          };
          const onError = (err: Error) => {
            cleanup();
            this.failed = true;
            rejectFrame(err);
          };
          const cleanup = () => {
            this.stream.off("data", onData);
            this.stream.off("error", onError);
          };
          this.stream.on("data", onData);
          this.stream.on("error", onError);
          this.stream.write(frame.subarray(1));
          this.stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
            cleanup();
            const out =
              chunks.length === 1 ? (chunks[0] ?? Buffer.alloc(0)) : Buffer.concat(chunks);
            const inflateMs = performance.now() - t0;
            resolveFrame({
              payload: new Uint8Array(out.buffer, out.byteOffset, out.byteLength),
              inflateMs,
            });
          });
        }),
    );
    this.chain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  close(): void {
    this.stream.destroy();
  }
}

export interface PhoneWireStats {
  rawSocketBytes: number;
  compressedFrameBytes: number;
  eventCompressedBytes: number;
  inflatedBytes: number;
  frames: number;
  connects: number;
  closes: number;
  readonly inflateMs: number[];
  readonly patchDecodeMs: number[];
  resetSamples(): void;
}

export interface PhoneController {
  setSlowReaderHz(hz: number | null): void;
  hardDrop(): void;
  blackhole(): void;
}

export function createPhoneDial(socketPath: string): {
  readonly dial: ReturnType<typeof webSocketDial>;
  readonly stats: PhoneWireStats;
  readonly controls: PhoneController;
} {
  const stats: PhoneWireStats = {
    rawSocketBytes: 0,
    compressedFrameBytes: 0,
    eventCompressedBytes: 0,
    inflatedBytes: 0,
    frames: 0,
    connects: 0,
    closes: 0,
    inflateMs: [],
    patchDecodeMs: [],
    resetSamples() {
      this.inflateMs.length = 0;
      this.patchDecodeMs.length = 0;
    },
  };

  let slowReaderHz: number | null = null;
  let activeSocket: {
    hardDrop(): void;
    blackhole(): void;
  } | null = null;

  const controls: PhoneController = {
    setSlowReaderHz(hz) {
      slowReaderHz = hz;
    },
    hardDrop() {
      activeSocket?.hardDrop();
    },
    blackhole() {
      activeSocket?.blackhole();
    },
  };

  const createSocket = (url: string): WebSocketLike => {
    const parsed = new URL(url);
    parsed.searchParams.set("deflate", "1");
    const wsUrl = `ws+unix://${socketPath}:${parsed.pathname}${parsed.search}`;

    let socketBlackholed = false;
    let rawSock: net.Socket | null = null;
    const ws = new WebSocketCtor(wsUrl, {
      perMessageDeflate: false,
      createConnection: () => {
        const sock = net.createConnection(socketPath);
        rawSock = sock;
        sock.on("data", (chunk: Buffer) => {
          if (!socketBlackholed) stats.rawSocketBytes += chunk.byteLength;
        });
        return sock;
      },
    });
    ws.binaryType = "arraybuffer";
    stats.connects++;

    activeSocket = {
      hardDrop() {
        if (rawSock !== null) {
          rawSock.destroy();
        } else {
          ws.terminate();
        }
      },
      blackhole() {
        socketBlackholed = true;
        if (rawSock !== null) {
          const sock = rawSock;
          sock.pause();
          sock.removeAllListeners("data");
          Object.defineProperty(sock, "write", {
            value: () => true,
            configurable: true,
            writable: true,
          });
        }
      },
    };

    const inflater = new RawFrameInflater();
    const openListeners = new Set<() => void>();
    const closeListeners = new Set<
      (event: { readonly code?: number; readonly reason?: string }) => void
    >();
    const messageListeners = new Set<(event: { readonly data: unknown }) => void>();

    const emitMessage = (data: unknown) => {
      for (const fn of messageListeners) {
        const t0 = performance.now();
        fn({ data });
        stats.patchDecodeMs.push(performance.now() - t0);
      }
    };

    const pending: { readonly data: WsRawData; readonly isBinary: boolean }[] = [];
    let pacingTimer: ReturnType<typeof setTimeout> | null = null;
    let lastDeliveredAt = 0;

    const recordInflated = (wireBytes: number, payload: Uint8Array, inflateMs: number) => {
      stats.inflatedBytes += payload.byteLength;
      stats.inflateMs.push(inflateMs);
      if (payload.byteLength > 0 && (payload[0] === TAG_EVENT || payload[0] === TAG_PATCH)) {
        stats.eventCompressedBytes += wireBytes;
      }
      emitMessage(payload);
    };

    const deliverOne = (raw: WsRawData, isBinary: boolean) => {
      if (socketBlackholed) return;
      if (!isBinary) {
        const text = Buffer.isBuffer(raw)
          ? raw.toString("utf8")
          : Array.isArray(raw)
            ? Buffer.concat(raw).toString("utf8")
            : Buffer.from(raw).toString("utf8");
        stats.compressedFrameBytes += Buffer.byteLength(text);
        stats.frames++;
        emitMessage(text);
        return;
      }
      const bytes = Buffer.isBuffer(raw)
        ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        : Array.isArray(raw)
          ? new Uint8Array(Buffer.concat(raw))
          : new Uint8Array(raw);
      stats.compressedFrameBytes += bytes.byteLength;
      stats.frames++;
      if (inflater.canSync) {
        try {
          const { payload, inflateMs } = inflater.inflateSync(bytes);
          if (!socketBlackholed) recordInflated(bytes.byteLength, payload, inflateMs);
        } catch {
          ws.close(1002, "inflate error");
        }
        return;
      }
      void inflater
        .inflateAsync(bytes)
        .then(({ payload, inflateMs }) => {
          if (socketBlackholed) return;
          recordInflated(bytes.byteLength, payload, inflateMs);
        })
        .catch(() => {
          ws.close(1002, "inflate error");
        });
    };

    const pump = () => {
      pacingTimer = null;
      if (socketBlackholed) return;
      const next = pending.shift();
      if (next === undefined) {
        ws.resume();
        return;
      }
      lastDeliveredAt = performance.now();
      deliverOne(next.data, next.isBinary);
      if (slowReaderHz !== null && slowReaderHz > 0) {
        const interval = 1000 / slowReaderHz;
        if (pending.length > 0) {
          pacingTimer = setTimeout(pump, interval);
        } else {
          pacingTimer = setTimeout(() => {
            pacingTimer = null;
            if (!socketBlackholed) ws.resume();
          }, interval);
        }
      } else {
        for (let item = pending.shift(); item !== undefined; item = pending.shift()) {
          deliverOne(item.data, item.isBinary);
        }
        ws.resume();
      }
    };

    ws.on("open", () => {
      if (socketBlackholed) return;
      for (const fn of openListeners) fn();
    });
    ws.on("message", (data, isBinary) => {
      if (socketBlackholed) return;
      if (slowReaderHz !== null && slowReaderHz > 0) {
        const interval = 1000 / slowReaderHz;
        const now = performance.now();
        if (pending.length === 0 && pacingTimer === null && now - lastDeliveredAt >= interval) {
          lastDeliveredAt = now;
          deliverOne(data, isBinary);
          ws.pause();
          pacingTimer = setTimeout(() => {
            pacingTimer = null;
            if (pending.length > 0) pump();
            else if (!socketBlackholed) ws.resume();
          }, interval);
          return;
        }
        ws.pause();
        pending.push({ data, isBinary });
        if (pacingTimer === null) {
          const wait = Math.max(0, interval - (now - lastDeliveredAt));
          pacingTimer = setTimeout(pump, wait);
        }
        return;
      }
      deliverOne(data, isBinary);
    });
    ws.on("close", (code, reason) => {
      if (pacingTimer !== null) {
        clearTimeout(pacingTimer);
        pacingTimer = null;
      }
      inflater.close();
      stats.closes++;
      if (socketBlackholed) return;
      const reasonText = reason.toString("utf8");
      for (const fn of closeListeners) fn({ code, reason: reasonText });
    });
    ws.on("error", () => undefined);

    function addEventListener(type: "open", listener: () => void): void;
    function addEventListener(
      type: "close",
      listener: (event: { readonly code?: number; readonly reason?: string }) => void,
    ): void;
    function addEventListener(
      type: "message",
      listener: (event: { readonly data: unknown }) => void,
    ): void;
    function addEventListener(
      type: "open" | "close" | "message",
      listener: (event: {
        readonly data: unknown;
        readonly code?: number;
        readonly reason?: string;
      }) => void,
    ): void {
      if (type === "open") {
        openListeners.add(() => listener({ data: undefined }));
      } else if (type === "close") {
        closeListeners.add((event) =>
          listener({ data: undefined, code: event.code, reason: event.reason }),
        );
      } else {
        messageListeners.add((event) => listener(event));
      }
    }

    return {
      get readyState() {
        return ws.readyState;
      },
      binaryType: "arraybuffer",
      send(data) {
        if (socketBlackholed) return;
        ws.send(data);
      },
      close() {
        if (pacingTimer !== null) {
          clearTimeout(pacingTimer);
          pacingTimer = null;
        }
        inflater.close();
        if (socketBlackholed && rawSock !== null) {
          rawSock.destroy();
          return;
        }
        try {
          ws.close();
        } catch {
          ws.terminate();
        }
      },
      addEventListener,
    };
  };

  return {
    dial: webSocketDial("ws://nyte/api/control", { create: createSocket }),
    stats,
    controls,
  };
}
