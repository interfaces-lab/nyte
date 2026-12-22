import { useState } from "react";

export function useSameItems<Item>(items: readonly Item[]): readonly Item[] {
  const [kept, keep] = useState(items);

  if (kept.length === items.length && kept.every((item, index) => item === items[index])) {
    return kept;
  }
  keep(items);

  return items;
}
