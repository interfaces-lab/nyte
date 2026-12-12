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
import type { ComposerAttachment, ComposerSubmitPayload } from "../composer/composer.tsx";
import { WorkspaceContextBar } from "../composer/context-bar.tsx";
import { useCatalogFeed, useGitFeed } from "../feeds/use-feed.ts";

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
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
  readonly modelsView: ModelsView | undefined;
  readonly model: StoreModel | undefined;
  readonly thinking: StoreThinking | undefined;
  readonly disabled?: boolean;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly onSelectFolder: (folder: string | undefined) => void;
  readonly onPickFolder: () => void;
  readonly onSelectModel: (model: StoreModel, thinking: StoreThinking) => void;
  readonly onSelectThinking: (thinking: StoreThinking) => void;
  readonly onCreatedChat: (chatId: IdChat) => void;
}

function attachmentsFromFiles(files: readonly File[]): readonly ComposerAttachment[] {
  return files.map((file) => {
    const id = `att_${crypto.randomUUID()}`;
    if (file.type.startsWith("image/")) {
      return {
        kind: "image",
        id,
        name: file.name,
        previewUrl: URL.createObjectURL(file),
        file,
      };
    }
    return { kind: "file", id, name: file.name, file };
  });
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
  onSelectThinking,
  onCreatedChat,
}: NewChatScreenProps): ReactElement {
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<readonly ComposerAttachment[]>([]);
  const [error, setError] = useState<string | undefined>();

  const catalogFeed = useCatalogFeed(connection, folder);
  const gitFeed = useGitFeed(connection, folder);
  const skills = catalogFeed.status === "ready" ? catalogFeed.data.skills : undefined;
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
      setDraft("");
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
          value={draft}
          onValueChange={setDraft}
          onSubmit={(payload) => void handleSubmit(payload)}
          disabled={disabled}
          modelsView={modelsView}
          model={model}
          thinking={thinking}
          onSelectModel={onSelectModel}
          onSelectThinking={onSelectThinking}
          attachments={attachments}
          onAttachFiles={(files) =>
            setAttachments((current) => [...current, ...attachmentsFromFiles(files)])
          }
          onRemoveAttachment={(id) =>
            setAttachments((current) => current.filter((item) => item.id !== id))
          }
          skills={skills}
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
