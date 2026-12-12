import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  IdChat,
  IdEntry,
  ModelsView,
  Params,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { ApprovalCard } from "../chat/approval-card.tsx";
import { ChatTranscript } from "../chat/chat-transcript.tsx";
import type { TranscriptHandle } from "../chat/chat-transcript.tsx";
import { QuestionCard } from "../chat/question-card.tsx";
import { SecretCard } from "../chat/secret-card.tsx";
import type { MessageEditing } from "../chat/user-message.tsx";
import { attachmentsFromFiles, Composer } from "../composer/composer.tsx";
import type {
  ComposerAttachment,
  ComposerFocus,
  ComposerSubmitPayload,
} from "../composer/composer.tsx";
import type { ComposerDocumentState } from "../composer/composer-document.ts";
import { composerSource } from "../composer/composer-suggestions.tsx";
import { ComposerFooterBar } from "../composer/context-bar.tsx";
import { useMentionFiles } from "../composer/mention-files.ts";
import { parsePluginCommand } from "../composer/plugin-command.ts";
import { QueuedTray } from "../composer/queued-tray.tsx";
import { useSuggestionCatalog } from "../composer/suggestion-catalog.ts";
import { useGitFeed, useTurnsFeed } from "../feeds/use-feed.ts";
import { useTranscriptTurns, useTurnWork } from "../feeds/use-transcript-feed.ts";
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

const EMPTY_DRAFT: ComposerDocumentState = { text: "", selectionStart: 0, selectionEnd: 0 };

export interface ChatScreenProps {
  readonly connection: Connection;
  readonly chatId: IdChat;
  readonly fallbackFolder?: string;
  readonly modelsView: ModelsView | undefined;
  readonly activityRecords: readonly ActivityRecord[];
  readonly disabled?: boolean;
  readonly inputRef?: RefObject<ComposerFocus | null>;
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
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [attachments, setAttachments] = useState<readonly ComposerAttachment[]>([]);
  const transcript = useRef<TranscriptHandle>(null);

  const turnsFeed = useTurnsFeed(connection, chatId);
  const snapshot = turnsFeed.status === "ready" ? turnsFeed.data : undefined;
  const folder = snapshot?.chat.folder ?? fallbackFolder;

  const activeRun = snapshot?.runs.find((run) => runIsActive(run));
  const shown = useTranscriptTurns(connection, chatId, snapshot);
  const work = useTurnWork(
    connection,
    chatId,
    shown.turns.map((turn) => turn.id),
  );
  const latestWork = work.get(shown.turns.at(-1)?.id ?? "");
  const live =
    (latestWork?.status === "ready" ? latestWork.data.live : undefined) ?? snapshot?.live;
  const suggestionCatalog = useSuggestionCatalog(connection, folder);
  const mentions = useMentionFiles(connection, folder, true);
  const mentionFiles = composerSource(mentions.data, mentions.isError);
  const gitFeed = useGitFeed(connection, folder);

  const hasSnapshot = snapshot !== undefined;
  const markRead = useEffectEvent((id: IdChat) => {
    onMarkRead?.(id);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Acknowledge chat read once its initial snapshot arrives.
  useEffect(() => {
    if (hasSnapshot) markRead(chatId);
  }, [chatId, hasSnapshot]);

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

  const snapshots = shown.runs.toSorted((a, b) => a.created_at.localeCompare(b.created_at));
  const firstBefore = snapshots.find((run) => run.before !== undefined)?.before;
  const lastAfter = snapshots.findLast((run) => run.after !== undefined)?.after;
  const loadPatch =
    folder === undefined || firstBefore === undefined || lastAfter === undefined
      ? undefined
      : async (path: string): Promise<string> => {
          const root = repository?.root ?? folder;
          const relative = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
          const { patches } = await connection.call("git.patches", {
            folder,
            old: firstBefore,
            new: lastAfter,
            paths: [relative],
          });
          return patches[0]?.patch ?? "";
        };

  const handleAct = async (params: Params<"activity.act">): Promise<void> => {
    await connection.call("activity.act", params);
  };

  const handleSubmit = (payload: ComposerSubmitPayload): void => {
    setDraft(EMPTY_DRAFT);
    setAttachments([]);
    transcript.current?.follow();
    const id: IdEntry = `entry_${crypto.randomUUID()}`;
    const command = parsePluginCommand(
      payload.text,
      suggestionCatalog.status === "ready" ? suggestionCatalog.data.commands : [],
    );
    fire(
      command === undefined
        ? connection.call("chats.send", {
            chat: chatId,
            id,
            text: payload.text,
            delivery: payload.delivery,
          })
        : connection.call("commands.run", {
            chat: chatId,
            id,
            name: command.name,
            text: command.argument,
          }),
    );
  };

  const handleSelectModel = (model: StoreModel, thinking: StoreThinking): void => {
    fire(connection.call("chats.update", { chat: chatId, model, thinking }));
  };

  const handleStarModel = (model: StoreModel, starred: boolean): void => {
    fire(connection.call("models.set_listing", { model, starred }));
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

  const chatModel = snapshot?.chat.model;
  const messageEditing: MessageEditing = {
    branchModel: { catalog: modelsView, model: chatModel, thinkingLevel: snapshot?.chat.thinking },
    sources: { suggestionCatalog, mentionFiles, folder },
    onStarModel: handleStarModel,
    readText: async (entry) => {
      const read = await connection.call("entries.read", { chat: chatId, entry });
      return read.entry.message.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");
    },
    onEdit: async (entry, content, choice) => {
      if (
        choice.model !== undefined &&
        (choice.model.provider !== chatModel?.provider ||
          choice.model.id !== chatModel.id ||
          choice.thinkingLevel !== snapshot?.chat.thinking)
      ) {
        await connection.call("chats.update", {
          chat: chatId,
          model: choice.model,
          ...(choice.thinkingLevel === undefined ? {} : { thinking: choice.thinkingLevel }),
        });
      }
      await connection.call("chats.edit", {
        chat: chatId,
        id: `entry_${crypto.randomUUID()}`,
        entry,
        text: content.text,
        files: content.files.map((file) => ({ path: file.path })),
      });
    },
  };

  return (
    <div {...props(styles.stage)}>
      <ChatTranscript
        ref={transcript}
        turns={shown.turns}
        runs={shown.runs}
        work={work}
        live={live}
        steered={steeredItems}
        cwd={folder}
        files={mentions.data}
        loading={turnsFeed.status === "loading"}
        error={turnsFeed.status === "error" ? turnsFeed.message : undefined}
        loadEarlier={shown.loadEarlier}
        loadPatch={loadPatch}
        messageEditing={messageEditing}
        scope={{
          chatId,
          readEntry: async (entry) =>
            (await connection.call("entries.read", { chat: chatId, entry })).entry,
        }}
        onOpenFile={() => undefined}
        onScrollToLatest={() => inputRef?.current?.focus()}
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
            document={draft}
            onDocumentChange={setDraft}
            onSubmit={handleSubmit}
            running={activeRun !== undefined}
            stopping={activeRun?.status === "stopping"}
            onStop={handleStop}
            disabled={disabled}
            modelsView={modelsView}
            model={snapshot?.chat.model}
            thinking={snapshot?.chat.thinking}
            onSelectModel={handleSelectModel}
            onStarModel={handleStarModel}
            attachments={attachments}
            onAttachFiles={(files) =>
              setAttachments((current) => [...current, ...attachmentsFromFiles(files)])
            }
            onRemoveAttachment={(id) =>
              setAttachments((current) => current.filter((item) => item.id !== id))
            }
            suggestionCatalog={suggestionCatalog}
            mentionFiles={mentionFiles}
            folder={folder}
            inputRef={inputRef}
          />
          <ComposerFooterBar repository={repository} />
        </div>
      </div>
    </div>
  );
}
