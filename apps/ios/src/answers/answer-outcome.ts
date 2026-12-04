import type { ActOutcome } from "@nyte-ai/sdk";

/** Where a question card's answers stand, from typing them to the host taking them. */
export type AnswerState =
  | { readonly kind: "editing" | "sending" | "sent" | "closed" }
  | { readonly kind: "failed"; readonly message: string };

/** The card's state once the host answered; undefined means the answers never reached it. */
export function answeredState(outcome: ActOutcome<unknown> | undefined): AnswerState {
  if (outcome === undefined) return failed("Couldn't send your answers. Try again.");

  switch (outcome.kind) {
    case "ok":
      return { kind: "sent" };
    case "closed":
      return { kind: "closed" };
    case "rejected":
      return failed(outcome.reason);
    case "failed":
      return failed(outcome.message);
    case "no-owner":
      return failed("Your Mac can't accept these answers right now. Try again.");
    case "unknown-action":
      return failed(
        "Your Mac doesn't support answering this question. Update Nyte, then try again.",
      );
    default: {
      const exhaustive: never = outcome;

      return exhaustive;
    }
  }
}

function failed(message: string): AnswerState {
  return { kind: "failed", message };
}
