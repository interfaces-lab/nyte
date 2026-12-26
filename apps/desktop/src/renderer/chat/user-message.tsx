import { intent } from "@nyte-ai/ui/surface-theme";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { Row } from "@nyte-ai/ui/row";
import { BubbleContent } from "@nyte-ai/ui/bubble";
import { Message } from "@nyte-ai/ui/message";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { flushSync } from "react-dom";
import type { ChatsBranch, IdEntry, StoreModel } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { Composer } from "../composer/composer.tsx";
import { attachComposerFiles } from "../composer/composer-files.ts";
import type { UploadFile } from "@nyte-ai/sdk/connect";
import type { ComposerFile } from "../composer/file-drop.ts";
import type { ComposerFocus, ComposerSubmitPayload } from "../composer/composer.tsx";
import type {
  ComposerMentionFiles,
  ComposerSuggestionCatalog,
} from "../composer/use-suggestions.tsx";
import { shownText } from "../shared/message-references.ts";
import { MorphText } from "../shared/morph-text.tsx";
import { useTranscriptControls, useTranscriptScope } from "./transcript-context.ts";
import { BlobImage } from "../images/blob-image.tsx";
import { UserMessageText, messageImages } from "./user-message-text.tsx";
import {
  USER_MESSAGE_PREVIEW_LINES,
  bubbleStyles,
  messageStyles,
  turnStyles,
} from "./user-message.stylex.ts";
import { decideSave, dismissible, entryText, nextEdit } from "@nyte-ai/sdk/view";
import type {
  BranchModelChoice,
  BranchModelPicker,
  ComposerContent,
  UserContent,
  UserEditEvent,
} from "@nyte-ai/sdk/view";
import {
  beginSave,
  closeEdit,
  discardEdit,
  editOwner,
  failSave,
  openEdit,
  patchEdit,
  useMessageEdit,
} from "./message-edits.ts";
import { MessageVersions } from "./message-versions.tsx";
import { errorMessage } from "../../shared/error-message.ts";

function UserMessagePreview({
  editable,
  cut,
  onExpand,
  children,
}: {
  editable: boolean;
  cut: boolean;
  onExpand: (() => void) | undefined;
  children: ReactNode;
}): ReactElement {
  const id = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the message before paint for the expand control; the observer's first report arrives after the frame's own layout, so the read forces none
  useLayoutEffect(() => {
    const content = contentRef.current;

    if (content === null) return undefined;

    const observer = new ResizeObserver(() => {
      const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight);
      flushSync(() =>
        setOverflowing(content.scrollHeight > lineHeight * USER_MESSAGE_PREVIEW_LINES),
      );
    });

    observer.observe(content);

    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div
        id={id}
        {...props(
          turnStyles.userPreview,
          !expanded && turnStyles.userPreviewCollapsed,
          !expanded && overflowing && turnStyles.userPreviewFade,
        )}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {(overflowing || cut) && (
        <Button
          variant="ghost"
          tone="neutral"
          size="xs"
          data-slot={editable || expanded ? undefined : "row-primary"}
          aria-controls={id}
          aria-expanded={expanded}
          xstyle={turnStyles.userPreviewToggle}
          onClick={() => {
            if (!expanded) onExpand?.();
            setExpanded(!expanded);
          }}
        >
          <MorphText text={expanded ? "Show Less" : "Show More"} />
        </Button>
      )}
    </>
  );
}

export interface UserMessageSources {
  readonly suggestionCatalog: ComposerSuggestionCatalog;
  readonly mentionFiles: ComposerMentionFiles;
  readonly folder: string | undefined;
}

export interface MessageEditing {
  readonly branchModel: BranchModelPicker;
  readonly sources: UserMessageSources;
  readonly onStarModel: (model: StoreModel, starred: boolean) => void;
  readonly picksModel: boolean;
  readonly upload: UploadFile;
  readonly onEdit: (
    entry: IdEntry,
    id: IdEntry,
    content: ComposerContent,
    choice: BranchModelChoice,
  ) => Promise<void>;
  readonly onMove: (entry: IdEntry) => void;
  readonly moveWaits: string | undefined;
}

export interface PendingActions {
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly editWaits: string | undefined;
}

type UserMessageViewProps =
  | {
      readonly content: UserContent;
      readonly sender?: ReactNode;
      readonly pending: true;
      readonly actions?: PendingActions;
    }
  | {
      readonly content: UserContent;
      readonly sender?: ReactNode;
      readonly pending?: false;
      readonly entry: IdEntry;
      readonly clipped: boolean;
      readonly branch?: ChatsBranch;
      readonly editing: MessageEditing | undefined;
    };

export function UserMessageView(view: UserMessageViewProps): ReactElement {
  const { content } = view;
  const pending = view.pending === true;
  const editing = view.pending === true ? undefined : view.editing;
  const branchModel = editing?.branchModel;
  const sources = editing?.sources;
  const onEdit =
    view.pending === true || editing === undefined
      ? undefined
      : (id: IdEntry, next: ComposerContent, choice: BranchModelChoice) =>
          editing.onEdit(view.entry, id, next, choice);
  const rowRef = useRef<HTMLDivElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<ComposerFocus | null>(null);
  const transcript = useTranscriptControls();
  const scope = useTranscriptScope();
  const [whole, setWhole] = useState<string>();
  const original = whole ?? content.text;
  const images = messageImages(content.files);

  const owner =
    view.pending === true || onEdit === undefined
      ? undefined
      : editOwner(scope?.chatId, view.entry);
  const open = useMessageEdit(owner, content);
  const edit = open?.state;
  const ownModel = editing?.picksModel === true ? edit?.model : undefined;
  const canDismissEdit = open !== undefined && dismissible(open.state, open.original);
  const readWhole = async (failure: string): Promise<string | undefined> => {
    if (view.pending === true || !view.clipped || scope === undefined) return content.text;
    if (whole !== undefined) return whole;

    return scope.readEntry(view.entry).then(
      (read) => {
        const text = entryText(read, undefined);

        setWhole(text);

        return text;
      },
      (cause: unknown) => {
        toast.add({ type: "error", title: failure, description: errorMessage(cause) });

        return undefined;
      },
    );
  };

  const begin = async (): Promise<void> => {
    if (owner === undefined) return;
    if (rowRef.current !== null) transcript?.hold(rowRef.current);
    const text = await readWhole("Couldn't open the message");

    if (text === undefined) return;
    flushSync(() => openEdit(owner, { ...content, text }));
    editorRef.current?.focus({ preventScroll: true });
  };

  const cancel = (): void => {
    if (owner !== undefined) flushSync(() => discardEdit(owner));
    editButtonRef.current?.focus({ preventScroll: true });
  };

  const step = (event: UserEditEvent): boolean =>
    owner !== undefined &&
    open !== undefined &&
    patchEdit(owner, open.key, (state) => nextEdit(state, event));

  const addFiles = async (
    upload: UploadFile,
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    step({ kind: "reading", delta: 1 });

    return attachComposerFiles({ files, upload })
      .then((result) => {
        const taken =
          signal?.aborted !== true &&
          step({ kind: "attached", attachments: result.attachments, error: result.error });

        if (!taken) {
          for (const attachment of result.attachments) {
            if (attachment.kind === "image") URL.revokeObjectURL(attachment.previewUrl);
          }
        }
        signal?.throwIfAborted();

        return result.error;
      })
      .finally(() => step({ kind: "reading", delta: -1 }));
  };

  const save = async (submission: ComposerSubmitPayload): Promise<void> => {
    if (owner === undefined || open === undefined || edit === undefined || onEdit === undefined) {
      return;
    }
    const draft: ComposerContent = {
      text: submission.text,
      attachments: edit.attachments,
      files: edit.kept,
    };
    const decision = decideSave(edit, draft);

    if (decision.kind === "busy") return;
    patchEdit(owner, open.key, () => decision.edit);

    if (decision.kind === "empty") return;
    const id = beginSave(owner, draft);

    if (id === undefined) {
      step({ kind: "failed", error: "Another window is sending this edit." });

      return;
    }
    const messages = rowRef.current?.closest<HTMLElement>('[role="region"]');

    const failure = await onEdit(id, draft, edit).then(() => undefined, errorMessage);

    if (failure !== undefined) {
      failSave(owner);
      step({ kind: "failed", error: failure });

      return;
    }

    closeEdit(owner);
    transcript?.follow();
    messages?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={rowRef}
      data-sticky-user-message
      title={pending ? "Lands at the next response" : undefined}
      {...props(turnStyles.userRow, pending && turnStyles.userPending)}
    >
      <Message align="end" {...props(messageStyles.end)}>
        {owner === undefined || edit === undefined ? (
          <BubbleContent
            render={<Row variant="bare" data-testid="turn-user" xstyle={bubbleStyles.default} />}
          >
            {view.sender}
            {images.length > 0 && (
              <div {...props(turnStyles.userImages)}>
                {images.map((item) => (
                  <BlobImage key={item.path} file={item} />
                ))}
              </div>
            )}
            {original !== "" && (
              <UserMessagePreview
                editable={onEdit !== undefined}
                cut={view.pending !== true && view.clipped && whole === undefined}
                onExpand={() => void readWhole("Couldn't load the rest of the message")}
              >
                <UserMessageText text={original} />
              </UserMessagePreview>
            )}
            {onEdit !== undefined && (
              <Row.Primary
                ref={editButtonRef}
                aria-keyshortcuts="F2"
                aria-description={
                  original === "" ? undefined : shownText(original.replaceAll(/\n{3,}/gu, "\n\n"))
                }
                xstyle={srOnly}
                onClick={() => void begin()}
                onKeyDown={(event) => {
                  if (event.key !== "F2") return;
                  event.preventDefault();
                  void begin();
                }}
              >
                Edit Message
              </Row.Primary>
            )}
          </BubbleContent>
        ) : (
          <div aria-busy={edit.saving || undefined} {...props(turnStyles.userEdit)}>
            {canDismissEdit && (
              <DismissOnOutsideClick rowRef={rowRef} onDismiss={() => closeEdit(owner)} />
            )}
            {edit.error !== undefined && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      role="alert"
                      {...props(intent.danger, truncate, turnStyles.userEditError)}
                    >
                      {edit.error}
                    </span>
                  }
                />
                <TooltipContent>{edit.error}</TooltipContent>
              </Tooltip>
            )}
            <Composer
              variant="follow-up"
              document={edit.document}
              onDocumentChange={(document) => {
                if (document.text !== edit.document.text && rowRef.current !== null) {
                  transcript?.reveal(rowRef.current);
                }
                step({ kind: "document", document });
              }}
              onSubmit={save}
              disabled={edit.saving}
              suggestionCatalog={sources?.suggestionCatalog}
              mentionFiles={sources?.mentionFiles}
              folder={sources?.folder}
              attachments={edit.attachments}
              keptFiles={edit.kept}
              onKeptFileRemove={(file) => step({ kind: "removed-kept", file })}
              attachmentBusy={edit.attachmentReads !== 0}
              attachmentError={edit.attachmentError}
              onFilesSelected={
                editing === undefined
                  ? undefined
                  : (files, signal) => addFiles(editing.upload, files, signal)
              }
              onRemoveAttachment={(id) => step({ kind: "removed-attachment", id })}
              modelsView={branchModel?.catalog}
              model={ownModel ?? branchModel?.model}
              thinking={ownModel === undefined ? branchModel?.thinkingLevel : edit.thinkingLevel}
              onSelectModel={
                editing?.picksModel === true
                  ? (option, thinkingLevel) =>
                      step({ kind: "model", change: { option, thinkingLevel } })
                  : undefined
              }
              onStarModel={editing?.onStarModel}
              inputRef={editorRef}
              editing={{ kind: "message", onCancel: cancel }}
            />
          </div>
        )}
      </Message>
      {view.pending === true && view.actions !== undefined && (
        <div {...props(turnStyles.messageControls)}>
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            icon="pencil"
            aria-label="Edit Message"
            disabled={view.actions.editWaits !== undefined}
            disabledReason={view.actions.editWaits}
            onClick={view.actions.onEdit}
          />
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            icon="trash"
            aria-label="Remove Message"
            onClick={view.actions.onRemove}
          />
        </div>
      )}
      {view.pending !== true &&
        edit === undefined &&
        view.branch !== undefined &&
        editing !== undefined && (
          <MessageVersions
            branch={view.branch}
            waits={editing.moveWaits}
            onMove={(entry) => {
              if (rowRef.current !== null) transcript?.hold(rowRef.current);
              editing.onMove(entry);
            }}
          />
        )}
    </div>
  );
}

function DismissOnOutsideClick({
  rowRef,
  onDismiss,
}: {
  readonly rowRef: RefObject<HTMLDivElement | null>;
  readonly onDismiss: () => void;
}): null {
  const dismiss = useEffectEvent(onDismiss);

  useMountEffect(() => {
    const row = rowRef.current;

    if (row === null) return;

    let pressStartedInPopup = false;

    const press = (event: PointerEvent): void => {
      pressStartedInPopup = insidePopup(event.target);
    };

    const listener = (event: MouseEvent): void => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        pressStartedInPopup ||
        insidePopup(event.target) ||
        event.composedPath().includes(row)
      ) {
        return;
      }
      dismiss();
    };

    row.ownerDocument.addEventListener("pointerdown", press, true);
    row.ownerDocument.addEventListener("click", listener);

    return () => {
      row.ownerDocument.removeEventListener("pointerdown", press, true);
      row.ownerDocument.removeEventListener("click", listener);
    };
  });

  return null;
}

function insidePopup(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('[role="menu"], [role="listbox"], [role="dialog"], [data-base-ui-inert]') !==
      null
  );
}
