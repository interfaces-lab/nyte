import type { ApiJSONObject } from "@nyte-ai/sdk/server";
import type { XStatic } from "typebox/schema";

/** A JSON object whose fields still need validation. */
export type Json = Record<string, unknown>;

function plainObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Accepts objects at the input boundary, excluding arrays and null. */
export function record(value: unknown): Json | undefined {
  return plainObject(value) ? value : undefined;
}

/** Reads a JSON object, ignoring invalid or non-object input. */
export function parseJson(raw: string): Json | undefined {
  try {
    return record(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

/** Reads a string without coercing other input. */
export function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Reads a nonempty string without trimming it. */
export function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Returns the longest prefix that fits the UTF-8 byte limit without splitting a character. */
export function truncateUtf8(value: string, bytes: number): string {
  if (Buffer.byteLength(value) <= bytes) return value;
  if (bytes <= 0) return "";
  const { read } = new TextEncoder().encodeInto(value, new Uint8Array(bytes));
  return value.slice(0, read);
}

/** Reads a finite number from external input. */
export function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Reads an array or treats invalid input as an empty list. */
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Keeps nonempty strings in their original order. */
export function strings(value: unknown): string[] {
  return list(value).filter((item): item is string => typeof item === "string" && item !== "");
}

/** Keeps object entries in their original order. */
export function records(value: unknown): Json[] {
  return list(value).filter(plainObject);
}

/** Uses the schema already checked by the server for this call. */
export function toolInput<const Schema>(input: ApiJSONObject, _schema: Schema): XStatic<Schema> {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The server validated it.
  return input as XStatic<Schema>;
}

/** Extracts the message from a thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Stops waiting on cancellation and always removes the abort listener. */
export async function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (signal === undefined) return promise;

  const aborted = Promise.withResolvers<never>();
  const onAbort = (): void => aborted.reject(signal.reason);

  signal.addEventListener("abort", onAbort, { once: true });

  try {
    return await Promise.race([promise, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Bounds a wait by both the deadline and caller cancellation. */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(new Error(message)), timeoutMs);
  const combined =
    signal === undefined
      ? timeoutController.signal
      : AbortSignal.any([signal, timeoutController.signal]);

  try {
    return await untilAborted(promise, combined);
  } finally {
    clearTimeout(timer);
  }
}
