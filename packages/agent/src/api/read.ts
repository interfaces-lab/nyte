/** Reads of JSON nobody here wrote: a catalog, a config file, a provider's answer. */

export type Json = Readonly<Record<string, unknown>>;

export function record(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A record whose every value is a string, or undefined when one isn't. */
export function strings(value: unknown): Record<string, string> | undefined {
  const read = record(value);

  if (read === undefined) return undefined;
  const all: Record<string, string> = {};

  for (const [key, each] of Object.entries(read)) {
    if (typeof each !== "string") return undefined;
    all[key] = each;
  }

  return all;
}
