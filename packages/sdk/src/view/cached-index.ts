const EMPTY: ReadonlyMap<string, never> = new Map<string, never>();

/**
 * Makes a function that maps a list's items by `key`, caching each map by its list, so the same
 * array gives the same map. A missing or empty list gives one shared empty map.
 */
export function cachedIndex<T>(
  key: (item: T) => string,
): (list: readonly T[] | undefined) => ReadonlyMap<string, T> {
  const maps = new WeakMap<readonly T[], ReadonlyMap<string, T>>();

  return (list) => {
    if (list === undefined || list.length === 0) return EMPTY;
    let map = maps.get(list);

    if (map === undefined) {
      map = new Map(list.map((item) => [key(item), item]));
      maps.set(list, map);
    }

    return map;
  };
}
