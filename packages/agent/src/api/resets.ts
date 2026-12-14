import { number, record } from "./read.ts";

function parsed(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * When a refusal says the account's quota resets, in milliseconds since the epoch: ChatGPT names
 * it in the body, as `resets_at` in seconds or `resets_in_seconds`, and a Claude subscription in
 * the `anthropic-ratelimit-unified-reset` header, in seconds.
 */
export function quotaResetsAt(
  headers: Headers,
  body: string,
  now = Date.now(),
): number | undefined {
  const error = record(record(parsed(body))?.["error"]);
  const at =
    number(error?.["resets_at"]) ??
    number(Number(headers.get("anthropic-ratelimit-unified-reset")));

  if (at !== undefined && at > 0) return at * 1000;
  const left = number(error?.["resets_in_seconds"]);

  return left !== undefined && left > 0 ? now + left * 1000 : undefined;
}
