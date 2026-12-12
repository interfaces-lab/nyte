import type {
  ModelsView,
  ResourcesSkill,
  StoreDelivery,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactElement, Ref } from "react";
import { composerStyles } from "./composer.stylex.ts";
import { ModelChip } from "./model-chip.tsx";

const IME_KEY_CODE = 229;

export type ComposerVariant = "new-chat" | "follow-up";

export type ComposerAttachment =
  | {
      readonly kind: "image";
      readonly id: string;
      readonly name: string;
      readonly previewUrl: string;
      readonly file?: File;
    }
  | {
      readonly kind: "file";
      readonly id: string;
      readonly name: string;
      readonly file?: File;
    };

export interface ComposerSubmitPayload {
  readonly text: string;
  readonly delivery: StoreDelivery;
  readonly attachments: readonly ComposerAttachment[];
}

export interface ComposerProps {
  readonly variant: ComposerVariant;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly onSubmit: (payload: ComposerSubmitPayload) => void;
  readonly running?: boolean;
  readonly stopping?: boolean;
  readonly onStop?: () => void;
  readonly disabled?: boolean;
  readonly modelsView?: ModelsView;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly onSelectModel?: (model: StoreModel, thinking: StoreThinking) => void;
  readonly onSelectThinking?: (thinking: StoreThinking) => void;
  readonly attachments?: readonly ComposerAttachment[];
  readonly onAttachFiles?: (files: readonly File[]) => void;
  readonly onRemoveAttachment?: (id: string) => void;
  readonly skills?: readonly ResourcesSkill[];
  readonly inputRef?: Ref<HTMLTextAreaElement>;
}

function mergeRefs<T>(
  primary: Ref<T> | undefined,
  secondary: Ref<T> | undefined,
): (node: T | null) => void {
  return (node) => {
    for (const ref of [primary, secondary]) {
      if (typeof ref === "function") {
        ref(node);
      } else if (ref !== undefined && ref !== null) {
        ref.current = node;
      }
    }
  };
}

export function Composer({
  variant,
  value,
  onValueChange,
  onSubmit,
  running = false,
  stopping = false,
  onStop,
  disabled = false,
  modelsView,
  model,
  thinking,
  onSelectModel,
  onSelectThinking,
  attachments = [],
  onAttachFiles,
  onRemoveAttachment,
  skills = [],
  inputRef,
}: ComposerProps): ReactElement {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [wrapped, setWrapped] = useState(false);

  const isNewChat = variant === "new-chat";
  const hasAttachments = attachments.length > 0;
  const hasSubmission = value.trim().length > 0 || hasAttachments;
  const isMultiline = value.includes("\n") || wrapped;
  const compact = !isNewChat && !hasAttachments && !isMultiline;
  const expandedFollowUp = !isNewChat && !compact;
  const placeholder = isNewChat
    ? "Ask Nyte, or type / for skills and @ for context"
    : running
      ? "Steer without stopping"
      : "Add a follow-up";

  const submit = (delivery: StoreDelivery): void => {
    if (disabled || !hasSubmission) return;
    setWrapped(false);
    if (textareaRef.current !== null) {
      textareaRef.current.style.height = "";
    }
    onSubmit({
      text: value,
      delivery,
      attachments,
    });
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submit("steer");
  };

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    const element = event.currentTarget;
    const nextValue = element.value;

    let nextCompact = compact;
    if (!isNewChat) {
      if (nextValue.length === 0) {
        setWrapped(false);
        nextCompact = !hasAttachments;
      } else if (
        compact &&
        (nextValue.includes("\n") || element.scrollWidth > element.clientWidth)
      ) {
        setWrapped(true);
        nextCompact = false;
      }
    }

    onValueChange(nextValue);
    if (nextCompact) {
      element.style.height = "";
    } else {
      element.style.height = "auto";
      element.style.height = `${String(element.scrollHeight)}px`;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing || event.keyCode === IME_KEY_CODE) return;

    if (event.key === "Enter") {
      if (event.shiftKey) return;
      event.preventDefault();
      if (event.repeat || disabled || !hasSubmission) return;

      submit(running && (event.metaKey || event.ctrlKey) ? "queue" : "steer");
      return;
    }

    if (event.key === "Escape" && running && !hasSubmission && !disabled && onStop !== undefined) {
      event.preventDefault();
      onStop();
    }
  };

  const insertText = (token: string): void => {
    const separator = value === "" || /\s$/u.test(value) ? "" : " ";
    onValueChange(`${value}${separator}${token}`);
    textareaRef.current?.focus();
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      {...props(
        composerStyles.frame,
        isNewChat && composerStyles.frameNewChat,
        compact && composerStyles.frameFollowUpCompact,
        expandedFollowUp && composerStyles.frameFollowUpExpanded,
      )}
    >
      {onAttachFiles !== undefined && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          disabled={disabled}
          tabIndex={-1}
          hidden
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (picked.length > 0) onAttachFiles(picked);
          }}
        />
      )}
      {hasAttachments && (
        <ul
          aria-label="Attachments"
          {...props(composerStyles.attachments, isNewChat && composerStyles.attachmentsNewChat)}
        >
          {attachments.map((attachment) => (
            <li key={attachment.id} {...props(surfaceTheme.gray, composerStyles.attachment)}>
              {attachment.kind === "image" ? (
                <span {...props(composerStyles.attachmentImageFrame, hairline.controlRing)}>
                  <img
                    src={attachment.previewUrl}
                    alt={attachment.name}
                    {...props(composerStyles.attachmentImageBox)}
                  />
                </span>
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
        </ul>
      )}
      <div
        {...props(
          composerStyles.layout,
          isNewChat && composerStyles.layoutNewChat,
          compact && composerStyles.layoutCompact,
        )}
      >
        <div {...props(composerStyles.editor, compact && composerStyles.editorCompact)}>
          <textarea
            ref={mergeRefs(textareaRef, inputRef)}
            rows={1}
            aria-label="Message"
            placeholder={placeholder}
            value={value}
            disabled={disabled}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            {...props(
              composerStyles.input,
              isNewChat && composerStyles.inputNewChat,
              isNewChat && hasAttachments && composerStyles.inputNewChatAttached,
              compact && composerStyles.inputCompact,
              expandedFollowUp && composerStyles.inputExpanded,
            )}
          />
        </div>
        <div
          {...props(
            composerStyles.controls,
            isNewChat && composerStyles.controlsNewChat,
            compact && composerStyles.controlsCompact,
            expandedFollowUp && composerStyles.controlsExpanded,
          )}
        >
          <Menu>
            <span {...props(composerStyles.addButton, compact && composerStyles.addButtonCompact)}>
              <MenuTrigger
                render={
                  <Button
                    iconOnly
                    icon="plus"
                    aria-label="Add to message"
                    disabled={disabled}
                    pill
                  />
                }
              />
            </span>
            <MenuContent
              side={isNewChat ? "bottom" : "top"}
              xstyle={composerStyles.addMenu}
              finalFocus={() => textareaRef.current}
            >
              {skills.length > 0 ? (
                <MenuSub>
                  <MenuSubTrigger icon="skills" meta="/">
                    Skills
                  </MenuSubTrigger>
                  <MenuSubContent>
                    {skills.map((skill) => (
                      <MenuItem
                        key={skill.path}
                        icon="skills"
                        onClick={() => insertText(`/${skill.name} `)}
                      >
                        {skill.name}
                      </MenuItem>
                    ))}
                  </MenuSubContent>
                </MenuSub>
              ) : (
                <MenuItem icon="skills" meta="/" onClick={() => insertText("/")}>
                  Skills
                </MenuItem>
              )}
              <MenuItem icon="more" meta="@" onClick={() => insertText("@")}>
                Mention Context
              </MenuItem>
              {onAttachFiles !== undefined && (
                <>
                  <MenuSeparator />
                  <MenuItem icon="paperclip" onClick={() => fileInputRef.current?.click()}>
                    Attach Files…
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
          <span {...props(composerStyles.modelSlot, compact && composerStyles.modelSlotCompact)}>
            <ModelChip
              modelsView={modelsView}
              model={model}
              thinking={thinking}
              disabled={disabled}
              onSelectModel={onSelectModel}
              onSelectThinking={onSelectThinking}
            />
          </span>
          <span {...props(composerStyles.sendActions, compact && composerStyles.sendCompact)}>
            {running && (
              <Button
                iconOnly
                icon="square"
                aria-label="Stop response"
                title="Stop response (Esc)"
                data-testid="stop-button"
                variant="solid"
                tone="primary"
                pill
                disabled={disabled || onStop === undefined}
                loading={stopping}
                onClick={onStop}
              />
            )}
            {(!running || hasSubmission) && (
              <Button
                iconOnly
                icon="arrow-up"
                aria-label="Send message"
                title={running ? "Steer (Enter)" : "Send Message (Enter)"}
                data-testid="send-button"
                type="submit"
                variant="solid"
                tone="primary"
                pill
                disabled={disabled || !hasSubmission}
              />
            )}
          </span>
        </div>
      </div>
    </form>
  );
}
