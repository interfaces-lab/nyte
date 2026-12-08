import { SdkError } from "@nyte-ai/sdk";
import { asId } from "@nyte-ai/schema";
import { errorMessage } from "../../contract/errors.ts";
import type { PaneActions } from "../../panes/pane-context.tsx";
import type { DraftStatus, SessionViewStateStore } from "../../panes/session-view-state.ts";
import { readStartCatalog } from "../../data/catalog.ts";
import { findProject } from "../../data/projects.ts";
import { selectedWorkspaceId } from "../../data/workspaces.ts";
import { connected } from "../../data/connection.ts";
import { chatStore, warmSession } from "../../data/chat-store.ts";
import { draftModel, selectedModelOption } from "../../models/model-picker-state.ts";
import { startComposerChat } from "./composer-send.ts";
import type { MessagePlan } from "./composer-plan.ts";

export async function startDraft(
  store: SessionViewStateStore,
  actions: Pick<PaneActions, "openDraftChat">,
  draftId: string,
  waiting: DraftStatus,
  plan: MessagePlan,
): Promise<void> {
  const withdrawn = Promise.withResolvers<undefined>();

  const stop = store.subscribe(() => {
    if (store.readDraft(draftId)?.status !== waiting) withdrawn.resolve(undefined);
  });
  const connection = await Promise.race([connected(), withdrawn.promise]).finally(stop);
  const draft = connection === undefined ? undefined : store.commitSend(draftId, waiting);

  if (connection === undefined || draft === undefined) return;
  const id = asId<"session">(draftId);

  try {
    const catalog = await readStartCatalog();
    const workspace = selectedWorkspaceId();
    const named = draft.project === undefined ? undefined : findProject(draft.project);
    const project = named?.workspace === workspace ? named : undefined;

    const model = draftModel(draft.choice, project, catalog.defaults);

    const listed = selectedModelOption(
      catalog.models.filter((option) => option.listed),
      model,
    );

    if (catalog.models.length === 0 || model === undefined || listed === undefined) {
      store.failSend(draftId, {
        kind: "refused",
        ...(catalog.models.length === 0
          ? { message: "Connect a provider in Settings to choose a model.", fix: undefined }
          : {
              message:
                model === undefined
                  ? "Choose a model to start this chat."
                  : `${model.id} isn’t available. Choose another model.`,
              fix: "choose-model" as const,
            }),
      });

      return;
    }

    await startComposerChat(
      connection,
      {
        id,
        ...(workspace !== undefined && { workspace }),
        ...(project !== undefined && { project: project.id, name: project.name }),
        configuration: { model, thinking: draft.choice?.thinking, settings: draft.modes },
      },
      plan,
    );
    warmSession(id);
    await chatStore(id)
      .until(() => true)
      .catch(() => undefined);
    actions.openDraftChat(draftId, id);
  } catch (cause: unknown) {
    const invalid = cause instanceof SdkError && cause.code === "invalid";

    const started = await connection
      .session(id)
      .info()
      .then(
        () => true,
        () => false,
      );

    if (started) {
      actions.openDraftChat(draftId, id, invalid ? draft.composer : undefined);

      return;
    }

    store.failSend(
      draftId,
      invalid
        ? { kind: "refused", message: cause.message, fix: undefined }
        : { kind: "failed", cause: errorMessage(cause) },
    );
  }
}
