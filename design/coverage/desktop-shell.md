# Desktop shell coverage (paths in table Source cells are relative to `apps/desktop/src/`, unless they start with `packages/`)

## Sidebar navigation

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#PinnedActions`
Opens from: the top of the sidebar, above the scrolling list
States: New Chat is selected when the active draft has no row. Hover or focus shows a shortcut.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| nav.new-chat | New Chat (⌘N or Ctrl N) | row | new-chat | click | Opens or focuses an unused [New chat screen] and focuses its composer | renderer/sidebar/sidebar.tsx:135 |
| nav.search | Search (⌘K or Ctrl K) | row | search | click | Opens [Search palette] | renderer/sidebar/sidebar.tsx:152 |
| nav.settings | Settings (⌘, or Ctrl ,) | row | settings | click | Opens the separate [Settings window] | renderer/sidebar/sidebar.tsx:164 |

## Sidebar chat list

Source: `apps/desktop/src/renderer/sidebar/chats-section.tsx#ChatsSection`
Opens from: below [Sidebar navigation]
States: Project shows Pinned, Home and folders. Updated adds date labels inside folders. None shows a flat list. Status puts drafts above Needs You, Working and Stopped, with [Settled section] at the bottom. Empty states include "No chats yet", "All chats are pinned", "Nothing needs you", "No chats match" for a title query and "No chats match these filters" for menu filters.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| list.clear-filters | Clear Filters | row | none | click | Resets status and archive filters, keeping the title query | renderer/sidebar/lists.tsx:101 |
| list.show-more | Show {n} More or Show More | row | none | click | Reveals the next rows, loading older chats if needed | renderer/sidebar/lists.tsx:120 |
| list.retry-archive | Try Again | row | none | click | Retries loading archived chats after an error | renderer/sidebar/lists.tsx:75 |

## Sidebar footer

Source: `apps/desktop/src/renderer/sidebar/sidebar-footer.tsx#SidebarFooter`
Opens from: the bottom of the sidebar, below [Settled section]
States: collapsed until hover, focus or a nonempty query. The eye shows an attention dot and announces the count when chats need attention outside Status.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| list.customize-sidebar | Customize sidebar | icon-button | FilterToggleIcon | click | Opens [Sidebar view menu] above the field | renderer/sidebar/filter.tsx:148 |
| list.filter | Filter chats | field | none | type | Narrows loaded chat and draft titles by words | renderer/sidebar/sidebar.tsx:571 |
| list.clear-query | Clear Filter | icon-button | close | click or Escape | Clears the query. Escape on an empty field blurs it | renderer/sidebar/sidebar-footer.tsx:103 |
| list.show-by-status | Show by status | toggle | eye | click | Switches between Status and the saved grouping, like the titlebar eye | renderer/sidebar/filter.tsx:101 |
| list.open-folder | Open Folder | icon-button | folder-add | click | Opens [Folder picker] and adds the selected folder | renderer/sidebar/sidebar-footer.tsx:39 |

## Sidebar view options

Source: `apps/desktop/src/renderer/sidebar/titlebar-view-toggles.tsx#ViewTogglesMenu`
Opens from: Sidebar view options in [Window frame] when the two buttons do not fit
States: each check reflects the same preference as its full-width button. The menu stays open after a change.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| frame.options-status | Status | toggle | eye | click | Switches to or from status groups | renderer/sidebar/titlebar-view-toggles.tsx:59 |
| frame.options-home | Home | toggle | folder | click | Changes Home visibility in the folder list | renderer/sidebar/titlebar-view-toggles.tsx:67 |

## Chat row

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#ChatRow`
Opens from: Pinned, folders, the flat list, status groups and Settled
States: one line holds the mark, title, optional detail and age. Marks include working, retrying, waiting, running in the background, failed, stopped and unread. A question or failure takes priority over the status label. Status groups add the project. Hover or focus reveals Actions. Deleting shows a busy row.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-row.open | {title} | row | state mark | click | Opens the chat or focuses the pane showing it | renderer/sidebar/sidebar.tsx:447 |
| chat-row.open-beside | {title} | row | state mark | ⌘ click, Ctrl click or middle click | Opens or moves the chat to the right | renderer/sidebar/sidebar.tsx:113 |
| chat-row.warm | {title} | gesture | none | hover at rest or pointer down | Starts loading the chat | renderer/sidebar/sidebar.tsx:438 |
| chat-row.rename-start | {title} | gesture | none | double click | Selects the title in an inline field | renderer/sidebar/sidebar.tsx:450 |
| chat-row.rename-field | Rename {title} | field | state mark | Enter, blur or Escape | Enter or blur saves a changed, nonempty title. Escape cancels. Enter and Escape return focus to the row | renderer/sidebar/sidebar.tsx:357 |
| chat-row.drag | {title} | drag | none | drag with the primary button | Shows [Chat drag ghost] and a pane drop preview | renderer/sidebar/sidebar.tsx:442 |
| chat-row.actions | Actions for {title} | icon-button | more-horizontal | click | Opens [Chat row menu] | renderer/sidebar/sidebar.tsx:474 |
| chat-row.menu | Options for {title} | gesture | none | right click | Opens [Chat row menu] at the pointer | renderer/sidebar/sidebar.tsx:495 |

## Chat row menu

Source: `apps/desktop/src/renderer/sidebar/chat-menu.tsx#ChatMenuItems`
Opens from: Actions or right click on a [Chat row]
States: Open to the Side is disabled at the pane limit. Working, retrying and waiting disable Fork and moves. Pinned and archived rows reverse their actions.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-menu.open-side | Open to the Side | menu-item | split-right | click | Same as chat-row.open-beside | renderer/sidebar/sidebar.tsx:399 |
| chat-menu.pin | Pin Chat or Unpin Chat | menu-item | pin or unpin | click | Changes whether the chat is pinned | renderer/sidebar/chat-menu.tsx:64 |
| chat-menu.rename | Rename Chat… | menu-item | pencil | click | Selects the title in the row | renderer/sidebar/chat-menu.tsx:72 |
| chat-menu.fork | Fork Chat | menu-item | fork | click | Creates and opens the copy | renderer/sidebar/chat-menu.tsx:76 |
| chat-menu.continue | Continue On | menu-item | devices | hover or click | Lists destinations for a folder chat with another host available | renderer/hosts/move-chat.tsx:279 |
| chat-menu.bring-changes | Bring Changes to {computer}… | menu-item | arrow-down | click | Brings remote changes back to this computer | renderer/hosts/move-chat.tsx:295 |
| chat-menu.copy | Copy | menu-item | copy | hover or click | Opens a submenu for Title, Folder Path when present, and Chat ID | renderer/sidebar/chat-menu.tsx:87 |
| chat-menu.settle | Settle Chat | menu-item | checkmark | click | Settles a stopped chat or one needing attention unless it is waiting for an answer | renderer/sidebar/chat-menu.tsx:104 |
| chat-menu.archive | Archive Chat or Restore Chat | menu-item | archive or unarchive | click | Moves the row between live and archived chats. Archive offers Undo | renderer/sidebar/chat-menu.tsx:108 |
| chat-menu.delete | Delete Chat… | menu-item | trash | click | Opens [Delete Chat dialog] | renderer/sidebar/chat-menu.tsx:116 |

## Folder row

Source: `apps/desktop/src/renderer/sidebar/lists.tsx#WorkspaceGroup`
Opens from: Project or Updated grouping. Home holds chats outside folders.
States: a pinned folder has a pin beside its name. A collapsed folder retains the selected chat. Unavailable folders are dimmed. The label has no left-click or keyboard action.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-row.rename-field | Rename {name} | field | none | Enter, blur or Escape | Enter or blur saves. Escape cancels | renderer/sidebar/lists.tsx:578 |
| folder-row.menu | Options for {name} | gesture | none | right click | Opens [Folder row menu] | renderer/sidebar/lists.tsx:601 |

## Folder row menu

Source: `apps/desktop/src/renderer/sidebar/lists.tsx#WorkspaceGroup`
Opens from: right click on a [Folder row]
States: Home has Hide Home in place of Remove Folder and omits pin, rename and move. New Chat is disabled for unavailable folders. Move Up and Move Down stop at the edges of each pinned or unpinned group.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-menu.fold | Collapse Folder or Expand Folder | menu-item | collapse or expand | click | Folds or reveals the folder's rows | renderer/sidebar/lists.tsx:512 |
| folder-menu.new-chat | New Chat | menu-item | new-chat-folder | click | Expands the folder and opens [New chat screen] there | renderer/sidebar/lists.tsx:516 |
| folder-menu.pin | Pin Folder or Unpin Folder | menu-item | pin or unpin | click | Moves the folder into or out of the pinned group | renderer/sidebar/lists.tsx:525 |
| folder-menu.rename | Rename Folder… | menu-item | pencil | click | Replaces the label with a field | renderer/sidebar/lists.tsx:531 |
| folder-menu.move-up | Move Up | menu-item | arrow-up | click | Swaps with the folder above | renderer/sidebar/lists.tsx:534 |
| folder-menu.move-down | Move Down | menu-item | arrow-down | click | Swaps with the folder below | renderer/sidebar/lists.tsx:541 |
| folder-menu.mark-read | Mark All as Read | menu-item | eye | click | Clears unread marks when present | renderer/sidebar/lists.tsx:551 |
| folder-menu.archive-all | Archive All Chats… | menu-item | archive | click | Reads all chats in the folder and opens [Archive folder chats dialog] | renderer/sidebar/lists.tsx:556 |
| folder-menu.hide-home | Hide Home | menu-item | eye | click | Hides Home and offers Undo | renderer/sidebar/lists.tsx:562 |
| folder-menu.remove | Remove Folder… or Remove Folder | menu-item | trash | click | Opens [Remove folder dialog] or removes immediately if confirmation is off | renderer/sidebar/lists.tsx:567 |

## Draft row

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#DraftRow`
Opens from: above chats in a folder or at the top of a flat or status list
States: draft dot, title and age. Archived and status filters can hide drafts.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| draft-row.open | Draft: {title} | row | draft dot | click | Shows the draft in [New chat screen] | renderer/sidebar/sidebar.tsx:220 |
| draft-row.delete | Delete Draft: {title} | icon-button | trash | click on hover or focus | Discards the draft and offers Undo | renderer/sidebar/sidebar.tsx:235 |
| draft-row.menu-delete | Delete Draft | context-item | trash | right click, then click | Same as draft-row.delete | renderer/sidebar/sidebar.tsx:246 |

## Sidebar view menu

Source: `apps/desktop/src/renderer/sidebar/filter.tsx#ViewMenu`
Opens from: Customize sidebar in [Sidebar footer]
States: the icon becomes a funnel when the menu is open or a filter or query is active. Status mode hides Grouping. Status and None hide Collapse All Projects. Reset appears for status and archive filters.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| view-menu.grouping | Grouping | menu-item | folder | hover or click | Opens the three grouping choices | renderer/sidebar/filter.tsx:164 |
| view-menu.grouping-none | None | select | list | click | Shows a flat list | renderer/sidebar/filter.tsx:172 |
| view-menu.grouping-project | Project | select | folder | click | Groups chats by folder | renderer/sidebar/filter.tsx:175 |
| view-menu.grouping-updated | Updated | select | clock | click | Adds date labels inside folders | renderer/sidebar/filter.tsx:178 |
| view-menu.sort | Sort | menu-item | chevron-up-down | hover or click | Opens the three sort orders | renderer/sidebar/filter.tsx:186 |
| view-menu.sort-created | Created | select | new-chat | click | Newest created first | renderer/sidebar/filter.tsx:194 |
| view-menu.sort-updated | Updated | select | clock | click | Latest activity first | renderer/sidebar/filter.tsx:197 |
| view-menu.sort-status | Status | select | status | click | Waiting and failed first, then working | renderer/sidebar/filter.tsx:200 |
| view-menu.show | Show | menu-item | eye | hover or click | Opens Home and Updated | renderer/sidebar/filter.tsx:207 |
| view-menu.show-home | Home | toggle | none | click | Changes the same preference as Home in [Window frame] | renderer/sidebar/filter.tsx:209 |
| view-menu.show-updated | Updated | toggle | clock | click | Shows or hides the age on chat rows | renderer/sidebar/filter.tsx:214 |
| view-menu.reset | Reset | menu-item | none | click | Clears status and archive filters, keeping the title query | renderer/sidebar/filter.tsx:235 |
| view-menu.status | Status | menu-item | status | hover or click | Opens the status filters | renderer/sidebar/filter.tsx:245 |
| view-menu.status-needs-you | Needs You | toggle | bubble-question | click | Includes or excludes this status | renderer/sidebar/filter.tsx:248 |
| view-menu.status-working | Working | toggle | spinner | click | Includes or excludes this status | renderer/sidebar/filter.tsx:248 |
| view-menu.status-stopped | Stopped | toggle | circle-ban | click | Includes or excludes this status | renderer/sidebar/filter.tsx:248 |
| view-menu.status-draft | Draft | toggle | draft | click | Includes or excludes this status | renderer/sidebar/filter.tsx:248 |
| view-menu.status-settled | Settled | toggle | checkmark | click | Includes or excludes this status | renderer/sidebar/filter.tsx:248 |
| view-menu.archived | Archived | toggle | archive | click | Switches between archived and live chats | renderer/sidebar/filter.tsx:271 |
| view-menu.collapse-all | Collapse All Projects | menu-item | folder | click | Folds all folders and Home | renderer/sidebar/filter.tsx:282 |

## Settled section

Source: `apps/desktop/src/renderer/sidebar/lists.tsx#SettledSection`
Opens from: above [Sidebar footer] in Status when there are settled chats
States: collapsed or expanded with separate scrolling. Shows ten rows initially or enough to include the selection. The count ends in "+" when older chats remain unloaded.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| settled.toggle | Settled {n} or Settled {n}+ | toggle | chevron | click | Shows or hides the settled chats | renderer/sidebar/lists.tsx:296 |
| settled.show-more | Show {n} More | row | none | click | Reveals the next settled chats | renderer/sidebar/lists.tsx:315 |

## Chat pane header

Source: `apps/desktop/src/renderer/shell/chat-panes.tsx#ChatPaneHeader`
Opens from: top of every chat pane
States: chat (title and folder name), draft (title "New Chat"), unknown-chat (title "Chat", no context menu), child-chat (back button), renaming (inline field), single-pane (no Maximize or Close), several-panes (Maximize and Close shown), zoomed (split and new-window actions hidden, Restore Pane shown), pane-limit (Split Right and Split Down disabled at six panes), no-folder (workbench toggle absent), unfocused (dimmed)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pane-header.back | Back to parent chat | icon-button | arrow-left | click | Opens the parent chat | renderer/shell/chat-panes.tsx:349 |
| pane-header.menu | {title}, {folder name} | gesture | none | right click | Opens [Chat pane menu] | renderer/shell/chat-panes.tsx:371 |
| pane-header.rename-field | Rename {title} | field | none | type; Enter or blur saves, Escape cancels | Title changes, or stays | renderer/shell/pane-menu.tsx:99 |
| pane-header.split-right | Split Right (tooltip shows ⌘D, or Ctrl D) | icon-button | SplitPreviewIcon right | click | New pane with an empty [New chat screen] on the right | renderer/shell/chat-panes.tsx:319 |
| pane-header.split-down | Split Down (tooltip shows ⇧⌘D, or Ctrl Shift D) | icon-button | SplitPreviewIcon down | click | New pane with an empty [New chat screen] below | renderer/shell/chat-panes.tsx:320 |
| pane-header.new-window | Open in New Window | icon-button | new-window | click | New window shows the chat; this pane closes, or becomes an empty new chat when it is the only one. A draft with text stays here and the new window opens on an empty new chat | renderer/shell/chat-panes.tsx:398 |
| pane-header.zoom | Maximize Pane or Restore Pane | icon-button | expand or minimize | click | Pane fills the area, or returns to its place | renderer/shell/chat-panes.tsx:406 |
| pane-header.close | Close Pane | icon-button | x | click | Pane closes; the rest grow | renderer/shell/chat-panes.tsx:413 |
| pane-header.workbench | Open workbench panel or Close workbench panel. Tooltip in title case with ⌘⌥B, or Ctrl Alt B | toggle | PanelToggleIcon right | click | [Workbench panel] opens or closes for this pane's folder | renderer/shell/chat-panes.tsx:416 |

## Chat pane menu

Source: `apps/desktop/src/renderer/shell/pane-menu.tsx#PaneMenuItems`
Opens from: right click on the title in a [Chat pane header]
States: default (all items), pinned (Unpin Chat), subagent (Pin Chat disabled, title "Subagent chats can't be pinned"), running (Fork Chat absent), no-folder (Folder Path absent)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pane-menu.pin | Pin Chat or Unpin Chat | context-item | pin or unpin | click | Chat moves into or out of the sidebar's Pinned | renderer/shell/pane-menu.tsx:39 |
| pane-menu.rename | Rename Chat… | context-item | pencil | click | Header title becomes the rename field | renderer/shell/pane-menu.tsx:47 |
| pane-menu.fork | Fork Chat | context-item | fork | click | A copy of the chat is created and opened | renderer/shell/pane-menu.tsx:51 |
| pane-menu.copy | Copy | context-item | copy | hover or click | Opens a submenu | renderer/shell/pane-menu.tsx:56 |
| pane-menu.copy-title | Title | context-item | none | click | Copies the title; no confirmation shown | renderer/shell/pane-menu.tsx:58 |
| pane-menu.copy-folder | Folder Path | context-item | none | click | Copies the path; no confirmation shown | renderer/shell/pane-menu.tsx:62 |
| pane-menu.copy-id | Chat ID | context-item | none | click | Copies the ID; no confirmation shown | renderer/shell/pane-menu.tsx:66 |

## Chat pane layout

Source: `apps/desktop/src/renderer/layout/pane-layout.tsx#PaneLayout`
Opens from: the main area of a Nyte window. Each window remembers its panes.
States: loading (main area empty until the saved layout arrives), single, split (up to six panes, each at least 320 by 200 px), zoomed (one pane fills the area), resizing, drop-edge (half of the target pane highlighted), drop-center (whole target pane highlighted; also used when a split would not fit), drop-refused (no highlight over the pane that already shows the chat), layout-refused ("Couldn't change the layout." in [Toasts])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pane-layout.focus | Region named {pane title} | gesture | none | press or focus inside the pane | Pane takes focus; sidebar selection, window title and workbench follow it | renderer/layout/pane-layout.tsx:403 |
| pane-layout.resize | Resize chat panes | drag | none | drag | Panes resize live; Escape cancels | renderer/layout/pane-layout.tsx:538 |
| pane-layout.resize-step | Resize chat panes | shortcut | none | Arrow keys along the axis (2%), Shift with arrows (10%), Home, End | Moves the divider | renderer/layout/pane-layout.tsx:508 |
| pane-layout.resize-reset | Resize chat panes | gesture | none | double click | Panes in that split return to equal sizes | renderer/layout/pane-layout.tsx:554 |
| pane-layout.drop-edge | Drop preview on an edge | drag | none | drop a chat row on a pane edge | Chat opens in a new pane on that side, or its pane moves there | renderer/shell/chat-panes.tsx:205 |
| pane-layout.drop-center | Drop preview over the pane | drag | none | drop a chat row on the middle of a pane, with two or more panes | Chat replaces that pane's content; swaps the two when the chat was already open | renderer/shell/chat-panes.tsx:205 |
| pane-layout.drop-cancel | None | shortcut | none | Escape during a drag | Ghost and preview go away; nothing moves | renderer/layout/chat-drag.ts:87 |
| pane-layout.next | None | shortcut | none | F6 | Next pane takes focus | renderer/layout/pane-layout.tsx:233 |
| pane-layout.previous | None | shortcut | none | Shift F6 | Previous pane takes focus | renderer/layout/pane-layout.tsx:235 |
| pane-layout.restore | None | shortcut | none | Escape while a pane is zoomed and nothing else used the key | Pane returns to its place | renderer/layout/pane-layout.tsx:243 |

## Chat drag ghost

Source: `apps/desktop/src/renderer/shell/chat-panes.tsx#ChatDragGhost`
Opens from: dragging a [Chat row]
States: dragging (a label with the chat title follows the pointer)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| drag-ghost.follow | {title} | drag | none | move the pointer | Label follows, offset 12 px right and down; not interactive | renderer/shell/chat-panes.tsx:423 |

## New chat screen

Source: `apps/desktop/src/renderer/screens/new-chat-screen.tsx#NewChatScreen`
Opens from: New Chat, a split, a [Draft row], New Chat in a [Folder row], and the first launch
States: default (centered column: answerer bar, composer, workspace chips), no-provider (sending waits: "Add a model provider first"), offline (answerer bar and Try Again disabled, composer told it is offline), attaching (composer shows files being read), attachment-error (message in the composer), sending (composer busy), start-failed (alert "Couldn’t start the chat." with the cause), retrying (Try Again shows progress; sending waits: "Wait for the chat to start"), home (no folder: "Home", no branch chip), repository (branch chip shown), worktree (chip "Worktree from {branch}"), untrusted-folder (opens [Trust Folder dialog])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| new-chat.answer-chat | Chat, in the group "Answered By" | toggle | bubble | click | Chat answers with reading tools only; toggle pressed. Title becomes "Add a model provider first" without a provider | renderer/composer/harness-bar.tsx:91 |
| new-chat.answer-host | {host name}, in the group "Answered By" | toggle | laptop | click | Nyte's own agent answers with all tools; toggle pressed | renderer/composer/harness-bar.tsx:92 |
| new-chat.answer-agent | {provider name}, in the group "Harnesses" or "Agents" | toggle | provider icon | click | That provider answers; the composer's model choices follow it | renderer/composer/harness-bar.tsx:104 |
| new-chat.agent-strip | None | gesture | none | wheel or swipe over the provider toggles | Strip scrolls sideways with faded edges | renderer/shared/scroll-strip.tsx:68 |
| new-chat.agents-menu | Harnesses and Agents | icon-button | plus | click | Opens [Harnesses and Agents menu] | renderer/composer/harness-bar.tsx:121 |
| new-chat.compose | [Composer] | field | none | type, attach, drop files | Draft is kept and listed as a [Draft row]; typing clears a start failure | renderer/screens/new-chat-screen.tsx:242 |
| new-chat.send | [Composer] send | button | see [Composer] | click or Enter | Chat is created and the pane turns into the [Chat screen]; on failure the alert appears | renderer/screens/new-chat-screen.tsx:250 |
| new-chat.workspace | Workspace: {folder name \| Home} | button | folder, chevron-down | click | Opens [Workspace menu] | renderer/composer/context-bar.tsx:282 |
| new-chat.branch | Branch: {branch}, Branch: Detached {hash}, or New worktree: Worktree from {branch} | button | git-branch or fork, chevron-down | click | Opens [Branch menu] | renderer/composer/context-bar.tsx:134 |
| new-chat.retry | Try Again | button | none | click | Sends the same message again | renderer/screens/new-chat-screen.tsx:312 |

## Chat screen

Source: `apps/desktop/src/renderer/screens/chat-screen.tsx#ChatScreen`
Opens from: a pane that holds a chat; also inside the [Side Chat panel]
States: loading (transcript placeholder), empty ("No messages yet."), load-error ("Couldn’t load this chat." with Try Again), idle, running (composer offers stop), stopping, offline (cards disabled, composer told it is offline), asking-approval, asking-secret, asking-question (a card sits above the composer), answering-in-words (the composer answers the question), queued (queue tray shown), held (steered messages join the queue tray), editing-queued (composer holds a queued message), background-work (agent and terminal pills shown), scrolled-up (scroll button shown), untrusted-folder (opens [Trust Folder dialog]), side-chat (no trust prompt, no side-chat shortcut)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-screen.retry | Try Again | button | none | click | Loads the chat again | renderer/screens/chat-screen.tsx:626 |
| chat-screen.scroll-bottom | Scroll to bottom | icon-button | arrow-down | click | Transcript jumps to the newest message and follows it; composer takes focus | renderer/screens/chat-screen.tsx:795 |
| chat-screen.drop-files | None | drag | none | drop files or folders anywhere on the chat | Files are attached in the [Composer] | renderer/screens/chat-screen.tsx:869 |
| chat-screen.toggle-side-chat | None | shortcut | none | ⌘J, or Ctrl J (focused pane, chat with a folder) | Opens and focuses the [Side Chat panel]; pressed inside it, focus returns to the chat | renderer/side-chat/side-chat-panel.tsx:104 |
| chat-screen.sidechat-command | /sidechat ("Ask in a side chat without interrupting this one") | field | none | send /sidechat, with or without a question | [Side Chat panel] opens; with a question it starts at once | renderer/screens/chat-screen.tsx:501 |
| chat-screen.fork-entry | Fork on a message, see [Chat transcript] | button | see [Chat transcript] | click | A forked chat is created and appears in the sidebar; it is not opened | renderer/screens/chat-screen.tsx:706 |
| chat-screen.open-link | Link in a message, see [Chat transcript] | link | none | click | Opens in the workbench browser, or in the default browser without a folder | renderer/screens/chat-screen.tsx:715 |
| chat-screen.open-file | File path in a message, see [Chat transcript] | link | none | click | Opens the file, or its folder, in the [Workbench panel] | renderer/screens/chat-screen.tsx:684 |
| chat-screen.open-changes | Changed file in a message, see [Chat transcript] | link | none | click | Opens Changes in the [Workbench panel] at that file | renderer/screens/chat-screen.tsx:627 |
| chat-screen.host | Host: {host name} | button | laptop, chevron-down | click | Menu opens with one checked item, the host name; choosing it changes nothing | renderer/composer/context-bar.tsx:229 |

## Side Chat panel

Source: `apps/desktop/src/renderer/side-chat/side-chat-panel.tsx#SideChatPanel`
Opens from: ⌘J or Ctrl J, or /sidechat, in the [Chat screen]; a workbench tab named "Side Chat", icon bubble-question
States: no-chat ("Open a chat to ask on the side."), new (title "New side chat", note "Ask about this chat while it works. Side chats read and search, but don't edit files."), starting (spinner, "Starting the side chat", composer disabled), start-failed (alert "Couldn't start the side chat: {cause}", question kept), conversation (a [Chat screen] with the side-chat composer), no-reply-yet (Add to Chat disabled, "Available after a reply."), tab-working (spinner on the tab), tab-unread (dot on the tab)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| side-chat.switch | Side Chats | icon-button | chevron-up-down | click | Opens [Side Chats menu] | renderer/side-chat/side-chat-panel.tsx:175 |
| side-chat.add-to-chat | Add to Chat | button | none | click | The side conversation becomes an excerpt in the main [Composer], which takes focus | renderer/side-chat/side-chat-panel.tsx:293 |
| side-chat.archive | Archive Side Chat | icon-button | archive | click | The previous side chat, or an empty new one, is shown; it comes back if the archive fails | renderer/side-chat/side-chat-panel.tsx:196 |
| side-chat.ask | Composer, placeholder "Ask on the side" | field | none | type and send | Side chat starts, then shows the conversation | renderer/side-chat/side-chat-panel.tsx:263 |

## Side Chats menu

Source: `apps/desktop/src/renderer/side-chat/side-chat-panel.tsx#SideChats`
Opens from: Side Chats in the [Side Chat panel]
States: none (only New Side Chat), listed (one item per side chat, the shown one with a checkmark)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| side-chats-menu.show | {title}, or Side chat when untitled | menu-item | checkmark or bubble-question | click | Shows that side chat | renderer/side-chat/side-chat-panel.tsx:179 |
| side-chats-menu.new | New Side Chat | menu-item | plus | click | Empty question composer, focused | renderer/side-chat/side-chat-panel.tsx:188 |

## Search palette

Source: `apps/desktop/src/renderer/sidebar/chat-search.tsx#ChatSearch`
Opens from: Search in the sidebar, View > Search, ⌘K or Ctrl K
States: recent (no text: "Recent chats", then "Actions"), results ("Chats" and "Actions"; actions come first when they match better), no-chats ("No chats yet"), no-match ("Nothing matches "{text}". Press Return to clear the search."; the first words are "No chats match", "No actions match" or "No settings match" on the other tabs, and the key is "Enter" off macOS). The footer hints "Navigate", "Select" and "Close" are not controls

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| search.input | Search (placeholder "Search chats and actions…", hint ⌘K) | field | search | type | Results filter by words in title, folder and keywords | renderer/sidebar/chat-search.tsx:419 |
| search.clear | None | shortcut | none | Enter with no results | Text clears | renderer/sidebar/chat-search.tsx:422 |
| search.navigate | None | shortcut | none | Up and Down, then Enter | Moves the highlight; Enter runs it | packages/ui/src/command.tsx:284 |
| search.close | None | shortcut | none | Escape, ⌘K again, or click outside | Palette closes | renderer/sidebar/chat-search.tsx:273 |
| search.tab-all | All | tab | none | click | Chats, actions and settings | renderer/sidebar/chat-search.tsx:436 |
| search.tab-chats | Chats | tab | none | click | Chats only | renderer/sidebar/chat-search.tsx:436 |
| search.tab-actions | Actions | tab | none | click | New Chat, Open Folder… and Restart Onboarding | renderer/sidebar/chat-search.tsx:436 |
| search.tab-settings | Settings | tab | none | click | Settings items only | renderer/sidebar/chat-search.tsx:436 |
| search.chat | {title}, with age | row | state mark | click or Enter | Palette closes; chat opens in the focused pane | renderer/sidebar/chat-search.tsx:381 |
| search.new-chat | New Chat (⌘N) | row | new-chat | click or Enter | Opens [New chat screen] | renderer/sidebar/chat-search.tsx:103 |
| search.open-folder | Open Folder… (⌘O) | row | folder-open | click or Enter | Opens [Folder picker] | renderer/sidebar/chat-search.tsx:112 |
| search.restart-onboarding | Restart Onboarding | row | sparkle | click or Enter | Opens onboarding again | renderer/sidebar/chat-search.tsx:124 |
| search.settings | Settings (⌘,) | row | settings | click or Enter | Opens [Settings window] | renderer/sidebar/chat-search.tsx:153 |
| search.appearance | Appearance | row | canvas-grid | click or Enter | Opens [Settings window] on Appearance | renderer/sidebar/chat-search.tsx:162 |
| search.providers | Providers | row | box-3d | click or Enter | Opens [Settings window] on the page titled Models | renderer/sidebar/chat-search.tsx:169 |
| search.server | Server | row | server | click or Enter | Opens [Settings window] on the page titled Nyte Server | renderer/sidebar/chat-search.tsx:176 |
| search.usage | Usage | row | trending | click or Enter | Opens [Settings window] on Usage | renderer/sidebar/chat-search.tsx:181 |
| search.mcp | MCP Servers | row | mcp | click or Enter | Opens [Settings window] on MCP Servers | renderer/sidebar/chat-search.tsx:184 |
| search.skills | Skills | row | skills | click or Enter | Opens [Settings window] on Skills | renderer/sidebar/chat-search.tsx:191 |

## Window frame

Source: `apps/desktop/src/renderer/shell/layout.tsx#ShellLayout`
Opens from: every Nyte window (at least 500 by 520 px). The OS window title is the focused chat's title, an em dash and "Nyte", or "Nyte"
States: sidebar-open (200 to 420 px wide, 250 by default), sidebar-hidden, sidebar-floating (hidden sidebar slides over the content near the left edge), attention (dot on the sidebar toggle while the sidebar is hidden and a chat is blocked), inactive (window not frontmost: muted head and lighter material), fullscreen (no traffic lights), no-window-switch (outside the desktop app)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| frame.toggle-sidebar | Hide sidebar or Show sidebar, with ", a chat needs you" added in attention. Tooltip "Hide Sidebar" or "Show Sidebar" with ⌘B, or Ctrl B | toggle | PanelToggleIcon left | click | Sidebar slides away or back | renderer/chrome/titlebar.tsx:32 |
| frame.switch-nyte | Nyte, in the group "Window" (tooltip ⌃⇧1) | toggle | moon | click | Already here; nothing happens | renderer/shell/window-switch.tsx:15 |
| frame.switch-code | Nyte Code, in the group "Window" (tooltip ⌃⇧2) | toggle | code-brackets | click | Opens or raises the [Nyte Code window] for the chat's folder; without a folder, [Folder picker] first | renderer/shell/window-switch.tsx:16 |
| frame.sidebar-status | Show by status | toggle | eye | click | Switches between Status and the saved grouping | renderer/sidebar/titlebar-view-toggles.tsx:22 |
| frame.sidebar-home | Show Home | toggle | folder | click | Changes whether Home appears in folder views | renderer/sidebar/titlebar-view-toggles.tsx:36 |
| frame.sidebar-options | Sidebar view options | icon-button | more-horizontal | click | Opens [Sidebar view options] below 242 px with the window switch or 193 px without it | renderer/chrome/titlebar.tsx:82 |
| frame.resize-sidebar | Resize sidebar | drag | none | drag | Sidebar width follows; Escape cancels | renderer/shell/layout.tsx:105 |
| frame.resize-sidebar-step | Resize sidebar | shortcut | none | Left and Right (16 px), Shift with them (64 px), Home (200 px), End (420 px) | Sidebar width changes | renderer/shell/layout.tsx:118 |
| frame.resize-sidebar-reset | Resize sidebar | gesture | none | double click | Width returns to 250 px | renderer/shell/layout.tsx:128 |
| frame.float-sidebar | None | gesture | none | hover within 8 px of the left edge while the sidebar is hidden | Sidebar floats in; leaves when the pointer goes 24 px past it or out of the window | renderer/sidebar/rail.tsx:70 |
| frame.move-window | None | drag | none | drag the top band or a header | Window moves | renderer/shell/layout.tsx:83 |

## Keyboard shortcuts in a Nyte window

Source: `apps/desktop/src/renderer/shell/use-window-commands.ts#useWindowCommands`
Opens from: any focus in a Nyte window. The [Nyte window menu bar] binds most of the same keys; this handler also accepts Ctrl on macOS, except for the split keys
States: the focused pane receives pane commands

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| keys.new-chat | None | shortcut | none | ⌘N or Ctrl N | Opens [New chat screen] | renderer/shell/use-window-commands.ts:15 |
| keys.toggle-sidebar | None | shortcut | none | ⌘B or Ctrl B | Shows or hides the sidebar | renderer/shell/use-window-commands.ts:16 |
| keys.search | None | shortcut | none | ⌘K or Ctrl K | Opens or closes [Search palette] | renderer/shell/use-window-commands.ts:17 |
| keys.focus-composer | None | shortcut | none | ⌘L or Ctrl L | Focused pane's composer takes focus | renderer/shell/use-window-commands.ts:18 |
| keys.settings | None | shortcut | none | ⌘, or Ctrl , | Opens [Settings window] | renderer/shell/use-window-commands.ts:19 |
| keys.split-right | None | shortcut | none | ⌘D, or Ctrl D off macOS | New pane on the right | renderer/shell/chat-layout.ts:164 |
| keys.split-down | None | shortcut | none | ⇧⌘D, or Ctrl Shift D off macOS | New pane below | renderer/shell/chat-layout.ts:165 |
| keys.toggle-workbench | None | shortcut | none | ⌥⌘B, or Ctrl Alt B off macOS | [Workbench panel] opens or closes | renderer/workbench/commands.ts:25 |
| keys.type-to-compose | None | shortcut | none | type a character, or ⌘V, with no field focused | Focused pane's composer takes focus and the text | renderer/composer/type-to-compose.ts:20 |
| keys.focus-toasts | None | shortcut | none | F6 when there is no other pane to go to, with a toast on screen | Toast stack takes focus | packages/ui/src/toast.tsx:445 |

## Nyte window menu bar

Source: `apps/desktop/src/main/app-menu-template.ts#applicationMenuTemplate`
Opens from: the macOS menu bar, or the window menu elsewhere, while a Nyte window is frontmost or no window has been focused
States: macos (app menu first), other-platforms (About, updates, Settings and Quit sit in File and Help), cli-available (Install Command-Line Tool… shown: packaged, not Windows), update-label (Check for Updates…, Checking for Updates…, Downloading Update…, Restart to Update…, Restarting…, Update Available…; disabled while checking, downloading or restarting), no-window (items that act on a window do nothing). Labels marked (role) come from Electron, not from Nyte source

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| menubar.app.about | {app name} > About {app name}; Help > About {app name} off macOS | menu-item | none | click | Opens [About dialog] in the window | main/app-menu-template.ts:20 |
| menubar.app.updates | {app name} > {update label}; also File and Help off macOS | menu-item | arrow.down.circle (SF Symbol) | click | Opens one of the [Update dialogs] | main/app-menu-template.ts:25 |
| menubar.app.install-cli | {app name} > Install Command-Line Tool…; File off macOS | menu-item | terminal (SF Symbol) | click | Opens [Command-line tool dialogs] | main/app-menu-template.ts:71 |
| menubar.app.settings | {app name} > Settings…; File off macOS | menu-item | none | click or CommandOrControl+, | Opens [Settings window] | main/app-menu-template.ts:31 |
| menubar.app.services | {app name} > Services (role) | menu-item | none | hover | macOS Services submenu | main/app-menu-template.ts:91 |
| menubar.app.hide | {app name} > Hide {app name} (role) | menu-item | none | click or ⌘H | App hides | main/app-menu-template.ts:93 |
| menubar.app.hide-others | {app name} > Hide Others (role) | menu-item | none | click or ⌥⌘H | Other apps hide | main/app-menu-template.ts:94 |
| menubar.app.show-all | {app name} > Show All (role) | menu-item | none | click | Every app shows | main/app-menu-template.ts:95 |
| menubar.app.quit | {app name} > Quit {app name} (role); File off macOS | menu-item | xmark.square (SF Symbol) | click or ⌘Q | Windows hide, the server stops, the app quits; unsaved files open [Quit and restart dialogs] | main/app-menu-template.ts:97 |
| menubar.file.new-window | File > New Window | menu-item | none | click or Shift+CommandOrControl+N | A new Nyte window, offset 24 px from the front one | main/app-menu-template.ts:38 |
| menubar.file.new-chat | File > New Chat | menu-item | none | click or CommandOrControl+N | Opens [New chat screen] | main/app-menu-template.ts:43 |
| menubar.file.split-right | File > Split Right | menu-item | none | click or CommandOrControl+D | New pane on the right | main/app-menu-template.ts:51 |
| menubar.file.split-down | File > Split Down | menu-item | none | click or Shift+CommandOrControl+D | New pane below | main/app-menu-template.ts:56 |
| menubar.file.close-pane | File > Close Pane | menu-item | none | click or CommandOrControl+W | Focused pane closes; nothing happens with one pane | main/app-menu-template.ts:61 |
| menubar.file.close-window | File > Close Window (role); Window off macOS | menu-item | none | click or Shift+CommandOrControl+W | Window closes | main/app-menu-template.ts:109 |
| menubar.edit.undo | Edit > Undo (role) | menu-item | none | click or CommandOrControl+Z | Undoes in the focused field | main/app-menu-template.ts:123 |
| menubar.edit.redo | Edit > Redo (role) | menu-item | none | click or Shift+CommandOrControl+Z | Redoes | main/app-menu-template.ts:123 |
| menubar.edit.cut | Edit > Cut (role) | menu-item | none | click or CommandOrControl+X | Cuts the selection | main/app-menu-template.ts:123 |
| menubar.edit.copy | Edit > Copy (role) | menu-item | none | click or CommandOrControl+C | Copies the selection | main/app-menu-template.ts:123 |
| menubar.edit.paste | Edit > Paste (role) | menu-item | none | click or CommandOrControl+V | Pastes | main/app-menu-template.ts:123 |
| menubar.edit.paste-style | Edit > Paste and Match Style (role, macOS) | menu-item | none | click or ⇧⌥⌘V | Pastes plain text | main/app-menu-template.ts:123 |
| menubar.edit.delete | Edit > Delete (role) | menu-item | none | click | Deletes the selection | main/app-menu-template.ts:123 |
| menubar.edit.select-all | Edit > Select All (role) | menu-item | none | click or CommandOrControl+A | Selects everything in the field | main/app-menu-template.ts:123 |
| menubar.view.nyte-code | View > Nyte Code | menu-item | none | click or Control+Shift+2 | Same as frame.switch-code | main/app-menu-template.ts:128 |
| menubar.view.sidebar | View > Toggle Sidebar | menu-item | none | click or CommandOrControl+B | Shows or hides the sidebar | main/app-menu-template.ts:134 |
| menubar.view.search | View > Search | menu-item | none | click or CommandOrControl+K | Opens or closes [Search palette] | main/app-menu-template.ts:139 |
| menubar.view.focus-composer | View > Focus Composer | menu-item | none | click or CommandOrControl+L | Focused pane's composer takes focus | main/app-menu-template.ts:144 |
| menubar.view.next-chat | View > Next Chat | menu-item | none | click or Shift+CommandOrControl+] | Opens the chat below in the visible sidebar rows | main/app-menu-template.ts:150 |
| menubar.view.previous-chat | View > Previous Chat | menu-item | none | click or Shift+CommandOrControl+[ | Opens the chat above | main/app-menu-template.ts:155 |
| menubar.view.next-needing-you | View > Next Chat That Needs You | menu-item | none | click or Shift+CommandOrControl+J | Opens the next blocked chat, then the next unread one | main/app-menu-template.ts:78 |
| menubar.view.actual-size | View > Actual Size | menu-item | none | click or CommandOrControl+0 | Zoom returns to 100% | main/app-menu-template.ts:166 |
| menubar.view.zoom-in | View > Zoom In | menu-item | none | click or CommandOrControl+Plus | Zoom grows by 10%, up to 200% | main/app-menu-template.ts:171 |
| menubar.view.zoom-out | View > Zoom Out | menu-item | none | click or CommandOrControl+- | Zoom shrinks by 10%, down to 50% | main/app-menu-template.ts:176 |
| menubar.view.reload | View > Reload (role) | menu-item | none | click or CommandOrControl+R | Window reloads | main/app-menu-template.ts:181 |
| menubar.view.force-reload | View > Force Reload (role) | menu-item | none | click or Shift+CommandOrControl+R | Window reloads without its cache | main/app-menu-template.ts:182 |
| menubar.view.devtools | View > Toggle Developer Tools (role) | menu-item | none | click or ⌥⌘I | Developer tools open or close | main/app-menu-template.ts:183 |
| menubar.view.fullscreen | View > Toggle Full Screen (role) | menu-item | none | click or ⌃⌘F | Window enters or leaves full screen | main/app-menu-template.ts:185 |
| menubar.window.minimize | Window > Minimize (role) | menu-item | none | click or CommandOrControl+M | Window minimizes | main/app-menu-template.ts:192 |
| menubar.window.zoom | Window > Zoom (role, macOS) | menu-item | none | click | Window zooms | main/app-menu-template.ts:193 |
| menubar.window.front | Window > Bring All to Front (role, macOS) | menu-item | none | click | Every Nyte window comes forward | main/app-menu-template.ts:195 |

## Nyte Code window menu bar

Source: `apps/desktop/src/main/code-menu.ts#codeMenuTemplate`
Opens from: the menu bar while a Nyte Code window is frontmost
States: macos (app menu first), other-platforms (Settings… and Quit in File, no Close Window item). The Edit, Window and app-menu role items behave as in [Nyte window menu bar]; Edit has no Paste and Match Style or Delete here

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-menubar.app.about | {app name} > About {app name} (role) | menu-item | none | click | Opens the standard macOS about panel, not the [About dialog] | main/code-menu.ts:30 |
| code-menubar.app.settings | {app name} > Settings… | menu-item | none | click or CommandOrControl+, | Opens [Settings window] | main/code-menu.ts:18 |
| code-menubar.app.system | {app name} > Services, Hide {app name}, Hide Others, Show All, Quit {app name} (roles) | menu-item | none | click or the standard keys | Standard macOS behavior; Quit as in menubar.app.quit | main/code-menu.ts:34 |
| code-menubar.file.new-file | File > New File… | menu-item | none | click or CommandOrControl+N | Files sidebar shows with a new file name field | main/code-menu.ts:48 |
| code-menubar.file.new-window | File > New Window | menu-item | none | click or Shift+CommandOrControl+N | Second Nyte Code window on the same folder | main/code-menu.ts:49 |
| code-menubar.file.open-folder | File > Open Folder… | menu-item | none | click or CommandOrControl+O | Opens [Folder picker]; this window switches folder | main/code-menu.ts:51 |
| code-menubar.file.open-file | File > Open File… | menu-item | none | click | Opens the Nyte Code palette on files | main/code-menu.ts:52 |
| code-menubar.file.save | File > Save | menu-item | none | click or CommandOrControl+S | Saves the open file | main/code-menu.ts:54 |
| code-menubar.file.close-tab | File > Close Tab | menu-item | none | click or CommandOrControl+W | Active tab closes | main/code-menu.ts:56 |
| code-menubar.file.close-window | File > Close Window (macOS) | menu-item | none | click or Shift+CommandOrControl+W | Window closes | main/code-menu.ts:59 |
| code-menubar.edit.standard | Edit > Undo, Redo, Cut, Copy, Paste, Select All (roles) | menu-item | none | click or the standard keys | Standard editing | main/code-menu.ts:67 |
| code-menubar.edit.find | Edit > Find… | menu-item | none | click or CommandOrControl+F | Find bar opens in the file | main/code-menu.ts:75 |
| code-menubar.edit.replace | Edit > Find and Replace… | menu-item | none | click or CommandOrControl+Alt+F | Find bar opens with replace | main/code-menu.ts:77 |
| code-menubar.edit.format | Edit > Format Document | menu-item | none | click or Shift+Alt+F | File is formatted | main/code-menu.ts:81 |
| code-menubar.view.nyte | View > Nyte | menu-item | none | click or Control+Shift+1 | Front Nyte window is raised, or a new one opens | main/code-menu.ts:87 |
| code-menubar.view.palette | View > Command Palette… | menu-item | none | click or CommandOrControl+Shift+P | Opens the Nyte Code palette on commands | main/code-menu.ts:90 |
| code-menubar.view.sidebar | View > Toggle Sidebar | menu-item | none | click or CommandOrControl+B | Shows or hides the sidebar | main/code-menu.ts:96 |
| code-menubar.view.files | View > Files | menu-item | none | click | Sidebar shows Files | main/code-menu.ts:100 |
| code-menubar.view.search | View > Search | menu-item | none | click or CommandOrControl+Shift+F | Sidebar shows Search | main/code-menu.ts:101 |
| code-menubar.view.changes | View > Changes | menu-item | none | click | Sidebar shows Changes | main/code-menu.ts:102 |
| code-menubar.view.outline | View > Outline | menu-item | none | click | Sidebar shows Files with the outline open | main/code-menu.ts:103 |
| code-menubar.view.problems | View > Problems | menu-item | none | click or CommandOrControl+Shift+M | Problems panel opens or closes | main/code-menu.ts:106 |
| code-menubar.view.terminal | View > Terminal | menu-item | none | click or Control+` | Terminal opens or closes | main/code-menu.ts:110 |
| code-menubar.view.chat | View > Chat | menu-item | none | click or CommandOrControl+Alt+B | Chat dock opens or closes | main/code-menu.ts:111 |
| code-menubar.view.split-right | View > Split Right | menu-item | none | click or CommandOrControl+\ | New editor pane on the right | main/code-menu.ts:113 |
| code-menubar.view.split-down | View > Split Down | menu-item | none | click | New editor pane below | main/code-menu.ts:114 |
| code-menubar.view.zoom-pane | View > Zoom Pane | menu-item | none | click | Focused pane fills the area, or returns | main/code-menu.ts:115 |
| code-menubar.view.close-pane | View > Close Pane | menu-item | none | click | Focused pane closes | main/code-menu.ts:116 |
| code-menubar.view.reload | View > Reload, Force Reload, Toggle Developer Tools (roles) | menu-item | none | click or the standard keys | As in [Nyte window menu bar] | main/code-menu.ts:118 |
| code-menubar.view.actual-size | View > Actual Size | menu-item | none | click or CommandOrControl+0 | Zoom returns to 100% | main/code-menu.ts:122 |
| code-menubar.view.zoom-in | View > Zoom In | menu-item | none | click or CommandOrControl+Plus | Zoom grows by 10%, up to 300% | main/code-menu.ts:123 |
| code-menubar.view.zoom-out | View > Zoom Out | menu-item | none | click or CommandOrControl+- | Zoom shrinks by 10%, down to 50% | main/code-menu.ts:124 |
| code-menubar.view.fullscreen | View > Toggle Full Screen (role) | menu-item | none | click or ⌃⌘F | Window enters or leaves full screen | main/code-menu.ts:126 |
| code-menubar.go.file | Go > Go to File… | menu-item | none | click or CommandOrControl+P | Opens the Nyte Code palette on files | main/code-menu.ts:132 |
| code-menubar.go.symbol | Go > Go to Symbol… | menu-item | none | click or CommandOrControl+Shift+O | Palette on symbols in the file | main/code-menu.ts:133 |
| code-menubar.go.workspace-symbol | Go > Go to Symbol in Workspace… | menu-item | none | click or CommandOrControl+T | Palette on symbols in the folder | main/code-menu.ts:138 |
| code-menubar.go.line | Go > Go to Line… | menu-item | none | click or Control+G | Palette on line numbers | main/code-menu.ts:143 |
| code-menubar.go.definition | Go > Go to Definition | menu-item | none | click or F12 | Editor jumps to the definition | main/code-menu.ts:145 |
| code-menubar.go.type-definition | Go > Go to Type Definition | menu-item | none | click | Editor jumps to the type | main/code-menu.ts:146 |
| code-menubar.go.implementations | Go > Go to Implementations | menu-item | none | click or CommandOrControl+F12 | Editor jumps to the implementations | main/code-menu.ts:147 |
| code-menubar.go.references | Go > Find All References | menu-item | none | click or Shift+F12 | References are listed | main/code-menu.ts:152 |
| code-menubar.go.call-hierarchy | Go > Show Call Hierarchy | menu-item | none | click | Call hierarchy is shown | main/code-menu.ts:153 |
| code-menubar.window.standard | Window (role, Electron's default items) | menu-item | none | click | Standard window items | main/code-menu.ts:156 |

## Settings window menu bar

Source: `apps/desktop/src/main/settings-menu.ts#settingsMenuTemplate`
Opens from: the menu bar while the Settings window is frontmost
States: macos (app menu first), other-platforms (Settings… and Quit in File). Closing hides the window, still loaded, except when it is the last window off macOS

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| settings-menubar.app.about | {app name} > About {app name} (role) | menu-item | none | click | Opens the standard macOS about panel, not the [About dialog] | main/settings-menu.ts:29 |
| settings-menubar.app.updates | {app name} > Check for Updates… | menu-item | none | click | Opens one of the [Update dialogs]; the label never changes here | main/settings-menu.ts:30 |
| settings-menubar.app.settings | {app name} > Settings… | menu-item | none | click or CommandOrControl+, | Window is raised | main/settings-menu.ts:12 |
| settings-menubar.app.system | {app name} > Services, Hide {app name}, Hide Others, Show All, Quit {app name} (roles) | menu-item | none | click or the standard keys | Standard macOS behavior | main/settings-menu.ts:34 |
| settings-menubar.file.close | File > Close Window | menu-item | none | click or CommandOrControl+W | Settings window hides | main/settings-menu.ts:17 |
| settings-menubar.edit | Edit (role, same items as the Nyte window) | menu-item | none | click or the standard keys | Standard editing | main/settings-menu.ts:49 |
| settings-menubar.view | View > Reload, Force Reload, Toggle Developer Tools (roles) | menu-item | none | click or the standard keys | As in [Nyte window menu bar] | main/settings-menu.ts:52 |
| settings-menubar.window | Window > Minimize, Zoom (roles) | menu-item | none | click or the standard keys | Standard window behavior | main/settings-menu.ts:54 |

## Toasts

Source: `packages/ui/src/toast.tsx#ToastStack`
Opens from: a corner stack over the window, at most three at a time; repeats show "×{n}"
States: info (circle-info), success (circle-check), warning (triangle-alert, stays), error (circle-x, stays, offers Copy error), loading (spinner, stays). Shell toasts: "{n} chat archived" or "{n} chats archived" (6 s); "{chat title}" with "Done" or "Failed" (Failed for 10 s, not for the chat on show, and only for kinds turned on in Notifications); "{title}" or "Needs your answer" for a question outside any chat; "Nyte {version} is ready", "Your chats and terminals keep running."; "Restarting the server…"; "The server is back"; "Couldn't restart Nyte: {cause}"; "Couldn't change the layout."; "Couldn't change the folder."; "Couldn't delete the chat."; "Couldn't remove {name}"; "Couldn't trust this folder"

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| toast.dismiss | Dismiss notification | icon-button | close | click | Toast leaves | packages/ui/src/toast.tsx:314 |
| toast.swipe | None | gesture | none | swipe down or right | Toast leaves | packages/ui/src/toast.tsx:293 |
| toast.copy-error | Copy error, then Copied | button | checkmark once copied | click | Copies title and description; the label returns after 1.5 s | packages/ui/src/toast.tsx:262 |
| toast.undo-archive | Undo | button | none | click | Every chat counted in the toast is restored | renderer/lib/archive-toast.ts:27 |
| toast.open-chat | Open Chat | button | none | click | Opens that chat | renderer/shell/use-attention.ts:48 |
| toast.restart-nyte | Restart Nyte | button | none | click | App restarts into the update; unsaved files open [Quit and restart dialogs] | renderer/update/update-toasts.tsx:43 |

## Connection banner

Source: `apps/desktop/src/renderer/shell/connection-banner.tsx#ConnectionBanner`
Opens from: top of the main area; it has no controls
States: hidden (connecting, open and matching, or while the server restarts for an update), reconnecting (loader, "Can’t reach the host. Reconnecting…", after 1 s away), unstable (adds "The host answers, then the connection closes."), refused ("The host refused this connection." and the message), closed ("The connection to the host is closed. Reopen Nyte to reconnect."), update-client ("This version of Nyte is too old for its server. Update Nyte in Settings."), update-server ("The Nyte server is too old for this version of Nyte. Restart it in Settings.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |

## Trust Folder dialog

Source: `apps/desktop/src/renderer/screens/folder-trust.tsx#TrustDialogHost`
Opens from: a [New chat screen] or [Chat screen] on an untrusted folder that has its own AGENTS.md, CLAUDE.md or project skills; asked once per folder per window load
States: asking (title "Trust Folder", the path, "This folder has its own AGENTS.md or skills. Trusting it gives them to every chat that works here."), failed (dialog already closed; "Couldn't trust this folder" in [Toasts])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| trust.not-now | Not Now | button | none | click, Escape, or click outside | Dialog closes; folder stays untrusted | renderer/screens/folder-trust.tsx:127 |
| trust.accept | Trust Folder | button | none | click | Dialog closes; chats there use the folder's instructions and skills | renderer/screens/folder-trust.tsx:128 |

## Archive folder chats dialog

Source: `apps/desktop/src/renderer/sidebar/chats-section.tsx#WorkspaceFolders`
Opens from: Archive All Chats… in [Folder row menu]
States: shows the chat count, pinned count for multiple chats and up to three names of running chats. These keep running when archived.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| archive-folder.cancel | Cancel | button | none | click or Escape | Leaves chats in place | renderer/sidebar/chats-section.tsx:258 |
| archive-folder.confirm | Archive Chat or Archive {n} Chats | button | none | click | Archives the chats in the folder, including pinned chats | renderer/sidebar/chats-section.tsx:259 |

## Delete Chat dialog

Source: `apps/desktop/src/renderer/sidebar/delete-chat.tsx#useDeleteChat`
Opens from: Delete Chat… in the [Chat row menu]
States: "Delete this chat?" warns that deletion is permanent. A running chat also warns that the agent, subagents and commands will stop. Failure shows "Couldn't delete the chat." in [Toasts].

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| delete-chat.cancel | Cancel (focused first) | button | none | click or Escape | Dialog closes; focus returns to the row | packages/ui/src/alert-dialog.tsx:59 |
| delete-chat.confirm | Delete Chat or Stop and Delete | button | none | click | Closes the dialog and starts deletion | renderer/sidebar/delete-chat.tsx:60 |

## Remove folder dialog

Source: `apps/desktop/src/renderer/sidebar/chats-section.tsx#WorkspaceFolders`
Opens from: Remove Folder… in [Folder row menu] when confirmation is on
States: asks "Remove {name}?" and explains that chats move to Home and files stay on disk. Removal waits for running chats and subagents to stop. Errors appear in the dialog or in [Toasts] when confirmation is off.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| remove-folder.dont-ask | Don't ask again | toggle | checkbox | click | Kept once Remove Folder is pressed; later removals skip this dialog | packages/ui/src/alert-dialog.tsx:48 |
| remove-folder.cancel | Cancel (focused first) | button | none | click or Escape | Dialog closes | packages/ui/src/alert-dialog.tsx:59 |
| remove-folder.confirm | Remove Folder | button | none | click | Folder row goes away; its chats list under Home | renderer/sidebar/chats-section.tsx:281 |

## About dialog

Source: `apps/desktop/src/renderer/shell/about-dialog.tsx#AboutDialog`
Opens from: About {app name} in the [Nyte window menu bar]
States: default (moon icon, app name, "Version {version}", "Made by Interfaces"), copied (button reads "Copied" for 2 s), copy-failed ("Couldn't copy version info. Try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| about.close | Close About | icon-button | x | click, Escape, or click outside | Dialog closes | renderer/shell/about-dialog.tsx:99 |
| about.copy | Copy version info | button | none | click | Copies name, version, OS, architecture and Electron version | renderer/shell/about-dialog.tsx:110 |

## Menu bar extra

Source: `apps/desktop/src/main/host-tray.ts#createHostTray`
Opens from: the Nyte icon in the macOS menu bar, left or right click; macOS only
States: running ("Running", green dot), restarting ("Restarting", orange), issues ("Running with Issues", orange), stopped ("Stopped", red), issue-lines (disabled items: "The server's engine isn't running", "Nyte couldn't start the server", "Server update available"), chats-listed (up to five waiting or working chats), no-chats (that block absent), more-chats ({n} More…). Icon tooltip "Nyte Server: {status}"

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tray.open | None | icon-button | trayTemplate.png | click or right click | Menu opens | main/host-tray.ts:94 |
| tray.header | Nyte Server, with {status} below | menu-item | app icon with a status dot | click | Front Nyte window is raised, or a new one opens | main/host-tray.ts:116 |
| tray.start | Start Nyte Server | menu-item | none | click (only while stopped) | Status turns to Restarting, then Running | main/host-tray.ts:127 |
| tray.chat | {chat title}, with "Waiting for you", "Working", "Working for {n} min" or "Working for {n} hr" below | menu-item | none | click | Nyte comes forward on that chat | main/host-tray.ts:130 |
| tray.more | {n} More… | menu-item | none | click | Front Nyte window is raised | main/host-tray.ts:137 |
| tray.versions | Nyte {version}, with "App and server" or "Nyte Server {version}" below. Tooltip "Copy Versions" | menu-item | doc.on.doc (SF Symbol) | click | Copies the app, server and macOS versions | main/host-tray.ts:139 |
| tray.updates | {update label}, as in the Nyte window menu bar | menu-item | none | click | Opens one of the [Update dialogs] | main/host-tray.ts:150 |
| tray.settings | Settings… (shows ⌘,) | menu-item | none | click | Opens [Settings window] | main/host-tray.ts:154 |
| tray.quit | Quit Nyte (shows ⌘Q) | menu-item | none | click | Same as menubar.app.quit | main/host-tray.ts:161 |

## Dock icon

Source: `apps/desktop/src/main/dock.ts#planDock`
Opens from: the macOS Dock; Nyte adds no Dock menu of its own
States: badge (number of chats and questions waiting for you), no-badge (none, disconnected, or turned off in Notifications), bouncing (a new question while no Nyte window is focused; stops on focus), day (icon-day.png), night (icon.png)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| dock.activate | None | icon-button | app icon | click | With no window but Settings open, a Nyte or Nyte Code window opens, by the start setting; otherwise windows come forward | main/index.ts:975 |
| dock.open-path | None | drag | app icon | drop a file or folder on the icon, or Open With in Finder | Opens in Nyte or Nyte Code, by the Open In setting. Nyte shows a new chat in the folder, and the file in the [Workbench panel] | main/index.ts:714 |

## System notifications

Source: `apps/desktop/src/main/alerts.ts#Alerts`
Opens from: a chat that starts waiting, fails or finishes while no Nyte window is focused
States: waiting (body "Needs your answer", with sound), failed (body "Failed", with sound), done (body "Done", silent, off by default). The title is the chat title

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| notification.open | {chat title} | row | app icon | click | Nyte comes forward on that chat | main/alerts.ts:24 |

## Update dialogs

Source: `apps/desktop/src/main/updates/update-controller.ts#createUpdateController`
Opens from: the update item in a menu bar or the [Menu bar extra]
States: up-to-date ("Nyte {version} is up to date"), ready ("Nyte {version} is ready to install", with "Nyte restarts without stopping {n} running chats and {n} jobs."), staged-build (same title, "Built from {commit}. The server keeps running."), check-failed ("Couldn't check for updates" and the cause), download-failed ("Couldn't download Nyte {version}" and the cause), unavailable ("Updates unavailable" and the reason: development build, NYTE_OFFLINE, or not the AppImage)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| update-dialog.restart | Restart to Update | button | none | click or Enter | App quits, installs and reopens; the server keeps running | main/updates/update-controller.ts:173 |
| update-dialog.later | Later | button | none | click or Escape | Box closes; menu items read "Restart to Update…" | main/updates/update-controller.ts:173 |
| update-dialog.ok | OK | button | none | click | Box closes | main/updates/update-controller.ts:214 |
| update-dialog.staged-restart | Restart to Update (staged build) | button | none | click or Enter | App restarts into the local build | main/index.ts:476 |
| update-dialog.staged-later | Later (staged build) | button | none | click or Escape | Box closes | main/index.ts:476 |

## Quit and restart dialogs

Source: `apps/desktop/src/main/dialogs.ts#mayDropChanges`
Opens from: quitting with unsaved files, or restarting to update from a toast or Settings with unsaved files
States: quit ("Quit Nyte without saving?"), restart ("Restart Nyte without saving?"), both with "Files you changed in Nyte and haven't saved go back to how they were."

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| quit-dialog.confirm | Quit Nyte or Restart Nyte | button | none | click | Changes are dropped and the app quits or restarts | main/dialogs.ts:23 |
| quit-dialog.cancel | Cancel (default) | button | none | click, Enter or Escape | App stays open with its windows | main/dialogs.ts:23 |

## Folder picker

Source: `apps/desktop/src/main/os-verbs.ts#registerOsVerbs`
Opens from: Open folder in the sidebar, Open Folder… in search or the [Workspace menu], and Nyte Code without a folder; the native open panel
States: open (starts at the open chat's folder when there is one), cancelled (nothing changes)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-picker.choose | System open button | button | system | click | Folder is added to the sidebar and set for new chats | main/os-verbs.ts:59 |
| folder-picker.cancel | System cancel button | button | system | click or Escape | Nothing changes | main/os-verbs.ts:73 |

## Command-line tool dialogs

Source: `apps/desktop/src/main/dialogs.ts#installStagedCli`
Opens from: Install Command-Line Tool… in the [Nyte window menu bar]
States: installed ("Installed the nyte command." with where it is and whether the shell finds it), failed ("Couldn't install the nyte command" and the cause)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| cli-dialog.dismiss | System default button (no label in source) | button | none | click | Box closes | main/dialogs.ts:12 |

## Error boxes

Source: `apps/desktop/src/main/index.ts#openWith`
Opens from: a path that cannot be opened from Finder, or a server that does not stop on quit
States: open-failed ("Couldn't open {name}" and the cause), stop-failed ("Couldn't stop the Nyte server" and the cause; the app then quits)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| error-box.dismiss | System default button (no label in source) | button | none | click | Box closes | main/index.ts:711 |

## Launch splash

Source: `apps/desktop/src/shared/splash.ts#SPLASH_STYLE`
Opens from: a window whose layout, chats, activity, models or folders take longer than 160 ms to load
States: hold (window not shown yet), shown (four moons animate), leaving (fades for 150 ms), gone (also after 3 s at most, loaded or not)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |

## Browser page keys

Source: `apps/desktop/src/shared/browser-shortcuts.ts#resolveBrowserShortcut`
Opens from: focus inside a workbench browser page or its panel. A page gets each key first; keys it leaves alone run these, then the menu bar accelerators (`apps/desktop/src/main/browser/browser-host.ts`)
States: page (arrow keys with ⌘ also go back and forward on macOS), panel (they do not)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| browser-keys.back | None | shortcut | none | ⌘[ or Ctrl [; ⌘Left on macOS; Alt Left elsewhere; browser back key | Page goes back | shared/browser-shortcuts.ts:28 |
| browser-keys.forward | None | shortcut | none | ⌘] or Ctrl ]; ⌘Right on macOS; Alt Right elsewhere; browser forward key | Page goes forward | shared/browser-shortcuts.ts:29 |
| browser-keys.reload | None | shortcut | none | ⌘R or Ctrl R; F5 off macOS; browser refresh key | Page reloads, not the window | shared/browser-shortcuts.ts:30 |
| browser-keys.hard-reload | None | shortcut | none | ⇧⌘R or Ctrl Shift R; Ctrl F5 or Shift F5 off macOS | Page reloads without its cache | shared/browser-shortcuts.ts:45 |
| browser-keys.focus-address | None | shortcut | none | ⌘L or Ctrl L | Address field takes focus, instead of the composer | shared/browser-shortcuts.ts:31 |
| browser-keys.find | None | shortcut | none | ⌘F or Ctrl F | Find bar opens | shared/browser-shortcuts.ts:32 |
| browser-keys.find-next | None | shortcut | none | ⌘G or Ctrl G; F3 off macOS | Next match | shared/browser-shortcuts.ts:33 |
| browser-keys.find-previous | None | shortcut | none | ⇧⌘G or Ctrl Shift G; Shift F3 off macOS | Previous match | shared/browser-shortcuts.ts:46 |
| browser-keys.bookmark | None | shortcut | none | ⌘D or Ctrl D | Page is bookmarked, instead of splitting the pane | shared/browser-shortcuts.ts:34 |
| browser-keys.history | None | shortcut | none | ⌘Y on macOS, Ctrl H elsewhere | History opens | shared/browser-shortcuts.ts:126 |
| browser-keys.zoom-in | None | shortcut | none | ⌘= or Ctrl =, with or without Shift | Page zoom grows, not the window's | shared/browser-shortcuts.ts:35 |
| browser-keys.zoom-out | None | shortcut | none | ⌘- or Ctrl -, with or without Shift | Page zoom shrinks | shared/browser-shortcuts.ts:37 |
| browser-keys.zoom-reset | None | shortcut | none | ⌘0 or Ctrl 0 | Page zoom resets | shared/browser-shortcuts.ts:39 |
| browser-keys.devtools | None | shortcut | none | F12; ⌥⌘I on macOS; Ctrl Shift I elsewhere | The page's developer tools open or close | shared/browser-shortcuts.ts:94 |
| browser-keys.design-mode | None | shortcut | none | ⇧⌘L or Ctrl Shift L | Design mode turns on or off | shared/browser-shortcuts.ts:44 |

## Sign-in panels

Source: `apps/desktop/src/renderer/account/sign-in-panels.tsx#signInPanel`
Opens from: a running sign-in in [Settings window] (Models or MCP Servers); the page also opens in the default browser by itself
States: choice ("{message}" or "Choose how to sign in"), prompt ("{message}"), device-code ("Enter this code on {address}", plus the provider's instructions), browser ("Nyte connects on its own once you sign in."), browser-with-code ("Sign in at {host}, then paste the code it shows or the address it ends on."), sending (button busy, field disabled), sent ("Finishing sign-in…"), copied ("Sign-in code copied", screen reader only), copy-failed ("Couldn’t copy the code. Select it and copy it yourself."), send-failed ("Couldn't send that. Try again." or "Couldn't send your choice. Try again." in [Toasts]), open-failed ("Couldn't open {host}." or a longer hint in [Toasts])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| sign-in.device-link | {verification address} | link | none | click | Opens the page in the default browser | renderer/account/sign-in-panels.tsx:42 |
| sign-in.device-copy | Copy Sign-In Code | icon-button | copy, then checkmark | click | Copies the code; checkmark for 2 s | renderer/account/sign-in-panels.tsx:57 |
| sign-in.open-page | Open {host}, or Open Sign-In Page | link | none | click | Opens the page in the default browser | renderer/account/sign-in-panels.tsx:210 |
| sign-in.code | {message}, or Code or address (placeholder "Paste the code or address") | field | none | type or paste | Enables Finish Sign-In | renderer/account/sign-in-panels.tsx:225 |
| sign-in.finish | Finish Sign-In | button | none | click or Enter | "Finishing sign-in…" | renderer/account/sign-in-panels.tsx:134 |
| sign-in.prompt | {message}, or What the sign-in asks for (placeholder "Paste it here") | field | none | type or paste | Enables Continue | renderer/account/sign-in-panels.tsx:183 |
| sign-in.continue | Continue | button | none | click or Enter | "Finishing sign-in…" | renderer/account/sign-in-panels.tsx:186 |
| sign-in.show-secret | Show secret | toggle | eye-slash or eye | click | Reveals or hides a secret field | renderer/account/sign-in-panels.tsx:130 |
| sign-in.option | {option label} | button | none | click | Sign-in goes on with that choice | renderer/account/sign-in-panels.tsx:160 |

## Comment box

Source: `apps/desktop/src/renderer/shared/comment-box.tsx#CommentBox`
Opens from: a line or line range in a diff, in the workbench Changes and in Nyte Code review
States: empty (Add to Chat disabled), typed, one-line ("You", "on line {n}"), line-range ("on lines {start} to {end}", drawn with an en dash), old-side (adds ", before the change"), no-chat ("Couldn’t add the comment", "Open a chat, then try again." in [Toasts])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| comment.field | Comment (placeholder "Comment for the agent") | field | none | type | Enables Add to Chat | renderer/shared/comment-box.tsx:73 |
| comment.cancel | Cancel | button | none | click or Escape | Box closes | renderer/shared/comment-box.tsx:96 |
| comment.send | Add to Chat | button | none | click, ⌘Enter or Ctrl Enter | Comment and code join the [Composer] as an excerpt | renderer/shared/comment-box.tsx:99 |

## Diff view

Source: `apps/desktop/src/renderer/shared/diff-view.tsx#DiffView`
Opens from: tool cards, approval cards and other places that show a patch
States: inline, card, raw (plain text when the patch cannot be read)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| diff.expand-above | Show 20 more lines above | icon-button | expand arrow | click | 20 hidden lines appear above | renderer/shared/diff-view.tsx:254 |
| diff.expand-below | Show 20 more lines below | icon-button | expand arrow | click | 20 hidden lines appear below | renderer/shared/diff-view.tsx:254 |
| diff.expand-all | Expand the entire hidden region | button | none | click | The whole hidden region appears | renderer/shared/diff-view.tsx:253 |

## Prose

Source: `apps/desktop/src/renderer/shared/prose.tsx#Prose`
Opens from: every rendered Markdown text, such as replies
States: streaming (text animates in), still, citation-tooltip (path or address on hover or focus), image (shown as its alt text, or "image")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| prose.link | {link text} | link | none | click | Opens the address where the host view sends links, by default the default browser | renderer/shared/prose.tsx:94 |
| prose.file | {path} | link | none | click | Opens the file where the host view sends files | renderer/shared/prose.tsx:93 |
| prose.agent | {label} | link | none | click | A chat reference; what it opens is set by the transcript | renderer/shared/prose.tsx:95 |
| prose.copy-code | Copy code block or Copy {language} code block. Tooltip "Copy code" or "Copied" | icon-button | copy, then checkmark | click | Copies the code | packages/ui/src/markdown/code-block.tsx:181 |
| prose.mermaid-source | Show Source or Show Diagram | button | none | click | Swaps a Mermaid diagram and its source | packages/ui/src/markdown/mermaid.tsx:75 |

## Tray

Source: `apps/desktop/src/renderer/shared/tray.tsx#Tray`
Opens from: above the composer, for queued messages, agents and terminals; contents belong to those features
States: open, closing, height-limited (list scrolls past 260 px, or when the pane is short)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tray-shell.close | None | shortcut | none | Escape inside the tray | Agents and terminals close; for queued messages focus returns to the composer | renderer/shared/tray.tsx:169 |

## Not reachable

- Menu command `settings` (`renderer/app.tsx:384`) from the native menu: the menu opens Settings itself. Only the renderer's own ⌘, handler still sends it.
- `pane.collapse` for chat panes (`renderer/layout/pane-actions.ts:68`): no chat control or key sends it. The terminal uses it in the workbench.
- Menu bar extra, Dock badge and Dock bounce on Windows and Linux: macOS only (`main/index.ts:924`).
- Held-key repeat for menu zoom from a browser page (`main/browser/browser-keys.ts:82`): it looks for items with ID `zoom-in` and `zoom-out`, and the menu templates give those items no ID.
- `renderer/screens/chat-screen-kit.tsx`: test fixtures only.

## Open questions

- At 60% zoom, Home is fully clipped at the default 250 px sidebar width. Should the header measure the space after the Mac window controls before choosing its layout?
- Search shows ⌘O beside Open Folder…, but nothing in a Nyte window binds it; only Nyte Code does. Bind it, or drop the hint?
- [New chat screen] mounts its own Trust Folder dialog host while `App` mounts one too, so both draw the same prompt at once. Which one stays?
- A long title leaves 34 px for "Publish 0.5.0?" at the default width. Should pending questions take priority over the title?
- Folder headers only respond to right click. Should the header itself toggle the folder and expose a keyboard action?
- Side Chat has no visible button: only ⌘J and /sidechat open it. Is that intended?
- Forking from a message creates a chat without opening it; Fork Chat in the pane menu opens the copy. Which is right?
- On macOS with every window closed, New Chat, Search, About and Nyte Code in the menu bar do nothing. Should they open a window first, or be disabled?
- About opens the custom dialog from a Nyte window, but the system panel from Nyte Code and Settings. Should all three match?
- Both eye buttons change the same preference. Should one remain, with the attention count?
