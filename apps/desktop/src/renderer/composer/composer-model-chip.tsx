import type { ReactElement } from "react";
import type { SessionId } from "@nyte-ai/sdk";
import { Button } from "@nyte-ai/ui/button";
import { useCatalog } from "../../data/catalog.ts";
import { useConfigureSession, useSessionChoice } from "../../data/sessions.ts";
import { ModelPicker } from "../../models/model-picker.tsx";
import { modelRefFor, sessionModel } from "../../models/model-picker-state.ts";

export function SessionModelChip({ sessionId }: { sessionId: SessionId }): ReactElement {
  const catalog = useCatalog();
  const choice = useSessionChoice(sessionId);
  const configure = useConfigureSession(sessionId);
  const model = sessionModel(catalog.data, choice);

  return (
    <>
      <ModelPicker
        catalog={catalog.data}
        current={model.option}
        thinkingLevel={model.thinking}
        modes={model.modes}
        loading={catalog.isPending}
        disabled={catalog.isError}
        onChange={(change) =>
          configure.mutate({
            model: modelRefFor(change.option, change.modes),
            thinking: change.thinkingLevel,
          })
        }
      />
      {catalog.isError && (
        <Button size="sm" onClick={() => void catalog.refetch()} loading={catalog.isFetching}>
          Retry Models
        </Button>
      )}
    </>
  );
}
