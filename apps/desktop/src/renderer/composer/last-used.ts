import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView } from "@nyte-ai/sdk/server";
import { MODEL_THINKING_LEVELS } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { runsOwnModel } from "./harness.ts";
import type { ModelChoice } from "./harness.ts";

const ChoiceType = Type.Object({
  model: Type.Object({ provider: Type.String(), id: Type.String() }),
  thinking: Type.Optional(Type.Enum([...MODEL_THINKING_LEVELS])),
});

const LastUsedType = Type.Object({
  answers: Type.Enum(["chat", "code"]),
  nyte: Type.Optional(ChoiceType),
  agents: Type.Record(Type.String(), ChoiceType),
});

const NOTHING_USED: Static<typeof LastUsedType> = { answers: "code", agents: {} };

export const lastUsed = persisted("nyte:last-used:v1", LastUsedType, NOTHING_USED);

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
