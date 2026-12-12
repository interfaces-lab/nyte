import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsStep,
  IdChat,
  IdEntry,
  ModelsView,
  Params,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactElement, Ref } from "react";
import { ApprovalCard } from "../chat/approval-card.tsx";
import { ChatTranscript } from "../chat/chat-transcript.tsx";
import { QuestionCard } from "../chat/question-card.tsx";
import { SecretCard } from "../chat/secret-card.tsx";
import { Composer } from "../composer/composer.tsx";
import type { ComposerAttachment, ComposerSubmitPayload } from "../composer/composer.tsx";
import { ComposerFooterBar } from "../composer/context-bar.tsx";
import { QueuedTray } from "../composer/queued-tray.tsx";
import { useCatalogFeed, useGitFeed, useTurnsFeed, useWorkFeed } from "../feeds/use-feed.ts";
import { runIsActive } from "../lib/format.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { conversation, tray } from "../theme/schema.stylex.ts";

const styles = create({
  stage: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  dock: {
    display: "flex",
    flexDirection: "column",
    gap: tray.gap,
    flexShrink: 0,
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    boxSizing: "border-box",
  },
  composerGroup: {
    display: "flex",
    flexDirection: "column",
  },
});

const fire = (work: Promise<unknown>): void => {
  void work.catch(() => undefined);
};

export interface ChatScreenProps {
  readonly connection: Connection;
  readonly chatId: IdChat;
  readonly fallbackFolder?: string;
  readonly modelsView: ModelsView | undefined;
  readonly activityRecords: readonly ActivityRecord[];
  readonly disabled?: boolean;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly onMarkRead?: (chatId: IdChat) => void;
}

export function ChatScreen({
  connection,
  chatId,
  fallbackFolder,
  modelsView,
  activityRecords,
  disabled = false,
  inputRef,
  onMarkRead,
}: ChatScreenProps): ReactElement {
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<readonly ComposerAttachment[]>([]);
  const [expandedTurnId, setExpandedTurnId] = useState<IdEntry | undefined>();

  const turnsFeed = useTurnsFeed(connection, chatId);
  const snapshot = turnsFeed.status === "ready" ? turnsFeed.data : undefined;
  const folder = snapshot?.chat.folder ?? fallbackFolder;

  const activeRun = snapshot?.runs.find((run) => runIsActive(run));
  const latestTurn = snapshot?.turns.at(-1);
  const watchedTurnId = expandedTurnId ?? (activeRun !== undefined ? latestTurn?.id : undefined);

  const workFeed = useWorkFeed(connection, chatId, watchedTurnId);
  const catalogFeed = useCatalogFeed(connection, folder);
  const gitFeed = useGitFeed(connection, folder);

  const hasSnapshot = snapshot !== undefined;
  const markRead = useEffectEvent((id: IdChat) => {
    onMarkRead?.(id);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Acknowledge chat read once its initial snapshot arrives.
  useEffect(() => {
    if (hasSnapshot) markRead(chatId);
  }, [chatId, hasSnapshot]);

  const workByTurn = new Map<IdEntry, readonly ChatsStep[]>();
  if (watchedTurnId !== undefined && workFeed.status === "ready") {
    workByTurn.set(watchedTurnId, workFeed.data.steps);
  }

  const inbox = snapshot?.inbox ?? [];
  const steeredItems = inbox.filter((item) => item.delivery === "steer");
  const queuedItems = inbox.filter((item) => item.delivery === "queue");

  const chatActivities = activityRecords.filter(
    (record) => record.state === "blocked" && (record.chat === undefined || record.chat === chatId),
  );
  const currentApproval = chatActivities.find(
    (record) => record.kind === "permission" || record.kind === "auth" || record.kind === undefined,
  );
  const currentSecret = chatActivities.find((record) => record.kind === "secret");
  const currentQuestion = chatActivities.find((record) => record.kind === "question");

  const repository = gitFeed.status === "ready" ? gitFeed.data.repository : undefined;
  const skills = catalogFeed.status === "ready" ? catalogFeed.data.skills : undefined;

  const handleAct = async (params: Params<"activity.act">): Promise<void> => {
    await connection.call("activity.act", params);
  };

  const handleSubmit = (payload: ComposerSubmitPayload): void => {
    setDraft("");
    setAttachments([]);
    fire(
      connection.call("chats.send", {
        chat: chatId,
        id: `entry_${crypto.randomUUID()}`,
        text: payload.text,
        delivery: payload.delivery,
      }),
    );
  };

  const handleSelectModel = (model: StoreModel, thinking: StoreThinking): void => {
    fire(connection.call("chats.update", { chat: chatId, model, thinking }));
  };

  const handleSelectThinking = (thinking: StoreThinking): void => {
    fire(connection.call("chats.update", { chat: chatId, thinking }));
  };

  const handleStop = (): void => {
    if (activeRun === undefined) return;
    fire(
      connection.call("runs.stop", {
        chat: chatId,
        run: activeRun.id,
        force: activeRun.status === "unresponsive",
      }),
    );
  };

  const handleEditTurn = async (turnId: IdEntry, nextText: string): Promise<void> => {
    await connection.call("chats.edit", {
      chat: chatId,
      id: `entry_${crypto.randomUUID()}`,
      entry: turnId,
      text: nextText,
    });
  };

  const handleSwitchBranch = (turnId: IdEntry, direction: -1 | 1): void => {
    const branch = snapshot?.turns.find((turn) => turn.id === turnId)?.branch;
    const tip = direction < 0 ? branch?.prev : branch?.next;
    if (tip !== undefined) fire(connection.call("chats.move", { chat: chatId, entry: tip }));
  };

  return (
    <div {...props(styles.stage)}>
      <ChatTranscript
        turns={snapshot?.turns ?? []}
        runs={snapshot?.runs ?? []}
        live={snapshot?.live}
        steered={steeredItems}
        workByTurn={workByTurn}
        cwd={folder}
        loading={turnsFeed.status === "loading"}
        error={turnsFeed.status === "error" ? turnsFeed.message : undefined}
        onExpandWork={(turnId) => setExpandedTurnId(turnId)}
        onEditTurn={handleEditTurn}
        onSwitchBranch={handleSwitchBranch}
        onFork={(entryId) =>
          fire(
            connection.call("chats.fork", {
              chat: chatId,
              entry: entryId,
              id: `chat_${crypto.randomUUID()}`,
            }),
          )
        }
        onOpenUrl={(url) => fire(getShellBridge().openExternal(url))}
      />
      <div {...props(styles.dock)}>
        {currentApproval !== undefined && (
          <ApprovalCard
            key={currentApproval.id}
            record={currentApproval}
            disabled={disabled}
            onAct={handleAct}
          />
        )}
        {currentSecret !== undefined && (
          <SecretCard
            key={currentSecret.id}
            record={currentSecret}
            disabled={disabled}
            onAct={handleAct}
          />
        )}
        {currentQuestion !== undefined && (
          <QuestionCard
            key={currentQuestion.id}
            record={currentQuestion}
            disabled={disabled}
            onAct={handleAct}
          />
        )}
        <QueuedTray
          items={queuedItems}
          enterSteers={activeRun !== undefined}
          onSteer={() => fire(connection.call("inbox.deliver", { chat: chatId }))}
          onRemove={(item) => fire(connection.call("inbox.remove", { chat: chatId, item }))}
        />
        <div {...props(styles.composerGroup)}>
          <Composer
            variant="follow-up"
            value={draft}
            onValueChange={setDraft}
            onSubmit={handleSubmit}
            running={activeRun !== undefined}
            stopping={activeRun?.status === "stopping"}
            onStop={handleStop}
            disabled={disabled}
            modelsView={modelsView}
            model={snapshot?.chat.model}
            thinking={snapshot?.chat.thinking}
            onSelectModel={handleSelectModel}
            onSelectThinking={handleSelectThinking}
            attachments={attachments}
            onAttachFiles={(files) =>
              setAttachments((current) => [
                ...current,
                ...files.map((file): ComposerAttachment => {
                  const id = `att_${crypto.randomUUID()}`;
                  return file.type.startsWith("image/")
                    ? {
                        kind: "image",
                        id,
                        name: file.name,
                        previewUrl: URL.createObjectURL(file),
                        file,
                      }
                    : { kind: "file", id, name: file.name, file };
                }),
              ])
            }
            onRemoveAttachment={(id) =>
              setAttachments((current) => current.filter((item) => item.id !== id))
            }
            skills={skills}
            inputRef={inputRef}
          />
          <ComposerFooterBar repository={repository} />
        </div>
      </div>
    </div>
  );
}
