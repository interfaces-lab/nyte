import type { StoreFailure } from "@nyte-ai/sdk/server";
import type { Failure } from "./types.ts";

const OVERFLOW =
  /prompt is too long|context[_ ]length|context[_ ]window|maximum context|too many tokens|input is too long|request too large|exceeds? the (?:maximum|model's|max)|reduce the length/iu;

const QUOTA = /quota|billing|credit balance|insufficient[_ ]funds|payment required|usage limit/iu;

const OVERLOADED = /overloaded|over capacity|server is busy|temporarily unavailable/iu;

/** What a provider's refusal of a request means, from its status and what it said. */
export function classify(status: number | undefined, said: string): StoreFailure {
  if (OVERFLOW.test(said)) return "context_window";
  if (status === 401 || status === 403) return QUOTA.test(said) ? "quota" : "auth";
  if (status === 402) return "quota";
  if (status === 429) return QUOTA.test(said) ? "quota" : "rate_limit";
  if (status === 529 || status === 503 || OVERLOADED.test(said)) return "overloaded";

  return "provider";
}

/** Whether asking again can get an answer a first try didn't. */
export function retryCanHelp(failure: Failure): boolean {
  if (
    failure.class === "rate_limit" ||
    failure.class === "overloaded" ||
    failure.class === "network"
  ) {
    return true;
  }

  return failure.class === "provider" && (failure.status === undefined || failure.status >= 500);
}

/** How long a refusal asked the client to wait, from its headers. */
export function retryAfterMs(headers: Headers): number | undefined {
  const ms = Number(headers.get("retry-after-ms"));

  if (Number.isFinite(ms) && ms > 0) return ms;
  const after = headers.get("retry-after");

  if (after === null) return undefined;
  const seconds = Number(after);

  if (Number.isFinite(seconds)) return seconds > 0 ? seconds * 1000 : undefined;
  const at = Date.parse(after);

  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

/** A request that never got an answer: the connection failed. */
export function networkFailure(error: unknown): Failure {
  const cause =
    error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";

  return {
    class: "network",
    message: `The provider couldn't be reached (${error instanceof Error ? error.message : String(error)}${cause}).`,
  };
}
