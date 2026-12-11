import { SdkError } from "./schema.ts";

export { SdkError };

export const dev = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export const tracing = {
  enabled: false,
  startSpan: () => ({ end: () => undefined }),
};

export function startSpan() {
  return { end: () => undefined };
}

export function followTrace<T>(work: () => T): T {
  return work();
}

export function followedTrace<T>(work: () => T): T {
  return work();
}

export function traced<T>(_name: string, work: () => T): T {
  return work();
}

export function paintSpans() {
  return () => undefined;
}

export function languageDocument(text: string) {
  return { text };
}

export async function connect(): Promise<never> {
  throw new SdkError("unavailable", "Parity harness uses fixture connection.");
}
