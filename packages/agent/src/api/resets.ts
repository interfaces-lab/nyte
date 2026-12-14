import { num, parseJson, record } from "../read.ts";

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
  const error = record(parseJson(body)?.["error"]);
  const at =
    num(error?.["resets_at"]) ?? num(Number(headers.get("anthropic-ratelimit-unified-reset")));

  if (at !== undefined && at > 0) return at * 1000;
  const left = num(error?.["resets_in_seconds"]);

  return left !== undefined && left > 0 ? now + left * 1000 : undefined;
}
