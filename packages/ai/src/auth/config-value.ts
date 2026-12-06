import type { AuthContext } from "./types.ts";

const TOKEN = /\$\$|\$!|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/gu;

/**
 * Resolves an `apiKey` or header value from a `models.json` the way Pi does:
 * a leading `!` runs the rest as a shell command and takes its output,
 * `$NAME` and `${NAME}` read environment variables, `$$` and `$!` are a
 * literal `$` and `!`, and anything else is literal. Commands run each time
 * the value is needed. Resolves undefined when the result is empty.
 */
export async function resolveConfigValue(
  value: string,
  ctx: AuthContext,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (value.startsWith("!")) {
    if (ctx.run === undefined) throw new Error("This host can't run commands from models.json");
    const output = (await ctx.run(value.slice(1), signal)).trim();

    return output === "" ? undefined : output;
  }

  let resolved = "";
  let last = 0;

  for (const match of value.matchAll(TOKEN)) {
    const [token, braced, bare] = match;
    resolved += value.slice(last, match.index);

    if (token === "$$") resolved += "$";
    else if (token === "$!") resolved += "!";
    else resolved += (await ctx.env(braced ?? bare ?? "")) ?? "";

    last = match.index + token.length;
  }

  resolved += value.slice(last);

  return resolved === "" ? undefined : resolved;
}

/** Escapes `value` so `resolveConfigValue` returns it unchanged: no command, no variable. */
export function literalConfigValue(value: string): string {
  return value.replaceAll("$", () => "$$").replace(/^!/u, () => "$!");
}

/** Resolves each header value with `resolveConfigValue`, dropping headers that resolve empty. */
export async function resolveHeaders(
  headers: Readonly<Record<string, string>> | undefined,
  ctx: AuthContext,
  signal: AbortSignal,
): Promise<Record<string, string> | undefined> {
  if (headers === undefined) return undefined;
  const resolved: Record<string, string> = {};

  for (const [name, value] of Object.entries(headers)) {
    const header = await resolveConfigValue(value, ctx, signal);

    if (header !== undefined) resolved[name] = header;
  }

  return resolved;
}
