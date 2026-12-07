import type {
  CallName,
  Disposer,
  OperationInput,
  OperationOutput,
  SdkError,
} from "@nyte-ai/schema";
import { decodeOutput, encodeInput } from "@nyte-ai/schema";
import type { HostSocket } from "../wire/host-socket.ts";

export interface Live<T> {
  subscribe(listener: () => void): Disposer;
  snapshot(): T;
}

export type Freshness =
  | { readonly kind: "fresh"; readonly seq: number }
  | { readonly kind: "stale"; readonly since: number; readonly error: SdkError | null };

export interface Attachment {
  attach(socket: HostSocket, subscribe: () => Promise<void>): void;
  detach(): void;
}

export interface FreshnessCell {
  readonly current: () => Freshness;
  readonly stale: (error: SdkError | null) => boolean;
  readonly fresh: (seq: number) => boolean;
}

export interface Retries {
  readonly failed: (run: () => void) => void;
  readonly reset: () => void;
}

const RETRY_BASE_MS = 250;

const RETRY_MAX_MS = 30_000;

export function retryDelay(attempt: number): number {
  return jittered(Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt));
}

export function jittered(ceiling: number): number {
  return ceiling / 2 + (Math.random() * ceiling) / 2;
}

export function freshnessCell(): FreshnessCell {
  let value: Freshness = { kind: "stale", since: Date.now(), error: null };

  return {
    current: () => value,
    stale: (error) => {
      if (value.kind === "stale" && value.error === error) return false;
      value = { kind: "stale", since: value.kind === "stale" ? value.since : Date.now(), error };

      return true;
    },
    fresh: (seq) => {
      if (value.kind === "fresh" && value.seq === seq) return false;
      value = { kind: "fresh", seq };

      return true;
    },
  };
}

export function readRetries(): Retries {
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    failed: (run) => {
      failures += 1;
      clearTimeout(timer);
      timer = setTimeout(run, retryDelay(failures));
    },
    reset: () => {
      failures = 0;
      clearTimeout(timer);
    },
  };
}

export type Join = (scope: string, attachment: Attachment) => Disposer;

export async function request<N extends CallName>(
  socket: HostSocket,
  name: N,
  input: OperationInput<N>,
): Promise<OperationOutput<N>> {
  return decodeOutput(name, await socket.call(name, encodeInput(name, input)));
}

export function keepRows<Row>(
  source: ReadonlyMap<string, Row>,
  previous: ReadonlyMap<string, Row> | undefined,
  written?: readonly string[],
): ReadonlyMap<string, Row> {
  if (previous === undefined) return new Map(source);

  if (written !== undefined) return keepWritten(source, previous, written);
  let rows: Map<string, Row> | null = null;
  let unchanged = 0;

  for (const entry of source) {
    const held = previous.get(entry[0]);

    const kept =
      held !== undefined && (held === entry[1] || sameJson(held, entry[1])) ? held : entry[1];

    if (rows === null && kept === held) {
      unchanged += 1;
      continue;
    }

    rows ??= heldRows(source, previous, unchanged);
    rows.set(entry[0], kept);
  }

  if (rows !== null) return rows;

  return source.size === previous.size ? previous : heldRows(source, previous, source.size);
}

function keepWritten<Row>(
  source: ReadonlyMap<string, Row>,
  previous: ReadonlyMap<string, Row>,
  written: readonly string[],
): ReadonlyMap<string, Row> {
  let rows: Map<string, Row> | null = null;

  for (const key of written) {
    const row = source.get(key);
    const held = previous.get(key);

    if (row === held || (row !== undefined && held !== undefined && sameJson(held, row))) continue;
    rows ??= new Map(previous);

    if (row === undefined) rows.delete(key);
    else rows.set(key, row);
  }

  return rows ?? previous;
}

function heldRows<Row>(
  source: ReadonlyMap<string, Row>,
  previous: ReadonlyMap<string, Row>,
  count: number,
): Map<string, Row> {
  const rows = new Map<string, Row>();

  for (const entry of source) {
    if (rows.size === count) break;
    rows.set(entry[0], previous.get(entry[0]) ?? entry[1]);
  }

  return rows;
}

export function sameJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;

  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;

    for (let i = 0; i < left.length; i += 1) {
      if (!sameJson(left[i], right[i])) return false;
    }

    return true;
  }

  if (!recordObject(left) || !recordObject(right)) return false;

  let leftCount = 0;

  for (const key in left) {
    if (!Object.hasOwn(left, key)) continue;
    leftCount += 1;

    if (!Object.hasOwn(right, key) || !sameJson(left[key], right[key])) return false;
  }

  let rightCount = 0;

  for (const key in right) {
    if (Object.hasOwn(right, key)) rightCount += 1;
  }

  return leftCount === rightCount;
}

function recordObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface Listeners {
  readonly subscribe: (listener: () => void) => Disposer;
  readonly notify: () => void;
  readonly size: () => number;
  readonly clear: () => void;
}

export function listenerSet(): Listeners {
  const listeners = new Map<() => void, number>();
  let changes = 0;
  let queued = false;

  const flush = (): void => {
    queued = false;
    const snapshot = [...listeners];

    for (const [listener, since] of snapshot) {
      if (since === changes) continue;

      if (listeners.get(listener) === since) listener();
    }
  };

  return {
    subscribe: (listener) => {
      listeners.set(listener, changes);

      return () => {
        listeners.delete(listener);
      };
    },
    notify: () => {
      changes += 1;

      if (queued) return;
      queued = true;
      queueMicrotask(flush);
    },
    size: () => listeners.size,
    clear: () => listeners.clear(),
  };
}
