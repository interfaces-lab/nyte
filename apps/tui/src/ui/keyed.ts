import { createComputed, createSignal } from "solid-js";
import type { Accessor, Setter } from "solid-js";

export interface Keyed<T> {
  readonly keys: Accessor<readonly string[]>;
  item(key: string): T;
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

export function createKeyed<T>(
  list: Accessor<readonly T[]>,
  readKey: (item: T) => string,
): Keyed<T> {
  const items = new Map<string, readonly [Accessor<T>, Setter<T>]>();
  const [keys, setKeys] = createSignal<readonly string[]>([], { equals: sameKeys });
  let keptForUnmount = new Set<string>();

  createComputed(() => {
    const next = list();
    const seen = new Set<string>();

    for (const item of next) {
      const key = readKey(item);
      const held = items.get(key);

      seen.add(key);

      if (held === undefined) items.set(key, createSignal(item));
      else held[1](() => item);
    }

    const leaving = new Set<string>();

    for (const key of items.keys()) {
      if (seen.has(key)) continue;

      if (keptForUnmount.has(key)) items.delete(key);
      else leaving.add(key);
    }
    keptForUnmount = leaving;
    setKeys(next.map(readKey));
  });

  return {
    keys,
    item(key) {
      const held = items.get(key);

      if (held === undefined) throw new Error(`No item has the key ${key}.`);

      return held[0]();
    },
  };
}
