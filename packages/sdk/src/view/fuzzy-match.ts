function startsWord(target: string, at: number): boolean {
  const before = target.charCodeAt(at - 1);
  const current = target.charCodeAt(at);

  if (before < 128 && current < 128) {
    if (before >= 97 && before <= 122) return current >= 65 && current <= 90;

    return !((before >= 65 && before <= 90) || (before >= 48 && before <= 57));
  }
  const left = target.charAt(at - 1);
  const right = target.charAt(at);

  return (
    /[^\p{L}\p{N}]/u.test(left) || (left !== left.toUpperCase() && right !== right.toLowerCase())
  );
}

function score(target: string, text: string, from: number, needle: string): number | undefined {
  const length = text.length - from;

  if (length === needle.length && text.endsWith(needle)) return 1000;
  let best: number | undefined;

  for (
    let start = text.indexOf(needle.charAt(0), from);
    start >= 0;
    start = text.indexOf(needle.charAt(0), start + 1)
  ) {
    let total = start > from ? 0 : text.startsWith(needle, from) ? 280 : 80;
    let next = start;

    for (let index = 0; index < needle.length; index += 1) {
      const wanted = needle.charCodeAt(index);
      let cursor = next;

      while (cursor < text.length && text.charCodeAt(cursor) !== wanted) cursor += 1;

      if (cursor === text.length) return best;

      if (cursor === from || startsWord(target, cursor)) total += 12;
      total += cursor === next ? 8 : next - cursor;
      next = cursor + 1;
    }

    total -= length / 100;

    if (best === undefined || total > best) best = total;
  }

  return best;
}

export function fuzzyScore(target: string, query: string): number | undefined {
  const needle = query.trim().toLowerCase();

  return needle === "" ? 0 : score(target, target.toLowerCase(), 0, needle);
}

function letters(text: string): number {
  let mask = 0;

  for (let index = 0; index < text.length; index += 1) mask |= 1 << (text.charCodeAt(index) & 31);

  return mask;
}

interface PathIndex {
  readonly texts: readonly string[];
  readonly names: Uint32Array;
  readonly masks: Int32Array;
}

const indexes = new WeakMap<readonly string[], PathIndex>();

function pathIndex(paths: readonly string[]): PathIndex {
  let index = indexes.get(paths);

  if (index === undefined) {
    const texts = paths.map((path) => path.toLowerCase());

    index = {
      texts,
      names: Uint32Array.from(paths, (path) => path.lastIndexOf("/") + 1),
      masks: Int32Array.from(texts, letters),
    };
    indexes.set(paths, index);
  }

  return index;
}

interface PathMatch {
  readonly path: string;
  readonly score: number;
}

function keepBest(best: PathMatch[], next: PathMatch, limit: number): void {
  if (best.length === limit && next.score <= (best.at(-1)?.score ?? -Infinity)) return;
  const at = best.findIndex((held) => held.score < next.score);

  best.splice(at < 0 ? best.length : at, 0, next);

  if (best.length > limit) best.pop();
}

/**
 * The best matches for `query` in a folder's paths: by name first, then by whole path, and in the
 * listing's order between equals. An empty query gives the first paths. The listing is indexed
 * once, on its first search.
 */
export function searchPaths(
  paths: readonly string[],
  query: string,
  limit: number,
): readonly string[] {
  const needle = query.trim().toLowerCase();

  if (needle === "") return paths.slice(0, limit);
  const { texts, names, masks } = pathIndex(paths);
  const wanted = letters(needle);
  const named: PathMatch[] = [];
  const within: PathMatch[] = [];

  for (const [index, path] of paths.entries()) {
    if (((masks[index] ?? 0) & wanted) !== wanted) continue;
    const text = texts[index] ?? "";
    const name = score(path, text, names[index] ?? 0, needle);

    if (name !== undefined) keepBest(named, { path, score: name }, limit);
    else if (named.length < limit) {
      const whole = score(path, text, 0, needle);

      if (whole !== undefined) keepBest(within, { path, score: whole }, limit);
    }
  }

  return [...named, ...within].slice(0, limit).map((match) => match.path);
}

export function fuzzyMatch(query: string, text: string): boolean {
  let matched = 0;

  for (let index = 0; index < text.length && matched < query.length; index += 1) {
    if (text[index] === query[matched]) matched += 1;
  }

  return matched === query.length;
}
