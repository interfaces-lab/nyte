import type {
  ModelsView,
  StoreDelivery,
  StoreFile,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, ReactElement, ReactNode, Ref } from "react";
import { flushSync } from "react-dom";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { BlobImage } from "../images/blob-image.tsx";
import { ImagePreview } from "../images/image-preview.tsx";
import {
  carriesFiles,
  carriesWorkbenchFiles,
  droppedWorkbenchFiles,
  transferredFiles,
} from "./file-drop.ts";
import { mentionComposerFiles } from "./composer-files.ts";
import type { ReadingImage } from "./composer-files.ts";
import type { ComposerFile } from "./file-drop.ts";
import type { ComposerDocumentState } from "@nyte-ai/sdk/view";
import { ComposerEditor } from "./editor.tsx";
import type { ComposerEditorHandle } from "./editor.tsx";
import { ReceiveExcerpts } from "./receive-excerpts.tsx";
import {
  composerKey,
  draftEmpty,
  enterBehavior,
  runningPreference,
  submissionDelivery,
} from "./key-bindings.ts";
import type { KeySituation, SubmitAction } from "./key-bindings.ts";
import { useComposerSuggestions } from "./use-suggestions.tsx";
import type { ComposerMentionFiles, ComposerSuggestionCatalog } from "./use-suggestions.tsx";
import { composerStyles } from "./composer.stylex.ts";
import { messageParts } from "../shared/message-references.ts";
import type { MessageReference } from "../shared/message-references.ts";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { ComposerPicker } from "../models/picker.tsx";

const NO_SUGGESTIONS: ComposerSuggestionCatalog = {
  status: "ready",
  data: { commands: [], skills: [] },
};

const NO_FILES: ComposerMentionFiles = { status: "ready", data: [] };

export type ComposerVariant = "new-chat" | "follow-up" | "side-chat";

export type ComposerAttachment =
  | {
      readonly kind: "image";
      readonly id: string;
      readonly name: string;
      readonly previewUrl: string;
      readonly upload: StoreFile;
    }
  | {
      readonly kind: "file";
      readonly id: string;
      readonly name: string;
      readonly upload: StoreFile;
    };

export interface ComposerSubmitPayload {
  readonly text: string;
  readonly delivery: StoreDelivery;
  readonly attachments: readonly ComposerAttachment[];
}

export interface ComposerFocus {
  focus(options?: FocusOptions): void;
  takeFiles(files: readonly ComposerFile[]): void;
}

type ComposerEditing =
  | {
      readonly kind: "queued";
      readonly delivery: StoreDelivery;
      readonly onCancel: () => void;
    }
  | {
      readonly kind: "message";
      readonly onCancel: () => void;
    };

export interface ComposerProps {
  readonly variant: ComposerVariant;
  readonly document: ComposerDocumentState;
  readonly onDocumentChange: (document: ComposerDocumentState) => void;
  readonly onSubmit: (payload: ComposerSubmitPayload) => void | Promise<void>;
  readonly onRecall?: (direction: "older" | "newer") => boolean;
  /** Whether the composer shows a recalled prompt as it was sent. */
  readonly isRecalling?: () => boolean;
  readonly running?: boolean;
  readonly stopping?: boolean;
  /** The agent didn't confirm a stop, so the next one ends its processes. */
  readonly unresponsive?: boolean;
  readonly onStop?: () => void;
  readonly onSteerQueued?: () => void;
  readonly disabled?: boolean;
  readonly offline?: boolean;
  readonly modelsView?: ModelsView;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly onSelectModel?: (model: StoreModel, thinking: StoreThinking) => void;
  readonly onStarModel?: (model: StoreModel, starred: boolean) => void;
  readonly attachments?: readonly ComposerAttachment[];
  readonly keptFiles?: readonly StoreFile[];
  readonly onKeptFileRemove?: (file: StoreFile) => void;
  /** Images that are uploading, shown as they will be attached. */
  readonly reading?: readonly ReadingImage[];
  readonly attachmentError?: string;
  readonly onFilesSelected?: (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ) => Promise<string | undefined>;
  readonly onRemoveAttachment?: (id: string) => void;
  readonly suggestionCatalog?: ComposerSuggestionCatalog;
  readonly mentionFiles?: ComposerMentionFiles;
  readonly hasConversationContext?: boolean;
  readonly placeholder?: string;
  readonly folder?: string;
  readonly editing?: ComposerEditing;
  readonly inputRef?: Ref<ComposerFocus>;
  readonly answering?: boolean;
  readonly sendWaits?: string;
  readonly onStopAnswering?: () => void;
  /** What happens to a message sent now, when that isn't what it usually is. */
  readonly notice?: string | undefined;
  readonly receivesExcerpts?: boolean;
  readonly scope?: ReactNode;
}

export function Composer({
  variant,
  document,
  onDocumentChange,
  onSubmit,
  onRecall,
  isRecalling,
  running = false,
  stopping = false,
  unresponsive = false,
  onStop,
  onSteerQueued,
  disabled: closed = false,
  offline = false,
  modelsView,
  model,
  thinking,
  onSelectModel,
  onStarModel,
  attachments = [],
  keptFiles = [],
  onKeptFileRemove,
  reading = [],
  attachmentError,
  onFilesSelected,
  onRemoveAttachment,
  suggestionCatalog = NO_SUGGESTIONS,
  mentionFiles = NO_FILES,
  hasConversationContext = false,
  placeholder: shownPlaceholder,
  folder,
  editing,
  inputRef,
  answering = false,
  sendWaits: blocked,
  onStopAnswering,
  notice,
  receivesExcerpts = false,
  scope,
}: ComposerProps): ReactElement {
  const disabled = closed || offline;
  const frameRef = useRef<HTMLFormElement>(null);
  const areaRef = useRef<ComposerEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState<"files" | "mention">();
  const [editorNeedsExpansion, setEditorNeedsExpansion] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [focused, setFocused] = useState(false);
  const [references, setReferences] = useState<readonly MessageReference[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [refused, setRefused] = useState<string>();
  const claimed = useRef(false);
  const mac = getShellBridge().platform === "darwin";
  const [picker] = useState(() => ({ editor: () => areaRef.current?.readElement() }));

  const takeFiles = (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    const { mentions, attach } = mentionComposerFiles(files, (file) =>
      getShellBridge().pathForFile(file),
    );

    for (const mention of mentions) areaRef.current?.insertReference(mention);

    return onFilesSelected === undefined
      ? Promise.resolve(undefined)
      : onFilesSelected(attach, signal);
  };

  useImperativeHandle(inputRef, () => ({
    focus: (options) => areaRef.current?.focus(options),
    takeFiles: (files) => {
      if (!disabled) void takeFiles(files);
    },
  }));

  const attachmentBusy = reading.length > 0;
  const attached = attachments.length > 0 || keptFiles.length > 0;
  const commandsEnabled = !answering && editing === undefined && !attached;
  const newChat = variant === "new-chat";
  const sideChat = variant === "side-chat";
  const messageEdit = editing?.kind === "message";

  const suggestionMenu = useComposerSuggestions({
    editorRef: areaRef,
    anchorRef: frameRef,
    side: newChat || messageEdit ? "bottom" : "top",
    suggestionCatalog,
    mentionFiles,
    hasConversationContext,
    references,
    onCommand: commandsEnabled ? () => void submit("submit") : undefined,
    root: folder,
  });

  const canAttach = onFilesSelected !== undefined;

  const dropKind = (event: DragEvent): "files" | "mention" | undefined => {
    if (disabled) return undefined;

    if (canAttach && carriesFiles(event)) return "files";

    return carriesWorkbenchFiles(event) ? "mention" : undefined;
  };

  const holdsSubmission = (draft: string, held: readonly MessageReference[]): boolean =>
    draft.trim() !== "" || attached || held.some((reference) => reference.kind !== "mention");

  const hasSubmission = holdsSubmission(document.text, references);
  const sendWaits = closed
    ? undefined
    : offline
      ? "Wait for the server to answer"
      : attachmentBusy
        ? "Wait for the attachments to finish reading"
        : blocked !== undefined
          ? blocked
          : hasSubmission
            ? undefined
            : "Write a message first";
  const collapsed = !newChat && narrow && !focused && !messageEdit && !submitting;
  const expanded = !newChat && !collapsed && (editorNeedsExpansion || messageEdit);
  const compact = !newChat && !expanded;
  const followUpCard =
    !newChat &&
    !collapsed &&
    (expanded ||
      attached ||
      attachmentBusy ||
      attachmentError !== undefined ||
      notice !== undefined ||
      editing !== undefined ||
      answering);

  const send = enterBehavior(
    editing?.kind === "queued"
      ? { kind: "editing-queued", delivery: editing.delivery }
      : messageEdit
        ? { kind: "editing-message" }
        : answering
          ? { kind: "answering" }
          : running
            ? { kind: "running", preference: runningPreference(modelsView, model) }
            : { kind: "idle" },
    mac,
  );

  const placeholder =
    shownPlaceholder ??
    (newChat
      ? "Ask Nyte, or type / for skills and @ for context"
      : messageEdit
        ? "Edit message"
        : "Add a follow-up");

  const resizeEditor = useEffectEvent((): void => {
    const area = areaRef.current?.readElement();

    if (newChat || area === null || area === undefined) return;

    if (area.textContent.length === 0) {
      setEditorNeedsExpansion(false);

      return;
    }

    if (editorNeedsExpansion) return;

    const typography = getComputedStyle(area);

    const contentHeight =
      area.scrollHeight -
      Number.parseFloat(typography.paddingTop) -
      Number.parseFloat(typography.paddingBottom);

    if (contentHeight > Number.parseFloat(typography.lineHeight) * 1.5) {
      setEditorNeedsExpansion(true);
    }
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- observes frame and editor sizes before paint; the observer's first report arrives after the frame's own layout, so the first read forces none
  useLayoutEffect(() => {
    const area = areaRef.current?.readElement();
    const frame = frameRef.current;

    if (area === null || area === undefined || frame === null) return undefined;

    const measure = (): void => {
      setNarrow(frame.getBoundingClientRect().width < 320);
      resizeEditor();
    };

    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(area);
    observer.observe(frame);

    return () => observer.disconnect();
  }, [variant, editorNeedsExpansion]);

  const submit = async (action: SubmitAction): Promise<void> => {
    const area = areaRef.current;

    setRefused(hasSubmission ? sendWaits : undefined);

    if (disabled || claimed.current || attachmentBusy || area === null) return;

    if (blocked !== undefined) return;

    const submission = area.read();

    if (!holdsSubmission(submission.text, submission.references)) return;

    if (frameRef.current?.contains(window.document.activeElement)) {
      area.focus({ preventScroll: true });
    }

    const sent = messageParts(submission.text, { complete: true })
      .map((part) => {
        if (part.kind === "text") return part.text;
        return part.reference.kind === "clipboard" ? part.reference.body : part.source;
      })
      .join("")
      .trim();

    claimed.current = true;
    setSubmitting(true);

    return Promise.resolve(
      onSubmit({ text: sent, delivery: submissionDelivery(action, send.delivery), attachments }),
    ).finally(() => {
      claimed.current = false;
      setSubmitting(false);
    });
  };

  const keySituation = (from: KeySituation["from"]): KeySituation => {
    const shown = areaRef.current?.read();

    return {
      from,
      disabled,
      submitting,
      editing: editing !== undefined,
      empty:
        draftEmpty(shown?.text ?? document.text, attachments.length) &&
        (shown?.references ?? references).length === 0,
      steerQueued: onSteerQueued !== undefined,
      answering,
      menuOpen: suggestionMenu.open,
      canStop: running && onStop !== undefined && !stopping,
      canRecall: onRecall !== undefined,
      recalling: isRecalling?.() === true,
      canCycleMode: false,
    };
  };

  const mode = answering
    ? {
        says: "Answering the question",
        leaves: "Stop Answering",
        leave: onStopAnswering,
      }
    : editing?.kind === "queued"
      ? { says: "Editing queued message", leaves: "Cancel Editing", leave: editing.onCancel }
      : undefined;

  const modeIndicator =
    mode === undefined || collapsed ? undefined : (
      <div {...props(text.sm, composerStyles.editingIndicator)}>
        <Icon name="pencil" size="sm" />
        <span role="status" {...props(truncate, composerStyles.queuedText)}>
          {mode.says}
        </span>
        <Button
          size="xs"
          iconOnly
          icon="x"
          aria-label={mode.leaves}
          title={`${mode.leaves} (Esc)`}
          disabled={submitting}
          onClick={() => {
            mode.leave?.();
            areaRef.current?.focus({ preventScroll: true });
          }}
        />
      </div>
    );

  const note = [
    text.sm,
    composerStyles.attachmentNote,
    newChat && attachments.length === 0 && composerStyles.attachmentNoteNewChat,
  ];

  return (
    <form
      data-composer-frame={variant}
      ref={frameRef}
      aria-label="Message"
      onFocus={() => setFocused(true)}
      onBlur={(event) => setFocused(event.currentTarget.contains(event.relatedTarget))}
      onKeyDown={(event) => {
        if (composerKey(keySituation("form"), event.nativeEvent).kind !== "cancel-edit") return;
        event.preventDefault();
        event.stopPropagation();
        editing?.onCancel();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit("submit");
      }}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragging(dropKind(event));
      }}
      onDragOver={(event) => {
        event.preventDefault();
        const kind = dropKind(event);
        event.dataTransfer.dropEffect =
          kind === "files" ? "copy" : kind === "mention" ? "move" : "none";

        if (kind !== undefined) setDragging(kind);
      }}
      onDragLeave={(event) => {
        const nextTarget = event.relatedTarget;

        if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
        setDragging(undefined);
      }}
      onDropCapture={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(undefined);
        const kind = dropKind(event);
        const files = kind === "mention" ? droppedWorkbenchFiles(event) : [];

        if (kind === "files") void takeFiles(transferredFiles(event.dataTransfer));
        else if (files.length > 0) {
          areaRef.current?.dropReferences(
            files.map((file) => ({ kind: "file", file })),
            event.clientX,
            event.clientY,
          );
        }
      }}
      onDragEnd={() => setDragging(undefined)}
      {...props(
        dragging && intent.primary,
        composerStyles.frame,
        hairline.controlRing,
        newChat && composerStyles.frameNewChat,
        compact && composerStyles.frameFollowUpCompact,
        followUpCard && composerStyles.frameFollowUpExpanded,
        messageEdit && composerStyles.frameMessageEdit,
        dragging && composerStyles.frameDragging,
      )}
    >
      {receivesExcerpts && <ReceiveExcerpts input={areaRef} />}
      {dragging === "files" && <span aria-hidden="true" {...props(composerStyles.dropGuard)} />}
      {canAttach && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          disabled={disabled}
          tabIndex={-1}
          hidden
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? [], (file) => ({
              file,
              kind: "file" as const,
            }));

            event.currentTarget.value = "";

            if (picked.length > 0) void takeFiles(picked);
          }}
        />
      )}
      {modeIndicator}
      {!collapsed && (attached || attachmentBusy) && (
        <ul
          aria-label="Attachments"
          {...props(
            composerStyles.attachments,
            newChat && composerStyles.attachmentsNewChat,
            messageEdit && composerStyles.attachmentsMessageEdit,
          )}
        >
          {keptFiles.map((file) => (
            <li key={file.path} {...props(surfaceTheme.gray, composerStyles.attachment)}>
              {file.mime.startsWith("image/") ? (
                <BlobImage file={file} compact={!messageEdit} />
              ) : (
                <span title={file.name} {...props(text.sm, composerStyles.attachmentFile)}>
                  <Icon name="file" size="sm" />
                  <span {...props(truncate)}>{file.name}</span>
                </span>
              )}
              {onKeptFileRemove !== undefined && (
                <span {...props(composerStyles.attachmentRemove)}>
                  <Button
                    size="2xs"
                    variant="solid"
                    pill
                    iconOnly
                    icon="x"
                    aria-label={`Remove ${file.name}`}
                    disabled={disabled}
                    onClick={() => onKeptFileRemove(file)}
                  />
                </span>
              )}
            </li>
          ))}
          {attachments.map((attachment) => (
            <li key={attachment.id} {...props(surfaceTheme.gray, composerStyles.attachment)}>
              {attachment.kind === "image" ? (
                <ImagePreview
                  src={attachment.previewUrl}
                  name={attachment.name}
                  compact={!messageEdit}
                  markup={
                    onFilesSelected === undefined || onRemoveAttachment === undefined
                      ? undefined
                      : {
                          label: "Replace Attachment",
                          apply: async (file, signal) => {
                            const error = await onFilesSelected([{ file, kind: "file" }], signal);

                            if (error !== undefined) throw new Error(error);
                            onRemoveAttachment(attachment.id);
                            areaRef.current?.focus();

                            return areaRef.current?.readElement() ?? undefined;
                          },
                        }
                  }
                />
              ) : attachment.upload.mime.startsWith("image/") ? (
                <BlobImage file={attachment.upload} compact={!messageEdit} />
              ) : (
                <span {...props(text.sm, composerStyles.attachmentFile)}>
                  <Icon name="file" size="sm" />
                  <span {...props(truncate)}>{attachment.name}</span>
                </span>
              )}
              {onRemoveAttachment !== undefined && (
                <span {...props(composerStyles.attachmentRemove)}>
                  <Button
                    size="2xs"
                    variant="solid"
                    pill
                    iconOnly
                    icon="x"
                    aria-label={`Remove ${attachment.name}`}
                    disabled={disabled}
                    onClick={() => onRemoveAttachment(attachment.id)}
                  />
                </span>
              )}
            </li>
          ))}
          {reading.map((image) => (
            <li
              key={image.id}
              aria-busy="true"
              {...props(surfaceTheme.gray, composerStyles.attachment)}
            >
              <ImagePreview src={image.previewUrl} name={image.name} compact={!messageEdit} />
            </li>
          ))}
        </ul>
      )}
      {!collapsed && refused !== undefined && refused === sendWaits && !attachmentBusy && (
        <div role="status" {...props(note)}>
          {refused}
        </div>
      )}
      {!collapsed && notice !== undefined && (
        <div role="status" {...props(note)}>
          {notice}
        </div>
      )}
      {!collapsed && attachmentError !== undefined && (
        <div role="alert" {...props(note, intent.danger)}>
          {attachmentError}
        </div>
      )}
      <div
        {...props(
          composerStyles.layout,
          newChat && composerStyles.layoutNewChat,
          compact && composerStyles.layoutCompact,
        )}
      >
        <div {...props(composerStyles.editor, compact && composerStyles.editorCompact)}>
          <ComposerEditor
            ref={areaRef}
            label={sideChat ? "Side chat message" : "Message"}
            className={
              props(
                composerStyles.input,
                newChat && composerStyles.inputNewChat,
                newChat &&
                  (attachments.length > 0 || attachmentError !== undefined) &&
                  composerStyles.inputNewChatAttached,
                compact && composerStyles.inputCompact,
                collapsed && composerStyles.editorCollapsed,
                expanded && composerStyles.editorExpanded,
                messageEdit && composerStyles.editorMessageEdit,
              ).className
            }
            files={suggestionMenu.files}
            combobox={answering ? undefined : suggestionMenu.combobox}
            placeholder={
              dragging === "files" ? "Drop here to attach…" : (send.placeholder ?? placeholder)
            }
            document={document}
            disabled={closed}
            onReferencesChange={setReferences}
            onDocumentChange={(next, completion) => {
              onDocumentChange(next);

              if (next.text.length === 0) setEditorNeedsExpansion(false);

              suggestionMenu.onCompletionChange(answering ? undefined : completion, next);
            }}
            onFilesSelected={canAttach ? takeFiles : undefined}
            onKeyDown={(event) => {
              if (!answering && suggestionMenu.onKeyDown(event)) return;
              const action = composerKey(keySituation("editor"), event);

              if (action.kind === "pass") return;

              if (action.kind === "recall") {
                if (onRecall?.(action.direction) === true) event.preventDefault();

                return;
              }
              event.preventDefault();

              if (action.kind === "submit") void submit(action.action);
              else if (action.kind === "steer-queued") onSteerQueued?.();
              else if (action.kind === "cancel-edit") editing?.onCancel();
              else if (action.kind === "stop-answering") onStopAnswering?.();
              else if (action.kind === "stop") onStop?.();
            }}
          />
        </div>
        {!answering && suggestionMenu.menu}
        <div
          {...props(
            composerStyles.controls,
            newChat && composerStyles.controlsNewChat,
            compact && composerStyles.controlsCompact,
            expanded && composerStyles.controlsExpanded,
          )}
        >
          <Menu>
            <span {...props(composerStyles.addButton, compact && composerStyles.addButtonCompact)}>
              <MenuTrigger
                render={
                  <Button
                    iconOnly
                    icon="plus"
                    aria-label="Add to Message"
                    disabled={disabled || answering}
                    pill
                  />
                }
              />
            </span>
            <MenuContent
              side={newChat || messageEdit ? "bottom" : "top"}
              xstyle={composerStyles.addMenu}
              finalFocus={() => areaRef.current?.readElement()}
            >
              <MenuItem
                icon={commandsEnabled ? "command" : "skills"}
                meta="/"
                onClick={() => suggestionMenu.insertTrigger("/")}
              >
                {commandsEnabled ? "Commands and Skills" : "Skills"}
              </MenuItem>
              <MenuItem icon="at" meta="@" onClick={() => suggestionMenu.insertTrigger("@")}>
                Mention Context
              </MenuItem>
              {canAttach && (
                <>
                  <MenuSeparator />
                  <MenuItem icon="paperclip" onClick={() => fileInputRef.current?.click()}>
                    Attach Files…
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
          {scope}
          <span {...props(composerStyles.modelSlot, compact && composerStyles.modelSlotCompact)}>
            <ComposerPicker value={messageEdit ? undefined : picker}>
              {!answering && (
                <ChatModelChip
                  modelsView={modelsView}
                  model={model}
                  thinking={thinking}
                  disabled={disabled || submitting}
                  onSelect={onSelectModel}
                  onStar={onStarModel}
                />
              )}
            </ComposerPicker>
          </span>
          <span {...props(composerStyles.sendActions, compact && composerStyles.sendCompact)}>
            {running && (
              <Button
                iconOnly
                icon="square"
                aria-label={unresponsive ? "Force Stop" : "Stop Response"}
                title={
                  unresponsive ? "Force Stop: ends the agent’s processes" : "Stop Response (Esc)"
                }
                data-testid="stop-button"
                variant="solid"
                tone="primary"
                pill
                disabled={disabled || onStop === undefined}
                loading={stopping}
                onClick={() => {
                  onStop?.();
                  areaRef.current?.focus();
                }}
              />
            )}
            {(!running || hasSubmission || submitting) && (
              <Button
                iconOnly
                icon="arrow-up"
                aria-label={send.label}
                title={sendWaits ?? send.title}
                data-testid="send-button"
                type="submit"
                variant="solid"
                tone="primary"
                pill
                disabled={disabled || sendWaits !== undefined}
                disabledReason={sendWaits}
                loading={submitting}
              />
            )}
          </span>
        </div>
      </div>
    </form>
  );
}
