import type { StoreDelivery, StoreFile } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, ReactElement, ReactNode } from "react";
import { flushSync } from "react-dom";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ComposerPicker } from "../models/model-picker.tsx";
import type { MessageReference } from "../references/message-references.ts";
import type { ComposerDocumentState, ComposerSubmission } from "./composer-document.ts";
import type { ComposerImageAttachment } from "./composer-draft.ts";
import { ComposerEditor } from "./composer-editor.tsx";
import type { ComposerEditorHandle } from "./composer-editor.tsx";
import {
  carriesFiles,
  carriesWorkbenchFiles,
  droppedWorkbenchFiles,
  transferredFiles,
} from "./composer-file-drop.ts";
import type { ComposerFile } from "./composer-file-drop.ts";
import { composerKey, draftEmpty, enterBehavior, submissionDelivery } from "./composer-keys.ts";
import type {
  KeyAction,
  KeySituation,
  RecallDirection,
  RunningMessagePreference,
  SubmitAction,
} from "./composer-keys.ts";
import { cycleModes, modeControl, modeTriggers, runModeTrigger } from "./composer-modes.tsx";
import type { ComposerModes } from "./composer-modes.tsx";
import { useComposerSuggestions } from "./composer-suggestions.tsx";
import type {
  CommandCompletionOption,
  ComposerMentionFiles,
  ComposerSuggestionCatalog,
} from "./composer-suggestions.tsx";
import { composerStyles } from "./composer.stylex.ts";
import { CONTEXT_ACTIONS, contextActionAriaShortcut } from "./context-selector.tsx";

const NO_SUGGESTIONS: ComposerSuggestionCatalog = {
  status: "ready",
  data: { commands: [], skills: [] },
};

const NO_FILES: ComposerMentionFiles = { status: "ready", data: [] };

export type ComposerSurface = "new-chat" | "follow-up" | "side-chat";

export type ComposerEditingTarget =
  | {
      readonly kind: "queued";
      readonly delivery: StoreDelivery;
      readonly onCancel: () => void;
    }
  | {
      readonly kind: "message";
      readonly onCancel: () => void;
    };

export interface ComposerKeptFile extends StoreFile {
  readonly src?: string;
}

export interface ComposerFrameProps {
  readonly surface: ComposerSurface;
  readonly document: ComposerDocumentState;
  readonly onDocumentChange: (document: ComposerDocumentState) => void;
  readonly onSubmit: (
    submission: ComposerSubmission,
    delivery: StoreDelivery,
    document: ComposerDocumentState,
  ) => void | Promise<void>;
  readonly placeholder: string;
  readonly disabled?: boolean;
  readonly stopping?: boolean;
  /** Set while a run is live: Stop shows, and Enter follows the running-message preference. */
  readonly onStop?: () => void;
  readonly tray?: { readonly open: boolean; readonly close: () => void };
  readonly floating?: boolean;
  readonly onSteerQueued?: () => void;
  readonly onRecall?: (direction: RecallDirection) => boolean;
  readonly modes?: ComposerModes;
  readonly model?: ReactNode;
  readonly inputRef?: (element: ComposerEditorHandle | null) => void;
  readonly root?: string;
  readonly openedFiles?: readonly string[];
  readonly suggestionCatalog?: ComposerSuggestionCatalog;
  readonly completeCommand?: (
    name: string,
    prefix: string,
  ) => Promise<readonly CommandCompletionOption[]>;
  readonly mentionFiles?: ComposerMentionFiles;
  readonly hasConversationContext?: boolean;
  readonly attachments?: readonly ComposerImageAttachment[];
  readonly keptFiles?: readonly ComposerKeptFile[];
  readonly onKeptFileRemove?: (file: ComposerKeptFile) => void;
  readonly attachmentBusy?: boolean;
  readonly attachmentError?: string;
  readonly onFilesSelected?: (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ) => Promise<string | undefined>;
  readonly onAttachmentRemove?: (id: string) => void;
  readonly editing?: ComposerEditingTarget;
  readonly runningMessagePreference?: RunningMessagePreference;
  readonly answering?: boolean;
  readonly onMoveToNewChat?: () => void;
}

function ImageThumbnail({
  src,
  name,
  compact,
}: {
  readonly src: string;
  readonly name: string;
  readonly compact: boolean;
}): ReactElement {
  return (
    <span {...props(composerStyles.attachmentImageFrame, hairline.controlRing)}>
      <img
        src={src}
        alt={name}
        {...props(
          composerStyles.attachmentImageBox,
          compact && composerStyles.attachmentImageCompact,
        )}
      />
    </span>
  );
}

export function ComposerFrame({
  surface,
  document,
  onDocumentChange,
  onSubmit,
  placeholder,
  disabled = false,
  stopping = false,
  onStop,
  tray,
  floating = false,
  onSteerQueued,
  onRecall,
  modes,
  model,
  inputRef,
  root,
  openedFiles,
  suggestionCatalog = NO_SUGGESTIONS,
  completeCommand,
  mentionFiles = NO_FILES,
  hasConversationContext = false,
  attachments = [],
  keptFiles = [],
  onKeptFileRemove,
  attachmentBusy = false,
  attachmentError,
  onFilesSelected,
  onAttachmentRemove,
  editing,
  runningMessagePreference = "steer",
  answering = false,
  onMoveToNewChat,
}: ComposerFrameProps): ReactElement {
  const frameRef = useRef<HTMLFormElement>(null);
  const areaRef = useRef<ComposerEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState<"files" | "mention">();
  const [editorNeedsExpansion, setEditorNeedsExpansion] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [focused, setFocused] = useState(false);
  const [references, setReferences] = useState<readonly MessageReference[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const claimed = useRef(false);
  const mac = getShellBridge().platform === "darwin";

  const [picker] = useState(() => ({
    keyShortcuts: contextActionAriaShortcut(CONTEXT_ACTIONS.selectModel, mac),
    editor: () => areaRef.current?.readElement(),
  }));

  const attached = attachments.length > 0 || keptFiles.length > 0;
  const commandsEnabled = !answering && editing === undefined && !attached;
  const newChat = surface === "new-chat";
  const sideChat = surface === "side-chat";
  const messageEdit = editing?.kind === "message";

  const triggers =
    modes === undefined || suggestionCatalog.status !== "ready"
      ? []
      : modeTriggers(modes, suggestionCatalog.data.commands);
  const onCycleMode = modes === undefined ? undefined : cycleModes(modes);
  const modeChip = modes === undefined ? undefined : modeControl(modes);

  const suggestionMenu = useComposerSuggestions({
    editorRef: areaRef,
    anchorRef: frameRef,
    side: newChat || messageEdit ? "bottom" : "top",
    root,
    openedFiles,
    suggestionCatalog:
      suggestionCatalog.status === "ready"
        ? {
            ...suggestionCatalog,
            data: {
              ...suggestionCatalog.data,
              commands: [...suggestionCatalog.data.commands, ...triggers],
            },
          }
        : suggestionCatalog,
    mentionFiles,
    hasConversationContext,
    references,
    onCommand: commandsEnabled ? () => void submit("submit") : undefined,
    completeCommand,
  });

  const canAttach = onFilesSelected !== undefined;

  const dropKind = (event: DragEvent): "files" | "mention" | undefined => {
    if (disabled) return undefined;

    if (canAttach && carriesFiles(event)) return "files";

    return carriesWorkbenchFiles(event) ? "mention" : undefined;
  };

  const holdsSubmission = (text: string, held: readonly MessageReference[]): boolean =>
    text.trim() !== "" || attached || held.some((reference) => reference.kind !== "mention");

  const hasSubmission = holdsSubmission(document.text, references);
  const collapsed = !newChat && narrow && !focused && !messageEdit && !submitting;
  const expanded = !newChat && !collapsed && (editorNeedsExpansion || messageEdit);
  const compact = !newChat && !expanded;
  const label = sideChat ? "Side chat message" : "Message";

  const followUpCard =
    !newChat &&
    !collapsed &&
    (expanded || attached || attachmentError !== undefined || editing !== undefined);

  const send = enterBehavior(
    editing?.kind === "queued"
      ? { kind: "editing-queued", delivery: editing.delivery }
      : editing?.kind === "message"
        ? { kind: "editing-message" }
        : answering
          ? { kind: "answering" }
          : onStop !== undefined
            ? { kind: "running", preference: runningMessagePreference }
            : { kind: "idle" },
    mac,
  );

  const resizeEditor = useEffectEvent((): void => {
    const area = areaRef.current?.readElement();

    if (newChat || area === null || area === undefined) return;

    if ((area.textContent ?? "").length === 0) {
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

  // oxlint-disable-next-line nyte-code/no-direct-effect -- observes frame and editor sizes before paint
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return undefined;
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
  }, [surface, editorNeedsExpansion]);

  const submit = async (action: SubmitAction): Promise<void> => {
    const area = areaRef.current;

    if (disabled || claimed.current || attachmentBusy || area === null) return;
    const submission = area.read();

    if (!holdsSubmission(submission.text, submission.references)) return;
    const currentDocument = area.readDocument();

    if (
      modes !== undefined &&
      editing === undefined &&
      runModeTrigger({ modes, triggers, editor: area, text: currentDocument.text })
    ) {
      return;
    }

    if (
      typeof window !== "undefined" &&
      frameRef.current?.contains(window.document.activeElement)
    ) {
      area.focus({ preventScroll: true });
    }

    claimed.current = true;
    setSubmitting(true);

    return Promise.resolve(
      onSubmit(submission, submissionDelivery(action, send.delivery), currentDocument),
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
      trayOpen: tray?.open === true,
      menuOpen: suggestionMenu.open,
      canStop: onStop !== undefined && !stopping,
      canRecall: onRecall !== undefined,
      canCycleMode: onCycleMode !== undefined,
    };
  };

  const runKey = (action: KeyAction, event: KeyboardEvent): void => {
    if (action.kind === "pass") return;

    if (action.kind === "recall") {
      if (onRecall?.(action.direction) === true) event.preventDefault();

      return;
    }

    event.preventDefault();

    if (action.kind === "submit") void submit(action.action);
    else if (action.kind === "steer-queued") onSteerQueued?.();
    else if (action.kind === "cancel-edit") editing?.onCancel();
    else if (action.kind === "dismiss-tray") tray?.close();
    else if (action.kind === "stop") onStop?.();
    else if (action.kind === "cycle-mode") onCycleMode?.();
  };

  const editingIndicator =
    editing?.kind !== "queued" || collapsed ? undefined : (
      <div
        {...props(text.sm, composerStyles.editingIndicator, compact && composerStyles.insetCompact)}
      >
        <Icon name="pencil" size="sm" />
        <span role="status" {...props(truncate, composerStyles.shrink, composerStyles.queuedText)}>
          Editing queued message
        </span>
        <Button
          size="xs"
          iconOnly
          icon="x"
          aria-label="Cancel editing"
          title="Cancel Editing (Esc)"
          disabled={submitting}
          onClick={editing.onCancel}
        />
      </div>
    );

  const attachmentItems = [
    ...keptFiles.map((file) => ({
      key: file.path,
      name: file.name,
      preview:
        file.mime.startsWith("image/") && file.src !== undefined ? (
          <ImageThumbnail src={file.src} name={file.name} compact={!messageEdit} />
        ) : (
          <span
            title={file.name}
            {...props(text.sm, hairline.controlRing, composerStyles.attachmentFile)}
          >
            <FileTypeIcon path={file.name} />
            <span {...props(truncate, composerStyles.shrink)}>{file.name}</span>
          </span>
        ),
      remove: onKeptFileRemove && (() => onKeptFileRemove(file)),
    })),
    ...attachments.map((attachment) => ({
      key: attachment.id,
      name: attachment.name,
      preview: (
        <ImageThumbnail
          src={`data:${attachment.content.mimeType};base64,${attachment.content.data}`}
          name={attachment.name}
          compact={!messageEdit}
        />
      ),
      remove: onAttachmentRemove && (() => onAttachmentRemove(attachment.id)),
    })),
  ];

  const note = [
    text.sm,
    composerStyles.attachmentNote,
    newChat && attachments.length === 0 && composerStyles.attachmentNoteNewChat,
    compact && composerStyles.insetCompact,
  ];

  return (
    <form
      data-composer-frame={surface}
      ref={frameRef}
      aria-label={label}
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

        if (kind === "files") void onFilesSelected?.(transferredFiles(event.dataTransfer));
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
        floating && composerStyles.frameFloating,
        newChat && composerStyles.frameNewChat,
        compact && composerStyles.frameFollowUpCompact,
        compact && sideChat && composerStyles.frameSideChatCompact,
        followUpCard && composerStyles.frameFollowUpExpanded,
        messageEdit && composerStyles.frameMessageEdit,
        dragging && composerStyles.frameDragging,
      )}
    >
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

            if (picked.length > 0) void onFilesSelected(picked);
          }}
        />
      )}
      {editingIndicator}
      {!collapsed && attached && (
        <ul
          aria-label="Image attachments"
          {...props(
            composerStyles.attachments,
            newChat && composerStyles.attachmentsNewChat,
            compact && composerStyles.insetCompact,
            messageEdit && composerStyles.attachmentsMessageEdit,
          )}
        >
          {attachmentItems.map((item) => (
            <li key={item.key} {...props(surfaceTheme.gray, composerStyles.attachment)}>
              {item.preview}
              {item.remove !== undefined && (
                <span {...props(composerStyles.attachmentRemove)}>
                  <Button
                    size="2xs"
                    variant="solid"
                    pill
                    iconOnly
                    icon="x"
                    aria-label={`Remove ${item.name}`}
                    disabled={disabled}
                    onClick={item.remove}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!collapsed && attachmentBusy && (
        <div role="status" {...props(note, composerStyles.attachmentStatus)}>
          <Loader />
          Reading attachments…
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
          compact && sideChat && composerStyles.layoutSideChatCompact,
          compact && !sideChat && modeChip !== undefined && composerStyles.layoutCompactModes,
        )}
      >
        <div {...props(composerStyles.editor, compact && composerStyles.editorCompact)}>
          <ComposerEditor
            ref={areaRef}
            inputRef={inputRef}
            label={label}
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
            disabled={disabled}
            onReferencesChange={setReferences}
            onDocumentChange={(next, completion) => {
              onDocumentChange(next);

              if (next.text.length === 0) setEditorNeedsExpansion(false);

              suggestionMenu.onCompletionChange(answering ? undefined : completion, next);
            }}
            onFilesSelected={onFilesSelected}
            onKeyDown={(event) => {
              if (!answering && suggestionMenu.onKeyDown(event)) return;
              runKey(composerKey(keySituation("editor"), event), event);
            }}
          />
        </div>
        {!answering && suggestionMenu.menu}
        <div
          {...props(
            composerStyles.controls,
            newChat && composerStyles.controlsNewChat,
            compact && composerStyles.controlsCompact,
            expanded && composerStyles.controlsInset,
          )}
        >
          {!sideChat && (
            <>
              <Menu>
                <span
                  {...props(composerStyles.addButton, compact && composerStyles.addButtonCompact)}
                >
                  <MenuTrigger
                    render={
                      <Button
                        iconOnly
                        icon="plus"
                        aria-label="Add to message"
                        disabled={disabled || answering}
                        pill
                      />
                    }
                  />
                </span>
                <MenuContent
                  xstyle={composerStyles.addMenu}
                  finalFocus={() => areaRef.current?.readElement()}
                >
                  <MenuItem
                    icon={commandsEnabled ? "command" : "skills"}
                    meta="/"
                    onClick={() => suggestionMenu.insertTrigger("/")}
                  >
                    {commandsEnabled ? "Commands and skills" : "Skills"}
                  </MenuItem>
                  <MenuItem icon="more" meta="@" onClick={() => suggestionMenu.insertTrigger("@")}>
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
                  {onMoveToNewChat !== undefined &&
                    hasSubmission &&
                    !submitting &&
                    !attachmentBusy && (
                      <>
                        <MenuSeparator />
                        <MenuItem icon="new-chat" onClick={onMoveToNewChat}>
                          Move to New Chat
                        </MenuItem>
                      </>
                    )}
                </MenuContent>
              </Menu>
              {modeChip !== undefined && (
                <span
                  {...props(composerStyles.modeSlot, compact && composerStyles.modeSlotCompact)}
                >
                  {modeChip}
                </span>
              )}
              <span
                {...props(composerStyles.modelSlot, compact && composerStyles.modelSlotCompact)}
              >
                <ComposerPicker value={messageEdit ? undefined : picker}>{model}</ComposerPicker>
              </span>
            </>
          )}
          <span {...props(composerStyles.sendActions, compact && composerStyles.sendCompact)}>
            {onStop !== undefined && (
              <Button
                iconOnly
                icon="square"
                aria-label="Stop response"
                title="Stop response (Esc)"
                data-testid="stop-button"
                variant="solid"
                tone="primary"
                pill
                disabled={disabled}
                loading={stopping}
                onClick={onStop}
              />
            )}
            {(onStop === undefined || hasSubmission || submitting) && (
              <Button
                iconOnly
                icon="arrow-up"
                aria-label={send.label}
                title={send.title}
                data-testid="send-button"
                type="submit"
                variant="solid"
                tone="primary"
                pill
                disabled={disabled || attachmentBusy || !hasSubmission}
                loading={submitting}
              />
            )}
          </span>
        </div>
      </div>
    </form>
  );
}
