function normalize(text: string): string {
  return text.trim().toLocaleLowerCase();
}

export function labelRank(label: string, query: string): 0 | 1 | 2 {
  const text = label.toLocaleLowerCase();
  const needle = normalize(query);

  if (text.startsWith(needle)) return 0;

  return text.includes(needle) ? 1 : 2;
}

export function matchesWords(fields: readonly string[], query: string): boolean {
  const haystack = fields.join(" ").toLocaleLowerCase();

  return normalize(query)
    .split(/\s+/u)
    .every((word) => haystack.includes(word));
}
