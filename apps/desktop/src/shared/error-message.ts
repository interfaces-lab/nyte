import { ServerError } from "@nyte-ai/sdk/server";
import type { ServerErrorCode } from "@nyte-ai/sdk/server";

const WRAPPED = /^Error invoking remote method '[^']*': (?:\w*Error: )?/u;

const INTERNAL_NAME =
  /\b(?:chat|run|entry|workspace|canvas|login)_[\w-]{6,}|\b(?:chats|runs|inbox|entries)\.[a-z_]+\b/u;

const RUN_GOING = /\brun_[\w-]{6,}|\ba run going\b|\ba live run\b/u;

/** What to say for a refusal the server worded for callers of its API. */
function refusalText(code: ServerErrorCode, message: string): string {
  switch (code) {
    case "conflict":
      return RUN_GOING.test(message)
        ? "The agent is still working. Stop it, or try again once it is done."
        : "It has changed since. Try again.";
    case "not_found":
      return "It no longer exists.";
    default:
      return "The server refused this.";
  }
}

/**
 * The message without what Electron puts in front of an error that crosses from the main process,
 * and without the server's IDs and method names.
 */
export function errorMessage(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const message = cause.message.replace(WRAPPED, "");

  return cause instanceof ServerError && INTERNAL_NAME.test(message)
    ? refusalText(cause.code, message)
    : message;
}
