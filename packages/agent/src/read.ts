import type { ApiJSONObject } from "@nyte-ai/sdk/server";
import type { XStatic } from "typebox/schema";

export type Json = Record<string, unknown>;

function plainObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function record(value: unknown): Json | undefined {
  return plainObject(value) ? value : undefined;
}

export function parseJson(raw: string): Json | undefined {
  try {
    return record(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function strings(value: unknown): string[] {
  return list(value).flatMap((item) => (typeof item === "string" && item !== "" ? [item] : []));
}

export function records(value: unknown): Json[] {
  return list(value).flatMap((item) => (plainObject(item) ? [item] : []));
}

/**
 * Gives a tool's input the type its JSON Schema describes. The server checks every input against
 * the tool's schema before it calls the extension, so the worker doesn't check it again.
 */
export function toolInput<const Schema>(input: ApiJSONObject, _schema: Schema): XStatic<Schema> {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The server validated it.
  return input as XStatic<Schema>;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
