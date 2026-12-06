import { SAVE_SECRET_COMMAND } from "@nyte-ai/plugin/secret/schema";
import type { OpenSecretRequest, SaveRequest, SecretDays } from "@nyte-ai/plugin/secret/schema";
import { useMutation } from "@tanstack/react-query";
import { connection } from "../../data/connection.ts";
import { requireAnswered } from "./asks.ts";
import type { Ask } from "./asks.ts";

export type SecretRequest = Ask<OpenSecretRequest>;

export function useSaveSecret() {
  return useMutation({
    mutationKey: ["secret", "save"],
    retry: false,
    mutationFn: async (input: {
      readonly target: SecretRequest;
      readonly value: string;
      readonly days: SecretDays;
    }) => {
      const sent: SaveRequest = {
        part: input.target.request.part,
        value: input.value,
        days: input.days,
      };

      const outcome = await connection()
        .session(input.target.sessionId)
        .command(SAVE_SECRET_COMMAND, JSON.stringify(sent));

      switch (outcome.kind) {
        case "ran":
        case "sent":
          return;
        case "failed":
          throw new Error(outcome.message);
        case "unknown":
          throw new Error("This host can't save secrets from a chat.");
        default: {
          const exhaustive: never = outcome;

          return exhaustive;
        }
      }
    },
  });
}

export function useDismissSecret() {
  return useMutation({
    mutationKey: ["secret", "skip"],
    retry: false,
    mutationFn: async (target: SecretRequest) =>
      requireAnswered(
        await connection().session(target.sessionId).part(target.request.part).act("skip", {}),
        "secret",
      ),
  });
}
