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
import { attachmentsFromFiles, Composer } from "../composer/composer.tsx";
import type {
  ComposerAttachment,
  ComposerFocus,
  ComposerSubmitPayload,
} from "../composer/composer.tsx";
import type { ComposerDocumentState } from "../composer/composer-document.ts";
import { composerSource } from "../composer/composer-suggestions.tsx";
import { WorkspaceContextBar } from "../composer/context-bar.tsx";
import { useMentionFiles } from "../composer/mention-files.ts";
import { useSuggestionCatalog } from "../composer/suggestion-catalog.ts";
import { useGitFeed } from "../feeds/use-feed.ts";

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

const EMPTY_DRAFT: ComposerDocumentState = { text: "", selectionStart: 0, selectionEnd: 0 };

export interface NewChatScreenProps {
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
  readonly onSelectThinking: (thinking: StoreThinking) => void;
  readonly onCreatedChat: (chatId: IdChat) => void;
}

export function NewChatScreen({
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
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [attachments, setAttachments] = useState<readonly ComposerAttachment[]>([]);
  const [error, setError] = useState<string | undefined>();

  const suggestionCatalog = useSuggestionCatalog(connection, folder);
  const mentions = useMentionFiles(connection, folder, true);
  const gitFeed = useGitFeed(connection, folder);
  const repository = gitFeed.status === "ready" ? gitFeed.data.repository : undefined;

  const handleSubmit = async (payload: ComposerSubmitPayload): Promise<void> => {
    setError(undefined);
    const chatId: IdChat = `chat_${crypto.randomUUID()}`;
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
      });
      setDraft(EMPTY_DRAFT);
      setAttachments([]);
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
          document={draft}
          onDocumentChange={setDraft}
          onSubmit={(payload) => void handleSubmit(payload)}
          disabled={disabled}
          modelsView={modelsView}
          model={model}
          thinking={thinking}
          onSelectModel={onSelectModel}
          onStarModel={(model, starred) =>
            void connection.call("models.set_listing", { model, starred }).catch(() => undefined)
          }
          attachments={attachments}
          onAttachFiles={(files) =>
            setAttachments((current) => [...current, ...attachmentsFromFiles(files)])
          }
          onRemoveAttachment={(id) =>
            setAttachments((current) => current.filter((item) => item.id !== id))
          }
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
    </div>
  );
}
