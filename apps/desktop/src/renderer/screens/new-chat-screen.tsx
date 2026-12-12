import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  IdChat,
  ModelsView,
  StoreModel,
  StoreThinking,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, Ref } from "react";
import { Composer } from "../composer/composer.tsx";
import { NO_INTAKE, nextIntake, takeFiles } from "../composer/composer-files.ts";
import { attachmentUploader } from "@nyte-ai/sdk/connect";
import type { ComposerFocus, ComposerSubmitPayload } from "../composer/composer.tsx";
import { composerDrafts, useComposerDraft } from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";
import { nextDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraftEvent } from "@nyte-ai/sdk/view";
import { composerSource } from "../composer/use-suggestions.tsx";
import { WorkspaceContextBar } from "../composer/context-bar.tsx";
import { useMentionFiles } from "../feeds/use-folder-files.ts";
import { useSuggestionCatalog } from "../composer/use-suggestion-catalog.ts";
import { useCatalogFeed, useGitFeed } from "@nyte-ai/sdk/react";
import { TrustDialogHost, TrustOffer, trustWithheld } from "./folder-trust.tsx";

const styles = create({
  screen: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    flex: 1,
    minHeight: 0,
  },
  column: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    width: "min(608px, calc(100% - 40px))",
  },
  error: {
    paddingInlineStart: space.s1,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
});

export interface NewChatScreenProps {
  /** The New Chat tab: its draft is kept under this id across switching away and relaunching. */
  readonly draftId: string;
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
  readonly modelsView: ModelsView | undefined;
  readonly model: StoreModel | undefined;
  readonly thinking: StoreThinking | undefined;
  readonly disabled?: boolean;
  readonly inputRef?: Ref<ComposerFocus>;
  readonly onSelectFolder: (folder: string | undefined) => void;
  readonly onPickFolder: () => void;
  readonly onSelectModel: (model: StoreModel, thinking: StoreThinking) => void;
  readonly onCreatedChat: (chatId: IdChat) => void;
}

export function NewChatScreen({
  draftId,
  connection,
  folder,
  workspaces,
  modelsView,
  model,
  thinking,
  disabled = false,
  inputRef,
  onSelectFolder,
  onPickFolder,
  onSelectModel,
  onCreatedChat,
}: NewChatScreenProps): ReactElement {
  const owner: DraftOwner = `tab:${draftId}`;
  const draft = useComposerDraft(owner).composer;
  const patchDraft = (event: ComposerDraftEvent): void =>
    void composerDrafts.update(owner, (current) => nextDraft(current, event));
  const [intake, setIntake] = useState(NO_INTAKE);
  const [error, setError] = useState<string | undefined>();
  const claimChat = (): IdChat => composerDrafts.claimChat(owner);

  const catalog = useCatalogFeed(connection, folder);
  const suggestionCatalog = useSuggestionCatalog(connection, catalog);
  const mentions = useMentionFiles(connection, folder);
  const gitFeed = useGitFeed(connection, folder);
  const repository = gitFeed.status === "ready" ? gitFeed.data.repository : undefined;

  const handleSubmit = async (payload: ComposerSubmitPayload): Promise<void> => {
    setError(undefined);
    const chatId = claimChat();
    try {
      await connection.call("chats.create", {
        id: chatId,
        ...(folder !== undefined ? { folder } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(thinking !== undefined ? { thinking } : {}),
      });
      await connection.call("chats.send", {
        chat: chatId,
        id: `entry_${crypto.randomUUID()}`,
        text: payload.text,
        files: payload.attachments.map((attachment) => ({ path: attachment.upload.path })),
      });
      composerDrafts.forget(owner);
      setIntake(NO_INTAKE);
      onCreatedChat(chatId);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div data-blank-conversation="" {...props(styles.screen)}>
      <div {...props(styles.column)}>
        <WorkspaceContextBar
          folder={folder}
          workspaces={workspaces}
          repository={repository}
          onSelectFolder={onSelectFolder}
          onPickFolder={onPickFolder}
        />
        <Composer
          variant="new-chat"
          document={draft.document}
          onDocumentChange={(document) => patchDraft({ kind: "typed", document })}
          onSubmit={(payload) => void handleSubmit(payload)}
          disabled={disabled}
          modelsView={modelsView}
          model={model}
          thinking={thinking}
          onSelectModel={onSelectModel}
          onStarModel={(model, starred) =>
            void connection.call("models.set_listing", { model, starred }).catch(() => undefined)
          }
          attachments={draft.attachments}
          attachmentBusy={intake.reads !== 0}
          attachmentError={intake.error}
          onFilesSelected={(files, signal) =>
            takeFiles({
              files,
              upload: attachmentUploader(claimChat()),
              signal,
              step: (event) => setIntake((current) => nextIntake(current, event)),
              attach: (taken) => patchDraft({ kind: "attached", attachments: taken }),
            })
          }
          onRemoveAttachment={(id) => {
            patchDraft({ kind: "detached", id });
            setIntake((current) => nextIntake(current, { kind: "cleared" }));
          }}
          suggestionCatalog={
            suggestionCatalog.status === "ready"
              ? { status: "ready", data: { ...suggestionCatalog.data, commands: [] } }
              : suggestionCatalog
          }
          mentionFiles={composerSource(mentions.data, mentions.isError)}
          folder={folder}
          inputRef={inputRef}
        />
        {error !== undefined && (
          <div role="alert" {...props(intent.danger, styles.error)}>
            {error}
          </div>
        )}
      </div>
      {folder !== undefined &&
        catalog.status === "ready" &&
        trustWithheld(folder, catalog.data, mentions.data) && (
          <TrustOffer key={folder} connection={connection} folder={folder} />
        )}
      <TrustDialogHost />
    </div>
  );
}
