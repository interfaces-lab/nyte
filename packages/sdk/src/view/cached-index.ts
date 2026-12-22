const EMPTY: ReadonlyMap<string, never> = new Map<string, never>();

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
