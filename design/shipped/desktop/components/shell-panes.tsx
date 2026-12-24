// Written by kit/boards.mjs from kit/scenes/shell-panes.mjs.
import { PaneHeader as PaneHeaderDrawn } from "../kit/out/scenes/pane-header.js";
import { PaneHeaderSeveral as PaneHeaderSeveralDrawn } from "../kit/out/scenes/pane-header-several.js";
import { PaneHeaderZoomed as PaneHeaderZoomedDrawn } from "../kit/out/scenes/pane-header-zoomed.js";
import { PaneHeaderDraft as PaneHeaderDraftDrawn } from "../kit/out/scenes/pane-header-draft.js";
import { PaneHeaderUnknown as PaneHeaderUnknownDrawn } from "../kit/out/scenes/pane-header-unknown.js";
import { PaneHeaderChild as PaneHeaderChildDrawn } from "../kit/out/scenes/pane-header-child.js";
import { PaneHeaderRenaming as PaneHeaderRenamingDrawn } from "../kit/out/scenes/pane-header-renaming.js";
import { PaneHeaderLimit as PaneHeaderLimitDrawn } from "../kit/out/scenes/pane-header-limit.js";
import { PaneHeaderNoFolder as PaneHeaderNoFolderDrawn } from "../kit/out/scenes/pane-header-no-folder.js";
import { PaneMenu as PaneMenuDrawn } from "../kit/out/scenes/pane-menu.js";
import { PaneMenuCopy as PaneMenuCopyDrawn } from "../kit/out/scenes/pane-menu-copy.js";
import { PaneMenuPinned as PaneMenuPinnedDrawn } from "../kit/out/scenes/pane-menu-pinned.js";
import { PaneMenuSubagent as PaneMenuSubagentDrawn } from "../kit/out/scenes/pane-menu-subagent.js";
import { PaneMenuRunning as PaneMenuRunningDrawn } from "../kit/out/scenes/pane-menu-running.js";
import { PaneMenuNoFolder as PaneMenuNoFolderDrawn } from "../kit/out/scenes/pane-menu-no-folder.js";
import { PaneLayout as PaneLayoutDrawn } from "../kit/out/scenes/pane-layout.js";
import { PaneLayoutLoading as PaneLayoutLoadingDrawn } from "../kit/out/scenes/pane-layout-loading.js";
import { PaneLayoutResizing as PaneLayoutResizingDrawn } from "../kit/out/scenes/pane-layout-resizing.js";
import { PaneLayoutZoomed as PaneLayoutZoomedDrawn } from "../kit/out/scenes/pane-layout-zoomed.js";
import { PaneLayoutDropEdge as PaneLayoutDropEdgeDrawn } from "../kit/out/scenes/pane-layout-drop-edge.js";
import { PaneLayoutDropCenter as PaneLayoutDropCenterDrawn } from "../kit/out/scenes/pane-layout-drop-center.js";
import { PaneLayoutDropRefused as PaneLayoutDropRefusedDrawn } from "../kit/out/scenes/pane-layout-drop-refused.js";
import { PaneLayoutRefused as PaneLayoutRefusedDrawn } from "../kit/out/scenes/pane-layout-refused.js";
import { DragGhost as DragGhostDrawn } from "../kit/out/scenes/drag-ghost.js";
import { NewChatScreen as NewChatScreenDrawn } from "../kit/out/scenes/new-chat-screen.js";
import { NewChatScreenTyped as NewChatScreenTypedDrawn } from "../kit/out/scenes/new-chat-screen-typed.js";
import { NewChatScreenManyAgents as NewChatScreenManyAgentsDrawn } from "../kit/out/scenes/new-chat-screen-many-agents.js";
import { NewChatScreenNoProvider as NewChatScreenNoProviderDrawn } from "../kit/out/scenes/new-chat-screen-no-provider.js";
import { NewChatScreenOffline as NewChatScreenOfflineDrawn } from "../kit/out/scenes/new-chat-screen-offline.js";
import { NewChatScreenAttaching as NewChatScreenAttachingDrawn } from "../kit/out/scenes/new-chat-screen-attaching.js";
import { NewChatScreenAttachmentError as NewChatScreenAttachmentErrorDrawn } from "../kit/out/scenes/new-chat-screen-attachment-error.js";
import { NewChatScreenSending as NewChatScreenSendingDrawn } from "../kit/out/scenes/new-chat-screen-sending.js";
import { NewChatScreenFailed as NewChatScreenFailedDrawn } from "../kit/out/scenes/new-chat-screen-failed.js";
import { NewChatScreenRetrying as NewChatScreenRetryingDrawn } from "../kit/out/scenes/new-chat-screen-retrying.js";
import { NewChatScreenHome as NewChatScreenHomeDrawn } from "../kit/out/scenes/new-chat-screen-home.js";
import { NewChatScreenWorktree as NewChatScreenWorktreeDrawn } from "../kit/out/scenes/new-chat-screen-worktree.js";
import { ChatScreen as ChatScreenDrawn } from "../kit/out/scenes/chat-screen.js";
import { ChatScreenSidechatCommand as ChatScreenSidechatCommandDrawn } from "../kit/out/scenes/chat-screen-sidechat-command.js";
import { ChatScreenHostMenu as ChatScreenHostMenuDrawn } from "../kit/out/scenes/chat-screen-host-menu.js";
import { ChatScreenLoading as ChatScreenLoadingDrawn } from "../kit/out/scenes/chat-screen-loading.js";
import { ChatScreenEmpty as ChatScreenEmptyDrawn } from "../kit/out/scenes/chat-screen-empty.js";
import { ChatScreenLoadError as ChatScreenLoadErrorDrawn } from "../kit/out/scenes/chat-screen-load-error.js";
import { ChatScreenRunning as ChatScreenRunningDrawn } from "../kit/out/scenes/chat-screen-running.js";
import { ChatScreenStopping as ChatScreenStoppingDrawn } from "../kit/out/scenes/chat-screen-stopping.js";
import { ChatScreenOffline as ChatScreenOfflineDrawn } from "../kit/out/scenes/chat-screen-offline.js";
import { ChatScreenApproval as ChatScreenApprovalDrawn } from "../kit/out/scenes/chat-screen-approval.js";
import { ChatScreenSecret as ChatScreenSecretDrawn } from "../kit/out/scenes/chat-screen-secret.js";
import { ChatScreenQuestion as ChatScreenQuestionDrawn } from "../kit/out/scenes/chat-screen-question.js";
import { ChatScreenOwnWords as ChatScreenOwnWordsDrawn } from "../kit/out/scenes/chat-screen-own-words.js";
import { ChatScreenQueued as ChatScreenQueuedDrawn } from "../kit/out/scenes/chat-screen-queued.js";
import { ChatScreenHeld as ChatScreenHeldDrawn } from "../kit/out/scenes/chat-screen-held.js";
import { ChatScreenEditingQueued as ChatScreenEditingQueuedDrawn } from "../kit/out/scenes/chat-screen-editing-queued.js";
import { ChatScreenBackground as ChatScreenBackgroundDrawn } from "../kit/out/scenes/chat-screen-background.js";
import { ChatScreenScrolledUp as ChatScreenScrolledUpDrawn } from "../kit/out/scenes/chat-screen-scrolled-up.js";
import { SideChat as SideChatDrawn } from "../kit/out/scenes/side-chat.js";
import { SideChatNew as SideChatNewDrawn } from "../kit/out/scenes/side-chat-new.js";
import { SideChatStarting as SideChatStartingDrawn } from "../kit/out/scenes/side-chat-starting.js";
import { SideChatFailed as SideChatFailedDrawn } from "../kit/out/scenes/side-chat-failed.js";
import { SideChatNoReply as SideChatNoReplyDrawn } from "../kit/out/scenes/side-chat-no-reply.js";
import { SideChatUnread as SideChatUnreadDrawn } from "../kit/out/scenes/side-chat-unread.js";
import { SideChatNoChat as SideChatNoChatDrawn } from "../kit/out/scenes/side-chat-no-chat.js";
import { SideChatsMenu as SideChatsMenuDrawn } from "../kit/out/scenes/side-chats-menu.js";
import { SideChatsMenuNone as SideChatsMenuNoneDrawn } from "../kit/out/scenes/side-chats-menu-none.js";

export function PaneHeader() {
  return <PaneHeaderDrawn />;
}

export function PaneHeaderSeveral() {
  return <PaneHeaderSeveralDrawn />;
}

export function PaneHeaderZoomed() {
  return <PaneHeaderZoomedDrawn />;
}

export function PaneHeaderDraft() {
  return <PaneHeaderDraftDrawn />;
}

export function PaneHeaderUnknown() {
  return <PaneHeaderUnknownDrawn />;
}

export function PaneHeaderChild() {
  return <PaneHeaderChildDrawn />;
}

export function PaneHeaderRenaming() {
  return <PaneHeaderRenamingDrawn />;
}

export function PaneHeaderLimit() {
  return <PaneHeaderLimitDrawn />;
}

export function PaneHeaderNoFolder() {
  return <PaneHeaderNoFolderDrawn />;
}

export function PaneMenu() {
  return <PaneMenuDrawn />;
}

export function PaneMenuCopy() {
  return <PaneMenuCopyDrawn />;
}

export function PaneMenuPinned() {
  return <PaneMenuPinnedDrawn />;
}

export function PaneMenuSubagent() {
  return <PaneMenuSubagentDrawn />;
}

export function PaneMenuRunning() {
  return <PaneMenuRunningDrawn />;
}

export function PaneMenuNoFolder() {
  return <PaneMenuNoFolderDrawn />;
}

export function PaneLayout() {
  return <PaneLayoutDrawn />;
}

export function PaneLayoutLoading() {
  return <PaneLayoutLoadingDrawn />;
}

export function PaneLayoutResizing() {
  return <PaneLayoutResizingDrawn />;
}

export function PaneLayoutZoomed() {
  return <PaneLayoutZoomedDrawn />;
}

export function PaneLayoutDropEdge() {
  return <PaneLayoutDropEdgeDrawn />;
}

export function PaneLayoutDropCenter() {
  return <PaneLayoutDropCenterDrawn />;
}

export function PaneLayoutDropRefused() {
  return <PaneLayoutDropRefusedDrawn />;
}

export function PaneLayoutRefused() {
  return <PaneLayoutRefusedDrawn />;
}

export function DragGhost() {
  return <DragGhostDrawn />;
}

export function NewChatScreen() {
  return <NewChatScreenDrawn />;
}

export function NewChatScreenTyped() {
  return <NewChatScreenTypedDrawn />;
}

export function NewChatScreenManyAgents() {
  return <NewChatScreenManyAgentsDrawn />;
}

export function NewChatScreenNoProvider() {
  return <NewChatScreenNoProviderDrawn />;
}

export function NewChatScreenOffline() {
  return <NewChatScreenOfflineDrawn />;
}

export function NewChatScreenAttaching() {
  return <NewChatScreenAttachingDrawn />;
}

export function NewChatScreenAttachmentError() {
  return <NewChatScreenAttachmentErrorDrawn />;
}

export function NewChatScreenSending() {
  return <NewChatScreenSendingDrawn />;
}

export function NewChatScreenFailed() {
  return <NewChatScreenFailedDrawn />;
}

export function NewChatScreenRetrying() {
  return <NewChatScreenRetryingDrawn />;
}

export function NewChatScreenHome() {
  return <NewChatScreenHomeDrawn />;
}

export function NewChatScreenWorktree() {
  return <NewChatScreenWorktreeDrawn />;
}

export function ChatScreen() {
  return <ChatScreenDrawn />;
}

export function ChatScreenSidechatCommand() {
  return <ChatScreenSidechatCommandDrawn />;
}

export function ChatScreenHostMenu() {
  return <ChatScreenHostMenuDrawn />;
}

export function ChatScreenLoading() {
  return <ChatScreenLoadingDrawn />;
}

export function ChatScreenEmpty() {
  return <ChatScreenEmptyDrawn />;
}

export function ChatScreenLoadError() {
  return <ChatScreenLoadErrorDrawn />;
}

export function ChatScreenRunning() {
  return <ChatScreenRunningDrawn />;
}

export function ChatScreenStopping() {
  return <ChatScreenStoppingDrawn />;
}

export function ChatScreenOffline() {
  return <ChatScreenOfflineDrawn />;
}

export function ChatScreenApproval() {
  return <ChatScreenApprovalDrawn />;
}

export function ChatScreenSecret() {
  return <ChatScreenSecretDrawn />;
}

export function ChatScreenQuestion() {
  return <ChatScreenQuestionDrawn />;
}

export function ChatScreenOwnWords() {
  return <ChatScreenOwnWordsDrawn />;
}

export function ChatScreenQueued() {
  return <ChatScreenQueuedDrawn />;
}

export function ChatScreenHeld() {
  return <ChatScreenHeldDrawn />;
}

export function ChatScreenEditingQueued() {
  return <ChatScreenEditingQueuedDrawn />;
}

export function ChatScreenBackground() {
  return <ChatScreenBackgroundDrawn />;
}

export function ChatScreenScrolledUp() {
  return <ChatScreenScrolledUpDrawn />;
}

export function SideChat() {
  return <SideChatDrawn />;
}

export function SideChatNew() {
  return <SideChatNewDrawn />;
}

export function SideChatStarting() {
  return <SideChatStartingDrawn />;
}

export function SideChatFailed() {
  return <SideChatFailedDrawn />;
}

export function SideChatNoReply() {
  return <SideChatNoReplyDrawn />;
}

export function SideChatUnread() {
  return <SideChatUnreadDrawn />;
}

export function SideChatNoChat() {
  return <SideChatNoChatDrawn />;
}

export function SideChatsMenu() {
  return <SideChatsMenuDrawn />;
}

export function SideChatsMenuNone() {
  return <SideChatsMenuNoneDrawn />;
}
