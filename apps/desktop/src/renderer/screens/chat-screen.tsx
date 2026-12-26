import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  IdEntry,
  ModelsView,
  Params,
  StoreFile,
  StoreItem,
  StoreModel,
  StoreSequence,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { ApprovalCard } from "../chat/approval-card.tsx";
import { dockAsks } from "../chat/ask-origin.tsx";
import { observationSender } from "../chat/send-observation.ts";
import { ChatTranscript } from "../chat/transcript.tsx";
import type { TranscriptHandle } from "../chat/transcript.tsx";
import { QuestionCard } from "../chat/question-card.tsx";
import {
  useCanvasesFeed,
  useCatalogFeed,
  useConnectionState,
  useFamilyRows,
  useGitFeed,
  useQuestionDock,
  useTerminalsFeed,
  useTranscriptTurns,
  useTurnsFeed,
  useTurnSteps,
} from "@nyte-ai/sdk/react";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { SecretCard } from "../chat/secret-card.tsx";
import { AgentsScope } from "../chat/tools/agent-citation.tsx";
import { listAgents, SubagentTray } from "../chat/trays/agents.tsx";
import type { AgentTask } from "../chat/trays/agents.tsx";
import { BackgroundWork, listTerminals } from "../chat/trays/jobs.tsx";
import {
  chatContext,
  chatsWithJobs,
  describeChildren,
  describeJobs,
  describeSubagents,
  EDIT_ENDED_NOTICES,
  loadedPrompts,
  nextDraft,
  NO_RECALL,
  parseSlashCommand,
  promptReader,
  readPrompts,
  recallTyped,
  runIsActive,
  shownView,
  stepRecall,
  stopParams,
  stopTask,
  takenBack,
  textView,
  wholeQueued,
} from "@nyte-ai/sdk/view";
import {
  CLOSED_TRAY,
  chatTrays,
  NONE_CLEARED,
  showTray,
  useChatTrays,
} from "../chat/trays/tray-view.ts";
import type { Subagents } from "../chat/tools/subagent-call.tsx";
import type { MessageEditing } from "../chat/user-message.tsx";
import { messageEditor } from "../chat/send-edit.ts";
import { Composer } from "../composer/composer.tsx";
import { NO_INTAKE, nextIntake, takeFiles } from "../composer/composer-files.ts";
import { attachmentUploader } from "@nyte-ai/sdk/connect";
import { FileDrop } from "../composer/file-drop-zone.tsx";
import { modelsFor } from "../composer/harness.ts";
import { recordUse } from "../composer/last-used.ts";
import type { ComposerFile } from "../composer/file-drop.ts";
import type { ComposerFocus, ComposerSubmitPayload } from "../composer/composer.tsx";
import type {
  ComposerDocumentState,
  ComposerDraftEvent,
  PromptRecallEvent,
  RecallDirection,
} from "@nyte-ai/sdk/view";
import { composerDrafts, draftHasContent, useComposerDraft } from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";
import { savedEdit } from "../composer/typed-while-sending.ts";
import { composerSource } from "../composer/use-suggestions.tsx";
import { ComposerFooterBar } from "../composer/context-bar.tsx";
import { useMentionFiles } from "../lib/use-folder-files.ts";
import { useSameItems } from "../lib/use-same-items.ts";
import { QueuedTray, useQueuedRows } from "../composer/queued-tray.tsx";
import { draftEmpty } from "../composer/key-bindings.ts";
import { useSuggestionCatalog } from "../composer/use-suggestion-catalog.ts";
import { EscapeToStop } from "../composer/type-to-compose.ts";
import { canvasesByCall, draftsByCall, islandsByKey } from "../canvas/canvas-context.ts";
import { TrustOffer } from "./folder-trust.tsx";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useWindowFocused } from "../lib/use-window-focused.ts";
import { ScrollToBottom } from "../chat/scroll/scroll-to-bottom.tsx";
import { chatDockStyles } from "./chat-dock.stylex.ts";
import { ServerError } from "@nyte-ai/sdk/server";
import { ReferenceOpenerContext } from "../composer/reference-opener.tsx";
import { ChatWindowContext } from "./chat-window.ts";
import { absolutePath } from "../workbench/paths.ts";
import { pinCanvas } from "../canvas/canvas-kind.ts";
import { PaneWhenFocused } from "../layout/pane-layout.tsx";
import { usePublishedChatStage } from "../shared/published-stage.ts";
import { SideChatKeys } from "../side-chat/side-chat-panel.tsx";
import {
  askOnTheSide,
  markSideChatRead,
  sentFrom,
  sideAnswerer,
  sideModelWaits,
  SIDECHAT_COMMAND,
  SideChatHostContext,
  useSideChatList,
  withSideChatCommand,
} from "../side-chat/side-chats.ts";
import { errorMessage } from "../../shared/error-message.ts";

const styles = create({
  stage: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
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
  readonly chats?: readonly ChatsRow[];
  readonly onOpenChat?: Subagents["open"];
  readonly onNewChat?: ((folder: string | undefined) => void) | undefined;
  readonly disabled?: boolean;
  readonly inputRef?: RefObject<ComposerFocus | null>;
  readonly onMarkRead?: (chatId: IdChat, unread: StoreSequence | undefined) => void;
  readonly visible?: boolean;
  readonly sideOf?: IdChat;
}

export function ChatScreen({
  connection,
  chatId,
  fallbackFolder,
  modelsView,
  activityRecords,
  chats = [],
  onOpenChat,
  onNewChat,
  disabled = false,
  inputRef,
  onMarkRead,
  visible = true,
  sideOf,
}: ChatScreenProps): ReactElement {
  const rows = useSameItems(chats.filter((row) => row.id === chatId || row.parent === chatId));
  const records = useSameItems(
    activityRecords.filter((record) => record.chat === chatId || record.state === "blocked"),
  );

  return (
    <ChatView
      connection={connection}
      chatId={chatId}
      fallbackFolder={fallbackFolder}
      modelsView={modelsView}
      activityRecords={records}
      chats={rows}
      onOpenChat={onOpenChat}
      onNewChat={onNewChat}
      disabled={disabled}
      inputRef={inputRef}
      onMarkRead={onMarkRead}
      visible={visible}
      sideOf={sideOf}
    />
  );
}

function ChatView({
  connection,
  chatId,
  fallbackFolder,
  modelsView,
  activityRecords,
  chats,
  onOpenChat,
  onNewChat,
  disabled,
  inputRef,
  onMarkRead,
  visible,
  sideOf,
}: ChatScreenProps &
  Required<Pick<ChatScreenProps, "chats" | "disabled" | "visible">>): ReactElement {
  const owner: DraftOwner = `chat:${chatId}`;
  const draft = useComposerDraft(owner);
  const [intake, setIntake] = useState(NO_INTAKE);
  const composerView = shownView(draft);
  const queuedEdit = draft.edit;
  const patchDraft = (event: ComposerDraftEvent): void =>
    void composerDrafts.update(owner, (current) => nextDraft(current, event));
  const recall = useRef(NO_RECALL);
  const [reader] = useState(() => promptReader(connection, chatId));

  const notify = (error: string | undefined): void =>
    setIntake((current) =>
      nextIntake(current, error === undefined ? { kind: "cleared" } : { kind: "read", error }),
    );
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [dockComposer, setDockComposer] = useState<HTMLDivElement | null>(null);
  const [upload] = useState(() => attachmentUploader(chatId));
  const transcript = useRef<TranscriptHandle>(null);
  const [listChildren] = useState(
    () =>
      async (parent: IdChat): Promise<readonly ChatsRow[]> =>
        (await connection.call("chats.list", { parent })).chats,
  );

  const [attempt, setAttempt] = useState(0);
  const turnsFeed = useTurnsFeed(connection, chatId, attempt);
  const snapshot = turnsFeed.status === "ready" ? turnsFeed.data : undefined;
  const folder = snapshot === undefined ? fallbackFolder : snapshot.chat.folder;

  const activeRun = snapshot?.runs.find((run) => runIsActive(run));
  const shown = useTranscriptTurns(connection, chatId, snapshot);
  const { work, loadEarlier: loadEarlierSteps } = useTurnSteps(connection, chatId, shown.turns);
  const live = snapshot?.live;
  const catalog = useCatalogFeed(connection, folder);
  const catalogued = useSuggestionCatalog(connection, catalog);
  const chatWindow = use(ChatWindowContext);
  const sideHost =
    sideOf === undefined && folder !== undefined && chatWindow.workbench
      ? { connection, parent: chatId, folder }
      : undefined;
  const suggestionCatalog = sideHost === undefined ? catalogued : withSideChatCommand(catalogued);
  useSideChatList(
    connection,
    sideHost?.parent,
    chats
      .filter((row) => row.parent === chatId && row.side === true)
      .map((row) => `${row.id}:${row.status ?? ""}`)
      .join(" "),
  );
  const parent = snapshot?.chat.parent;
  const context = chatContext(snapshot?.chat.context, snapshot?.chat.model, modelsView);
  usePublishedChatStage(
    chatId,
    sideOf === undefined && snapshot !== undefined
      ? { folder, runs: shown.runs, parent, context, chat: snapshot.chat }
      : undefined,
  );
  const mentions = useMentionFiles(connection, folder);
  const mentionFiles = { ...composerSource(mentions.data, mentions.isError), load: mentions.load };
  const loadMentions = mentions.load;
  // oxlint-disable-next-line nyte-code/no-direct-effect -- the transcript links the folder's files it cites, so a chat shown lists its folder again once that listing is 10 s old or failed
  useEffect(() => loadMentions(), [loadMentions]);
  const gitFeed = useGitFeed(connection, folder);

  const hasSnapshot = snapshot !== undefined;
  const looking = useWindowFocused() && visible;
  const row = chats.find((item) => item.id === chatId);
  const unseen = row?.unread === true ? row.sequence : undefined;
  const due = hasSnapshot && looking && (row === undefined || unseen !== undefined);
  const markRead = useEffectEvent((id: IdChat) => {
    onMarkRead?.(id, unseen);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a chat on show is read once its snapshot arrives, and again at each row that lands unread while the person looks at it
  useEffect(() => {
    if (due) markRead(chatId);
  }, [chatId, due, unseen]);

  const inbox = snapshot?.inbox ?? [];
  const steeredItems = inbox.filter((item) => item.delivery === "steer");
  const queuedItems = inbox.filter((item) => item.delivery === "queue");
  const held = snapshot?.chat.held === true;
  const reports = steeredItems.filter((item) => item.from !== undefined || item.job !== undefined);
  const heldSteers = held ? steeredItems.filter((item) => !reports.includes(item)) : [];
  const trayItems = [...heldSteers, ...queuedItems];
  const queue = useQueuedRows(connection, chatId, trayItems, held);
  const editedGone =
    queuedEdit !== undefined &&
    !queuedEdit.saving &&
    snapshot !== undefined &&
    !inbox.some((item) => item.id === queuedEdit.item.id);
  const editEnded =
    snapshot?.turns.some((turn) => turn.id === queuedEdit?.item.id) === true
      ? EDIT_ENDED_NOTICES.sent
      : EDIT_ENDED_NOTICES.missing;

  if (editedGone && intake.error !== editEnded) {
    setIntake(nextIntake(intake, { kind: "read", error: editEnded }));
  }

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the queued message landed while open for editing: fold the edit into the kept draft, which lives outside React, before paint
  useLayoutEffect(() => {
    if (editedGone) composerDrafts.update(owner, (current) => nextDraft(current, { kind: "lost" }));
  }, [editedGone, owner]);

  const stepPrompts = (event: PromptRecallEvent): boolean => {
    const step = stepRecall(recall.current, composerDrafts.get(owner), event);
    recall.current = step.state;
    composerDrafts.update(owner, () => step.draft);

    for (const effect of step.effects) {
      if (effect.kind === "notice") {
        notify(effect.message);
        continue;
      }
      void readPrompts(reader, effect.history, effect.count).then(
        (history) =>
          stepPrompts({
            kind: "prompts-read",
            token: effect.token,
            direction: effect.direction,
            history,
          }),
        (cause: unknown) =>
          stepPrompts({
            kind: "prompts-failed",
            token: effect.token,
            message: `Couldn't read earlier prompts: ${errorMessage(cause)}`,
          }),
      );
    }

    return step.handled;
  };

  const recallPrompt = (direction: RecallDirection): boolean =>
    stepPrompts({ kind: "recall", direction, loaded: loadedPrompts(snapshot) });

  const typeDraft = (document: ComposerDocumentState): void => {
    const before = composerDrafts.get(owner);
    patchDraft({ kind: "typed", document });
    recall.current = recallTyped(recall.current, before, composerDrafts.get(owner));
  };

  const family = useFamilyRows(chats, chatId, listChildren);
  const openChild: Subagents["open"] = (child, parent, row) => onOpenChat?.(child, parent, row);
  const asks = dockAsks(
    activityRecords,
    chatId,
    family.rows.filter((row) => row.parent === chatId),
    (child) => openChild(child.id, chatId, child),
  );
  const currentApproval = asks.approval;
  const currentSecret = asks.secret;

  const repository = gitFeed.status === "ready" ? gitFeed.data.repository : undefined;

  const terminalsFeed = useTerminalsFeed(connection, chatId);
  const canvasesFeed = useCanvasesFeed(connection, chatId);
  const cleared = useChatTrays((trays) => trays.cleared.get(chatId) ?? NONE_CLEARED);
  const kept = useChatTrays((trays) => trays.views.get(chatId) ?? CLOSED_TRAY);
  const terminals = listTerminals(
    describeJobs(
      activityRecords,
      terminalsFeed.status === "ready" ? terminalsFeed.data.terminals : undefined,
      chatId,
    ),
    cleared,
  );
  const blocked = new Set(
    activityRecords.flatMap((record) =>
      record.state === "blocked" && record.chat !== undefined ? [record.chat] : [],
    ),
  );
  const workflows = describeSubagents(activityRecords, chatId);
  const subagents: Subagents = {
    family,
    blocked,
    workflows,
    open: openChild,
    models: modelsView,
  };
  const childRows = family.rows.filter((row) => row.parent === chatId);
  const agents = listAgents(
    [...describeChildren(childRows, blocked, chatsWithJobs(activityRecords)), ...workflows],
    cleared,
  );
  const trayView = showTray(kept, {
    agents: agents.map((agent) => agent.id),
    terminals: terminals.map((terminal) => terminal.id),
  });
  const stopAgent = async (id: AgentTask["id"]): Promise<void> => {
    const agent = agents.find((task) => task.id === id);
    if (agent !== undefined) await stopTask(connection, agent);
  };

  const handleAct = async (params: Params<"activity.act">): Promise<void> => {
    await connection.call("activity.act", params);
  };

  const questions = useQuestionDock(asks.questions, handleAct);
  const composerEmpty =
    queuedEdit === undefined &&
    draftEmpty(composerView.document.text, composerView.attachments.length);
  const asked = questions?.ownWords === true ? questions.record.id : undefined;
  const [answerField, setAnswerField] = useState<{
    readonly question: string | undefined;
    readonly open: boolean;
  }>({ question: undefined, open: false });

  if (answerField.question !== asked) {
    setAnswerField({ question: asked, open: composerEmpty && intake.reads === 0 });
  }
  const answering =
    asked === undefined ||
    !answerField.open ||
    questions?.pending === true ||
    questions?.settled === true
      ? undefined
      : questions;
  const steerQueued = questions === undefined && composerEmpty ? queue.steerNext : undefined;

  const answerInComposer = async (dock: QuestionDock): Promise<void> => {
    const { kind } = await dock.advance();

    if (kind !== "failed" || !draftHasContent(composerDrafts.get(owner))) return;
    setAnswerField({ question: dock.record.id, open: false });
  };

  const addFiles = (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> =>
    takeFiles({
      files,
      upload,
      signal,
      step: (event) => setIntake((current) => nextIntake(current, event)),
      attach: (taken) => patchDraft({ kind: "attached", attachments: taken }),
    });

  const editQueued = (item: StoreItem): void => {
    notify(undefined);
    stepPrompts({ kind: "ended" });
    void wholeQueued(connection, chatId, item).then(
      (whole) => {
        if (whole === undefined) return notify(EDIT_ENDED_NOTICES.missing);
        patchDraft({ kind: "edit", item: whole });
        inputRef?.current?.focus();
      },
      (cause: unknown) => notify(`Couldn't read the message: ${errorMessage(cause)}`),
    );
  };

  const saveQueuedEdit = async (payload: ComposerSubmitPayload): Promise<void> => {
    if (queuedEdit === undefined || queuedEdit.saving) return;
    const sentEdit = composerDrafts.get(owner).edit;
    patchDraft({ kind: "save" });
    notify(undefined);

    const saved = await connection
      .call("inbox.edit", {
        chat: chatId,
        item: queuedEdit.item.id,
        text: payload.text,
        files: [
          ...queuedEdit.kept.map((file) => ({ path: file.path })),
          ...payload.attachments.map((attachment) => ({ path: attachment.upload.path })),
        ],
        delivery: payload.delivery,
      })
      .then(
        () => true,
        (cause: unknown) => {
          const ended =
            cause instanceof ServerError
              ? cause.code === "conflict"
                ? EDIT_ENDED_NOTICES.sent
                : cause.code === "not_found"
                  ? EDIT_ENDED_NOTICES.missing
                  : undefined
              : undefined;

          patchDraft({ kind: ended === undefined ? "refused" : "lost" });
          notify(ended ?? errorMessage(cause));

          return false;
        },
      );

    if (saved) {
      composerDrafts.update(owner, (current) =>
        savedEdit(current, sentEdit, {
          text: payload.text,
          files: [
            ...queuedEdit.kept,
            ...payload.attachments.map((attachment) => attachment.upload),
          ],
        }),
      );
      transcript.current?.follow();
    }
    inputRef?.current?.focus({ preventScroll: true });
  };

  const handleSubmit = (payload: ComposerSubmitPayload): void | Promise<void> => {
    if (queuedEdit !== undefined) return saveQueuedEdit(payload);
    const sentView = draft.composer;
    const sentImagesSettled = composerDrafts.sending(sentView);
    patchDraft({ kind: "sent" });
    setAnswerField({ question: asked, open: true });
    stepPrompts({ kind: "ended" });
    notify(undefined);
    transcript.current?.follow();
    const id: IdEntry = `entry_${crypto.randomUUID()}`;
    const command =
      payload.attachments.length > 0
        ? undefined
        : parseSlashCommand(
            payload.text,
            suggestionCatalog.status === "ready" ? suggestionCatalog.data.commands : [],
          );
    if (command?.name === SIDECHAT_COMMAND.name && sideHost !== undefined) {
      sentImagesSettled();
      fire(
        askOnTheSide(sideHost, command.argument, sideAnswerer(modelsView, snapshot?.chat.model)),
      );

      return;
    }
    const sent =
      command === undefined
        ? sentFrom(connection, sideOf, payload.text).then((text) =>
            connection.call("chats.send", {
              chat: chatId,
              id,
              text,
              delivery: payload.delivery,
              files: payload.attachments.map((attachment) => ({ path: attachment.upload.path })),
            }),
          )
        : connection.call("commands.run", {
            chat: chatId,
            id,
            name: command.name,
            text: command.argument,
          });
    fire(
      sent
        .catch((cause: unknown) => {
          const walk = recall.current.recall;
          if (walk !== null) patchDraft({ kind: "typed", document: walk.saved.document });
          stepPrompts({ kind: "ended" });
          patchDraft({ kind: "unsent", view: sentView });
          setAnswerField((current) => ({ ...current, open: false }));
          notify(errorMessage(cause));
        })
        .finally(sentImagesSettled),
    );
  };

  const orNotify = (failure: string, work: Promise<unknown>): void => {
    void work.catch((cause: unknown) => notify(`${failure}: ${errorMessage(cause)}`));
  };

  const handleSelectModel = (model: StoreModel, thinking: StoreThinking): void => {
    orNotify(
      "Couldn't change the model",
      connection.call("chats.update", { chat: chatId, model, thinking }),
    );
    if (sideOf === undefined) recordUse(connection, modelsView, { model, thinking });
  };

  const handleStarModel = (model: StoreModel, starred: boolean): void => {
    orNotify("Couldn't star the model", connection.call("models.set_listing", { model, starred }));
  };

  const handleStop = (): void => {
    if (activeRun === undefined) return;
    orNotify(
      "Couldn't stop",
      connection.call("runs.stop", stopParams(chatId, activeRun)).then((stopped) => {
        const back = takenBack(stopped);

        if (back === undefined) return;
        patchDraft({
          kind: "unsent",
          view: {
            ...textView(back.text),
            attachments: back.files.map((upload) => ({
              kind: "file",
              id: crypto.randomUUID(),
              name: upload.name,
              upload,
            })),
          },
        });
      }),
    );
  };

  const retries = useConnectionState(connection, () => connection.supports("runs.retry"));
  const newestRun = snapshot?.runs.at(-1);
  const failedRun =
    retries && !disabled && row?.parent === undefined && newestRun?.status === "failed"
      ? newestRun
      : undefined;
  const chatModel = snapshot?.chat.model;
  const chatThinking = snapshot?.chat.thinking;
  const modelWaits =
    sideOf === undefined || snapshot === undefined
      ? undefined
      : sideModelWaits(modelsView, chatModel);
  const picksModel = useConnectionState(connection, () =>
    connection.supports("chats.edit", "model"),
  );
  const messageEditing: MessageEditing = {
    branchModel: { catalog: modelsView, model: chatModel, thinkingLevel: chatThinking },
    sources: { suggestionCatalog, mentionFiles, folder },
    onStarModel: handleStarModel,
    picksModel,
    upload,
    onEdit: messageEditor(connection, chatId, sideOf === undefined ? modelsView : undefined),
    onMove: (entry) =>
      orNotify(
        "Couldn't open that version",
        connection.call("chats.move", { chat: chatId, entry }),
      ),
    moveWaits: disabled
      ? "Wait for the server to answer"
      : activeRun === undefined
        ? undefined
        : "Available when the agent is done",
  };

  const screen = (
    <div ref={setStage} {...props(styles.stage)}>
      <AgentsScope value={subagents}>
        <ChatTranscript
          ref={transcript}
          turns={shown.turns}
          runs={shown.runs}
          work={work}
          live={live}
          readThrough={snapshot?.read_through}
          steered={held ? reports : steeredItems}
          held={held}
          cwd={folder}
          files={mentions.data}
          loading={turnsFeed.status === "loading"}
          error={turnsFeed.status === "error" ? turnsFeed.message : undefined}
          loadEarlier={shown.loadEarlier}
          loadEarlierSteps={loadEarlierSteps}
          onRetry={() => setAttempt((tried) => tried + 1)}
          onOpenChanges={
            folder === undefined
              ? undefined
              : (path) => chatWindow.openChanges(folder, [repository?.root, folder], path)
          }
          messageEditing={messageEditing}
          scope={{
            chatId,
            readEntry: async (entry) =>
              (await connection.call("entries.read", { chat: chatId, entry })).entry,
            readBlob:
              folder === undefined
                ? undefined
                : async (id) => (await connection.call("git.blob", { folder, id })).blob,
            canvases: {
              chat: chatId,
              byCall: canvasesByCall(
                canvasesFeed.status === "ready" ? canvasesFeed.data.canvases : undefined,
              ),
              drafts: draftsByCall(
                canvasesFeed.status === "ready" ? canvasesFeed.data.drafts : undefined,
              ),
              read: (canvas, version) =>
                connection.call("canvas.read", { chat: chatId, canvas, version }),
              save: (canvas, version, state) =>
                void connection
                  .call("canvas.state", { chat: chatId, canvas, version, state })
                  .catch(() => undefined),
              islands: islandsByKey(
                canvasesFeed.status === "ready" ? canvasesFeed.data.islands : undefined,
              ),
              report: (canvas, version, drew) =>
                void connection
                  .call("canvas.report", { chat: chatId, canvas, version, ...drew })
                  .catch(() => undefined),
              pin:
                chatWindow.workbench && folder !== undefined
                  ? ({ canvas, version, title }) =>
                      pinCanvas(folder, { chat: chatId, canvas, version, title })
                  : undefined,
            },
            sendObservation: observationSender(connection, chatId),
            away: disabled,
            recovery: {
              compact: async () => {
                await connection.call("chats.compact", {
                  chat: chatId,
                  id: `entry_${crypto.randomUUID()}`,
                });
              },
              retry:
                failedRun === undefined
                  ? undefined
                  : {
                      run: failedRun.id,
                      go: async () => {
                        await connection.call("runs.retry", { chat: chatId, run: failedRun.id });
                        transcript.current?.follow();
                      },
                    },
              newChat: onNewChat === undefined ? undefined : () => onNewChat(folder),
              model: {
                modelsView,
                model: chatModel,
                thinking: chatThinking,
                disabled,
                onSelect: handleSelectModel,
                onStar: handleStarModel,
              },
            },
          }}
          onOpenFile={
            folder === undefined
              ? undefined
              : (path, lines) =>
                  chatWindow.openFile(
                    folder,
                    path,
                    lines,
                    mentions.data?.some(
                      (file) =>
                        file.kind === "folder" &&
                        file.path === `${absolutePath(path, folder).replace(/\/$/u, "")}/`,
                    ) === true
                      ? "folder"
                      : "file",
                  )
          }
          dock={
            dock === null || dockComposer === null
              ? undefined
              : { element: dock, composer: dockComposer, paging: sideOf === undefined }
          }
          onFork={(entryId) =>
            orNotify(
              "Couldn't fork the chat",
              connection.call("chats.fork", {
                chat: chatId,
                entry: entryId,
                id: `chat_${crypto.randomUUID()}`,
              }),
            )
          }
          onOpenUrl={(url) =>
            folder === undefined
              ? fire(getShellBridge().openExternal(url))
              : chatWindow.openUrl(folder, url)
          }
        />
      </AgentsScope>
      <div ref={setDock} {...props(chatDockStyles.dock)}>
        {currentApproval !== undefined && (
          <ApprovalCard
            key={currentApproval.id}
            record={currentApproval}
            origin={asks.origin(currentApproval)}
            disabled={disabled}
            onAct={handleAct}
          />
        )}
        {currentSecret !== undefined && (
          <SecretCard
            key={currentSecret.id}
            record={currentSecret}
            origin={asks.origin(currentSecret)}
            disabled={disabled}
            onAct={handleAct}
          />
        )}
        {questions !== undefined && (
          <QuestionCard
            key={questions.record.id}
            dock={questions}
            origin={asks.origin(questions.record)}
            disabled={disabled}
            onTypeAnswer={
              asked === undefined || answerField.open
                ? undefined
                : () => {
                    setAnswerField({ question: asked, open: true });
                    inputRef?.current?.focus({ preventScroll: true });
                  }
            }
          />
        )}
        <QueuedTray
          items={trayItems}
          more={(snapshot?.waiting ?? inbox.length) - inbox.length}
          order={snapshot?.waiting_ids}
          queue={queue}
          held={held}
          editingId={queuedEdit?.item.id}
          editBlock={
            answering !== undefined ? "asking" : queuedEdit === undefined ? null : "editing"
          }
          enterSteers={steerQueued !== undefined}
          onEdit={editQueued}
          onEditBlocked={notify}
          onReturn={() => inputRef?.current?.focus({ preventScroll: true })}
        />
        {(agents.length > 0 || terminals.length > 0 || trayView.kind !== "closed") && (
          <div data-slot="pills" {...props(chatDockStyles.pills)}>
            <SubagentTray
              parentSessionId={chatId}
              agents={agents}
              view={trayView}
              onViewChange={(view) => chatTrays.act({ kind: "tray", parent: chatId, view })}
              onRelease={() => inputRef?.current?.focus()}
              viewport={stage}
              stopAgent={stopAgent}
              openChat={(child) =>
                onOpenChat?.(
                  child,
                  chatId,
                  chats.find((row) => row.id === child),
                )
              }
            />
            <BackgroundWork
              connection={connection}
              chatId={chatId}
              folder={chatWindow.workbench ? folder : undefined}
              terminals={terminals}
              view={trayView}
              onViewChange={(view) => chatTrays.act({ kind: "tray", parent: chatId, view })}
              onRelease={() => inputRef?.current?.focus()}
              viewport={stage}
            />
          </div>
        )}
        <div ref={setDockComposer} {...props(chatDockStyles.composerGroup)}>
          <ScrollToBottom
            onClick={() => {
              transcript.current?.follow();
              inputRef?.current?.focus({ preventScroll: true });
            }}
          />
          <Composer
            variant={sideOf === undefined ? "follow-up" : "side-chat"}
            receivesExcerpts={sideOf === undefined}
            hasConversationContext={sideOf !== undefined}
            running={activeRun !== undefined}
            stopping={activeRun?.status === "stopping"}
            onStop={handleStop}
            onSteerQueued={steerQueued}
            offline={disabled}
            modelsView={modelsView}
            placeholder={modelWaits}
            model={chatModel}
            thinking={chatThinking}
            onSelectModel={handleSelectModel}
            onStarModel={handleStarModel}
            suggestionCatalog={suggestionCatalog}
            mentionFiles={mentionFiles}
            folder={folder}
            inputRef={inputRef}
            {...(answering === undefined
              ? {
                  sendWaits: modelWaits,
                  document: composerView.document,
                  onDocumentChange: typeDraft,
                  onSubmit: handleSubmit,
                  onRecall: queuedEdit === undefined ? recallPrompt : undefined,
                  attachments: composerView.attachments,
                  keptFiles: queuedEdit?.kept,
                  onKeptFileRemove: (file: StoreFile) => patchDraft({ kind: "removed-kept", file }),
                  attachmentBusy: intake.reads !== 0,
                  attachmentError: intake.error,
                  onFilesSelected: addFiles,
                  onRemoveAttachment: (id: string) => {
                    patchDraft({ kind: "detached", id });
                    notify(undefined);
                  },
                  editing:
                    queuedEdit === undefined
                      ? undefined
                      : {
                          kind: "queued" as const,
                          delivery: queuedEdit.item.delivery,
                          onCancel: () => {
                            patchDraft({ kind: "edit-cancelled" });
                            notify(undefined);
                          },
                        },
                }
              : {
                  answering: true,
                  sendWaits: answering.sendWaits,
                  document: answering.document,
                  onDocumentChange: answering.changeDocument,
                  onSubmit: () => void answerInComposer(answering),
                  tray: { open: true, close: () => void answering.dismiss() },
                })}
          />
          <ComposerFooterBar connection={connection} repository={repository} context={context} />
        </div>
      </div>
      {sideOf === undefined &&
        folder !== undefined &&
        catalog.status === "ready" &&
        !catalog.data.trusted && (
          <TrustOffer key={folder} connection={connection} folder={folder} catalog={catalog.data} />
        )}
      {stage !== null && (
        <FileDrop element={stage} onFiles={(files) => inputRef?.current?.takeFiles(files)} />
      )}
    </div>
  );

  const opened = (
    <ReferenceOpenerContext
      value={folder === undefined ? undefined : chatWindow.referenceOpener(folder)}
    >
      {screen}
    </ReferenceOpenerContext>
  );

  if (sideOf !== undefined) return opened;
  const mac = getShellBridge().platform === "darwin";

  return (
    <>
      {sideHost !== undefined && (
        <PaneWhenFocused>
          <SideChatKeys
            key={sideHost.folder}
            folder={sideHost.folder}
            inputRef={inputRef}
            mac={mac}
          />
        </PaneWhenFocused>
      )}
      {chatWindow.workbench &&
        activeRun !== undefined &&
        activeRun.status !== "stopping" &&
        !disabled &&
        answering === undefined &&
        queuedEdit === undefined && (
          <PaneWhenFocused>
            <EscapeToStop onStop={handleStop} />
          </PaneWhenFocused>
        )}
      {opened}
    </>
  );
}

export function QueuedEditRelease({ chat }: { readonly chat: IdChat }): null {
  useMountEffect(
    () => () =>
      void composerDrafts.update(`chat:${chat}`, (current) =>
        nextDraft(current, { kind: "closed" }),
      ),
  );

  return null;
}

export function SideConversation({
  chat,
  inputRef,
}: {
  readonly chat: IdChat;
  readonly inputRef: RefObject<ComposerFocus | null>;
}): ReactElement | null {
  const host = use(SideChatHostContext);

  if (host === undefined) return null;
  const { connection, parent } = host;

  return (
    <>
      <QueuedEditRelease key={chat} chat={chat} />
      <ChatScreen
        {...host.screen}
        modelsView={host.screen.modelsView && modelsFor(host.screen.modelsView, { kind: "chat" })}
        connection={connection}
        chatId={chat}
        sideOf={parent}
        inputRef={inputRef}
        onMarkRead={(read) => fire(markSideChatRead(connection, parent, read))}
      />
    </>
  );
}
