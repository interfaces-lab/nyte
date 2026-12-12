import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Params } from "@nyte-ai/sdk/server";

/**
 * How a pairing request ended. `paired`: connect again, now as the owner's device. `rejected`:
 * the owner turned it away. `closed`: the link's window closed, or another device paired first.
 * `denied`: the link expired or was used, or this device was turned away before, in the server's
 * words. `unreachable`: the server didn't answer.
 */
export type PairOutcome =
  | { readonly kind: "paired" }
  | { readonly kind: "rejected" }
  | { readonly kind: "closed" }
  | { readonly kind: "denied"; readonly message: string }
  | { readonly kind: "unreachable"; readonly message: string }
  | { readonly kind: "cancelled" };

/**
 * How pairing from a link ended on this iPhone: the server's answer, or this iPhone's own node on
 * the tailnet still waiting on a sign-in or an admin, or the Keychain refusing to save the host.
 */
export type PairResult =
  | PairOutcome
  | { readonly kind: "signIn" }
  | { readonly kind: "approval" }
  | { readonly kind: "tailnetStopped"; readonly message: string }
  | { readonly kind: "notSaved" };

/** How long the server has to answer with the code before the request gives up as unreachable. */
export const ANSWER_WITHIN_MS = 15_000;

/**
 * Watches `server.pairing.request` on a raw connection to the server, such as
 * `(params, signal) => server.watch("server.pairing.request", params, { signal })`.
 */
export type AskToPair = (
  params: Params<"server.pairing.request">,
  signal: AbortSignal,
) => AsyncIterable<Events<"server.pairing.request">>;

/**
 * Asks the server to pair this device with the link's `token`, telling `onCode` the code to show
 * while the owner decides. The person cancels with `signal`.
 */
export async function requestPairing(
  ask: AskToPair,
  request: {
    readonly token: string;
    readonly name: string;
    readonly signal: AbortSignal;
    readonly onCode: (code: string) => void;
    readonly answerWithinMs?: number;
  },
): Promise<PairOutcome> {
  const { token, name, signal, onCode } = request;
  const asking = new AbortController();
  const cancel = (): void => asking.abort();
  let answered = false;
  const silent = setTimeout(cancel, request.answerWithinMs ?? ANSWER_WITHIN_MS);

  signal.addEventListener("abort", cancel, { once: true });

  const ended = (): PairOutcome =>
    signal.aborted
      ? { kind: "cancelled" }
      : {
          kind: "unreachable",
          message: answered ? "The server stopped answering." : "The server didn’t answer.",
        };

  try {
    for await (const event of ask({ token, name }, asking.signal)) {
      answered = true;
      clearTimeout(silent);

      switch (event.state) {
        case "waiting":
          if (event.code !== undefined) onCode(event.code);
          break;
        case "paired":
        case "rejected":
        case "closed":
          return { kind: event.state };
        default: {
          const exhaustive: never = event.state;

          return exhaustive;
        }
      }
    }

    return ended();
  } catch (cause) {
    if (asking.signal.aborted) return ended();

    if (cause instanceof ServerError && cause.code === "denied") {
      return { kind: "denied", message: cause.message };
    }

    return { kind: "unreachable", message: cause instanceof Error ? cause.message : String(cause) };
  } finally {
    clearTimeout(silent);
    signal.removeEventListener("abort", cancel);
  }
}
