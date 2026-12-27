# Desktop shell coverage (paths in table Source cells are relative to `apps/desktop/src/`, unless they start with `packages/`)

## Sidebar navigation

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#PrimaryActions`
Opens from: always at the top of the sidebar, inside `nav` "Sessions and workspaces"
States: new-chat-selected (a draft is focused and the list below does not show it), customize-selected (Customize fills the main area), default (neither)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| nav.new-chat | New Chat (hint ⌘N, or Ctrl N) | row | new-chat | click | Focused pane shows an empty [New chat screen]; an untouched one that is already open is focused instead. Composer takes focus | renderer/sidebar/sidebar.tsx:130 |
| nav.search | Search (hint ⌘K, or Ctrl K) | row | search | click | Opens [Search palette] | renderer/sidebar/sidebar.tsx:146 |
| nav.customize | Customize | row | customize | click | Main area is replaced by [Customize]; row shows selected | renderer/sidebar/sidebar.tsx:158 |
| nav.settings | Settings (hint ⌘, or Ctrl ,) | row | settings | click | Opens the separate [Settings window] | renderer/sidebar/sidebar.tsx:171 |

## Sidebar chat list

Source: `apps/desktop/src/renderer/sidebar/chats-section.tsx#ChatsSection`
Opens from: below the navigation rows; scrolls with the Pinned section
States: projects (default, header "Projects", chats inside folder rows), flat (grouping None, header "Chats"), by-status (header "Status", groups "Needs You", "Working", "Stopped" with counts), grouped-by-updated (labels "Today", "Yesterday", "Last 7 Days", "Last 30 Days", "Older" inside each folder), grouped-by-environment (label "Local" inside each folder), collapsed (section header closed), pinned-section (header "Pinned"; hidden when flat or by status, or when no chat is pinned), empty-filtered ("No chats match these filters" with Clear Filters), empty-folder ("No chats yet", when a folder has chats but none are left to list, such as all pinned), empty-status ("Nothing needs you"), needs-you-dot (on the status toggle when a chat needs you and by-status is off), folders-loading (folder rows absent until the workspace list arrives; the launch splash normally covers this), has-more (Show More row)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| list.section-toggle | {Projects \| Chats \| Status} | toggle | chevron | click | Folds or unfolds the whole section | renderer/sidebar/chats-section.tsx:46 |
| list.show-by-status | Show by status; with a dot: "Show by status, {n} chat needs you" or "Show by status, {n} chats need you". Tooltip "Show by Status" or "Show by Project" | toggle | eye | click | Swaps the list between projects and status groups; status mode also shows the [Settled section] and hides Pinned | renderer/sidebar/filter.tsx:125 |
| list.customize-sidebar | Customize sidebar | icon-button | filters | click | Opens [Sidebar view menu]; drawn pressed while any filter is on | renderer/sidebar/filter.tsx:148 |
| list.open-folder | Open folder. Tooltip "Open Folder" | icon-button | folder-add | click | Opens [Folder picker]; the picked folder joins the sidebar and becomes the new-chat folder | renderer/sidebar/filter.tsx:319 |
| list.clear-filters | Clear Filters | row | none | click | Clears the status, environment and archived filters; the full list returns | renderer/sidebar/lists.tsx:77 |
| list.show-more | Show {n} More, or Show More when only the server knows the count | row | none | click | Reveals up to 8 more rows, loads older chats when needed, and focuses the first new row | renderer/sidebar/lists.tsx:97 |

## Chat row

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#ChatRow`
Opens from: every sidebar list: Pinned, folder, Chats, Status, Settled
States: default (title, age when Updated is shown), selected (its pane is focused), working (spinner, "Working"), retrying (warning spinner, "Retrying"), waiting (bubble-question, "Waiting for you"), background (layers, "Running in background"), failed (warning, "Failed"), stopped (circle-ban, "Stopped"), unread (dot, "Unread"), settled (no mark), with-ask (second line with the question, or "Waiting for you in the background"), with-failure (second line with the failure text, such as "Rate limit reached. Try again shortly."), with-project (status mode: "{project} · {status}"), untitled ("New Chat"), renaming (inline field), archived (Restore replaces Archive), settleable (status mode: Settle replaces Pin in the hover actions; stopped or needs you, and the server supports it), dragging (see [Chat pane layout])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-row.open | {title} | row | state mark | click | Opens the chat in the focused pane, or focuses the pane that already shows it | renderer/sidebar/sidebar.tsx:409 |
| chat-row.open-beside | {title} | row | state mark | ⌘ click, Ctrl click, or middle click | Opens the chat in a new pane to the right of the focused one; moves its pane there when it is already open | renderer/sidebar/sidebar.tsx:104 |
| chat-row.warm | {title} | gesture | none | hover at rest, or pointer down | Loads the chat early; nothing visible | renderer/sidebar/sidebar.tsx:400 |
| chat-row.rename-start | {title} | gesture | none | double click | Row becomes the rename field with the title selected | renderer/sidebar/sidebar.tsx:412 |
| chat-row.rename-field | Rename {title} | field | state mark | type; Enter or blur saves, Escape cancels | Title changes, or the old title returns when empty, unchanged or cancelled | renderer/sidebar/sidebar.tsx:352 |
| chat-row.drag | {title} | drag | none | drag 4 px or more with the primary button (not touch) | [Chat drag ghost] follows the pointer; panes show a drop preview | renderer/sidebar/sidebar.tsx:407 |
| chat-row.pin | Pin {title} or Unpin {title}. Title "Pin" or "Unpin" | icon-button | pin or unpin | click (shown on hover or focus) | Chat moves into or out of Pinned | renderer/sidebar/sidebar.tsx:450 |
| chat-row.settle | Settle {title}. Title "Settle" | icon-button | checkmark | click (shown on hover or focus, in status mode) | Chat becomes settled; if it was open, the next chat that needs you opens | renderer/sidebar/sidebar.tsx:459 |
| chat-row.archive | Archive {title} or Restore {title}. Title "Archive" or "Restore" | icon-button | archive or unarchive | click (shown on hover or focus) | Row leaves the list. Archive shows the archived toast in [Toasts], and with one pane open on that chat the neighbouring chat opens | renderer/sidebar/sidebar.tsx:468 |
| chat-row.menu | Options for {title} | gesture | none | right click | Opens [Chat row menu] | renderer/sidebar/sidebar.tsx:486 |

## Chat row menu

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#ChatRow`
Opens from: right click on a [Chat row]
States: default (Pin Chat, Archive Chat), pinned (Unpin Chat), archived (Restore Chat), settleable (adds Settle Chat)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-menu.open-side | Open to the Side | context-item | split-right | click | Same as chat-row.open-beside | renderer/sidebar/sidebar.tsx:488 |
| chat-menu.pin | Pin Chat or Unpin Chat | context-item | pin or unpin | click | Chat moves into or out of Pinned | renderer/sidebar/sidebar.tsx:492 |
| chat-menu.rename | Rename Chat… | context-item | pencil | click | Row becomes the rename field | renderer/sidebar/sidebar.tsx:495 |
| chat-menu.settle | Settle Chat | context-item | checkmark | click | Same as chat-row.settle | renderer/sidebar/sidebar.tsx:499 |
| chat-menu.archive | Archive Chat or Restore Chat | context-item | archive or unarchive | click | Same as chat-row.archive | renderer/sidebar/sidebar.tsx:503 |
| chat-menu.delete | Delete Chat… | context-item | trash | click | Opens [Delete Chat dialog] | renderer/sidebar/sidebar.tsx:507 |

## Folder row

Source: `apps/desktop/src/renderer/sidebar/lists.tsx#WorkspaceRow`
Opens from: the "Projects" list, one per folder, plus "Home" for chats outside every folder
States: expanded (folder-open), collapsed (folder; the open chat's row stays visible), active (holds the focused chat or draft), pinned (pin glyph, "Pinned"), unavailable (dimmed, title "{path} (folder unavailable, saved chats are still available)", New Chat disabled), renaming (inline field), home (named "Home"; only shown while it lists a chat)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-row.toggle | {name} | row | folder or folder-open; chevron-down on hover | click | Folds or unfolds the folder's chats | renderer/sidebar/lists.tsx:566 |
| folder-row.new-chat | New Chat in {name} | icon-button | new-chat-folder | click (shown on hover or focus) | Unfolds the folder and opens [New chat screen] set to it | renderer/sidebar/lists.tsx:597 |
| folder-row.rename-field | Rename {name} | field | folder | type; Enter or blur saves, Escape cancels | Folder name changes; a refusal shows "Couldn't change the folder." in [Toasts] | renderer/sidebar/lists.tsx:544 |
| folder-row.menu | Options for {name} | gesture | none | right click | Opens [Folder row menu] | renderer/sidebar/lists.tsx:617 |

## Folder row menu

Source: `apps/desktop/src/renderer/sidebar/lists.tsx#WorkspaceRow`
Opens from: right click on a [Folder row]
States: folder (all items), home (no pin, rename or move items), unavailable (New Chat disabled), no-unread (Mark All as Read absent), no-chats (Archive All Chats… absent), at-edge (Move Up or Move Down disabled at the ends of the pinned or unpinned block)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-menu.new-chat | New Chat | context-item | new-chat-folder | click | Same as folder-row.new-chat | renderer/sidebar/lists.tsx:486 |
| folder-menu.pin | Pin Folder or Unpin Folder | context-item | pin or unpin | click | Folder moves into or out of the pinned block and gains or loses the pin glyph | renderer/sidebar/lists.tsx:495 |
| folder-menu.rename | Rename Folder… | context-item | pencil | click | Row becomes the rename field | renderer/sidebar/lists.tsx:501 |
| folder-menu.move-up | Move Up | context-item | arrow-up | click | Folder swaps with the one above | renderer/sidebar/lists.tsx:504 |
| folder-menu.move-down | Move Down | context-item | arrow-down | click | Folder swaps with the one below | renderer/sidebar/lists.tsx:511 |
| folder-menu.mark-read | Mark All as Read | context-item | eye | click | Unread dots clear on the folder's chats | renderer/sidebar/lists.tsx:521 |
| folder-menu.archive-all | Archive All Chats… | context-item | archive | click | Archives every chat in the folder at once, with no confirmation; one toast "{n} chats archived" with Undo | renderer/sidebar/lists.tsx:526 |
| folder-menu.remove | Remove | context-item | trash | click | Folder: opens [Remove folder dialog], or removes at once after "Don't ask again". Home: the Home row is hidden | renderer/sidebar/lists.tsx:531 |

## Draft row

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#DraftRow`
Opens from: top of the open folder's list, or of the Chats or Status list, for each unsent new chat
States: default (dot labelled "Draft", age), selected (its pane is focused), untitled ("New Chat"), hidden (Archived is on, or the status or environment filter excludes drafts)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| draft-row.open | {title}. Title "Draft: {title}" | row | draft dot | click | Shows the draft in [New chat screen] | renderer/sidebar/sidebar.tsx:226 |
| draft-row.delete | Delete Draft: {title} | icon-button | trash | click (shown on hover or focus) | Draft and its text go away with no confirmation; its pane closes, or becomes an empty new chat when it is the only pane | renderer/sidebar/sidebar.tsx:239 |
| draft-row.menu-delete | Delete Draft, in the menu "Options for draft: {title}" | context-item | trash | right click, then click | Same as draft-row.delete | renderer/sidebar/sidebar.tsx:254 |

## Sidebar view menu

Source: `apps/desktop/src/renderer/sidebar/filter.tsx#WorkspaceControls`
Opens from: Customize sidebar in the [Sidebar chat list] header
States: default (no Reset), filtered (Reset shown, trigger pressed), by-status (Grouping and Collapse All Projects absent)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| view-menu.grouping | Grouping | menu-item | folder | hover or click | Opens a submenu with the four grouping choices | renderer/sidebar/filter.tsx:162 |
| view-menu.grouping-none | None | select | list | click | Flat list headed "Chats"; menu stays open | renderer/sidebar/filter.tsx:170 |
| view-menu.grouping-project | Project | select | folder | click | Folder rows headed "Projects"; menu stays open | renderer/sidebar/filter.tsx:173 |
| view-menu.grouping-updated | Updated | select | clock | click | Folder rows with date labels; menu stays open | renderer/sidebar/filter.tsx:176 |
| view-menu.grouping-environment | Environment | select | globe | click | Folder rows with a "Local" label; menu stays open | renderer/sidebar/filter.tsx:179 |
| view-menu.sort | Sort | menu-item | chevron-up-down | hover or click | Opens a submenu with the three orders | renderer/sidebar/filter.tsx:187 |
| view-menu.sort-created | Created | select | new-chat | click | Newest created first; menu stays open | renderer/sidebar/filter.tsx:195 |
| view-menu.sort-updated | Updated | select | clock | click | Latest activity first; menu stays open | renderer/sidebar/filter.tsx:198 |
| view-menu.sort-status | Status | select | status | click | Waiting and failed first, then working; menu stays open | renderer/sidebar/filter.tsx:201 |
| view-menu.show | Show | menu-item | eye | hover or click | Opens a submenu with Home and Updated | renderer/sidebar/filter.tsx:208 |
| view-menu.show-home | Home | toggle | none | click | Shows or hides the Home folder row | renderer/sidebar/filter.tsx:210 |
| view-menu.show-updated | Updated | toggle | clock | click | Shows or hides the age on chat rows | renderer/sidebar/filter.tsx:215 |
| view-menu.reset | Reset, beside the "Filters" label | menu-item | none | click | Clears every filter; menu stays open | renderer/sidebar/filter.tsx:236 |
| view-menu.status | Status | menu-item | status | hover or click | Opens a submenu of statuses | renderer/sidebar/filter.tsx:246 |
| view-menu.status-needs-you | Needs You | toggle | bubble-question mark | click | Adds or removes this status filter | renderer/sidebar/filter.tsx:249 |
| view-menu.status-working | Working | toggle | spinner mark | click | Adds or removes this status filter | renderer/sidebar/filter.tsx:249 |
| view-menu.status-stopped | Stopped | toggle | circle-ban | click | Adds or removes this status filter | renderer/sidebar/filter.tsx:249 |
| view-menu.status-draft | Draft | toggle | draft | click | Adds or removes this status filter | renderer/sidebar/filter.tsx:249 |
| view-menu.status-settled | Settled | toggle | checkmark | click | Adds or removes this status filter | renderer/sidebar/filter.tsx:249 |
| view-menu.environment | Environment | menu-item | globe | hover or click | Opens a submenu of environments | renderer/sidebar/filter.tsx:273 |
| view-menu.environment-cloud | Cloud | toggle | cloud | click | Alone, it always empties the list: every chat counts as Local | renderer/sidebar/filter.tsx:276 |
| view-menu.environment-local | Local | toggle | computer | click | Filter turns on; no row changes, for the same reason | renderer/sidebar/filter.tsx:276 |
| view-menu.archived | Archived | toggle | archive | click | List shows only archived chats, or the live ones again | renderer/sidebar/filter.tsx:297 |
| view-menu.collapse-all | Collapse All Projects | menu-item | folder | click | Folds every folder row; with grouping None it folds the Chats section | renderer/sidebar/filter.tsx:308 |

## Settled section

Source: `apps/desktop/src/renderer/sidebar/lists.tsx#SettledSection`
Opens from: pinned under the list while Show by status is on
States: hidden (no settled chats, or by-status is off), collapsed (default), expanded (own scroll area, 10 rows first), count-partial (count ends in "+" when older chats are not loaded)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| settled.toggle | Settled {n} or Settled {n}+ | toggle | chevron | click | Shows or hides the settled [Chat row] list | renderer/sidebar/lists.tsx:272 |
| settled.show-more | Show {n} More | row | none | click | Reveals up to 8 more settled rows | renderer/sidebar/lists.tsx:291 |

## Account menu

Source: `apps/desktop/src/renderer/sidebar/profile-footer.tsx#ProfileFooter`
Opens from: the footer row at the bottom of the sidebar
States: signed-in (GitHub login and avatar), avatar-broken (user icon instead), signed-out (machine name, laptop icon), cli-missing (machine name, laptop icon), unknown-account (no GitHub group in the menu), no-machine-name ("This Mac" or "This Computer")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| account.open | {GitHub login \| machine name \| This Mac \| This Computer} | row | avatar, user or laptop | click | Opens this menu above the row | renderer/sidebar/profile-footer.tsx:78 |
| account.check-updates | Check for Updates… | menu-item | none | click | Opens one of the [Update dialogs] | renderer/sidebar/profile-footer.tsx:101 |
| account.github-profile | {GitHub login}, under "GitHub" | menu-item | github | click | Opens the profile in the default browser | renderer/sidebar/profile-footer.tsx:45 |
| account.github-sign-in | Sign In to GitHub…, under "GitHub" | menu-item | github | click | Opens the GitHub CLI login help page in the default browser | renderer/sidebar/profile-footer.tsx:47 |
| account.github-install | Install GitHub CLI, under "GitHub" | menu-item | github | click | Opens cli.github.com in the default browser | renderer/sidebar/profile-footer.tsx:48 |
| account.feedback | Give Feedback | menu-item | bubble-heart | click | Opens the GitHub new issue page in the default browser | renderer/sidebar/profile-footer.tsx:111 |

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
Opens from: the main area whenever [Customize] is not shown; panes stay as they were left per window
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
| search.input | Search (placeholder "Search chats and actions…", hint ⌘K) | field | search | type | Results filter by words in title, folder and keywords | renderer/sidebar/chat-search.tsx:346 |
| search.clear | None | shortcut | none | Enter with no results | Text clears | renderer/sidebar/chat-search.tsx:350 |
| search.navigate | None | shortcut | none | Up and Down, then Enter | Moves the highlight; Enter runs it | packages/ui/src/command.tsx:284 |
| search.close | None | shortcut | none | Escape, ⌘K again, or click outside | Palette closes | renderer/sidebar/chat-search.tsx:234 |
| search.tab-all | All | tab | none | click | Chats, actions and settings | renderer/sidebar/chat-search.tsx:367 |
| search.tab-chats | Chats | tab | none | click | Chats only | renderer/sidebar/chat-search.tsx:367 |
| search.tab-actions | Actions | tab | none | click | New Chat and Open Folder… only | renderer/sidebar/chat-search.tsx:367 |
| search.tab-settings | Settings | tab | none | click | Settings items only | renderer/sidebar/chat-search.tsx:367 |
| search.chat | {title}, with age | row | state mark | click or Enter | Palette closes; chat opens in the focused pane | renderer/sidebar/chat-search.tsx:296 |
| search.new-chat | New Chat (⌘N) | row | new-chat | click or Enter | Opens [New chat screen] | renderer/sidebar/chat-search.tsx:97 |
| search.open-folder | Open Folder… (⌘O) | row | folder-open | click or Enter | Opens [Folder picker] | renderer/sidebar/chat-search.tsx:106 |
| search.settings | Settings (⌘,) | row | settings | click or Enter | Opens [Settings window] | renderer/sidebar/chat-search.tsx:135 |
| search.appearance | Appearance | row | canvas-grid | click or Enter | Opens [Settings window] on Appearance | renderer/sidebar/chat-search.tsx:143 |
| search.providers | Providers | row | box-3d | click or Enter | Opens [Settings window] on the page titled Models | renderer/sidebar/chat-search.tsx:150 |
| search.server | Server | row | server | click or Enter | Opens [Settings window] on the page titled Nyte Server | renderer/sidebar/chat-search.tsx:157 |
| search.usage | Usage | row | trending | click or Enter | Opens [Settings window] on Usage | renderer/sidebar/chat-search.tsx:164 |

## Window frame

Source: `apps/desktop/src/renderer/shell/layout.tsx#ShellLayout`
Opens from: every Nyte window (at least 500 by 520 px). The OS window title is the focused chat's title, an em dash and "Nyte", or "Nyte"
States: sidebar-open (200 to 420 px wide, 250 by default), sidebar-hidden, sidebar-floating (hidden sidebar slides over the content near the left edge), attention (dot on the sidebar toggle while the sidebar is hidden and a chat is blocked), inactive (window not frontmost: muted head and lighter material), fullscreen (no traffic lights), no-window-switch (outside the desktop app)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| frame.toggle-sidebar | Hide sidebar or Show sidebar, with ", a chat needs you" added in attention. Tooltip "Hide Sidebar" or "Show Sidebar" with ⌘B, or Ctrl B | toggle | PanelToggleIcon left | click | Sidebar slides away or back | renderer/chrome/titlebar.tsx:31 |
| frame.switch-nyte | Nyte, in the group "Window" (tooltip ⌃⇧1) | toggle | moon | click | Already here; nothing happens | renderer/shell/window-switch.tsx:15 |
| frame.switch-code | Nyte Code, in the group "Window" (tooltip ⌃⇧2) | toggle | code-brackets | click | Opens or raises the [Nyte Code window] for the chat's folder; without a folder, [Folder picker] first | renderer/shell/window-switch.tsx:16 |
| frame.resize-sidebar | Resize sidebar | drag | none | drag | Sidebar width follows; Escape cancels | renderer/shell/layout.tsx:108 |
| frame.resize-sidebar-step | Resize sidebar | shortcut | none | Left and Right (16 px), Shift with them (64 px), Home (200 px), End (420 px) | Sidebar width changes | renderer/shell/layout.tsx:114 |
| frame.resize-sidebar-reset | Resize sidebar | gesture | none | double click | Width returns to 250 px | renderer/shell/layout.tsx:125 |
| frame.float-sidebar | None | gesture | none | hover within 8 px of the left edge while the sidebar is hidden | Sidebar floats in; leaves when the pointer goes 24 px past it or out of the window | renderer/sidebar/rail.tsx:66 |
| frame.move-window | None | drag | none | drag the top band or a header | Window moves | renderer/shell/layout.tsx:83 |

## Keyboard shortcuts in a Nyte window

Source: `apps/desktop/src/renderer/shell/use-window-commands.ts#useWindowCommands`
Opens from: any focus in a Nyte window. The [Nyte window menu bar] binds most of the same keys; this handler also accepts Ctrl on macOS, except for the split keys
States: panes-shown (all apply), customize-shown (split and close do nothing)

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
| menubar.view.next-needing-you | View > Next Chat That Needs You | menu-item | none | click or Shift+CommandOrControl+J | Opens the next blocked chat, then the next unread one | main/app-menu-template.ts:160 |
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

## Delete Chat dialog

Source: `apps/desktop/src/renderer/sidebar/sidebar.tsx#ChatRow`
Opens from: Delete Chat… in the [Chat row menu]
States: confirming ("The chat and its history are deleted. This can't be undone."), failed (dialog already closed; "Couldn't delete the chat." in [Toasts])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| delete-chat.cancel | Cancel (focused first) | button | none | click or Escape | Dialog closes; focus returns to the row | packages/ui/src/alert-dialog.tsx:59 |
| delete-chat.confirm | Delete Chat | button | none | click | Row goes away | renderer/sidebar/sidebar.tsx:521 |

## Remove folder dialog

Source: `apps/desktop/src/renderer/sidebar/chats-section.tsx#WorkspaceFolders`
Opens from: Remove in the [Folder row menu] of a folder, unless "Don't ask again" was chosen
States: confirming (title "Remove {name}", "The folder leaves the sidebar. Its chats stay and move to Home, and the files on disk stay."), pending (buttons busy, cannot close), busy ("A chat in this folder is still working. Stop it, then try again."), error ("Couldn't remove this folder. Try again."). With confirmation off, the last two show as "Couldn't remove {name}" in [Toasts]

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| remove-folder.dont-ask | Don't ask again | toggle | checkbox | click | Kept once Remove Folder is pressed; later removals skip this dialog | packages/ui/src/alert-dialog.tsx:48 |
| remove-folder.cancel | Cancel (focused first) | button | none | click or Escape | Dialog closes | packages/ui/src/alert-dialog.tsx:59 |
| remove-folder.confirm | Remove Folder | button | none | click | Folder row goes away; its chats list under Home | renderer/sidebar/chats-section.tsx:224 |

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
Opens from: the update item in a menu bar, the [Menu bar extra] or the [Account menu]; native message boxes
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
Opens from: a running sign-in in [Settings window] (Models) or [Customize] (MCP servers); the page also opens in the default browser by itself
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

- Search palette "Customize" action (`renderer/sidebar/chat-search.tsx:168`): `App` never passes `onOpenCustomize`, so the item is never built.
- Menu command `settings` (`renderer/app.tsx:384`) from the native menu: the menu opens Settings itself. Only the renderer's own ⌘, handler still sends it.
- `pane.collapse` for chat panes (`renderer/layout/pane-actions.ts:68`): no chat control or key sends it. The terminal uses it in the workbench.
- Menu bar extra, Dock badge and Dock bounce on Windows and Linux: macOS only (`main/index.ts:924`).
- Held-key repeat for menu zoom from a browser page (`main/browser/browser-keys.ts:82`): it looks for items with ID `zoom-in` and `zoom-out`, and the menu templates give those items no ID.
- `renderer/screens/chat-screen-kit.tsx`: test fixtures only.

## Open questions

- Archive All Chats… ends in an ellipsis but asks nothing. Should it confirm, or lose the ellipsis?
- Search shows ⌘O beside Open Folder…, but nothing in a Nyte window binds it; only Nyte Code does. Bind it, or drop the hint?
- [New chat screen] mounts its own Trust Folder dialog host while `App` mounts one too, so both draw the same prompt at once. Which one stays?
- "No chats yet" shows in a folder whose chats are all pinned. Should it say something else, or nothing?
- Every chat counts as Local, so the Cloud filter always empties the list and Environment grouping has one group. Ship them, or leave them out of the design?
- Side Chat has no visible button: only ⌘J and /sidechat open it. Is that intended?
- Forking from a message creates a chat without opening it; Fork Chat in the pane menu opens the copy. Which is right?
- On macOS with every window closed, New Chat, Search, About and Nyte Code in the menu bar do nothing. Should they open a window first, or be disabled?
- About opens the custom dialog from a Nyte window, but the system panel from Nyte Code and Settings. Should all three match?
- A failed rename, pin, fork, settle or archive shows nothing. Should these use an error toast like delete does?
