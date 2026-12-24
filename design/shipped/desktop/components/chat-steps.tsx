// Written by kit/boards.mjs from kit/scenes/chat-steps.mjs.
import { StepGroup as StepGroupDrawn } from "../kit/out/scenes/step-group.js";
import { StepGroupExpanded as StepGroupExpandedDrawn } from "../kit/out/scenes/step-group-expanded.js";
import { StepGroupRunning as StepGroupRunningDrawn } from "../kit/out/scenes/step-group-running.js";
import { StepGroupThinking as StepGroupThinkingDrawn } from "../kit/out/scenes/step-group-thinking.js";
import { StepGroupThought as StepGroupThoughtDrawn } from "../kit/out/scenes/step-group-thought.js";
import { StepGroupNoContent as StepGroupNoContentDrawn } from "../kit/out/scenes/step-group-no-content.js";
import { StepGroupTrouble as StepGroupTroubleDrawn } from "../kit/out/scenes/step-group-trouble.js";
import { StepGroupLong as StepGroupLongDrawn } from "../kit/out/scenes/step-group-long.js";
import { ToolLine as ToolLineDrawn } from "../kit/out/scenes/tool-line.js";
import { ToolLinePeek as ToolLinePeekDrawn } from "../kit/out/scenes/tool-line-peek.js";
import { ToolLineRunning as ToolLineRunningDrawn } from "../kit/out/scenes/tool-line-running.js";
import { ToolLineEnded as ToolLineEndedDrawn } from "../kit/out/scenes/tool-line-ended.js";
import { ToolLineLongOutput as ToolLineLongOutputDrawn } from "../kit/out/scenes/tool-line-long-output.js";
import { ToolLineImages as ToolLineImagesDrawn } from "../kit/out/scenes/tool-line-images.js";
import { ShellCall as ShellCallDrawn } from "../kit/out/scenes/shell-call.js";
import { ShellCallRunning as ShellCallRunningDrawn } from "../kit/out/scenes/shell-call-running.js";
import { ShellCallEnded as ShellCallEndedDrawn } from "../kit/out/scenes/shell-call-ended.js";
import { ShellCallCopied as ShellCallCopiedDrawn } from "../kit/out/scenes/shell-call-copied.js";
import { EditCall as EditCallDrawn } from "../kit/out/scenes/edit-call.js";
import { EditCallRunning as EditCallRunningDrawn } from "../kit/out/scenes/edit-call-running.js";
import { EditCallEnded as EditCallEndedDrawn } from "../kit/out/scenes/edit-call-ended.js";
import { EditCallDiffLoading as EditCallDiffLoadingDrawn } from "../kit/out/scenes/edit-call-diff-loading.js";
import { EditCallDiffFailed as EditCallDiffFailedDrawn } from "../kit/out/scenes/edit-call-diff-failed.js";
import { EditCallDiffUnavailable as EditCallDiffUnavailableDrawn } from "../kit/out/scenes/edit-call-diff-unavailable.js";
import { PlanCall as PlanCallDrawn } from "../kit/out/scenes/plan-call.js";
import { PlanCallCollapsed as PlanCallCollapsedDrawn } from "../kit/out/scenes/plan-call-collapsed.js";
import { ToolCard as ToolCardDrawn } from "../kit/out/scenes/tool-card.js";
import { ToolCardExpanded as ToolCardExpandedDrawn } from "../kit/out/scenes/tool-card-expanded.js";
import { ToolCardRunning as ToolCardRunningDrawn } from "../kit/out/scenes/tool-card-running.js";
import { ToolCardFailed as ToolCardFailedDrawn } from "../kit/out/scenes/tool-card-failed.js";
import { ToolCardLongOutput as ToolCardLongOutputDrawn } from "../kit/out/scenes/tool-card-long-output.js";
import { ToolCardOneStep as ToolCardOneStepDrawn } from "../kit/out/scenes/tool-card-one-step.js";
import { WebCall as WebCallDrawn } from "../kit/out/scenes/web-call.js";
import { WebCallRunning as WebCallRunningDrawn } from "../kit/out/scenes/web-call-running.js";
import { WebCallFailed as WebCallFailedDrawn } from "../kit/out/scenes/web-call-failed.js";
import { AskRecord as AskRecordDrawn } from "../kit/out/scenes/ask-record.js";
import { AskRecordQuestionWaiting as AskRecordQuestionWaitingDrawn } from "../kit/out/scenes/ask-record-question-waiting.js";
import { AskRecordQuestionMissing as AskRecordQuestionMissingDrawn } from "../kit/out/scenes/ask-record-question-missing.js";
import { AskRecordQuestionSkipped as AskRecordQuestionSkippedDrawn } from "../kit/out/scenes/ask-record-question-skipped.js";
import { AskRecordSecretWaiting as AskRecordSecretWaitingDrawn } from "../kit/out/scenes/ask-record-secret-waiting.js";
import { AskRecordSecretEnded as AskRecordSecretEndedDrawn } from "../kit/out/scenes/ask-record-secret-ended.js";
import { SubagentRow as SubagentRowDrawn } from "../kit/out/scenes/subagent-row.js";
import { SubagentRowDone as SubagentRowDoneDrawn } from "../kit/out/scenes/subagent-row-done.js";
import { SubagentRowStarting as SubagentRowStartingDrawn } from "../kit/out/scenes/subagent-row-starting.js";
import { SubagentLine as SubagentLineDrawn } from "../kit/out/scenes/subagent-line.js";
import { AgentPreview as AgentPreviewDrawn } from "../kit/out/scenes/agent-preview.js";
import { ReplyAgentLink as ReplyAgentLinkDrawn } from "../kit/out/scenes/reply-agent-link.js";
import { AgentPreviewNoModel as AgentPreviewNoModelDrawn } from "../kit/out/scenes/agent-preview-no-model.js";
import { AgentPreviewNoFolder as AgentPreviewNoFolderDrawn } from "../kit/out/scenes/agent-preview-no-folder.js";

export function StepGroup() {
  return <StepGroupDrawn />;
}

export function StepGroupExpanded() {
  return <StepGroupExpandedDrawn />;
}

export function StepGroupRunning() {
  return <StepGroupRunningDrawn />;
}

export function StepGroupThinking() {
  return <StepGroupThinkingDrawn />;
}

export function StepGroupThought() {
  return <StepGroupThoughtDrawn />;
}

export function StepGroupNoContent() {
  return <StepGroupNoContentDrawn />;
}

export function StepGroupTrouble() {
  return <StepGroupTroubleDrawn />;
}

export function StepGroupLong() {
  return <StepGroupLongDrawn />;
}

export function ToolLine() {
  return <ToolLineDrawn />;
}

export function ToolLinePeek() {
  return <ToolLinePeekDrawn />;
}

export function ToolLineRunning() {
  return <ToolLineRunningDrawn />;
}

export function ToolLineEnded() {
  return <ToolLineEndedDrawn />;
}

export function ToolLineLongOutput() {
  return <ToolLineLongOutputDrawn />;
}

export function ToolLineImages() {
  return <ToolLineImagesDrawn />;
}

export function ShellCall() {
  return <ShellCallDrawn />;
}

export function ShellCallRunning() {
  return <ShellCallRunningDrawn />;
}

export function ShellCallEnded() {
  return <ShellCallEndedDrawn />;
}

export function ShellCallCopied() {
  return <ShellCallCopiedDrawn />;
}

export function EditCall() {
  return <EditCallDrawn />;
}

export function EditCallRunning() {
  return <EditCallRunningDrawn />;
}

export function EditCallEnded() {
  return <EditCallEndedDrawn />;
}

export function EditCallDiffLoading() {
  return <EditCallDiffLoadingDrawn />;
}

export function EditCallDiffFailed() {
  return <EditCallDiffFailedDrawn />;
}

export function EditCallDiffUnavailable() {
  return <EditCallDiffUnavailableDrawn />;
}

export function PlanCall() {
  return <PlanCallDrawn />;
}

export function PlanCallCollapsed() {
  return <PlanCallCollapsedDrawn />;
}

export function ToolCard() {
  return <ToolCardDrawn />;
}

export function ToolCardExpanded() {
  return <ToolCardExpandedDrawn />;
}

export function ToolCardRunning() {
  return <ToolCardRunningDrawn />;
}

export function ToolCardFailed() {
  return <ToolCardFailedDrawn />;
}

export function ToolCardLongOutput() {
  return <ToolCardLongOutputDrawn />;
}

export function ToolCardOneStep() {
  return <ToolCardOneStepDrawn />;
}

export function WebCall() {
  return <WebCallDrawn />;
}

export function WebCallRunning() {
  return <WebCallRunningDrawn />;
}

export function WebCallFailed() {
  return <WebCallFailedDrawn />;
}

export function AskRecord() {
  return <AskRecordDrawn />;
}

export function AskRecordQuestionWaiting() {
  return <AskRecordQuestionWaitingDrawn />;
}

export function AskRecordQuestionMissing() {
  return <AskRecordQuestionMissingDrawn />;
}

export function AskRecordQuestionSkipped() {
  return <AskRecordQuestionSkippedDrawn />;
}

export function AskRecordSecretWaiting() {
  return <AskRecordSecretWaitingDrawn />;
}

export function AskRecordSecretEnded() {
  return <AskRecordSecretEndedDrawn />;
}

export function SubagentRow() {
  return <SubagentRowDrawn />;
}

export function SubagentRowDone() {
  return <SubagentRowDoneDrawn />;
}

export function SubagentRowStarting() {
  return <SubagentRowStartingDrawn />;
}

export function SubagentLine() {
  return <SubagentLineDrawn />;
}

export function AgentPreview() {
  return <AgentPreviewDrawn />;
}

export function ReplyAgentLink() {
  return <ReplyAgentLinkDrawn />;
}

export function AgentPreviewNoModel() {
  return <AgentPreviewNoModelDrawn />;
}

export function AgentPreviewNoFolder() {
  return <AgentPreviewNoFolderDrawn />;
}
