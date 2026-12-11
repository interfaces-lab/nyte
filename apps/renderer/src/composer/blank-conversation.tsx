import type {
  ModelsView,
  ResourcesCatalog,
  StoreDelivery,
  StoreModel,
  StoreThinking,
  WorkspaceBranch,
  WorkspaceRepository,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import type { WorkspaceRow } from "../feeds/types.ts";
import { ModelPicker } from "../models/model-picker.tsx";
import {
  catalogFromModelsView,
  draftModel,
  modelRefFor,
  selectedModelOption,
} from "../models/model-picker-state.ts";
import type { ModelMode, PickerCatalog } from "../models/model-picker-state.ts";
import type { MentionFile, MessageReference } from "../references/message-references.ts";
import type {
  ComposerContentPart,
  ComposerDocumentState,
  ComposerSubmission,
} from "./composer-document.ts";
import { omittedMessage } from "./composer-draft.ts";
import type { ComposerImageAttachment } from "./composer-draft.ts";
import type { ComposerEditorHandle } from "./composer-editor.tsx";
import { bindComposerFileDrop } from "./composer-file-drop.ts";
import type { ComposerFile } from "./composer-file-drop.ts";
import { nextIntake, NO_INTAKE, takeFiles } from "./composer-files.ts";
import { ComposerFrame } from "./composer-frame.tsx";
import { readModes } from "./composer-modes.tsx";
import type { ComposerModes, ModeSetting } from "./composer-modes.tsx";
import { composerSendPlan } from "./composer-plan.ts";
import { composerScreenStyles } from "./composer-screen.stylex.ts";
import { composerSource } from "./composer-suggestions.tsx";
import { WorkspaceContext } from "./workspace-context.tsx";

export type BlankConversationStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "waiting" }
  | { readonly kind: "starting" }
  | { readonly kind: "refused"; readonly message: string; readonly fix?: "choose-model" }
  | { readonly kind: "failed"; readonly cause?: string };

export interface BlankConversationSendInput {
  readonly text: string;
  readonly delivery: StoreDelivery;
  readonly references: readonly MessageReference[];
  readonly parts: readonly ComposerContentPart[];
  readonly attachments: readonly ComposerImageAttachment[];
  readonly folder: string | undefined;
  readonly model: StoreModel | undefined;
  readonly thinking: StoreThinking | undefined;
  readonly modes: Readonly<Record<string, boolean>>;
}

export interface BlankConversationProps {
  readonly active?: boolean;
  readonly folder?: string;
  readonly homeLabel?: string;
  readonly workspaces?: readonly WorkspaceRow[];
  readonly repository?: WorkspaceRepository;
  readonly branches?: readonly WorkspaceBranch[];
  readonly branchesLoading?: boolean;
  readonly branchesError?: string;
  readonly showEnvironment?: boolean;
  readonly environmentLabel?: string;
  readonly modelsView?: ModelsView;
  readonly modelCatalog?: PickerCatalog;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly catalog?: ResourcesCatalog;
  readonly mentionFiles?: readonly MentionFile[];
  readonly mentionFilesStatus?: "loading" | "error" | "ready";
  readonly modes?: ComposerModes;
  readonly modeSettings?: readonly ModeSetting[];
  readonly initialDraft?: string;
  readonly initialAttachments?: readonly ComposerImageAttachment[];
  readonly omittedAttachments?: number;
  readonly status?: BlankConversationStatus;
  readonly placeholder?: string;
  readonly inputRef?: (element: ComposerEditorHandle | null) => void;
  readonly resolveFilePath?: (file: File) => string;
  readonly onSelectFolder?: (folder: string | null) => void;
  readonly onPickFolder?: () => void;
  readonly onLoadBranches?: () => Promise<readonly WorkspaceBranch[]>;
  readonly onCheckoutBranch?: (name: string) => void | Promise<unknown>;
  readonly onCreateBranch?: (name: string) => void | Promise<unknown>;
  readonly onOpenServerSettings?: () => void;
  readonly onSelectModel?: (
    model: StoreModel,
    thinking: StoreThinking,
    modes: readonly ModelMode[],
  ) => void;
  readonly onSelectThinking?: (thinking: StoreThinking) => void;
  readonly onToggleStarModel?: (model: StoreModel, starred: boolean) => void;
  readonly onManageProviders?: () => void;
  readonly onCancelSend?: () => void;
  readonly onSend: (input: BlankConversationSendInput) => void | Promise<void>;
}

const IDLE_STATUS: BlankConversationStatus = { kind: "idle" };

export function BlankConversation({
  active = true,
  folder,
  homeLabel,
  workspaces,
  repository,
  branches,
  branchesLoading,
  branchesError,
  showEnvironment,
  environmentLabel,
  modelsView,
  modelCatalog,
  model: modelProp,
  thinking: thinkingProp,
  catalog,
  mentionFiles,
  mentionFilesStatus,
  modes: modesProp,
  modeSettings,
  initialDraft = "",
  initialAttachments = [],
  omittedAttachments = 0,
  status = IDLE_STATUS,
  placeholder = "Ask Nyte, or type / for skills and @ for context",
  inputRef,
  resolveFilePath,
  onSelectFolder,
  onPickFolder,
  onLoadBranches,
  onCheckoutBranch,
  onCreateBranch,
  onOpenServerSettings,
  onSelectModel,
  onSelectThinking,
  onToggleStarModel,
  onManageProviders,
  onCancelSend,
  onSend,
}: BlankConversationProps): ReactElement {
  const [document, setDocument] = useState<ComposerDocumentState>(() => ({
    text: initialDraft,
    selectionStart: initialDraft.length,
    selectionEnd: initialDraft.length,
  }));
  const [attachments, setAttachments] = useState<readonly ComposerImageAttachment[]>(
    () => initialAttachments,
  );
  const [chosenModes, setChosenModes] = useState<Readonly<Record<string, boolean>>>({});
  const [localChoice, setLocalChoice] = useState<
    { readonly model?: StoreModel; readonly thinking?: StoreThinking } | undefined
  >(undefined);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [intake, setIntake] = useState(NO_INTAKE);
  const editorRef = useRef<ComposerEditorHandle | null>(null);

  const held = status.kind === "waiting" || status.kind === "starting";
  const resolvedCatalog = modelCatalog ?? catalogFromModelsView(modelsView);

  const activeChoice = {
    model: modelProp ?? localChoice?.model,
    thinking: thinkingProp ?? localChoice?.thinking,
  };

  const selected = selectedModelOption(
    resolvedCatalog?.models ?? [],
    draftModel(activeChoice, resolvedCatalog?.defaults),
  );

  const modes: ComposerModes = modesProp ?? {
    modes: readModes(modeSettings, chosenModes),
    set: setChosenModes,
  };

  const attachInput = (handle: ComposerEditorHandle | null): void => {
    editorRef.current = handle;
    inputRef?.(handle);
  };

  const start = async (
    submission: ComposerSubmission,
    delivery: StoreDelivery,
  ): Promise<void> => {
    const plan = composerSendPlan({ submission, attachments, commands: [], delivery });

    if (plan.kind !== "message") return;

    const enabledModes = Object.fromEntries(
      modes.modes.filter((mode) => mode.on).map((mode) => [mode.id, true]),
    );

    await onSend({
      text: submission.text.trim(),
      delivery: plan.delivery,
      references: submission.references,
      parts: submission.parts,
      attachments,
      folder,
      model: selected === undefined ? activeChoice.model : modelRefFor(selected.option, selected.modes),
      thinking: activeChoice.thinking,
      modes: enabledModes,
    });
  };

  const addFiles = (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ): Promise<string | undefined> =>
    takeFiles({
      files,
      editor: editorRef.current,
      signal,
      resolveFilePath,
      step: (event) => setIntake((current) => nextIntake(current, event)),
      attach: (taken) => setAttachments((current) => [...current, ...taken]),
    });

  const bindFileDrop = (element: HTMLDivElement | null): (() => void) | undefined =>
    element === null
      ? undefined
      : bindComposerFileDrop({
          element,
          disabled: held,
          onFiles: (files) => void addFiles(files),
        });

  const suggestionCatalog =
    catalog === undefined
      ? undefined
      : composerSource(
          {
            commands: [],
            skills: catalog.skills.map((skill) => ({
              name: skill.name,
              description: skill.description,
              path: skill.path,
              scope: skill.scope,
            })),
          },
          false,
        );

  const resolvedMentionFiles =
    folder === undefined
      ? undefined
      : mentionFilesStatus === "loading"
        ? ({ status: "loading" } as const)
        : mentionFilesStatus === "error"
          ? ({ status: "error" } as const)
          : composerSource(mentionFiles ?? [], false);

  return (
    <div {...props(composerScreenStyles.screen)}>
      <div
        ref={bindFileDrop}
        data-blank-conversation=""
        {...props(composerScreenStyles.blank)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || status.kind !== "waiting") return;
          event.preventDefault();
          onCancelSend?.();
        }}
      >
        <div {...props(composerScreenStyles.blankColumn)}>
          <WorkspaceContext
            active={active}
            folder={folder}
            homeLabel={homeLabel}
            workspaces={workspaces}
            repository={repository}
            branches={branches}
            branchesLoading={branchesLoading}
            branchesError={branchesError}
            showEnvironment={showEnvironment}
            environmentLabel={environmentLabel}
            onSelectFolder={onSelectFolder}
            onPickFolder={onPickFolder}
            onLoadBranches={onLoadBranches}
            onCheckoutBranch={onCheckoutBranch}
            onCreateBranch={onCreateBranch}
            onOpenServerSettings={onOpenServerSettings}
          />
          <ComposerFrame
            surface="new-chat"
            document={document}
            onDocumentChange={setDocument}
            onSubmit={start}
            placeholder={placeholder}
            disabled={held}
            root={folder}
            suggestionCatalog={suggestionCatalog}
            mentionFiles={resolvedMentionFiles}
            attachments={attachments}
            attachmentBusy={intake.reads !== 0}
            attachmentError={
              intake.error ??
              (omittedAttachments === 0 ? undefined : omittedMessage(omittedAttachments))
            }
            onFilesSelected={addFiles}
            onAttachmentRemove={(id) => {
              setAttachments((current) => current.filter((attachment) => attachment.id !== id));
              setIntake((current) => nextIntake(current, { kind: "cleared" }));
            }}
            inputRef={attachInput}
            modes={modes}
            model={
              <ModelPicker
                catalog={resolvedCatalog}
                current={selected?.option}
                thinkingLevel={activeChoice.thinking}
                modes={selected?.modes ?? []}
                open={pickerOpen}
                onOpenChange={setPickerOpen}
                onChange={(change) => {
                  setLocalChoice({ model: change.model, thinking: change.thinkingLevel });
                  onSelectModel?.(change.model, change.thinkingLevel, change.modes);
                }}
                onSelectThinking={onSelectThinking}
                onToggleStarModel={onToggleStarModel}
                onManageProviders={onManageProviders}
              />
            }
          />
          {status.kind === "waiting" && (
            <div role="status" {...props(text.base, composerScreenStyles.startRow)}>
              Sends when Nyte connects
              {onCancelSend !== undefined && (
                <Button variant="ghost" size="xs" onClick={onCancelSend}>
                  Cancel
                </Button>
              )}
            </div>
          )}
          {(status.kind === "refused" || status.kind === "failed") && (
            <div
              role="alert"
              title={status.kind === "failed" ? status.cause : undefined}
              {...props(
                intent.danger,
                composerScreenStyles.error,
                status.kind === "refused" &&
                  status.fix !== undefined &&
                  composerScreenStyles.startRow,
              )}
            >
              {status.kind === "failed" ? "Couldn’t start the chat. Try again." : status.message}
              {status.kind === "refused" && status.fix === "choose-model" && (
                <Button variant="ghost" size="xs" onClick={() => setPickerOpen(true)}>
                  Choose Model
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
