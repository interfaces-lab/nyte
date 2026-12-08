import { props } from "@stylexjs/stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { ReactElement, ReactNode } from "react";
import type { Delivery, MessageId, SessionId } from "@nyte-ai/sdk";
import { asId } from "@nyte-ai/schema";
import { PLANNING_LABEL, runMark, taskLabel } from "@nyte-ai/plugin/client/presentation";
import type { RunStatus, UserMessage } from "@nyte-ai/plugin/client/presentation";
import { errorMessage } from "../../contract/errors.ts";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import { useCatalog } from "../../data/catalog.ts";
import { useHostLink } from "../../data/host.ts";
import { readLinkNotices } from "../../data/link-notices.ts";
import { useMentionFiles } from "../../data/files.ts";
import { SIDECHAT_COMMAND, usePluginCatalog } from "../../data/plugins.ts";
import { sessionActions } from "../../data/session-rows.ts";
import { useSessionActivity, useSessionChoice } from "../../data/sessions.ts";
import { connected, connection } from "../../data/connection.ts";
import { chatStore, resendMessage, stopChat, useChatStopping } from "../../data/chat-store.ts";
import { useWatchSelect } from "../../data/watch-store.ts";
import { useChatFolder, useChats } from "../../chats/index.ts";
import { usePaneViewStateStore } from "../../panes/pane-context.tsx";
import type { ComposerDocumentState, ComposerSubmission } from "../../panes/composer-document.ts";
import type { ComposerEditorHandle } from "./composer-editor.tsx";
import { ComposerFrame } from "./composer-frame.tsx";
import type { ComposerSurface } from "./composer-frame.tsx";
import { sessionModel } from "../../models/model-picker-state.ts";
import { SessionModelChip } from "./composer-model-chip.tsx";
import { useSessionModes } from "./composer-modes.tsx";
import { ComposerQueue, stopReceipt, usePendingRows } from "./composer-queue.tsx";
import { composerSource } from "./composer-suggestions.tsx";
import { bindComposerFileDrop } from "../../references/composer-file-drop.ts";
import { takeFiles } from "./composer-files.ts";
import type { ComposerFile } from "../../references/composer-file-drop.ts";
import { ComposerFooter } from "./composer-footer.tsx";
import { loadedPrompts } from "./composer-history.ts";
import type { RecallDirection } from "./composer-history.ts";
import { draftEmpty } from "./composer-keys.ts";
import { deliver, draftCommands } from "./composer-send.ts";
import { planSubmission } from "./composer-plan.ts";
import {
  endedDraft,
  errorNotice,
  handedOff,
  shownDraft,
  shownNotice,
} from "../../panes/composer-draft.ts";
import type { ComposerNotice } from "../../panes/composer-draft.ts";
import { editBlock, saving } from "./composer-session.ts";
import { composerSession } from "./composer-effects.ts";
import { preferences, useSetting } from "../../preferences/index.ts";
import { TaskMark } from "../../components/task-mark.tsx";
import { workbenchViewKey } from "../../workbench/paths.ts";
import { workbench } from "../../workbench/store.ts";
import { windowTabs } from "../../tabs/window-tabs.ts";
import { composerStyles } from "./composer.stylex.ts";
import { markerStyles } from "../transcript/activity.stylex.ts";
import {
  TranscriptButton,
  useTranscriptControls,
  useTranscriptDock,
} from "../transcript/transcript.tsx";
import { QuestionDockContext, useQuestionDock } from "../trays/questions-state.ts";
import { Tray } from "../trays/tray.tsx";
import { useCommitCount } from "../../lib/work-counts.ts";
import { useDebouncedValue } from "../../lib/use-debounced-value.ts";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";

const OUTAGE_GRACE_MS = 1500;

export function Composer({
  sessionId,
  status,
  pending,
  unsent,
  expired,
  inputRef,
  fileDropRoot,
  backgroundWork,
  floatingMount = null,
  active = false,
  steer,
  surface = "follow-up",
}: {
  sessionId: SessionId;
  status: RunStatus;
  pending: readonly UserMessage[];
  unsent: readonly UserMessage[];
  expired: readonly MessageId[];
  inputRef?: (element: ComposerEditorHandle | null) => void;
  fileDropRoot?: HTMLElement | null;
  backgroundWork?: {
    readonly content: ReactNode;
    readonly tray: { readonly open: boolean; readonly close: () => void };
  };
  floatingMount?: HTMLDivElement | null;
  active?: boolean;
  steer?: { readonly session: SessionId; readonly title: string };
  surface?: Exclude<ComposerSurface, "new-chat">;
}): ReactElement {
  useCommitCount("render:composer");
  const runningMessage = useSetting(preferences.runningMessage);
  const catalog = useCatalog();
  const runningMessagePreference = sessionModel(catalog.data, useSessionChoice(sessionId)).steers
    ? runningMessage
    : "queue";
  const attachTranscriptDock = useTranscriptDock();
  const transcript = useTranscriptControls();
  const viewStore = usePaneViewStateStore();

  const [draft, setDraft] = useState(() => viewStore.readSession(sessionId).draft);

  const [composer] = useState(() =>
    composerSession({
      sessionId,
      drafts: viewStore,
      revised: () => {
        sessionActions.restore(sessionId);
        transcript.end();
      },
    }),
  );

  const state = useSyncExternalStore(composer.subscribe, composer.read);
  const dispatch = composer.dispatch;
  const shownView = shownDraft(draft);
  const attachments = shownView.attachments;
  const feedback = shownNotice(draft);
  const liveRun = "run" in status ? status.run : undefined;
  const mark = useChats((chats) => chats.get(sessionId)?.mark) ?? runMark(status);
  const target = draft.edit;
  const savingEdit = saving(state);
  const folder = useChatFolder();
  const link = useHostLink();

  const asked = useChatStopping(sessionId) === "asked";
  const stopping = (status.kind === "working" && status.stopping) || asked;

  const staleSince = useWatchSelect(chatStore(sessionId), (store) =>
    store.value?.freshness.kind === "stale" ? store.value.freshness.since : undefined,
  );

  const away = link === undefined ? null : readLinkNotices(link, false).composer;
  const lostAWhile = useDebouncedValue(away !== null, OUTAGE_GRACE_MS);
  const staleAWhile = useDebouncedValue(staleSince !== undefined, OUTAGE_GRACE_MS);

  const questions = useQuestionDock(sessionId);
  const pluginCatalog = usePluginCatalog(sessionId);
  const modes = useSessionModes(sessionId, pluginCatalog.data?.settings);
  const showsModes = questions === undefined && surface !== "side-chat";
  const floating = floatingMount !== null;
  const [portal] = useState(() => {
    const host = document.createElement("div");
    host.style.display = "contents";

    return host;
  });
  const inlineSlot = useRef<HTMLDivElement | null>(null);

  const [attachInlineSlot] = useState(() => (slot: HTMLDivElement | null): void => {
    inlineSlot.current = slot;

    if (slot === null) {
      portal.remove();

      return;
    }

    slot.append(portal);
  });

  const focusAfterMove = useRef(false);
  const cwd = folder?.path;
  const activity = useSessionActivity(floating ? sessionId : undefined, cwd);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- moves the portal host between DOM mounts before paint
  useLayoutEffect(() => {
    const destination = floatingMount ?? inlineSlot.current;

    if (destination === null || portal.parentElement === destination) return;
    destination.append(portal);

    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    composer.editor()?.focus({ preventScroll: true });
  }, [composer, floatingMount, portal]);

  const suggestionCatalog = composerSource(
    pluginCatalog.data && {
      ...pluginCatalog.data,
      commands: pluginCatalog.data.commands.filter(
        (command) => surface !== "side-chat" || command.name !== SIDECHAT_COMMAND.name,
      ),
    },
    pluginCatalog.isError,
  );

  const mentions = useMentionFiles(folder, true);
  const mentionFiles = composerSource(mentions.data, mentions.isError);

  const notify = (notice: ComposerNotice | null): void => {
    dispatch({ kind: "notice", notice });
  };

  const notifyFailure =
    (action: string) =>
    (cause: unknown): void =>
      notify(errorNotice(`Couldn't ${action}: ${errorMessage(cause)}`));

  useMountEffect(() => {
    const show = (): void => setDraft(viewStore.readSession(sessionId).draft);

    const leave = viewStore.subscribeDraft(sessionId, () => {
      show();
      dispatch({ kind: "draft-changed" });
    });

    show();
    dispatch({ kind: "shown" });

    return () => {
      leave();
      dispatch({ kind: "closed" });
    };
  });

  const attachInput = (handle: ComposerEditorHandle | null) => {
    composer.attach(handle);
    inputRef?.(handle);
  };

  const addFiles = async (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    if (!dispatch({ kind: "files" })) {
      return "Finish editing the message, then attach the image again.";
    }

    return takeFiles({
      files,
      editor: composer.editor(),
      signal,
      step: (event) => dispatch({ kind: "intake", event }),
      attach: (taken) => dispatch({ kind: "attached", attachments: taken }),
    });
  };

  const send = async (
    submission: ComposerSubmission,
    delivery: Delivery,
    document: ComposerDocumentState,
  ): Promise<void> => {
    const submittingTab = windowTabs.paneTabId();
    const receipt = asId<"receipt">(crypto.randomUUID());
    const chat = steer?.session ?? sessionId;

    const plan = planSubmission({
      submission,
      attachments,
      commands: await draftCommands(chat, submission.text),
      delivery,
    });

    if (plan.kind === "empty") return;

    if (plan.kind === "kept") {
      notify(errorNotice(plan.message));

      return;
    }

    const live = await connected();
    windowTabs.dispatch({ kind: "keep-tab", tabId: submittingTab });
    dispatch({ kind: "sent", document, attachments, receipt });
    const sending = await deliver(live, chat, plan, receipt);

    if (sending.journaled) dispatch({ kind: "handed-off", receipt });

    void sending.ended.then((end) => {
      viewStore.updateDraft(sessionId, (current) =>
        endedDraft(handedOff(current, receipt), end, { text: document.text, attachments }),
      );

      if (end.kind === "refused") viewStore.persist();

      if (end.kind !== "sent") return;

      if (end.note !== undefined) notify({ kind: "command", message: end.note, restore: null });
      sessionActions.restore(chat);

      if (steer === undefined) transcript.end();
    });
  };

  const moveToNewChat = (): void => {
    const moved = composer.editor()?.readDocument();

    if (moved === undefined) return;

    windowTabs.newChat({
      folder: cwd,
      composer: {
        draft: moved.text,
        attachments,
        selectionStart: moved.selectionStart,
        selectionEnd: moved.selectionEnd,
      },
    });
    dispatch({ kind: "moved" });
  };

  const abort = (): void => {
    if (!stopping) stopChat(sessionId).catch(notifyFailure("stop the response"));
  };

  const queue = usePendingRows(sessionId, pending);

  const emptyEnterSteers =
    questions === undefined &&
    target === null &&
    draftEmpty(shownView.draft, attachments.length) &&
    queue.steerNext !== undefined;

  const dock = (
    <div ref={attachTranscriptDock} {...props(composerStyles.dock)}>
      <div
        data-composer-region
        {...props(
          composerStyles.region,
          floating && composerStyles.regionFloating,
          surface === "side-chat" && composerStyles.regionSideChat,
        )}
      >
        <div {...props(composerStyles.inputStack)}>
          <div {...props(composerStyles.preComposerOverlay)}>
            <div {...props(composerStyles.preComposerStack)}>
              <Notice
                notice={
                  feedback && {
                    role: feedback.kind === "error" ? "alert" : "status",
                    icon:
                      feedback.kind === "error"
                        ? "bubble-question"
                        : feedback.kind === "command"
                          ? "command"
                          : "sparkle",
                    message: feedback.message,
                  }
                }
              >
                {feedback !== null && feedback.restore !== null && (
                  <Button variant="ghost" onClick={() => dispatch({ kind: "restored" })}>
                    Restore Draft
                  </Button>
                )}
                <Button
                  iconOnly
                  icon="x"
                  aria-label="Dismiss notification"
                  onClick={() => notify(null)}
                />
              </Notice>
              <Notice
                notice={
                  away !== null && lostAWhile
                    ? { role: away.role, icon: "refresh", message: away.text }
                    : staleSince !== undefined && staleAWhile
                      ? {
                          role: "status",
                          icon: "clock",
                          message: `Chat last updated at ${new Date(staleSince).toLocaleTimeString(
                            undefined,
                            { hour: "numeric", minute: "2-digit" },
                          )}.`,
                        }
                      : null
                }
              />
              <ComposerQueue
                pending={pending}
                unsent={unsent}
                expired={expired}
                queue={queue}
                editingId={target === null ? undefined : target.message.id}
                editBlock={editBlock(draft, questions !== undefined)}
                enterSteers={emptyEnterSteers}
                onEdit={(message) =>
                  dispatch({ kind: "edit", message, asking: questions !== undefined })
                }
                onRemoveUnsent={(row) =>
                  void stopReceipt(sessionId, row).catch(notifyFailure("remove the message"))
                }
                onResend={(row) =>
                  void resendMessage(sessionId, row.id).catch(notifyFailure("send the message"))
                }
                onEditBlocked={(message) => notify({ kind: "status", message, restore: null })}
                onReturn={() => composer.editor()?.focus({ preventScroll: true })}
              />
            </div>
            <div {...props(composerStyles.preComposerPills)}>
              <QuestionDockContext value={questions}>{backgroundWork?.content}</QuestionDockContext>
              {floating ? (
                <>
                  {liveRun !== undefined && (
                    <span {...props(text.base, composerStyles.floatingStatus)}>
                      <TaskMark state={mark} />
                      <span {...props(truncate, composerStyles.shrink, markerStyles.shimmer)}>
                        {mark === "waiting" ? taskLabel(mark) : (activity ?? PLANNING_LABEL)}
                      </span>
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    pill
                    onClick={() => {
                      focusAfterMove.current = true;
                      workbench.dispatch(workbenchViewKey(cwd), { kind: "show-chat" });
                    }}
                  >
                    Show Chat
                  </Button>
                </>
              ) : (
                <TranscriptButton />
              )}
            </div>
          </div>
          <ComposerFrame
            surface={surface}
            placeholder={steer === undefined ? "Add a follow-up" : `Message ${steer.title}`}
            floating={floating}
            disabled={questions?.pending === true || questions?.settled === true || savingEdit}
            onStop={liveRun === undefined ? undefined : abort}
            stopping={stopping}
            runningMessagePreference={runningMessagePreference}
            modes={showsModes ? modes : undefined}
            completeCommand={(name, prefix) =>
              connection().session(sessionId).completeCommand(name, prefix)
            }
            hasConversationContext
            inputRef={attachInput}
            onAttachmentRemove={(id) => dispatch({ kind: "detached", id })}
            {...(questions === undefined
              ? {
                  document: {
                    text: shownView.draft,
                    selectionStart: shownView.selectionStart,
                    selectionEnd: shownView.selectionEnd,
                  },
                  onDocumentChange: (document: ComposerDocumentState) =>
                    dispatch({ kind: "typed", document }),
                  onSubmit: target === null ? send : composer.save,
                  tray: backgroundWork?.tray,
                  onSteerQueued: queue.steerNext,
                  onRecall:
                    target === null
                      ? (direction: RecallDirection) =>
                          dispatch({
                            kind: "recall",
                            direction,
                            loaded: loadedPrompts(chatStore(sessionId).value),
                          })
                      : undefined,
                  suggestionCatalog,
                  mentionFiles,
                  attachments,
                  attachmentBusy: state.intake.reads !== 0,
                  attachmentError: state.intake.error,
                  onFilesSelected: addFiles,
                  onMoveToNewChat: target === null ? moveToNewChat : undefined,
                  editing:
                    target === null
                      ? undefined
                      : {
                          kind: "queued" as const,
                          delivery: target.message.delivery,
                          onCancel: () => dispatch({ kind: "edit-cancelled" }),
                        },
                  model: <SessionModelChip sessionId={sessionId} />,
                }
              : {
                  answering: true,
                  document: questions.document,
                  onDocumentChange: questions.changeDocument,
                  onSubmit: async (
                    _submission: ComposerSubmission,
                    _delivery: Delivery,
                    document: ComposerDocumentState,
                  ) => {
                    await questions.advance(document);
                  },
                  tray: { open: true, close: () => void questions.dismiss() },
                })}
          />
          {!floating && surface === "follow-up" && (
            <ComposerFooter sessionId={sessionId} active={active} />
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div ref={attachInlineSlot} {...props(composerStyles.portalSlot)} />
      {createPortal(dock, portal)}
      {fileDropRoot !== undefined && fileDropRoot !== null && (
        <FileDrop element={fileDropRoot} onFiles={(files) => void addFiles(files)} />
      )}
    </>
  );
}

function Notice({
  notice,
  children,
}: {
  readonly notice: {
    readonly role: "alert" | "status";
    readonly icon: IconName;
    readonly message: string;
  } | null;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Tray open={notice !== null}>
      {notice !== null && (
        <Tray.Header role={notice.role}>
          <Icon name={notice.icon} />
          <Tray.Title>{notice.message}</Tray.Title>
          {children}
        </Tray.Header>
      )}
    </Tray>
  );
}

function FileDrop({
  element,
  onFiles,
}: {
  readonly element: HTMLElement;
  readonly onFiles: (files: readonly ComposerFile[]) => void;
}): null {
  const drop = useEffectEvent(onFiles);

  useMountEffect(() => bindComposerFileDrop({ element, onFiles: drop }));

  return null;
}
