import type { ReactElement } from "react";
import type { ModelsView, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { toDesktopCatalog } from "./model-catalog.ts";
import { ModelPicker } from "./model-picker.tsx";
import { modelRefFor, sessionModel } from "./model-picker-state.ts";

export function SessionModelChip({
  modelsView,
  model,
  thinking,
  disabled = false,
  onSelect,
  onStar,
}: {
  readonly modelsView: ModelsView | undefined;
  /** The chat's own model; without one the chat runs the server's default. */
  readonly model: StoreModel | undefined;
  readonly thinking: StoreThinking | undefined;
  readonly disabled?: boolean;
  readonly onSelect?: (model: StoreModel, thinking: StoreThinking) => void;
  readonly onStar?: (model: StoreModel, starred: boolean) => void;
}): ReactElement {
  const catalog = modelsView === undefined ? undefined : toDesktopCatalog(modelsView);
  const choice =
    model === undefined
      ? { model: modelsView?.default.model, thinking: thinking ?? modelsView?.default.thinking }
      : { model, thinking };
  const selected = sessionModel(catalog, choice);

  return (
    <ModelPicker
      catalog={catalog}
      current={selected.option}
      thinkingLevel={selected.thinking}
      modes={selected.modes}
      loading={modelsView === undefined}
      disabled={disabled || onSelect === undefined}
      onChange={(change) =>
        onSelect?.(modelRefFor(change.option, change.modes), change.thinkingLevel)
      }
      onStar={
        onStar === undefined
          ? undefined
          : (option, starred) => onStar({ provider: option.provider, id: option.id }, starred)
      }
    />
  );
}
