// Written by kit/boards.mjs from kit/scenes/chat-asks.mjs.
import { QuestionCard as QuestionCardDrawn } from "../kit/out/scenes/question-card.js";
import { QuestionCardSingle as QuestionCardSingleDrawn } from "../kit/out/scenes/question-card-single.js";
import { QuestionCardIncomplete as QuestionCardIncompleteDrawn } from "../kit/out/scenes/question-card-incomplete.js";
import { QuestionCardNoOptions as QuestionCardNoOptionsDrawn } from "../kit/out/scenes/question-card-no-options.js";
import { QuestionCardCollapsed as QuestionCardCollapsedDrawn } from "../kit/out/scenes/question-card-collapsed.js";
import { QuestionCardLate as QuestionCardLateDrawn } from "../kit/out/scenes/question-card-late.js";
import { QuestionCardSending as QuestionCardSendingDrawn } from "../kit/out/scenes/question-card-sending.js";
import { QuestionCardSent as QuestionCardSentDrawn } from "../kit/out/scenes/question-card-sent.js";
import { QuestionCardError as QuestionCardErrorDrawn } from "../kit/out/scenes/question-card-error.js";
import { QuestionCardOffline as QuestionCardOfflineDrawn } from "../kit/out/scenes/question-card-offline.js";
import { ApprovalCard as ApprovalCardDrawn } from "../kit/out/scenes/approval-card.js";
import { ApprovalCardFromAgent as ApprovalCardFromAgentDrawn } from "../kit/out/scenes/approval-card-from-agent.js";
import { ApprovalCardAuth as ApprovalCardAuthDrawn } from "../kit/out/scenes/approval-card-auth.js";
import { ApprovalCardOther as ApprovalCardOtherDrawn } from "../kit/out/scenes/approval-card-other.js";
import { ApprovalCardText as ApprovalCardTextDrawn } from "../kit/out/scenes/approval-card-text.js";
import { ApprovalCardSending as ApprovalCardSendingDrawn } from "../kit/out/scenes/approval-card-sending.js";
import { ApprovalCardError as ApprovalCardErrorDrawn } from "../kit/out/scenes/approval-card-error.js";
import { ApprovalCardOffline as ApprovalCardOfflineDrawn } from "../kit/out/scenes/approval-card-offline.js";
import { SecretCard as SecretCardDrawn } from "../kit/out/scenes/secret-card.js";
import { SecretCardLifetime as SecretCardLifetimeDrawn } from "../kit/out/scenes/secret-card-lifetime.js";
import { SecretCardNeverDelete as SecretCardNeverDeleteDrawn } from "../kit/out/scenes/secret-card-never-delete.js";
import { SecretCardMissing as SecretCardMissingDrawn } from "../kit/out/scenes/secret-card-missing.js";
import { SecretCardRevealed as SecretCardRevealedDrawn } from "../kit/out/scenes/secret-card-revealed.js";
import { SecretCardSaving as SecretCardSavingDrawn } from "../kit/out/scenes/secret-card-saving.js";
import { SecretCardDeclining as SecretCardDecliningDrawn } from "../kit/out/scenes/secret-card-declining.js";
import { SecretCardError as SecretCardErrorDrawn } from "../kit/out/scenes/secret-card-error.js";
import { SecretCardOffline as SecretCardOfflineDrawn } from "../kit/out/scenes/secret-card-offline.js";
import { Queued as QueuedDrawn } from "../kit/out/scenes/queued.js";
import { QueuedHeld as QueuedHeldDrawn } from "../kit/out/scenes/queued-held.js";
import { QueuedOne as QueuedOneDrawn } from "../kit/out/scenes/queued-one.js";
import { QueuedMore as QueuedMoreDrawn } from "../kit/out/scenes/queued-more.js";
import { QueuedFilesOnly as QueuedFilesOnlyDrawn } from "../kit/out/scenes/queued-files-only.js";
import { QueuedSending as QueuedSendingDrawn } from "../kit/out/scenes/queued-sending.js";
import { QueuedCancelling as QueuedCancellingDrawn } from "../kit/out/scenes/queued-cancelling.js";
import { QueuedMoving as QueuedMovingDrawn } from "../kit/out/scenes/queued-moving.js";
import { QueuedFailed as QueuedFailedDrawn } from "../kit/out/scenes/queued-failed.js";
import { QueuedEditing as QueuedEditingDrawn } from "../kit/out/scenes/queued-editing.js";
import { AgentsTray as AgentsTrayDrawn } from "../kit/out/scenes/agents-tray.js";
import { AgentsTrayFinished as AgentsTrayFinishedDrawn } from "../kit/out/scenes/agents-tray-finished.js";
import { AgentsTrayArmed as AgentsTrayArmedDrawn } from "../kit/out/scenes/agents-tray-armed.js";
import { AgentsTrayStopping as AgentsTrayStoppingDrawn } from "../kit/out/scenes/agents-tray-stopping.js";
import { AgentsTrayStopFailed as AgentsTrayStopFailedDrawn } from "../kit/out/scenes/agents-tray-stop-failed.js";
import { AgentsTrayPlainRow as AgentsTrayPlainRowDrawn } from "../kit/out/scenes/agents-tray-plain-row.js";
import { AgentsTrayPillDone as AgentsTrayPillDoneDrawn } from "../kit/out/scenes/agents-tray-pill-done.js";
import { AgentsTrayPillFailed as AgentsTrayPillFailedDrawn } from "../kit/out/scenes/agents-tray-pill-failed.js";
import { TerminalsTray as TerminalsTrayDrawn } from "../kit/out/scenes/terminals-tray.js";
import { TerminalsTrayFinished as TerminalsTrayFinishedDrawn } from "../kit/out/scenes/terminals-tray-finished.js";
import { TerminalsTrayArmed as TerminalsTrayArmedDrawn } from "../kit/out/scenes/terminals-tray-armed.js";
import { TerminalsTrayJobMissing as TerminalsTrayJobMissingDrawn } from "../kit/out/scenes/terminals-tray-job-missing.js";
import { TerminalsTrayStopFailed as TerminalsTrayStopFailedDrawn } from "../kit/out/scenes/terminals-tray-stop-failed.js";
import { JobOutput as JobOutputDrawn } from "../kit/out/scenes/job-output.js";
import { JobOutputScrolledUp as JobOutputScrolledUpDrawn } from "../kit/out/scenes/job-output-scrolled-up.js";
import { JobOutputCut as JobOutputCutDrawn } from "../kit/out/scenes/job-output-cut.js";
import { JobOutputEmpty as JobOutputEmptyDrawn } from "../kit/out/scenes/job-output-empty.js";
import { JobOutputEnded as JobOutputEndedDrawn } from "../kit/out/scenes/job-output-ended.js";
import { JobOutputError as JobOutputErrorDrawn } from "../kit/out/scenes/job-output-error.js";

export function QuestionCard() {
  return <QuestionCardDrawn />;
}

export function QuestionCardSingle() {
  return <QuestionCardSingleDrawn />;
}

export function QuestionCardIncomplete() {
  return <QuestionCardIncompleteDrawn />;
}

export function QuestionCardNoOptions() {
  return <QuestionCardNoOptionsDrawn />;
}

export function QuestionCardCollapsed() {
  return <QuestionCardCollapsedDrawn />;
}

export function QuestionCardLate() {
  return <QuestionCardLateDrawn />;
}

export function QuestionCardSending() {
  return <QuestionCardSendingDrawn />;
}

export function QuestionCardSent() {
  return <QuestionCardSentDrawn />;
}

export function QuestionCardError() {
  return <QuestionCardErrorDrawn />;
}

export function QuestionCardOffline() {
  return <QuestionCardOfflineDrawn />;
}

export function ApprovalCard() {
  return <ApprovalCardDrawn />;
}

export function ApprovalCardFromAgent() {
  return <ApprovalCardFromAgentDrawn />;
}

export function ApprovalCardAuth() {
  return <ApprovalCardAuthDrawn />;
}

export function ApprovalCardOther() {
  return <ApprovalCardOtherDrawn />;
}

export function ApprovalCardText() {
  return <ApprovalCardTextDrawn />;
}

export function ApprovalCardSending() {
  return <ApprovalCardSendingDrawn />;
}

export function ApprovalCardError() {
  return <ApprovalCardErrorDrawn />;
}

export function ApprovalCardOffline() {
  return <ApprovalCardOfflineDrawn />;
}

export function SecretCard() {
  return <SecretCardDrawn />;
}

export function SecretCardLifetime() {
  return <SecretCardLifetimeDrawn />;
}

export function SecretCardNeverDelete() {
  return <SecretCardNeverDeleteDrawn />;
}

export function SecretCardMissing() {
  return <SecretCardMissingDrawn />;
}

export function SecretCardRevealed() {
  return <SecretCardRevealedDrawn />;
}

export function SecretCardSaving() {
  return <SecretCardSavingDrawn />;
}

export function SecretCardDeclining() {
  return <SecretCardDecliningDrawn />;
}

export function SecretCardError() {
  return <SecretCardErrorDrawn />;
}

export function SecretCardOffline() {
  return <SecretCardOfflineDrawn />;
}

export function Queued() {
  return <QueuedDrawn />;
}

export function QueuedHeld() {
  return <QueuedHeldDrawn />;
}

export function QueuedOne() {
  return <QueuedOneDrawn />;
}

export function QueuedMore() {
  return <QueuedMoreDrawn />;
}

export function QueuedFilesOnly() {
  return <QueuedFilesOnlyDrawn />;
}

export function QueuedSending() {
  return <QueuedSendingDrawn />;
}

export function QueuedCancelling() {
  return <QueuedCancellingDrawn />;
}

export function QueuedMoving() {
  return <QueuedMovingDrawn />;
}

export function QueuedFailed() {
  return <QueuedFailedDrawn />;
}

export function QueuedEditing() {
  return <QueuedEditingDrawn />;
}

export function AgentsTray() {
  return <AgentsTrayDrawn />;
}

export function AgentsTrayFinished() {
  return <AgentsTrayFinishedDrawn />;
}

export function AgentsTrayArmed() {
  return <AgentsTrayArmedDrawn />;
}

export function AgentsTrayStopping() {
  return <AgentsTrayStoppingDrawn />;
}

export function AgentsTrayStopFailed() {
  return <AgentsTrayStopFailedDrawn />;
}

export function AgentsTrayPlainRow() {
  return <AgentsTrayPlainRowDrawn />;
}

export function AgentsTrayPillDone() {
  return <AgentsTrayPillDoneDrawn />;
}

export function AgentsTrayPillFailed() {
  return <AgentsTrayPillFailedDrawn />;
}

export function TerminalsTray() {
  return <TerminalsTrayDrawn />;
}

export function TerminalsTrayFinished() {
  return <TerminalsTrayFinishedDrawn />;
}

export function TerminalsTrayArmed() {
  return <TerminalsTrayArmedDrawn />;
}

export function TerminalsTrayJobMissing() {
  return <TerminalsTrayJobMissingDrawn />;
}

export function TerminalsTrayStopFailed() {
  return <TerminalsTrayStopFailedDrawn />;
}

export function JobOutput() {
  return <JobOutputDrawn />;
}

export function JobOutputScrolledUp() {
  return <JobOutputScrolledUpDrawn />;
}

export function JobOutputCut() {
  return <JobOutputCutDrawn />;
}

export function JobOutputEmpty() {
  return <JobOutputEmptyDrawn />;
}

export function JobOutputEnded() {
  return <JobOutputEndedDrawn />;
}

export function JobOutputError() {
  return <JobOutputErrorDrawn />;
}
