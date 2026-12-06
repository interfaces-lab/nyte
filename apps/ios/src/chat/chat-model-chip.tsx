import type { HeadView } from "@nyte-ai/sdk/client";
import { ModelChip } from "../composer/model-chip.tsx";
import { useModelCatalog } from "../composer/remote-models.ts";
import { thinkingLevelsFor } from "../composer/thinking.ts";
import { useActiveChat } from "./active-chat.tsx";

/**
 * The chat's model and thinking on its composer's line, as the head runs with them: the one the
 * person chose, else the host's. A tap opens the model sheet for this head.
 */
export function ChatModelChip({ view }: { view: HeadView }) {
  const actions = useActiveChat().actions;
  const catalog = useModelCatalog().catalog;
  const configuration = view.configuration.selected ?? view.configuration.effective;
  const ref = configuration?.model;

  const model =
    catalog.kind === "ready"
      ? catalog.models.find(
          (candidate) => candidate.ref.provider === ref?.provider && candidate.ref.id === ref.id,
        )
      : undefined;

  const thinks = thinkingLevelsFor(model).length > 1;

  return (
    <ModelChip
      model={model?.name ?? ref?.id}
      thinking={thinks ? configuration?.thinking : undefined}
      onPress={actions.chooseModel}
    />
  );
}
