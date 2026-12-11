import type { ModelsView, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import type { ReactElement } from "react";
import { ModelPicker } from "../models/model-picker.tsx";
import type { ModelPickerChange } from "../models/model-picker.tsx";
import { catalogFromModelsView, sessionModel } from "../models/model-picker-state.ts";
import type { ModelMode, PickerCatalog } from "../models/model-picker-state.ts";

export interface SessionModelChipProps {
  readonly catalog?: PickerCatalog;
  readonly modelsView?: ModelsView;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly loading?: boolean;
  readonly error?: boolean;
  readonly retrying?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onSelectModel?: (
    model: StoreModel,
    thinking: StoreThinking,
    modes: readonly ModelMode[],
  ) => void;
  readonly onSelectThinking?: (thinking: StoreThinking) => void;
  readonly onToggleStarModel?: (model: StoreModel, starred: boolean) => void;
  readonly onChange?: (change: ModelPickerChange) => void;
  readonly onRetryModels?: () => void;
  readonly onManageProviders?: () => void;
}

export function SessionModelChip({
  catalog: catalogProp,
  modelsView,
  model,
  thinking,
  loading = false,
  error = false,
  retrying = false,
  open,
  onOpenChange,
  onSelectModel,
  onSelectThinking,
  onToggleStarModel,
  onChange,
  onRetryModels,
  onManageProviders,
}: SessionModelChipProps): ReactElement {
  const catalog = catalogProp ?? catalogFromModelsView(modelsView);
  const resolved = sessionModel(catalog, { model, thinking });

  return (
    <>
      <ModelPicker
        catalog={catalog}
        current={resolved.option}
        thinkingLevel={resolved.thinking}
        modes={resolved.modes}
        loading={loading}
        disabled={error}
        open={open}
        onOpenChange={onOpenChange}
        onChange={onChange}
        onSelectModel={onSelectModel}
        onSelectThinking={onSelectThinking}
        onToggleStarModel={onToggleStarModel}
        onManageProviders={onManageProviders}
      />
      {error && onRetryModels !== undefined && (
        <Button size="sm" onClick={onRetryModels} loading={retrying}>
          Retry Models
        </Button>
      )}
    </>
  );
}
