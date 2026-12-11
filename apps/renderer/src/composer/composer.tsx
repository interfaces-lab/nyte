import type {
  ExtensionsListed,
  IdChat,
  IdEntry,
  ModelsView,
  ResourcesCatalog,
  StoreDelivery,
  StoreItem,
  StoreModel,
  StoreThinking,
  WorkspaceBranch,
  WorkspaceRepository,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { TaskMark, taskLabel } from "../components/task-mark.tsx";
import type { TaskState } from "../components/task-mark.tsx";
import { useDebouncedValue } from "../lib/use-debounced-value.ts";
import { catalogFromModelsView, sessionModel } from "../models/model-picker-state.ts";
import type { ModelMode, PickerCatalog } from "../models/model-picker-state.ts";
import type { MentionFile, MessageReference } from "../references/message-references.ts";
import type {
  ComposerContentPart,
  ComposerDocumentState,
  ComposerSubmission,
} from "./composer-document.ts";
import {
  emptySessionDraft,
  endedDraft,
  errorNotice,
  errorText,
  handedOff,
  leftDraft,
  loadSavedDraft,
  openedEdit,
  refusalMessage,
  restoredDraft,
  saveChatDraft,
  shownDraft,
  shownNotice,
  textView,
  typedDraft,
  updateShown,
} from "./composer-draft.ts";
import type {
  ComposerImageAttachment,
  ComposerNotice,
  ComposerViewState,
  SessionDraft,
} from "./composer-draft.ts";
import type { ComposerEditorHandle } from "./composer-editor.tsx";
import { bindComposerFileDrop } from "./composer-file-drop.ts";
import type { ComposerFile } from "./composer-file-drop.ts";
import { nextIntake, NO_INTAKE, takeFiles } from "./composer-files.ts";
import { ComposerFooter } from "./composer-footer.tsx";
import { ComposerFrame } from "./composer-frame.tsx";
import type { ComposerSurface } from "./composer-frame.tsx";
import { draftEmpty } from "./composer-keys.ts";
import type { RecallDirection, RunningMessagePreference } from "./composer-keys.ts";
import { SessionModelChip } from "./composer-model-chip.tsx";
import { readModes } from "./composer-modes.tsx";
import type { ComposerModes, ModeSetting } from "./composer-modes.tsx";
import { planEdit, planSubmission } from "./composer-plan.ts";
import { ComposerQueue, usePendingRows } from "./composer-queue.tsx";
import type { UnsentQueueItem } from "./composer-queue.tsx";
import { composerSource } from "./composer-suggestions.tsx";
import type {
  CommandCompletionOption,
  ComposerSuggestionCatalog,
} from "./composer-suggestions.tsx";
import { Tray } from "./composer-tray.tsx";
import { composerStyles } from "./composer.stylex.ts";
import { commandFromListed } from "./plugin-command.ts";
import type { ComposerCommand, ParsedPluginCommand } from "./plugin-command.ts";
import { folderBasename } from "./workspace-context.tsx";

export { composerKeyIntent } from "./composer-keys.ts";
export type { ComposerKeyIntent, ComposerKeyLike } from "./composer-keys.ts";
export { folderBasename } from "./workspace-context.tsx";

const OUTAGE_GRACE_MS = 1500;
const PLANNING_LABEL = "Planning…";
const EMPTY_ITEMS: readonly StoreItem[] = [];
const EMPTY_UNSENT: readonly UnsentQueueItem[] = [];
const EMPTY_COMMANDS: readonly (ExtensionsListed | ComposerCommand)[] = [];
const EMPTY_HISTORY: readonly string[] = [];

export interface ComposerSendInput {
  readonly text: string;
  readonly delivery: StoreDelivery;
  readonly references: readonly MessageReference[];
  readonly parts: readonly ComposerContentPart[];
  readonly attachments: readonly ComposerImageAttachment[];
}

export type ComposerInputRef =
  | RefObject<HTMLTextAreaElement | null>
  | RefObject<ComposerEditorHandle | null>
  | ((element: ComposerEditorHandle | null) => void);

export interface ComposerProps {
  readonly chatId: IdChat | undefined;
  readonly folder?: string;
  readonly running: boolean;
  readonly stopping?: boolean;
  readonly disabled: boolean;
  readonly error?: string;
  readonly inputRef?: ComposerInputRef;
  readonly surface?: Exclude<ComposerSurface, "new-chat">;
  readonly placeholder?: string;
  readonly dockMode?: "inline" | "absolute";
  readonly pending?: readonly StoreItem[];
  readonly unsent?: readonly UnsentQueueItem[];
  readonly runningMessagePreference?: RunningMessagePreference;
  readonly modelsView?: ModelsView;
  readonly modelCatalog?: PickerCatalog;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly modelsLoading?: boolean;
  readonly modelsError?: boolean;
  readonly modelsRetrying?: boolean;
  readonly catalog?: ResourcesCatalog;
  readonly commands?: readonly (ExtensionsListed | ComposerCommand)[];
  readonly completeCommand?: (
    name: string,
    prefix: string,
  ) => Promise<readonly CommandCompletionOption[]>;
  readonly mentionFiles?: readonly MentionFile[];
  readonly mentionFilesStatus?: "loading" | "error" | "ready";
  readonly openedFiles?: readonly string[];
  readonly modes?: ComposerModes;
  readonly modeSettings?: readonly ModeSetting[];
  readonly chosenModes?: Readonly<Record<string, boolean>>;
  readonly promptHistory?: readonly string[];
  readonly repository?: WorkspaceRepository;
  readonly branches?: readonly WorkspaceBranch[];
  readonly branchesLoading?: boolean;
  readonly branchesError?: string;
  readonly branchSwitchable?: boolean;
  readonly showEnvironment?: boolean;
  readonly environmentLabel?: string;
  readonly fileDropRoot?: HTMLElement | null;
  readonly resolveFilePath?: (file: File) => string;
  readonly backgroundWork?: {
    readonly content: ReactNode;
    readonly tray: { readonly open: boolean; readonly close: () => void };
  };
  readonly preComposerPills?: ReactNode;
  readonly floatingMount?: HTMLDivElement | null;
  readonly active?: boolean;
  readonly steer?: { readonly chatId: IdChat; readonly title: string };
  readonly statusMark?: TaskState;
  readonly activityLabel?: string;
  readonly awayNotice?: { readonly role: "alert" | "status"; readonly text: string } | null;
  readonly staleSince?: number;
  readonly initialDraft?: string;
  readonly persistDraft?: boolean;
  readonly onPickFolder?: () => void;
  readonly onSend: (input: ComposerSendInput) => void | Promise<void>;
  readonly onStop: () => void;
  readonly onSelectModel?: (
    model: StoreModel,
    thinking: StoreThinking,
    modes: readonly ModelMode[],
  ) => void;
  readonly onSelectThinking?: (thinking: StoreThinking) => void;
  readonly onToggleStarModel?: (model: StoreModel, starred: boolean) => void;
  readonly onRetryModels?: () => void;
  readonly onManageProviders?: () => void;
  readonly onSetModes?: (values: Readonly<Record<string, boolean>>) => void;
  readonly onLoadBranches?: () => Promise<readonly WorkspaceBranch[]>;
  readonly onCheckoutBranch?: (name: string) => void | Promise<unknown>;
  readonly onCreateBranch?: (name: string) => void | Promise<unknown>;
  readonly onOpenServerSettings?: () => void;
  readonly onRemoveInboxItem?: (id: IdEntry) => void | Promise<unknown>;
  readonly onReadInboxItem?: (item: StoreItem) => Promise<StoreItem>;
  readonly onEditInboxItem?: (item: StoreItem, next: ComposerSendInput) => void | Promise<unknown>;
  readonly onMoveInboxItem?: (id: IdEntry, after: IdEntry | null) => void | Promise<unknown>;
  readonly onDeliverInbox?: () => void | Promise<unknown>;
  readonly onSteerInboxItem?: (item: StoreItem) => void | Promise<unknown>;
  readonly onResendInboxItem?: (item: StoreItem) => void | Promise<unknown>;
  readonly onRunCommand?: (
    command: ParsedPluginCommand,
    delivery: StoreDelivery,
  ) => void | Promise<string | undefined | void>;
  readonly onMoveToNewChat?: (draft: ComposerViewState) => void;
  readonly onShowChat?: () => void;
}

function normalizeCommand(entry: ExtensionsListed | ComposerCommand): ComposerCommand {
  if ("takes_text" in entry) return commandFromListed(entry);
  if ("takesText" in entry || "completes" in entry) return entry;

  return commandFromListed({
    name: entry.name,
    description: entry.description,
    source: entry.source ?? "",
    ...(entry.hint === undefined ? {} : { hint: entry.hint }),
  });
}

function assignInputRef(
  target: ComposerInputRef | undefined,
  handle: ComposerEditorHandle | null,
): void {
  if (target === undefined) return;

  if (typeof target === "function") {
    target(handle);

    return;
  }

  Object.assign(target, { current: handle?.readElement() ?? null });
}

export function Composer({
  chatId,
  folder,
  running,
  stopping = false,
  disabled,
  error,
  inputRef,
  surface = "follow-up",
  placeholder,
  dockMode = "inline",
  pending = EMPTY_ITEMS,
  unsent = EMPTY_UNSENT,
  runningMessagePreference = "steer",
  modelsView,
  modelCatalog,
  model,
  thinking,
  modelsLoading = false,
  modelsError = false,
  modelsRetrying = false,
  catalog,
  commands = EMPTY_COMMANDS,
  completeCommand,
  mentionFiles,
  mentionFilesStatus,
  openedFiles,
  modes: modesProp,
  modeSettings,
  chosenModes,
  promptHistory = EMPTY_HISTORY,
  repository,
  branches,
  branchesLoading,
  branchesError,
  branchSwitchable = true,
  showEnvironment,
  environmentLabel,
  fileDropRoot,
  resolveFilePath,
  backgroundWork,
  preComposerPills,
  floatingMount = null,
  active = false,
  steer,
  statusMark,
  activityLabel,
  awayNotice = null,
  staleSince,
  initialDraft,
  persistDraft = initialDraft === undefined,
  onPickFolder,
  onSend,
  onStop,
  onSelectModel,
  onSelectThinking,
  onToggleStarModel,
  onRetryModels,
  onManageProviders,
  onSetModes,
  onLoadBranches,
  onCheckoutBranch,
  onCreateBranch,
  onOpenServerSettings,
  onRemoveInboxItem,
  onReadInboxItem,
  onEditInboxItem,
  onMoveInboxItem,
  onDeliverInbox,
  onSteerInboxItem,
  onResendInboxItem,
  onRunCommand,
  onMoveToNewChat,
  onShowChat,
}: ComposerProps): ReactElement {
  const [draft, setDraft] = useState<SessionDraft>(() =>
    emptySessionDraft(initialDraft ?? (persistDraft ? loadSavedDraft(chatId) : "")),
  );
  const [intake, setIntake] = useState(NO_INTAKE);
  const [savingEdit, setSavingEdit] = useState(false);
  const [recallIndex, setRecallIndex] = useState(-1);
  const savedBeforeRecall = useRef<ComposerViewState | null>(null);
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const activeChatRef = useRef(chatId);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- restores the per-chat draft when switching chats
  useEffect(() => {
    if (activeChatRef.current === chatId) return;
    activeChatRef.current = chatId;
    setRecallIndex(-1);
    savedBeforeRecall.current = null;
    setIntake(NO_INTAKE);
    setDraft(emptySessionDraft(initialDraft ?? (persistDraft ? loadSavedDraft(chatId) : "")));
  }, [chatId, initialDraft, persistDraft]);

  const resolvedCatalog = modelCatalog ?? catalogFromModelsView(modelsView);
  const resolvedModel = sessionModel(resolvedCatalog, { model, thinking });
  const effectivePreference: RunningMessagePreference = resolvedModel.steers
    ? runningMessagePreference
    : "queue";

  const shownView = shownDraft(draft);
  const attachments = shownView.attachments;
  const feedback = shownNotice(draft);
  const target = draft.edit;
  const lostAWhile = useDebouncedValue(awayNotice !== null, OUTAGE_GRACE_MS);
  const staleAWhile = useDebouncedValue(staleSince !== undefined, OUTAGE_GRACE_MS);

  const modes: ComposerModes | undefined =
    modesProp ??
    (modeSettings !== undefined && onSetModes !== undefined
      ? { modes: readModes(modeSettings, chosenModes), set: onSetModes }
      : undefined);

  const floating = floatingMount !== null;
  const [portal] = useState(() => {
    if (typeof document === "undefined") return null;
    const host = document.createElement("div");
    host.style.display = "contents";

    return host;
  });
  const inlineSlot = useRef<HTMLDivElement | null>(null);
  const focusAfterMove = useRef(false);

  const [attachInlineSlot] = useState(() => (slot: HTMLDivElement | null): void => {
    inlineSlot.current = slot;

    if (portal === null) return;

    if (slot === null) {
      portal.remove();

      return;
    }

    slot.append(portal);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- moves portal host between inline and floating mounts before paint
  useLayoutEffect(() => {
    if (portal === null) return;
    const destination = floatingMount ?? inlineSlot.current;

    if (destination === null || portal.parentElement === destination) return;
    destination.append(portal);

    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    editorRef.current?.focus({ preventScroll: true });
  }, [floatingMount, portal]);

  const normalizedCommands = commands.map(normalizeCommand);

  const suggestionCatalog: ComposerSuggestionCatalog = {
    status: "ready",
    data: {
      commands: normalizedCommands,
      skills: (catalog?.skills ?? []).map((skill) => ({
        name: skill.name,
        description: skill.description,
        path: skill.path,
        scope: skill.scope,
      })),
    },
  };

  const resolvedMentionFiles =
    mentionFilesStatus === "loading"
      ? ({ status: "loading" } as const)
      : mentionFilesStatus === "error"
        ? ({ status: "error" } as const)
        : composerSource(mentionFiles ?? [], false);

  const notify = (notice: ComposerNotice | null): void => {
    setDraft((current) => ({ ...current, notice }));
  };

  const notifyFailure =
    (action: string) =>
    (cause: unknown): void =>
      notify(errorNotice(`Couldn't ${action}: ${errorText(cause)}`));

  const attachInput = (handle: ComposerEditorHandle | null): void => {
    editorRef.current = handle;
    assignInputRef(inputRef, handle);
  };

  const updateDocument = (next: ComposerDocumentState): void => {
    setRecallIndex(-1);
    savedBeforeRecall.current = null;
    setDraft((current) => {
      const updated = typedDraft(current, next);

      if (persistDraft && current.edit === null) saveChatDraft(chatId, next.text);

      return updated;
    });
  };

  const addFiles = async (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    if (target !== null) {
      return "Finish editing the message, then attach the image again.";
    }

    return takeFiles({
      files,
      editor: editorRef.current,
      signal,
      resolveFilePath,
      step: (event) => setIntake((current) => nextIntake(current, event)),
      attach: (taken) =>
        setDraft((current) =>
          updateShown(current, (view) => ({
            ...view,
            attachments: [...view.attachments, ...taken],
          })),
        ),
    });
  };

  const send = async (
    submission: ComposerSubmission,
    delivery: StoreDelivery,
    document: ComposerDocumentState,
  ): Promise<void> => {
    const plan = planSubmission({
      submission,
      attachments,
      commands: { kind: "loaded", commands: normalizedCommands },
      delivery,
    });

    if (plan.kind === "empty") return;

    if (plan.kind === "kept") {
      notify(errorNotice(plan.message));

      return;
    }

    const receipt: IdEntry = `entry_${crypto.randomUUID()}`;
    setRecallIndex(-1);
    savedBeforeRecall.current = null;
    setDraft((current) => leftDraft(current, document, attachments, receipt));

    if (persistDraft) saveChatDraft(chatId, "");

    if (plan.kind === "command" && onRunCommand !== undefined) {
      try {
        const note = await onRunCommand(plan.command, plan.delivery);
        setDraft((current) => {
          const next = handedOff(current, receipt);

          return typeof note === "string" && note.length > 0
            ? { ...next, notice: { kind: "command", message: note, restore: null } }
            : next;
        });
      } catch (cause: unknown) {
        setDraft((current) =>
          endedDraft(
            handedOff(current, receipt),
            { kind: "refused", message: refusalMessage(cause) },
            { text: document.text, attachments },
          ),
        );
      }

      return;
    }

    try {
      await onSend({
        text: submission.text.trim(),
        delivery: plan.delivery,
        references: submission.references,
        parts: submission.parts,
        attachments,
      });
      setDraft((current) => handedOff(current, receipt));
    } catch (cause: unknown) {
      setDraft((current) => {
        const restored = endedDraft(
          handedOff(current, receipt),
          { kind: "refused", message: refusalMessage(cause) },
          { text: document.text, attachments },
        );

        if (persistDraft) saveChatDraft(chatId, restored.composer.draft);

        return restored;
      });
    }
  };

  const openEdit = async (item: StoreItem): Promise<void> => {
    try {
      const full = onReadInboxItem === undefined ? item : await onReadInboxItem(item);
      if (activeChatRef.current !== chatId) return;
      if (full.clipped) throw new Error("Couldn't load the entire message.");
      setDraft((current) => (current.edit === null ? openedEdit(current, full) : current));
    } catch (cause: unknown) {
      if (activeChatRef.current === chatId) notifyFailure("read the queued message")(cause);
    }
  };

  const saveEdit = async (
    submission: ComposerSubmission,
    delivery: StoreDelivery,
  ): Promise<void> => {
    if (target === null) return;

    const plan = planEdit({
      submission,
      attachments,
      files: target.item.files ?? [],
      commands: { kind: "loaded", commands: normalizedCommands },
      delivery,
    });

    if (plan.kind === "empty") return;

    if (plan.kind === "kept") {
      notify(errorNotice(plan.message));

      return;
    }

    if (onEditInboxItem === undefined) {
      setDraft((current) => ({ ...current, edit: null }));

      return;
    }

    setSavingEdit(true);

    try {
      await onEditInboxItem(target.item, {
        text: submission.text.trim(),
        delivery: plan.delivery,
        references: submission.references,
        parts: submission.parts,
        attachments,
      });
      setDraft((current) => ({ ...current, edit: null, notice: null }));
    } catch (cause: unknown) {
      notifyFailure("update the queued message")(cause);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRecall = (direction: RecallDirection): boolean => {
    if (promptHistory.length === 0) return false;

    if (direction === "older") {
      const nextIndex = Math.min(promptHistory.length - 1, recallIndex + 1);

      if (nextIndex === recallIndex) return false;

      if (recallIndex === -1) savedBeforeRecall.current = draft.composer;
      const recalled = promptHistory[nextIndex];

      if (recalled === undefined) return false;
      setRecallIndex(nextIndex);
      setDraft((current) => ({ ...current, composer: textView(recalled) }));

      return true;
    }

    if (recallIndex < 0) return false;
    const nextIndex = recallIndex - 1;
    setRecallIndex(nextIndex);

    if (nextIndex === -1) {
      const restored = savedBeforeRecall.current ?? textView("");
      savedBeforeRecall.current = null;
      setDraft((current) => ({ ...current, composer: restored }));

      return true;
    }

    const recalled = promptHistory[nextIndex];

    if (recalled === undefined) return false;
    setDraft((current) => ({ ...current, composer: textView(recalled) }));

    return true;
  };

  const moveToNewChat = (): void => {
    if (onMoveToNewChat === undefined) return;
    const moved = editorRef.current?.readDocument();

    if (moved === undefined) return;
    onMoveToNewChat({
      draft: moved.text,
      attachments,
      selectionStart: moved.selectionStart,
      selectionEnd: moved.selectionEnd,
    });
    setDraft((current) => ({ ...current, composer: textView("") }));

    if (persistDraft) saveChatDraft(chatId, "");
  };

  const abort = (): void => {
    if (!stopping) onStop();
  };

  const queue = usePendingRows({
    pending,
    onSteerItem: onSteerInboxItem,
    onDeliverInbox,
    onRemoveInboxItem,
    onMoveInboxItem,
  });

  const emptyEnterSteers =
    target === null &&
    draftEmpty(shownView.draft, attachments.length) &&
    queue.steerNext !== undefined;

  const canPickFolder = chatId === undefined && onPickFolder !== undefined;
  const folderName = folderBasename(folder);
  const errorBanner = error !== undefined && error.length > 0 ? error : undefined;

  const dock = (
    <div {...props(dockMode === "absolute" ? composerStyles.dock : composerStyles.dockInline)}>
      <div
        data-composer-region=""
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
                  errorBanner !== undefined
                    ? { role: "alert", icon: "bubble-question", message: errorBanner }
                    : feedback === null
                      ? null
                      : {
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
                {errorBanner === undefined && feedback !== null && feedback.restore !== null && (
                  <Button
                    variant="ghost"
                    onClick={() => setDraft((current) => restoredDraft(current))}
                  >
                    Restore Draft
                  </Button>
                )}
                {errorBanner === undefined && feedback !== null && (
                  <Button
                    iconOnly
                    icon="x"
                    aria-label="Dismiss notification"
                    onClick={() => notify(null)}
                  />
                )}
              </Notice>
              <Notice
                notice={
                  awayNotice !== null && lostAWhile
                    ? { role: awayNotice.role, icon: "refresh", message: awayNotice.text }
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
                queue={queue}
                editingId={target === null ? undefined : target.item.id}
                editBlock={target !== null ? "editing" : null}
                enterSteers={emptyEnterSteers}
                onEdit={onEditInboxItem === undefined ? undefined : (item) => void openEdit(item)}
                onRemoveUnsent={
                  onRemoveInboxItem === undefined
                    ? undefined
                    : (item) =>
                        void Promise.resolve(onRemoveInboxItem(item.id)).catch(
                          notifyFailure("remove the message"),
                        )
                }
                onResend={
                  onResendInboxItem === undefined
                    ? undefined
                    : (item) =>
                        void Promise.resolve(onResendInboxItem(item)).catch(
                          notifyFailure("send the message"),
                        )
                }
                onEditBlocked={(message) => notify({ kind: "status", message, restore: null })}
                onReturn={() => editorRef.current?.focus({ preventScroll: true })}
              />
            </div>
            {(backgroundWork?.content !== undefined ||
              floating ||
              preComposerPills !== undefined) && (
              <div {...props(composerStyles.preComposerPills)}>
                {backgroundWork?.content}
                {floating ? (
                  <>
                    {running && statusMark !== undefined && (
                      <span {...props(text.base, composerStyles.floatingStatus)}>
                        <TaskMark state={statusMark} />
                        <span {...props(truncate, composerStyles.shrink)}>
                          {statusMark === "waiting"
                            ? taskLabel(statusMark)
                            : (activityLabel ?? PLANNING_LABEL)}
                        </span>
                      </span>
                    )}
                    {onShowChat !== undefined && (
                      <Button
                        size="sm"
                        variant="outline"
                        pill
                        onClick={() => {
                          focusAfterMove.current = true;
                          onShowChat();
                        }}
                      >
                        Show Chat
                      </Button>
                    )}
                  </>
                ) : (
                  preComposerPills
                )}
              </div>
            )}
          </div>
          <ComposerFrame
            surface={surface}
            placeholder={
              placeholder ?? (steer === undefined ? "Add a follow-up" : `Message ${steer.title}`)
            }
            floating={floating}
            disabled={disabled || savingEdit}
            onStop={running ? abort : undefined}
            stopping={stopping}
            runningMessagePreference={effectivePreference}
            modes={surface === "side-chat" ? undefined : modes}
            completeCommand={completeCommand}
            hasConversationContext
            root={folder}
            openedFiles={openedFiles}
            inputRef={attachInput}
            document={{
              text: shownView.draft,
              selectionStart: shownView.selectionStart,
              selectionEnd: shownView.selectionEnd,
            }}
            onDocumentChange={updateDocument}
            onSubmit={target === null ? send : saveEdit}
            tray={backgroundWork?.tray}
            onSteerQueued={queue.steerNext}
            onRecall={target === null && promptHistory.length > 0 ? handleRecall : undefined}
            suggestionCatalog={suggestionCatalog}
            mentionFiles={resolvedMentionFiles}
            attachments={attachments}
            keptFiles={target?.item.files}
            attachmentBusy={intake.reads !== 0}
            attachmentError={intake.error}
            onFilesSelected={addFiles}
            onAttachmentRemove={(id) =>
              setDraft((current) =>
                updateShown(current, (view) => ({
                  ...view,
                  attachments: view.attachments.filter((attachment) => attachment.id !== id),
                })),
              )
            }
            onMoveToNewChat={
              target === null && onMoveToNewChat !== undefined ? moveToNewChat : undefined
            }
            editing={
              target === null
                ? undefined
                : {
                    kind: "queued",
                    delivery: target.item.delivery,
                    onCancel: () => setDraft((current) => ({ ...current, edit: null })),
                  }
            }
            model={
              resolvedCatalog !== undefined || modelsLoading || modelsError ? (
                <SessionModelChip
                  catalog={resolvedCatalog}
                  model={model}
                  thinking={thinking}
                  loading={modelsLoading}
                  error={modelsError}
                  retrying={modelsRetrying}
                  onSelectModel={onSelectModel}
                  onSelectThinking={onSelectThinking}
                  onToggleStarModel={onToggleStarModel}
                  onRetryModels={onRetryModels}
                  onManageProviders={onManageProviders}
                />
              ) : canPickFolder ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="folder"
                  type="button"
                  disabled={disabled}
                  data-testid="folder-picker"
                  onClick={onPickFolder}
                >
                  <span {...props(truncate)}>{folderName ?? "Choose folder"}</span>
                </Button>
              ) : folderName !== undefined ? (
                <span title={folder} data-testid="folder-label" {...props(text.sm, truncate)}>
                  {folderName}
                </span>
              ) : undefined
            }
          />
          {!floating &&
            surface === "follow-up" &&
            (repository !== undefined || showEnvironment) && (
              <ComposerFooter
                active={active}
                folder={folder}
                repository={repository}
                branches={branches}
                branchesLoading={branchesLoading}
                branchesError={branchesError}
                branchSwitchable={branchSwitchable}
                showEnvironment={showEnvironment}
                environmentLabel={environmentLabel}
                onLoadBranches={onLoadBranches}
                onCheckoutBranch={onCheckoutBranch}
                onCreateBranch={onCreateBranch}
                onOpenServerSettings={onOpenServerSettings}
              />
            )}
        </div>
      </div>
    </div>
  );

  if (portal === null) {
    return (
      <>
        {dock}
        {fileDropRoot !== undefined && fileDropRoot !== null && (
          <FileDrop element={fileDropRoot} onFiles={(files) => void addFiles(files)} />
        )}
      </>
    );
  }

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
