import type { ChatsBranch } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { userMessageStyles } from "./user-message.stylex.ts";

type EditState =
  | { readonly kind: "idle" }
  | { readonly kind: "editing"; readonly text: string; readonly error?: string }
  | { readonly kind: "saving"; readonly text: string };

export interface UserMessageProps {
  readonly text: string;
  readonly pending?: boolean;
  readonly branch?: ChatsBranch;
  readonly onSwitchBranch?: (direction: -1 | 1) => void;
  readonly onEdit?: (nextText: string) => Promise<void>;
}

export function UserMessage({
  text: original,
  pending = false,
  branch,
  onSwitchBranch,
  onEdit,
}: UserMessageProps): ReactElement {
  const [edit, setEdit] = useState<EditState>({ kind: "idle" });
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editable = !pending && onEdit !== undefined;

  const beginEdit = (): void => {
    flushSync(() => setEdit({ kind: "editing", text: original }));
    textareaRef.current?.focus({ preventScroll: true });
  };

  const cancelEdit = (): void => {
    flushSync(() => setEdit({ kind: "idle" }));
    editButtonRef.current?.focus({ preventScroll: true });
  };

  const saveEdit = async (): Promise<void> => {
    if (edit.kind !== "editing" || onEdit === undefined) return;
    if (edit.text.trim() === "") {
      setEdit({ kind: "editing", text: edit.text, error: "A message cannot be empty." });
      return;
    }

    const nextText = edit.text;
    setEdit({ kind: "saving", text: nextText });
    try {
      await onEdit(nextText);
      setEdit({ kind: "idle" });
    } catch (cause: unknown) {
      setEdit({
        kind: "editing",
        text: nextText,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  return (
    <div
      data-pending={pending ? "true" : undefined}
      title={pending ? "Lands at the next response" : undefined}
      {...props(userMessageStyles.row, pending && userMessageStyles.pending)}
    >
      {edit.kind === "idle" ? (
        <Row variant="bare" data-testid="turn-user" xstyle={userMessageStyles.bubble}>
          {original}
          {editable && (
            <Row.Primary
              ref={editButtonRef}
              aria-keyshortcuts="F2"
              aria-description={original}
              xstyle={srOnly}
              onClick={beginEdit}
              onKeyDown={(event) => {
                if (event.key !== "F2") return;
                event.preventDefault();
                beginEdit();
              }}
            >
              Edit Message
            </Row.Primary>
          )}
        </Row>
      ) : (
        <div aria-busy={edit.kind === "saving" || undefined} {...props(userMessageStyles.edit)}>
          {edit.kind === "editing" && edit.error !== undefined && (
            <span role="alert" {...props(intent.danger, truncate, userMessageStyles.editError)}>
              {edit.error}
            </span>
          )}
          <div {...props(userMessageStyles.editFrame)}>
            <textarea
              ref={textareaRef}
              aria-label="Edit message"
              value={edit.text}
              disabled={edit.kind === "saving"}
              rows={Math.min(8, Math.max(2, edit.text.split("\n").length))}
              {...props(userMessageStyles.editTextarea)}
              onChange={(event) => setEdit({ kind: "editing", text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  cancelEdit();
                } else if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void saveEdit();
                }
              }}
            />
            <div {...props(userMessageStyles.editActions)}>
              <Button
                variant="ghost"
                size="xs"
                disabled={edit.kind === "saving"}
                onClick={cancelEdit}
              >
                Cancel
              </Button>
              <Button
                variant="solid"
                size="xs"
                loading={edit.kind === "saving"}
                onClick={() => void saveEdit()}
              >
                Save
              </Button>
            </div>
          </div>
        </div>
      )}
      {!pending && branch !== undefined && branch.count > 1 && (
        <div {...props(userMessageStyles.metaRow)}>
          <div
            role="group"
            aria-label="Message branches"
            {...props(text.xs, userMessageStyles.branchSwitcher)}
          >
            <Button
              variant="ghost"
              size="2xs"
              iconOnly
              aria-label="Previous branch"
              disabled={onSwitchBranch === undefined || branch.index <= 1}
              onClick={() => onSwitchBranch?.(-1)}
            >
              <span {...props(userMessageStyles.chevronPrev)}>
                <Icon name="chevron-right" size="2xs" />
              </span>
            </Button>
            <span>
              {branch.index} / {branch.count}
            </span>
            <Button
              variant="ghost"
              size="2xs"
              iconOnly
              icon="chevron-right"
              aria-label="Next branch"
              disabled={onSwitchBranch === undefined || branch.index >= branch.count}
              onClick={() => onSwitchBranch?.(1)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
