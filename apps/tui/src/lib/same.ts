export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;

  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;

  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const fields: readonly (readonly [string, unknown])[] = Object.entries(a);
  const other = new Map<string, unknown>(Object.entries(b));

  return (
    fields.length === other.size &&
    fields.every(([key, value]) => other.has(key) && sameValue(value, other.get(key)))
  );
}

export function keepSame<T>(before: Iterable<T>, next: readonly T[], id: (item: T) => string): T[] {
  const held = new Map<string, T>();

  for (const item of before) held.set(id(item), item);

  return next.map((item) => {
    const old = held.get(id(item));

    return old !== undefined && sameValue(old, item) ? old : item;
  });
}
