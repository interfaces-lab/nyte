import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { runsOwnModel } from "./harness.ts";
import type { ModelChoice } from "./harness.ts";

const ChoiceType = Type.Object({
  model: Type.Object({ provider: Type.String(), id: Type.String() }),
  thinking: Type.Optional(Type.Enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])),
});

const LastUsedType = Type.Object({
  answers: Type.Enum(["chat", "code"]),
  nyte: Type.Optional(ChoiceType),
  agents: Type.Record(Type.String(), ChoiceType),
});

const NOTHING_USED: Static<typeof LastUsedType> = { answers: "code", agents: {} };

/**
 * What a New Chat goes back to when the person switches who answers: Chat or Code, whichever
 * started a chat last, the model Nyte last answered with, and the one each harness and ACP agent
 * last did, by provider ID. The model used last of all is the server's default, which every client
 * shares.
 */
export const lastUsed = persisted("nyte:last-used:v1", LastUsedType, NOTHING_USED);

/**
 * Makes `choice` what the next New Chat starts on, here and on every other client. Call it when a
 * chat starts and when a chat's model is switched. `answers` says whether Chat or Code started it.
 */
export function recordUse(
  connection: Connection,
  view: ModelsView | undefined,
  choice: ModelChoice,
  answers: "chat" | "code" = lastUsed.get().answers,
): void {
  const last = lastUsed.get();
  lastUsed.set(
    runsOwnModel(view, choice.model)
      ? { ...last, agents: { ...last.agents, [choice.model.provider]: choice } }
      : { ...last, answers, nyte: choice },
  );
  void connection.call("models.set_default", choice).catch(() => undefined);
}
