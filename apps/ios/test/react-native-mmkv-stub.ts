const files = new Map<string, Map<string, string>>();

/** Every instance opened for an id shares its file, as on the phone. */
export function createMMKV({ id }: { id: string }) {
  const values = files.get(id) ?? new Map<string, string>();
  files.set(id, values);

  return {
    getString: (key: string) => values.get(key),
    set: (key: string, value: string) => void values.set(key, value),
    remove: (key: string) => values.delete(key),
    getAllKeys: () => [...values.keys()],
    clearAll: () => values.clear(),
    trim: () => undefined,
  };
}
