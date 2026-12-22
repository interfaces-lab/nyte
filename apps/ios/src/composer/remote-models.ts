import type { StoreDefault } from "@nyte-ai/sdk/server";
import {
  modelTriggerLabel,
  sessionModel,
  supportedThinkingLevel,
  toModelCatalog,
} from "@nyte-ai/sdk/view";
import type { ModelCatalog, ModelChoice, SessionModel } from "@nyte-ai/sdk/view";
import { useServerFeeds } from "../inbox/server-feeds.tsx";

export type ModelsRead =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly catalog: ModelCatalog; readonly defaults: StoreDefault };

export function useModels(): ModelsRead {
  const models = useServerFeeds().models;

  switch (models.status) {
    case "idle":
    case "loading":
      return { kind: "loading" };
    case "error":
      return { kind: "failed", message: models.message };
    case "ready":
      return { kind: "ready", catalog: toModelCatalog(models.data), defaults: models.data.default };
    default: {
      const exhaustive: never = models;

      return exhaustive;
    }
  }
}

export function chosenModel(models: ModelsRead, choice: ModelChoice | undefined): SessionModel {
  return sessionModel(models.kind === "ready" ? models.catalog : undefined, choice);
}

export interface ModelChipLabel {
  readonly name: string;
  readonly detail: string | undefined;
}

export function modelChipLabel(
  models: ModelsRead,
  choice: ModelChoice | undefined,
): ModelChipLabel | undefined {
  if (models.kind === "loading") return undefined;
  const chosen = chosenModel(models, choice);
  const unknown = choice?.model;

  if (chosen.option === undefined && unknown !== undefined) {
    return { name: unknown.id, detail: undefined };
  }

  return modelTriggerLabel(
    chosen.option,
    supportedThinkingLevel(chosen.option, chosen.thinking),
    chosen.modes,
  );
}
