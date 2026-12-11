function normalize(text: string): string {
  return text.trim().normalize("NFC").toLocaleLowerCase();
}

export function labelRank(label: string, query: string): 0 | 1 | 2 {
  const text = normalize(label);
  const needle = normalize(query);

  if (text.startsWith(needle)) return 0;

  return text.includes(needle) ? 1 : 2;
}

export function matchesWords(fields: readonly string[], query: string): boolean {
  const haystack = normalize(fields.join(" "));

  return normalize(query)
    .split(/\s+/u)
    .every((word) => haystack.includes(word));
}
