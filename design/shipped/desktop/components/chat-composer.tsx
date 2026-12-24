// Written by kit/boards.mjs from kit/scenes/chat-composer.mjs.
import { Composer as ComposerDrawn } from "../kit/out/scenes/composer.js";
import { ComposerDraft as ComposerDraftDrawn } from "../kit/out/scenes/composer-draft.js";
import { ComposerCollapsed as ComposerCollapsedDrawn } from "../kit/out/scenes/composer-collapsed.js";
import { ComposerRunning as ComposerRunningDrawn } from "../kit/out/scenes/composer-running.js";
import { ComposerRunningDraft as ComposerRunningDraftDrawn } from "../kit/out/scenes/composer-running-draft.js";
import { ComposerRunningQueue as ComposerRunningQueueDrawn } from "../kit/out/scenes/composer-running-queue.js";
import { ComposerStopping as ComposerStoppingDrawn } from "../kit/out/scenes/composer-stopping.js";
import { ComposerSteerNext as ComposerSteerNextDrawn } from "../kit/out/scenes/composer-steer-next.js";
import { ComposerAnswering as ComposerAnsweringDrawn } from "../kit/out/scenes/composer-answering.js";
import { ComposerDisabled as ComposerDisabledDrawn } from "../kit/out/scenes/composer-disabled.js";
import { ComposerEditingQueued as ComposerEditingQueuedDrawn } from "../kit/out/scenes/composer-editing-queued.js";
import { ComposerSending as ComposerSendingDrawn } from "../kit/out/scenes/composer-sending.js";
import { ComposerAttachmentsReading as ComposerAttachmentsReadingDrawn } from "../kit/out/scenes/composer-attachments-reading.js";
import { ComposerAttachmentError as ComposerAttachmentErrorDrawn } from "../kit/out/scenes/composer-attachment-error.js";
import { ComposerOffline as ComposerOfflineDrawn } from "../kit/out/scenes/composer-offline.js";
import { ComposerDraggingFiles as ComposerDraggingFilesDrawn } from "../kit/out/scenes/composer-dragging-files.js";
import { AddMenu as AddMenuDrawn } from "../kit/out/scenes/add-menu.js";
import { AddMenuSkills as AddMenuSkillsDrawn } from "../kit/out/scenes/add-menu-skills.js";
import { Suggestions as SuggestionsDrawn } from "../kit/out/scenes/suggestions.js";
import { SuggestionsFiles as SuggestionsFilesDrawn } from "../kit/out/scenes/suggestions-files.js";
import { SuggestionsArgument as SuggestionsArgumentDrawn } from "../kit/out/scenes/suggestions-argument.js";
import { SuggestionsLoading as SuggestionsLoadingDrawn } from "../kit/out/scenes/suggestions-loading.js";
import { SuggestionsError as SuggestionsErrorDrawn } from "../kit/out/scenes/suggestions-error.js";
import { SuggestionsFilesLoading as SuggestionsFilesLoadingDrawn } from "../kit/out/scenes/suggestions-files-loading.js";
import { SuggestionsEmpty as SuggestionsEmptyDrawn } from "../kit/out/scenes/suggestions-empty.js";
import { SuggestionsFilesEmpty as SuggestionsFilesEmptyDrawn } from "../kit/out/scenes/suggestions-files-empty.js";
import { SuggestionPreview as SuggestionPreviewDrawn } from "../kit/out/scenes/suggestion-preview.js";
import { SuggestionPreviewSkill as SuggestionPreviewSkillDrawn } from "../kit/out/scenes/suggestion-preview-skill.js";
import { SuggestionPreviewCommand as SuggestionPreviewCommandDrawn } from "../kit/out/scenes/suggestion-preview-command.js";
import { Chip as ChipDrawn } from "../kit/out/scenes/chip.js";
import { ChipRemovable as ChipRemovableDrawn } from "../kit/out/scenes/chip-removable.js";
import { ChipPreview as ChipPreviewDrawn } from "../kit/out/scenes/chip-preview.js";
import { ChipSelected as ChipSelectedDrawn } from "../kit/out/scenes/chip-selected.js";
import { Attachments as AttachmentsDrawn } from "../kit/out/scenes/attachments.js";
import { AttachmentsLoading as AttachmentsLoadingDrawn } from "../kit/out/scenes/attachments-loading.js";
import { AttachmentsFailed as AttachmentsFailedDrawn } from "../kit/out/scenes/attachments-failed.js";
import { AttachmentsRemoved as AttachmentsRemovedDrawn } from "../kit/out/scenes/attachments-removed.js";
import { AttachmentsFile as AttachmentsFileDrawn } from "../kit/out/scenes/attachments-file.js";
import { AttachmentsUnreachable as AttachmentsUnreachableDrawn } from "../kit/out/scenes/attachments-unreachable.js";
import { ModelPicker as ModelPickerDrawn } from "../kit/out/scenes/model-picker.js";
import { ModelPickerNoMatch as ModelPickerNoMatchDrawn } from "../kit/out/scenes/model-picker-no-match.js";
import { ModelPickerNotConnected as ModelPickerNotConnectedDrawn } from "../kit/out/scenes/model-picker-not-connected.js";
import { ModelPickerAllHidden as ModelPickerAllHiddenDrawn } from "../kit/out/scenes/model-picker-all-hidden.js";
import { ModelPickerNoProviders as ModelPickerNoProvidersDrawn } from "../kit/out/scenes/model-picker-no-providers.js";
import { ModelPickerNoModels as ModelPickerNoModelsDrawn } from "../kit/out/scenes/model-picker-no-models.js";
import { ModelPickerAddProvider as ModelPickerAddProviderDrawn } from "../kit/out/scenes/model-picker-add-provider.js";
import { ModelPickerLoading as ModelPickerLoadingDrawn } from "../kit/out/scenes/model-picker-loading.js";
import { ModelSettings as ModelSettingsDrawn } from "../kit/out/scenes/model-settings.js";
import { ModelSettingsStarred as ModelSettingsStarredDrawn } from "../kit/out/scenes/model-settings-starred.js";
import { ModelSettingsNoEffort as ModelSettingsNoEffortDrawn } from "../kit/out/scenes/model-settings-no-effort.js";
import { ModelPickerPeek as ModelPickerPeekDrawn } from "../kit/out/scenes/model-picker-peek.js";
import { ModelCard as ModelCardDrawn } from "../kit/out/scenes/model-card.js";
import { ModelCardOwnReasoning as ModelCardOwnReasoningDrawn } from "../kit/out/scenes/model-card-own-reasoning.js";
import { FooterBar as FooterBarDrawn } from "../kit/out/scenes/footer-bar.js";
import { FooterBarWarning as FooterBarWarningDrawn } from "../kit/out/scenes/footer-bar-warning.js";
import { FooterBarDetached as FooterBarDetachedDrawn } from "../kit/out/scenes/footer-bar-detached.js";
import { FooterBarNoRepository as FooterBarNoRepositoryDrawn } from "../kit/out/scenes/footer-bar-no-repository.js";
import { BranchMenu as BranchMenuDrawn } from "../kit/out/scenes/branch-menu.js";
import { BranchMenuLoading as BranchMenuLoadingDrawn } from "../kit/out/scenes/branch-menu-loading.js";
import { BranchMenuError as BranchMenuErrorDrawn } from "../kit/out/scenes/branch-menu-error.js";
import { BranchMenuDetached as BranchMenuDetachedDrawn } from "../kit/out/scenes/branch-menu-detached.js";
import { BranchMenuSwitchRefused as BranchMenuSwitchRefusedDrawn } from "../kit/out/scenes/branch-menu-switch-refused.js";
import { BranchMenuUntrusted as BranchMenuUntrustedDrawn } from "../kit/out/scenes/branch-menu-untrusted.js";
import { BranchMenuNewWorktree as BranchMenuNewWorktreeDrawn } from "../kit/out/scenes/branch-menu-new-worktree.js";
import { NewBranch as NewBranchDrawn } from "../kit/out/scenes/new-branch.js";
import { NewBranchEmpty as NewBranchEmptyDrawn } from "../kit/out/scenes/new-branch-empty.js";
import { NewBranchCreating as NewBranchCreatingDrawn } from "../kit/out/scenes/new-branch-creating.js";
import { NewBranchError as NewBranchErrorDrawn } from "../kit/out/scenes/new-branch-error.js";
import { HostMenu as HostMenuDrawn } from "../kit/out/scenes/host-menu.js";
import { HostMenuUnknown as HostMenuUnknownDrawn } from "../kit/out/scenes/host-menu-unknown.js";

export function Composer() {
  return <ComposerDrawn />;
}

export function ComposerDraft() {
  return <ComposerDraftDrawn />;
}

export function ComposerCollapsed() {
  return <ComposerCollapsedDrawn />;
}

export function ComposerRunning() {
  return <ComposerRunningDrawn />;
}

export function ComposerRunningDraft() {
  return <ComposerRunningDraftDrawn />;
}

export function ComposerRunningQueue() {
  return <ComposerRunningQueueDrawn />;
}

export function ComposerStopping() {
  return <ComposerStoppingDrawn />;
}

export function ComposerSteerNext() {
  return <ComposerSteerNextDrawn />;
}

export function ComposerAnswering() {
  return <ComposerAnsweringDrawn />;
}

export function ComposerDisabled() {
  return <ComposerDisabledDrawn />;
}

export function ComposerEditingQueued() {
  return <ComposerEditingQueuedDrawn />;
}

export function ComposerSending() {
  return <ComposerSendingDrawn />;
}

export function ComposerAttachmentsReading() {
  return <ComposerAttachmentsReadingDrawn />;
}

export function ComposerAttachmentError() {
  return <ComposerAttachmentErrorDrawn />;
}

export function ComposerOffline() {
  return <ComposerOfflineDrawn />;
}

export function ComposerDraggingFiles() {
  return <ComposerDraggingFilesDrawn />;
}

export function AddMenu() {
  return <AddMenuDrawn />;
}

export function AddMenuSkills() {
  return <AddMenuSkillsDrawn />;
}

export function Suggestions() {
  return <SuggestionsDrawn />;
}

export function SuggestionsFiles() {
  return <SuggestionsFilesDrawn />;
}

export function SuggestionsArgument() {
  return <SuggestionsArgumentDrawn />;
}

export function SuggestionsLoading() {
  return <SuggestionsLoadingDrawn />;
}

export function SuggestionsError() {
  return <SuggestionsErrorDrawn />;
}

export function SuggestionsFilesLoading() {
  return <SuggestionsFilesLoadingDrawn />;
}

export function SuggestionsEmpty() {
  return <SuggestionsEmptyDrawn />;
}

export function SuggestionsFilesEmpty() {
  return <SuggestionsFilesEmptyDrawn />;
}

export function SuggestionPreview() {
  return <SuggestionPreviewDrawn />;
}

export function SuggestionPreviewSkill() {
  return <SuggestionPreviewSkillDrawn />;
}

export function SuggestionPreviewCommand() {
  return <SuggestionPreviewCommandDrawn />;
}

export function Chip() {
  return <ChipDrawn />;
}

export function ChipRemovable() {
  return <ChipRemovableDrawn />;
}

export function ChipPreview() {
  return <ChipPreviewDrawn />;
}

export function ChipSelected() {
  return <ChipSelectedDrawn />;
}

export function Attachments() {
  return <AttachmentsDrawn />;
}

export function AttachmentsLoading() {
  return <AttachmentsLoadingDrawn />;
}

export function AttachmentsFailed() {
  return <AttachmentsFailedDrawn />;
}

export function AttachmentsRemoved() {
  return <AttachmentsRemovedDrawn />;
}

export function AttachmentsFile() {
  return <AttachmentsFileDrawn />;
}

export function AttachmentsUnreachable() {
  return <AttachmentsUnreachableDrawn />;
}

export function ModelPicker() {
  return <ModelPickerDrawn />;
}

export function ModelPickerNoMatch() {
  return <ModelPickerNoMatchDrawn />;
}

export function ModelPickerNotConnected() {
  return <ModelPickerNotConnectedDrawn />;
}

export function ModelPickerAllHidden() {
  return <ModelPickerAllHiddenDrawn />;
}

export function ModelPickerNoProviders() {
  return <ModelPickerNoProvidersDrawn />;
}

export function ModelPickerNoModels() {
  return <ModelPickerNoModelsDrawn />;
}

export function ModelPickerAddProvider() {
  return <ModelPickerAddProviderDrawn />;
}

export function ModelPickerLoading() {
  return <ModelPickerLoadingDrawn />;
}

export function ModelSettings() {
  return <ModelSettingsDrawn />;
}

export function ModelSettingsStarred() {
  return <ModelSettingsStarredDrawn />;
}

export function ModelSettingsNoEffort() {
  return <ModelSettingsNoEffortDrawn />;
}

export function ModelPickerPeek() {
  return <ModelPickerPeekDrawn />;
}

export function ModelCard() {
  return <ModelCardDrawn />;
}

export function ModelCardOwnReasoning() {
  return <ModelCardOwnReasoningDrawn />;
}

export function FooterBar() {
  return <FooterBarDrawn />;
}

export function FooterBarWarning() {
  return <FooterBarWarningDrawn />;
}

export function FooterBarDetached() {
  return <FooterBarDetachedDrawn />;
}

export function FooterBarNoRepository() {
  return <FooterBarNoRepositoryDrawn />;
}

export function BranchMenu() {
  return <BranchMenuDrawn />;
}

export function BranchMenuLoading() {
  return <BranchMenuLoadingDrawn />;
}

export function BranchMenuError() {
  return <BranchMenuErrorDrawn />;
}

export function BranchMenuDetached() {
  return <BranchMenuDetachedDrawn />;
}

export function BranchMenuSwitchRefused() {
  return <BranchMenuSwitchRefusedDrawn />;
}

export function BranchMenuUntrusted() {
  return <BranchMenuUntrustedDrawn />;
}

export function BranchMenuNewWorktree() {
  return <BranchMenuNewWorktreeDrawn />;
}

export function NewBranch() {
  return <NewBranchDrawn />;
}

export function NewBranchEmpty() {
  return <NewBranchEmptyDrawn />;
}

export function NewBranchCreating() {
  return <NewBranchCreatingDrawn />;
}

export function NewBranchError() {
  return <NewBranchErrorDrawn />;
}

export function HostMenu() {
  return <HostMenuDrawn />;
}

export function HostMenuUnknown() {
  return <HostMenuUnknownDrawn />;
}
