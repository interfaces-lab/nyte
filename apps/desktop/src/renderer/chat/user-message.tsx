import { intent } from "@nyte-ai/ui/surface-theme";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { Row } from "@nyte-ai/ui/row";
import { BubbleContent } from "@nyte-ai/ui/bubble";
import { Message } from "@nyte-ai/ui/message";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { flushSync } from "react-dom";
import type { IdEntry, StoreModel } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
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
import { messageParts, referenceLabel } from "../composer/message-references.ts";
import { MorphText } from "../shared/morph-text.tsx";
import { useTranscriptControls, useTranscriptScope } from "./transcript-context.ts";
import { BlobImage, UserMessageText, messageImages } from "./user-message-text.tsx";
import {
  USER_MESSAGE_PREVIEW_LINES,
  bubbleStyles,
  messageStyles,
  turnStyles,
} from "./user-message.stylex.ts";
import { beginEdit, decideSave, dismissible, nextEdit } from "@nyte-ai/sdk/view";
import type {
  BranchModelChoice,
  BranchModelPicker,
  ComposerContent,
  UserContent,
  UserEditEvent,
  UserEditState,
} from "@nyte-ai/sdk/view";
import { errorMessage } from "../../shared/error-message.ts";

function UserMessagePreview({
  expandable,
  children,
}: {
  expandable: boolean;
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
      {expandable && overflowing && (
        <Button
          variant="ghost"
          tone="neutral"
          size="xs"
          data-slot={expanded ? undefined : "row-primary"}
          aria-controls={id}
          aria-expanded={expanded}
          xstyle={turnStyles.userPreviewToggle}
          onClick={() => setExpanded((current) => !current)}
        >
          <MorphText text={expanded ? "Show Less" : "Show More"} />
        </Button>
      )}
    </>
  );
}

/** What the in-place editor offers besides the message: the chat folder's skills, commands and files. */
export interface UserMessageSources {
  readonly suggestionCatalog: ComposerSuggestionCatalog;
  readonly mentionFiles: ComposerMentionFiles;
  readonly folder: string | undefined;
}

/** How the chat edits one of the owner's messages in place. */
export interface MessageEditing {
  readonly branchModel: BranchModelPicker;
  readonly sources: UserMessageSources;
  readonly onStarModel: (model: StoreModel, starred: boolean) => void;
  /** Puts an attached file on the server's host, as the chat's composer does. */
  readonly upload: UploadFile;
  readonly onEdit: (
    entry: IdEntry,
    content: ComposerContent,
    choice: BranchModelChoice,
  ) => Promise<void>;
}

type UserMessageViewProps =
  | { readonly content: UserContent; readonly pending: true }
  | {
      readonly content: UserContent;
      readonly pending?: false;
      readonly entry: IdEntry;
      readonly clipped: boolean;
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
      : (next: ComposerContent, choice: BranchModelChoice) =>
          editing.onEdit(view.entry, next, choice);
  const [edit, setEdit] = useState<UserEditState | undefined>();
  const [opened, setOpened] = useState<UserContent>(content);
  const rowRef = useRef<HTMLDivElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<ComposerFocus | null>(null);
  const editGeneration = useRef(0);
  const transcript = useTranscriptControls();
  const scope = useTranscriptScope();
  const original = content.text;
  const images = messageImages(content.files);

  const canDismissEdit = edit !== undefined && dismissible(edit, opened, branchModel);
  const madePreviews = useRef(new Set<string>());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- gives back the object URLs of images the committed edit no longer shows
  useEffect(() => {
    const shown = new Set(
      edit?.attachments.flatMap((attachment) =>
        attachment.kind === "image" ? [attachment.previewUrl] : [],
      ),
    );

    for (const url of madePreviews.current) {
      if (shown.has(url)) continue;
      URL.revokeObjectURL(url);
      madePreviews.current.delete(url);
    }
  }, [edit]);

  useMountEffect(() => () => {
    for (const url of madePreviews.current) URL.revokeObjectURL(url);
    madePreviews.current.clear();
  });

  const begin = async (): Promise<void> => {
    if (rowRef.current !== null) transcript?.hold(rowRef.current);
    const text =
      view.pending !== true && view.clipped && scope !== undefined
        ? await scope.readEntry(view.entry).then(
            (read) =>
              read.message.parts
                .filter((part) => part.type === "text")
                .map((part) => part.text ?? "")
                .join("\n"),
            () => undefined,
          )
        : content.text;

    if (text === undefined) return;
    const whole = { ...content, text };
    editGeneration.current += 1;
    flushSync(() => {
      setOpened(whole);
      setEdit(beginEdit(whole, branchModel));
    });
    editorRef.current?.focus({ preventScroll: true });
  };

  const cancel = (): void => {
    flushSync(() => setEdit(undefined));
    editButtonRef.current?.focus({ preventScroll: true });
  };

  const patchEdit = (event: UserEditEvent): void => {
    setEdit((current) => (current === undefined ? current : nextEdit(current, event)));
  };

  const addFiles = async (
    upload: UploadFile,
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    const generation = editGeneration.current;

    const patchSameEdit = (event: UserEditEvent): void => {
      if (generation === editGeneration.current) patchEdit(event);
    };

    patchSameEdit({ kind: "reading", delta: 1 });

    return attachComposerFiles({ files, upload })
      .then((result) => {
        const previews = result.attachments.flatMap((attachment) =>
          attachment.kind === "image" ? [attachment.previewUrl] : [],
        );

        if (signal?.aborted === true || generation !== editGeneration.current) {
          for (const url of previews) URL.revokeObjectURL(url);
        } else {
          for (const url of previews) madePreviews.current.add(url);
        }
        signal?.throwIfAborted();
        patchSameEdit({ kind: "attached", attachments: result.attachments, error: result.error });

        return result.error;
      })
      .finally(() => patchSameEdit({ kind: "reading", delta: -1 }));
  };

  const save = async (submission: ComposerSubmitPayload): Promise<void> => {
    if (edit === undefined || onEdit === undefined) return;
    const draft: ComposerContent = {
      text: submission.text,
      attachments: edit.attachments,
      files: edit.kept,
    };
    const decision = decideSave(edit, draft);

    if (decision.kind === "busy") return;
    setEdit(decision.edit);

    if (decision.kind === "empty") return;
    const messages = rowRef.current?.closest<HTMLElement>('[role="region"]');

    const failure = await onEdit(draft, decision.choice).then(() => undefined, errorMessage);

    if (failure !== undefined) {
      patchEdit({ kind: "failed", error: failure });

      return;
    }

    setEdit(undefined);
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
        {edit === undefined ? (
          <BubbleContent
            render={<Row variant="bare" data-testid="turn-user" xstyle={bubbleStyles.default} />}
          >
            {images.length > 0 && (
              <div {...props(turnStyles.userImages)}>
                {images.map((item) => (
                  <BlobImage key={item.path} file={item} />
                ))}
              </div>
            )}
            {original !== "" && (
              <UserMessagePreview expandable={onEdit === undefined}>
                <UserMessageText text={original} />
              </UserMessagePreview>
            )}
            {onEdit !== undefined && (
              <Row.Primary
                ref={editButtonRef}
                aria-keyshortcuts="F2"
                aria-description={
                  original === ""
                    ? undefined
                    : messageParts(original.replaceAll(/\n{3,}/gu, "\n\n"), { complete: true })
                        .map((part) =>
                          part.kind === "text" ? part.text : referenceLabel(part.reference),
                        )
                        .join("")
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
              <DismissOnOutsideClick rowRef={rowRef} onDismiss={() => setEdit(undefined)} />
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
                patchEdit({ kind: "document", document });
              }}
              onSubmit={save}
              disabled={edit.saving}
              suggestionCatalog={sources?.suggestionCatalog}
              mentionFiles={sources?.mentionFiles}
              folder={sources?.folder}
              attachments={edit.attachments}
              keptFiles={edit.kept}
              onKeptFileRemove={(file) => patchEdit({ kind: "removed-kept", file })}
              attachmentBusy={edit.attachmentReads !== 0}
              attachmentError={edit.attachmentError}
              onFilesSelected={
                editing === undefined
                  ? undefined
                  : (files, signal) => addFiles(editing.upload, files, signal)
              }
              onRemoveAttachment={(id) => patchEdit({ kind: "removed-attachment", id })}
              modelsView={branchModel?.catalog}
              model={edit.model}
              thinking={edit.thinkingLevel}
              onSelectModel={(option, thinkingLevel) =>
                patchEdit({ kind: "model", change: { option, thinkingLevel } })
              }
              onStarModel={editing?.onStarModel}
              inputRef={editorRef}
              editing={{ kind: "message", onCancel: cancel }}
            />
          </div>
        )}
      </Message>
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
