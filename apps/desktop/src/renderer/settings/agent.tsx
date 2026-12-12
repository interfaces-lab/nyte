import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { useMutation } from "../lib/use-mutation.ts";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { toDesktopCatalog } from "../models/catalog.ts";
import { SettingsRow, SettingsSection } from "./rows.tsx";

export function AgentSettings({
  connection,
  modelsView,
  catalogError,
}: {
  readonly connection: Connection;
  readonly modelsView: ModelsView | undefined;
  readonly catalogError: string | undefined;
}): ReactElement {
  const setPreference = useMutation({
    mutationFn: (input: { readonly model: StoreModel; readonly thinking: StoreThinking }) =>
      connection.call("models.set_default", input),
    onError: () =>
      toast.add({ type: "error", title: "Couldn't save model preferences. Try again." }),
  });
  const catalog = modelsView === undefined ? undefined : toDesktopCatalog(modelsView);
  const listed = catalog?.models.some((option) => option.listed) ?? false;

  return (
    <SettingsSection description="Applies to chats started after the change">
      <SettingsRow
        title="Model"
        controlWidth="wide"
        description={
          catalogError !== undefined
            ? "Couldn't load the model catalog. Try again"
            : catalog !== undefined && !listed
              ? "Connect a provider in Providers to choose one"
              : "New chats start on this model. Switch per chat from the composer"
        }
      >
        <ChatModelChip
          modelsView={modelsView}
          model={undefined}
          thinking={undefined}
          disabled={setPreference.isPending}
          onSelect={(model, thinking) => setPreference.mutate({ model, thinking })}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
