import { randomUUIDv7 } from "node:crypto";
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

const WebSocket: new (
  url: string,
  options: { readonly perMessageDeflate: boolean; readonly createConnection: () => net.Socket },
) => WsSocket = createRequire(new URL("../../packages/sdk/package.json", import.meta.url))("ws");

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

/**
 * A streamed text delta tagged with «#marker», so the phone can tell which delta it has shown.
 * The words after the tag vary with the marker.
 */
export function tokenDelta(marker: number): string {
  const a = STREAM_TOKENS[(marker * 3) % STREAM_TOKENS.length] ?? "";
  const b = STREAM_TOKENS[(marker * 5 + 7) % STREAM_TOKENS.length] ?? "";
  return `«#${marker}» ${a}${b}`;
}

/** A new entry ID, as a client makes one for a message it sends. */
export function newEntryId(): IdEntry {
  return `entry_${randomUUIDv7()}`;
}

/** Resolves after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** The median of `values`, or 0 when there are none. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** The `p`th percentile of `values`, from 0 to 100, by the nearest-rank method. Returns 0 when there are none. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

/** The mean of `values`, or 0 when there are none. */
export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

/** The highest «#n» marker in `texts`, or 0. */
export function highestMarker(texts: Iterable<string | undefined>): number {
  let highest = 0;
  for (const text of texts) {
    if (text === undefined) continue;
    for (const match of text.matchAll(DELTA_RE)) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

/** The highest marker in a turns.watch snapshot: in its live items and its latest turn. */
export function highestMarkerInSnapshot(snap: ChatsChange): number {
  const latest = snap.turns.at(-1);
  return highestMarker([
    ...(snap.live?.items.map((item) => item.text) ?? []),
    latest?.answer?.text,
    ...(latest?.steps.map((step) => step.text) ?? []),
  ]);
}

/** Builds the phone's transcript rows from a chat snapshot, as the iOS app does. */
export interface DerivationTracker {
  /** Returns the rows for `snap` and how long building them took. */
  derive(snap: ChatsChange): {
    readonly items: readonly TranscriptItem[];
    readonly deriveMs: number;
  };
}

interface CachedStepFeed {
  readonly earlier: string | undefined;
  readonly state: FeedState<ChatsWorkChange>;
}

/**
 * Makes a {@link DerivationTracker}. It caches work by the snapshot arrays it is given, so a
 * snapshot that keeps its older turns rebuilds only what changed, as the app's memoized selectors
 * do.
 */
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

function hasWriteSync(value: unknown): value is SyncZlibHandle {
  return (
    typeof value === "object" &&
    value !== null &&
    "writeSync" in value &&
    typeof value.writeSync === "function"
  );
}

function createInflater(): (frame: Uint8Array) => { payload: Uint8Array; inflateMs: number } {
  const stream = createInflateRaw();
  stream.on("error", () => undefined);
  const handle: unknown = "_handle" in stream ? stream._handle : undefined;
  const state: unknown = "_writeState" in stream ? stream._writeState : undefined;
  const out: unknown = "_outBuffer" in stream ? stream._outBuffer : undefined;
  if (!hasWriteSync(handle) || !(state instanceof Uint32Array) || !(out instanceof Uint8Array)) {
    throw new Error("this Node's zlib stream has no synchronous handle");
  }

  return (frame) => {
    if (frame.byteLength === 0 || frame[0] !== DEFLATE_TAG) return { payload: frame, inflateMs: 0 };
    const t0 = performance.now();
    const input = frame.subarray(1);
    let inOff = 0;
    let availIn = input.byteLength;
    const chunks: Buffer[] = [];
    for (;;) {
      handle.writeSync(zlibConstants.Z_SYNC_FLUSH, input, inOff, availIn, out, 0, out.byteLength);
      if (stream.errored !== null) throw stream.errored;
      const availOutAfter = state[0] ?? 0;
      const availInAfter = state[1] ?? 0;
      const produced = out.byteLength - availOutAfter;
      if (produced > 0) chunks.push(Buffer.from(out.subarray(0, produced)));
      const consumed = availIn - availInAfter;
      inOff += consumed;
      availIn = availInAfter;
      if (availIn === 0 && availOutAfter > 0) break;
      if (consumed === 0 && produced === 0) break;
    }
    const payload = chunks.length === 1 ? (chunks[0] ?? Buffer.alloc(0)) : Buffer.concat(chunks);
    return { payload, inflateMs: performance.now() - t0 };
  };
}

/** What the fake phone counted on the wire. The phone adds to it as frames arrive. */
export interface PhoneWireStats {
  /** Bytes read from the socket, WebSocket framing included. */
  rawSocketBytes: number;
  /** Bytes of WebSocket message payload, before inflating. */
  compressedFrameBytes: number;
  /** Payload bytes of event and patch messages, before inflating. */
  eventCompressedBytes: number;
  frames: number;
  /** How many times the socket closed. */
  closes: number;
  /** How long inflating each binary frame took, 0 for one that wasn't compressed. */
  inflateMs: number[];
  /** How long the SDK took to handle each message once it arrived. */
  patchDecodeMs: number[];
}

/** A fake iPhone client on the owner's socket, whose network can be made slow or cut. */
export interface Phone {
  /** Dials the owner's socket as the phone does, with `deflate=1`. */
  readonly dial: ReturnType<typeof webSocketDial>;
  readonly stats: PhoneWireStats;
  /** Reads one frame per 1/hz seconds and leaves the rest in the kernel, or reads freely with null. */
  setSlowReaderHz(hz: number | null): void;
  /** Destroys the socket, as a network that drops does. */
  hardDrop(): void;
  /** Stops reading and writing without closing, as a suspended app's socket goes half-open. */
  blackhole(): void;
}

type Listener = (event: {
  readonly data: unknown;
  readonly code?: number;
  readonly reason?: string;
}) => void;

/** Makes a fake phone that reaches the server through the Unix socket at `socketPath`. */
export function createPhone(socketPath: string): Phone {
  const stats: PhoneWireStats = {
    rawSocketBytes: 0,
    compressedFrameBytes: 0,
    eventCompressedBytes: 0,
    frames: 0,
    closes: 0,
    inflateMs: [],
    patchDecodeMs: [],
  };
  let slowReaderHz: number | null = null;
  let active: { hardDrop(): void; blackhole(): void } | undefined;

  const createSocket = (url: string): WebSocketLike => {
    const parsed = new URL(url);
    parsed.searchParams.set("deflate", "1");
    let blackholed = false;
    let raw: net.Socket | undefined;
    const ws = new WebSocket(`ws+unix://${socketPath}:${parsed.pathname}${parsed.search}`, {
      perMessageDeflate: false,
      createConnection: () => {
        raw = net.createConnection(socketPath);
        raw.on("data", (chunk: Buffer) => {
          if (!blackholed) stats.rawSocketBytes += chunk.byteLength;
        });
        return raw;
      },
    });
    ws.binaryType = "arraybuffer";

    active = {
      hardDrop() {
        if (raw === undefined) ws.terminate();
        else raw.destroy();
      },
      blackhole() {
        blackholed = true;
        if (raw === undefined) return;
        raw.pause();
        raw.removeAllListeners("data");
        Object.defineProperty(raw, "write", {
          value: () => true,
          configurable: true,
          writable: true,
        });
      },
    };

    const inflate = createInflater();
    const listeners = {
      open: new Set<Listener>(),
      close: new Set<Listener>(),
      message: new Set<Listener>(),
    };
    const emit = (data: unknown) => {
      for (const fn of listeners.message) {
        const t0 = performance.now();
        fn({ data });
        stats.patchDecodeMs.push(performance.now() - t0);
      }
    };

    const deliver = (data: WsRawData, isBinary: boolean) => {
      if (blackholed) return;
      const bytes = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data);
      stats.compressedFrameBytes += bytes.byteLength;
      stats.frames++;
      if (!isBinary) {
        emit(bytes.toString("utf8"));
        return;
      }
      try {
        const { payload, inflateMs } = inflate(bytes);
        stats.inflateMs.push(inflateMs);
        if (payload[0] === TAG_EVENT || payload[0] === TAG_PATCH) {
          stats.eventCompressedBytes += bytes.byteLength;
        }
        emit(new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength));
      } catch {
        ws.close(1002, "inflate error");
      }
    };

    const queue: { readonly data: WsRawData; readonly isBinary: boolean }[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastReadAt = 0;
    const pump = () => {
      timer = undefined;
      if (blackholed) return;
      const next = queue.shift();
      if (next === undefined) {
        ws.resume();
        return;
      }
      lastReadAt = performance.now();
      deliver(next.data, next.isBinary);
      timer = setTimeout(pump, slowReaderHz === null ? 0 : 1000 / slowReaderHz);
    };

    ws.on("open", () => {
      if (blackholed) return;
      for (const fn of listeners.open) fn({ data: undefined });
    });
    ws.on("message", (data, isBinary) => {
      if (blackholed) return;
      if (slowReaderHz === null) {
        deliver(data, isBinary);
        return;
      }
      ws.pause();
      queue.push({ data, isBinary });
      if (timer !== undefined) return;
      const wait = 1000 / slowReaderHz - (performance.now() - lastReadAt);
      if (wait > 0) timer = setTimeout(pump, wait);
      else pump();
    });
    ws.on("close", (code, reason) => {
      clearTimeout(timer);
      stats.closes++;
      if (blackholed) return;
      for (const fn of listeners.close) {
        fn({ data: undefined, code, reason: reason.toString("utf8") });
      }
    });
    ws.on("error", () => undefined);

    return {
      get readyState() {
        return ws.readyState;
      },
      binaryType: "arraybuffer",
      send(data) {
        if (!blackholed) ws.send(data);
      },
      close() {
        clearTimeout(timer);
        if (blackholed && raw !== undefined) raw.destroy();
        else ws.close();
      },
      addEventListener(type: "open" | "close" | "message", listener: Listener) {
        listeners[type].add(listener);
      },
    };
  };

  return {
    dial: webSocketDial("ws://nyte/api/control", { create: createSocket }),
    stats,
    setSlowReaderHz(hz) {
      slowReaderHz = hz;
    },
    hardDrop: () => active?.hardDrop(),
    blackhole: () => active?.blackhole(),
  };
}
