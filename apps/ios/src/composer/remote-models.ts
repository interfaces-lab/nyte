import type { StoreDefault } from "@nyte-ai/sdk/server";
import {
  modelTriggerLabel,
  sessionModel,
  supportedThinkingLevel,
  toModelCatalog,
} from "@nyte-ai/sdk/view";
import type { ModelCatalog, ModelChoice, SessionModel } from "@nyte-ai/sdk/view";
import { useServerFeeds } from "../inbox/server-feeds.tsx";

/** The server's models from `models.watch`, as pickers read them. */
export type ModelsRead =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly catalog: ModelCatalog; readonly defaults: StoreDefault };

/** The server's models and the default new chats start on, from the one shared `models.watch`. */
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

/** The catalog's option for `choice`, with the switches its variant turns on. */
export function chosenModel(models: ModelsRead, choice: ModelChoice | undefined): SessionModel {
  return sessionModel(models.kind === "ready" ? models.catalog : undefined, choice);
}

/** What a model chip says: the model's name and, as the desktop's picker words it, its effort and switches. */
export interface ModelChipLabel {
  readonly name: string;
  readonly detail: string | undefined;
}

/** The chip's words for `choice`, or undefined while the models load. A model the catalog lacks shows its id. */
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
