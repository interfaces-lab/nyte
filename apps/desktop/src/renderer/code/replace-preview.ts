import type { WorkspaceMatch } from "@nyte-ai/sdk/server";

/** What files.replace reads of a search. */
export interface ReplaceQuery {
  readonly text: string;
  readonly regex: boolean;
  readonly caseSensitive: boolean;
}

/** The query as files.replace reads it, as a JavaScript pattern that finds every match in a line, or undefined where JavaScript can't read it. */
export function replacePattern(query: ReplaceQuery): RegExp | undefined {
  const source = query.regex
    ? query.text.replaceAll("(?P<", "(?<")
    : query.text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

  try {
    return new RegExp(source, query.caseSensitive ? "gu" : "giu");
  } catch {
    return undefined;
  }
}

/** The text files.replace writes in place of a match, or undefined where the query doesn't match at its column with its length, which the server refuses too. */
export function replacementFor(
  match: WorkspaceMatch,
  pattern: RegExp,
  query: ReplaceQuery,
  replacement: string,
): string | undefined {
  const start = match.column - 1;

  for (const found of match.text.matchAll(pattern)) {
    if (found.index < start) continue;
    if (found.index > start || found[0].length !== match.length) return undefined;

    return query.regex ? expand(replacement, found) : replacement;
  }

  return undefined;
}

const NAME = /^[\p{L}\p{Nd}_]+/u;

const NUMBER = /^(?:0|[1-9]\d{0,8})$/u;

function expand(template: string, found: RegExpExecArray): string {
  let out = "";
  let rest = template;

  for (let dollar = rest.indexOf("$"); dollar >= 0; dollar = rest.indexOf("$")) {
    out += rest.slice(0, dollar);
    rest = rest.slice(dollar + 1);
    const braced = rest.startsWith("{");
    const name = NAME.exec(braced ? rest.slice(1) : rest)?.[0];

    if (rest.startsWith("$")) {
      out += "$";
      rest = rest.slice(1);
    } else if (name === undefined || (braced && rest[name.length + 1] !== "}")) {
      out += "$";
    } else {
      rest = rest.slice(name.length + (braced ? 2 : 0));
      out += (NUMBER.test(name) ? found[Number(name)] : found.groups?.[name]) ?? "";
    }
  }

  return out + rest;
}
