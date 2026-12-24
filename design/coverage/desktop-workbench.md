# Desktop workbench, editor, browser, terminal, and Nyte Code coverage

Dynamic labels use `{name}` patterns. An Icon of `none` means the control draws text only. Icons named after a component (`PanelToggleIcon`, `SplitPreviewIcon`, `FileTypeIcon`, `SymbolKindGlyph`, `DiagnosticIcon`) are drawn by that component rather than by an icon name. Shortcuts list macOS first, then other platforms.

## Workbench rail
Source: `apps/desktop/src/renderer/workbench/workbench-rail.tsx#WorkbenchRail`
Opens from: shown beside the focused chat whenever the workbench panel is closed and the chat has a folder.
States: no-usage (label "No usage yet" when the chat has no tokens), usage (label is the cost or "{tokens} tokens"), context (row "{percent}% used" with "{tokens} / {window}"), context-warning (warning tint once the context passes the warning percent), branch-attached (branch name with ↑ahead ↓behind), branch-detached (label "Detached" with the short commit), branch-unborn (detail "No commits"), no-repository (branch and changes rows absent and Changes moves to the launch list), no-changes (label "No changes"), changes-counted (label "Changes" with + and - counts), changes-uncounted (label "{n} changed files" while line counts are missing), no-chat (usage rows absent), compact (see [Compact workbench rail])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rail.collapse | "Collapse workbench" | icon-button | chevron-right twice | click | Rail becomes the [Compact workbench rail] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:285 |
| rail.usage | "{cost}" or "{tokens} tokens" | row | speed-low | hover or focus | Tooltip with "Estimated at API prices", Input and Output, and Cache read and Write counts; click does nothing | apps/desktop/src/renderer/workbench/workbench-rail.tsx:87 |
| rail.changes | "No changes", "Changes" or "{n} changed files" | row | diff | click | Opens the [Changes panel] on Uncommitted in the [Workbench panel] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:214 |
| rail.launch-editor | "Editor" under heading "On {folder}" | row | file-text | click | Opens or focuses the [Editor tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:324 |
| rail.launch-changes | "Changes" (only without a repository) | row | git-branch | click | Opens the [Changes panel] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:324 |
| rail.launch-browser | "Browser" (only when the browser bridge exists) | row | globe | click | Opens a new blank [Browser tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:324 |
| rail.launch-terminal | "Terminal" | row | console | click | Starts a shell and opens a new [Terminal tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:324 |

## Compact workbench rail
Source: `apps/desktop/src/renderer/workbench/workbench-rail.tsx#CompactRail`
Opens from: "Collapse workbench" on the [Workbench rail], or automatically when the window or the chat pane is too narrow.
States: collapsed-by-user (toggled per folder and forgotten on reload), narrow (forced by width so Expand has no visible effect)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rail-compact.expand | "Expand workbench" | icon-button | chevron-right twice mirrored | click | Returns to the [Workbench rail]; no visible change in the narrow state | apps/desktop/src/renderer/workbench/workbench-rail.tsx:335 |
| rail-compact.editor | "Open Editor" | icon-button | file-text | click | Opens or focuses the [Editor tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:345 |
| rail-compact.changes | "Open Changes" | icon-button | git-branch | click | Opens the [Changes panel] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:345 |
| rail-compact.browser | "Open Browser" (only when the browser bridge exists) | icon-button | globe | click | Opens a new blank [Browser tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:345 |
| rail-compact.terminal | "Open Terminal" | icon-button | console | click | Opens a new [Terminal tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:345 |

## Workbench panel
Source: `apps/desktop/src/renderer/workbench/workbench-panel.tsx#WorkbenchPanel`
Opens from: the chat pane header toggle, Cmd+Alt+B, any rail row, or a file, link, change, or job opened from a chat.
States: closed (the rail shows instead), empty (no tabs so the launcher shows), beside-chat (default split), maximized (covers the chat), narrow (covers the chat because both do not fit), card (rounded card look beside split chats), unsupported-tab (text "Nyte can’t show this tab" and "Update Nyte to open it. The tab is kept.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| workbench.toggle | "Open workbench panel" / "Close workbench panel" (tooltip "Open Workbench Panel" / "Close Workbench Panel") | toggle | PanelToggleIcon right | click | Opens or closes the panel; drawn in the chat pane header | apps/desktop/src/renderer/workbench/workbench-toggle.tsx:32 |
| workbench.toggle-key | Toggle workbench | shortcut | none | Cmd+Alt+B, Ctrl+Alt+B | Same as the toggle | apps/desktop/src/renderer/workbench/workbench-stage.tsx:169 |
| workbench.maximize | "Maximize workbench" / "Restore workbench" (absent with no tabs) | icon-button | expand / minimize | click | Panel covers the chat, or returns beside it | apps/desktop/src/renderer/workbench/workbench-toggle.tsx:61 |
| workbench.close | "Close workbench" | icon-button | x | click | Panel closes and keeps its tabs; the [Workbench rail] returns | apps/desktop/src/renderer/workbench/workbench-toggle.tsx:79 |
| workbench.resize | "Resize workbench" (title "Drag to resize. Double-click to reset.") | drag | none | drag | Panel width follows the pointer; Escape cancels | apps/desktop/src/renderer/workbench/workbench-panel.tsx:288 |
| workbench.resize-keys | "Resize workbench" | shortcut | none | ArrowLeft, ArrowRight, Shift+Arrow, Home, End on the handle | Panel width steps by 2% or 10%, or goes to the minimum or maximum | apps/desktop/src/renderer/workbench/workbench-panel.tsx:305 |
| workbench.resize-reset | "Resize workbench" | gesture | none | double-click | Panel returns to its default width | apps/desktop/src/renderer/workbench/workbench-panel.tsx:306 |
| workbench.launch-editor | "Editor" (empty state) | button | file-text | click | Opens the [Editor tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:361 |
| workbench.launch-changes | "Changes" (empty state) | button | git-branch | click | Opens the [Changes panel] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:361 |
| workbench.launch-browser | "Browser" (empty state) | button | globe | click | Opens a blank [Browser tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:361 |
| workbench.launch-terminal | "Terminal" (empty state) | button | console | click | Opens a [Terminal tab] | apps/desktop/src/renderer/workbench/workbench-rail.tsx:361 |
| workbench.toggle-terminal-key | Toggle terminal | shortcut | none | Ctrl+\` | Focuses the user terminal, opens one if none, or hides the panel or its group when the terminal is already in front | apps/desktop/src/renderer/terminal/toggle-terminal.ts:12 |
| workbench.new-terminal-key | New terminal | shortcut | none | Ctrl+Shift+\` | Opens a new [Terminal tab] | apps/desktop/src/renderer/terminal/terminal-tab.tsx:117 |

## Workbench tab strip
Source: `apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx#WorkbenchTabStrip`
Opens from: top of the open [Workbench panel].
States: active-tab (filled with a ring), overflow (strip scrolls sideways), hover (close button fades in over the label), covering-chat (a leading "Chat" tab shows), renaming (tab becomes a text field), dragging (tabs slide to make room), drop-preview (an edge or center of the target group is tinted), agent-tab (purple tint for an agent command terminal), marked (terminal status glyph after the label), folded-groups (the More tabs button shows)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tab-strip.chat | "Chat" (tooltip "Show Chat") | button | bubble | click | Restores the split, or closes the panel when the window is narrow | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:426 |
| tab-strip.select | "{tab}": "Editor", "Changes", the page title or host, or the terminal name | tab | file-text, git-branch, globe, console | click | Shows that tab | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:444 |
| tab-strip.select-other | "Side Chat" / "Canvas" tab | tab | bubble-question / canvas-grid | click | Shows that tab; its panel is outside this file | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:444 |
| tab-strip.close | "Close {tab} tab" | icon-button | x | click | Closes the tab; may ask in the [Close terminal dialog] or [Discard changes dialog] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:543 |
| tab-strip.close-middle | "{tab}" | gesture | none | middle click | Same as Close | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:494 |
| tab-strip.close-key | "{tab}" | shortcut | none | Delete on the focused tab | Same as Close | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:521 |
| tab-strip.move-key | "{tab}" | shortcut | none | Alt+Shift+ArrowLeft, Alt+Shift+ArrowRight | Tab moves one place in the strip | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:511 |
| tab-strip.reorder | "{tab}" | drag | none | drag along the strip | Tab takes the new place | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:319 |
| tab-strip.drag-out | "{tab}" | drag | none | drag out of the strip onto the body | Splits the body at an edge, or joins the group at its center as a [Workbench group] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:391 |
| tab-strip.menu | "{tab} actions" | gesture | none | right click | Opens the [Workbench tab menu] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:568 |
| tab-strip.rename-field | "Rename {tab}" (terminals only) | field | none | Enter or blur | Tab takes the new name; Escape cancels | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:475 |
| tab-strip.more | "More tabs" (tooltip "More Tabs"; only with collapsed groups) | icon-button | chevron-down | click | Opens the [More tabs menu] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:602 |
| tab-strip.new | "New workbench tab" (tooltip "New Workbench Tab") | icon-button | plus | click | Opens the [New workbench tab menu] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:643 |

## New workbench tab menu
Source: `apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx#WorkbenchTabStrip`
Opens from: "New workbench tab" on the [Workbench tab strip].
States: open (always offers Editor and Changes and Terminal), no-browser (Browser is absent without the browser bridge)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| new-tab-menu.editor | "Editor" | menu-item | file-text | click | Opens or focuses the [Editor tab] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:667 |
| new-tab-menu.changes | "Changes" | menu-item | git-branch | click | Opens or focuses the [Changes panel] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:667 |
| new-tab-menu.browser | "Browser" | menu-item | globe | click | Opens another blank [Browser tab] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:667 |
| new-tab-menu.terminal | "Terminal" | menu-item | console | click | Opens another [Terminal tab] | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:667 |

## Workbench tab menu
Source: `apps/desktop/src/renderer/workbench/slot-menu.tsx#SlotMenuItems`
Opens from: right click on a tab in the [Workbench tab strip] or in a [Workbench group] header. The group header version has only the rows from Split Right down.
States: split-disabled (no room or too many groups), outside-main (Move to Main Group shows for a tab in another group), only-tab (Close Others is disabled), last-tab (Close to the Right is disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tab-menu.new-kind | "New Browser" / "New Terminal" (those kinds only) | context-item | globe / console | click | Opens another tab of that kind | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:573 |
| tab-menu.rename | "Rename Tab…" (terminals only) | context-item | pencil | click | Tab label becomes the rename field | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:581 |
| tab-menu.split-right | "Split Right" | context-item | split-right | click | Tab moves to a new [Workbench group] on the right | apps/desktop/src/renderer/workbench/slot-menu.tsx:38 |
| tab-menu.split-down | "Split Down" | context-item | split-down | click | Tab moves to a new [Workbench group] below | apps/desktop/src/renderer/workbench/slot-menu.tsx:47 |
| tab-menu.move-main | "Move to Main Group" | context-item | arrow-up | click | Tab joins the first group and returns to the strip | apps/desktop/src/renderer/workbench/slot-menu.tsx:54 |
| tab-menu.close | "Close Tab" | context-item | x | click | Closes the tab, asking first when it holds work | apps/desktop/src/renderer/workbench/slot-menu.tsx:61 |
| tab-menu.close-others | "Close Others" | context-item | none | click | Closes the other tabs in the group one by one and stops at the first that asks | apps/desktop/src/renderer/workbench/slot-menu.tsx:68 |
| tab-menu.close-right | "Close to the Right" | context-item | none | click | Closes the tabs after this one and stops at the first that asks | apps/desktop/src/renderer/workbench/slot-menu.tsx:71 |

## Workbench group
Source: `apps/desktop/src/renderer/workbench/workbench-panel.tsx#GroupHeader`
Opens from: Split Right, Split Down, or dragging a tab onto an edge of the body.
States: split (two or more groups; every group but the first has this header), maximized (group fills the body and Restore Group shows), collapsed (group is hidden and listed in the [More tabs menu]), focused (keyboard focus rests in the group)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| group.select | "{tab}" | tab | kind icon | click | Shows that tab in the group | apps/desktop/src/renderer/workbench/workbench-panel.tsx:70 |
| group.tab-menu | "{tab} actions" | gesture | none | right click | Opens the [Workbench tab menu] | apps/desktop/src/renderer/workbench/workbench-panel.tsx:78 |
| group.maximize | "Maximize Group" / "Restore Group" | icon-button | expand / minimize | click | Group fills the panel body, or returns | apps/desktop/src/renderer/workbench/workbench-panel.tsx:108 |
| group.collapse | "Collapse Group" | icon-button | collapse | click | Group folds away; "More tabs" appears in the strip | apps/desktop/src/renderer/workbench/workbench-panel.tsx:113 |
| group.close | "Close Group" | icon-button | x | click | Group disappears and its tabs move into another group; no tab closes | apps/desktop/src/renderer/workbench/workbench-panel.tsx:115 |
| group.resize | "Resize workbench groups" | drag | none | drag | Neighboring groups resize | apps/desktop/src/renderer/layout/pane-layout.tsx:538 |
| group.resize-keys | "Resize workbench groups" | shortcut | none | Arrow keys, Shift+Arrow, Home, End on the handle | Neighboring groups resize in steps | apps/desktop/src/renderer/layout/pane-layout.tsx:553 |
| group.resize-reset | "Resize workbench groups" | gesture | none | double-click | Groups share the space equally | apps/desktop/src/renderer/layout/pane-layout.tsx:554 |
| group.focus-next | Next or previous group | shortcut | none | F6, Shift+F6 | Focus moves to the next or previous group | apps/desktop/src/renderer/layout/pane-layout.tsx:233 |
| group.restore-key | Restore group | shortcut | none | Escape while maximized | Group returns to its place | apps/desktop/src/renderer/layout/pane-layout.tsx:243 |

## More tabs menu
Source: `apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx#WorkbenchTabStrip`
Opens from: "More tabs" on the [Workbench tab strip] while at least one group is collapsed.
States: open (one row per collapsed group)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| more-tabs.show-group | "Show {tab}, {tab}" | menu-item | expand | click | The collapsed [Workbench group] returns | apps/desktop/src/renderer/workbench/workbench-tab-strip.tsx:626 |

## Changes panel
Source: `apps/desktop/src/renderer/workbench/changes-panel.tsx#ChangesPanel`
Opens from: the rail Changes row, the new tab menu, or a changed file or change summary in a chat.
States: loading (text "Loading changes…"), clean (text "Working tree is clean"), nothing-staged (text "Nothing is staged"), nothing-unstaged (text "No unstaged changes"), chat-empty (text "This chat made no file changes"), turn-empty (text "This turn made no file changes"), branch-empty (text "No changes since {base}"), commit-empty (text "This commit changed no files"), not-a-repository (git-branch icon with "Not a Git repository"), error (text "Couldn't read changes." with the reason as its title), ready (diff stack), sidebar-open (file list on the right), refreshing (refresh button spins), branch-chip (branch name with "detached" or "no commits" tag or ↑ and ↓ counts), mark-notice (footer text when a diff could not be read so a file was not marked viewed)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| changes.scope | "{scope}" with + and - counts or "{n} files" | button | file, git-branch or git; trailing chevron-down | click | Opens the [Change scope menu] | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:472 |
| changes.refresh | "Refresh changes" | icon-button | refresh | click | Re-reads the repository; button shows loading | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:553 |
| changes.options | "More changes options" | icon-button | more-horizontal | click | Opens the [Changes options menu] | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:555 |
| changes.toggle-sidebar | "Show file tree" / "Hide file tree" | toggle | PanelToggleIcon right | click | Shows or hides the [Changed files sidebar] | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:624 |
| changes.filter-key | Filter files | shortcut | none | Cmd+F, Ctrl+F outside the diff | Opens the [Changed files sidebar] and focuses its filter | apps/desktop/src/renderer/workbench/changes-panel.tsx:458 |
| changes.refresh-key | Refresh changes | shortcut | none | Cmd+R, Ctrl+R | Same as Refresh | apps/desktop/src/renderer/workbench/changes-panel.tsx:459 |
| changes.whitespace-key | Ignore whitespace | shortcut | none | Ctrl+Shift+; | Toggles Ignore Whitespace and the diffs reload | apps/desktop/src/renderer/workbench/changes-panel.tsx:460 |

## Diff stack
Source: `apps/desktop/src/renderer/workbench/changes-stack.tsx#ChangesStack`
Opens from: the [Changes panel] when the scope has files.
States: loading-patch (header only until the file nears the viewport), unified (one column), split (two columns), collapsed (header only), binary (notice "Binary file"), no-text-diff (notice "No text diff is available for this file."), too-large (notice "This diff is larger than {n} MB, so it isn’t shown."), conflicted (notice "This file has unresolved conflicts."), failed (notice "The patch could not be read."), viewed (checkbox checked), changed-since-viewed (checkbox marked for attention), viewed-unknown (earlier mark not checked yet), read-only-scope (no Revert outside Uncommitted and Staged and Unstaged)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| diff.toggle-file | "Collapse {path}" / "Expand {path}" | toggle | FileTypeIcon, chevron on hover | click | File body folds or unfolds; header sticks while scrolling | apps/desktop/src/renderer/workbench/changes-stack.tsx:564 |
| diff.comment-file | "Comment on {path}" (expanded text diffs) | icon-button | bubble | click | Opens the [Diff comment box] on the first change | apps/desktop/src/renderer/workbench/changes-stack.tsx:591 |
| diff.revert | "Revert {path}" (working tree scopes) | icon-button | refresh | click | Opens the [Revert changes dialog] | apps/desktop/src/renderer/workbench/changes-stack.tsx:599 |
| diff.viewed | "Mark {path} viewed" / "Mark {path} not viewed" / "Mark {path} viewed; changed since last view" | toggle | checkbox | click | Marks the file viewed or not; the sidebar follows | apps/desktop/src/renderer/workbench/changes-stack.tsx:613 |
| diff.comment-line | Add comment in the line gutter | button | drawn by the diff viewer | click or drag over line numbers | Opens the [Diff comment box] under the chosen lines | apps/desktop/src/renderer/workbench/changes-stack.tsx:324 |
| diff.expand-up | "Show 20 more lines above" (working tree scopes) | button | drawn by the diff viewer | click | Twenty more unchanged lines show | apps/desktop/src/renderer/shared/diff-view.tsx:225 |
| diff.expand-down | "Show 20 more lines below" (working tree scopes) | button | drawn by the diff viewer | click | Twenty more unchanged lines show | apps/desktop/src/renderer/shared/diff-view.tsx:225 |
| diff.expand-all | "Expand the entire hidden region" (working tree scopes) | button | drawn by the diff viewer | click | The whole unchanged region shows | apps/desktop/src/renderer/shared/diff-view.tsx:225 |
| diff.find-key | Find in changes | shortcut | none | Cmd+F, Ctrl+F inside the diff | Opens [Find in changes] | apps/desktop/src/renderer/workbench/changes-stack.tsx:460 |

## Commit bar
Source: `apps/desktop/src/renderer/workbench/changes-commit-bar.tsx#ChangesCommitBar`
Opens from: under the [Changes panel] toolbar in the Uncommitted, Staged, and Unstaged scopes of a repository.
States: message-empty (commit actions disabled), nothing-to-commit (commit actions disabled at zero files), branch-prompt (second field and Cancel show), running (fields read-only and buttons loading), success (status text such as "Committed." followed by the push result), error (alert text with detail), blocked (text under the button such as "Install the GitHub CLI (gh) to open pull requests" or "Sign in to the GitHub CLI to open pull requests" or "This repository has no GitHub remote"), detached (push disabled with "HEAD is detached, so there is no branch"), unborn (push disabled with "This branch has no commits yet"), pull-request (see [Pull request status])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| commit.message | "Commit message" | field | none | type; Enter | Enter runs the primary action | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:388 |
| commit.branch-name | "New branch name" (placeholder "fix/tab-close") | field | none | type; Enter; Escape | Enter creates the branch and continues; Escape hides the field | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:400 |
| commit.branch-cancel | "Cancel" | button | none | click | Hides the branch name field | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:416 |
| commit.primary | The last chosen action from the [Commit actions menu]; default "Commit and Push Changes" | button | none | click | Runs the action, or asks for a branch name first | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:422 |
| commit.more | "More commit actions" | icon-button | split button chevron | click | Opens the [Commit actions menu] | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:437 |
| commit.result-link | "{url}" | link | none | click | Opens the created pull request in the system browser | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:494 |

## Commit actions menu
Source: `apps/desktop/src/renderer/workbench/changes-commit-bar.tsx#ChangesCommitBar`
Opens from: "More commit actions" on the [Commit bar].
States: github-unread (pull request rows absent until GitHub status is read), disabled (a row that needs a message or files or a branch), selected (the remembered action is checked)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| commit-menu.branch-commit | "Create Branch and Commit Changes…" | menu-item | none | click | Branch name field shows, then branches and commits | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.branch-commit-push | "Create Branch, Commit and Push…" | menu-item | none | click | Branch name field shows, then branches, commits, and pushes | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.branch | "Create Branch…" | menu-item | none | click | Branch name field shows, then creates and switches branch | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.commit | "Commit Changes" | menu-item | none | click | Commits at once | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.commit-push | "Commit and Push Changes" | menu-item | none | click | Commits and pushes at once | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.commit-pull-request | "Commit and Create Pull Request" | menu-item | none | click | Commits, pushes, and opens a pull request; its URL shows | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.push | "Push Branch" | menu-item | none | click | Pushes at once | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |
| commit-menu.pull-request | "Create Pull Request" | menu-item | none | click | Pushes and opens a pull request; its URL shows | apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:461 |

## Pull request status
Source: `apps/desktop/src/renderer/workbench/changes-pull-request.tsx#ChangesPullRequest`
Opens from: inside the [Commit bar] when the branch has a pull request.
States: open (pull-request icon and "Open"), draft (draft icon and "Draft"), merged (merged icon and "Merged"), closed (pull-request-closed icon and "Closed"), no-checks (text "No checks"), checks-passed (text "1 check passed" or "All {n} checks passed"), checks-mixed (counts of failing and pending and passed and skipped), checks-expanded (list of checks)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pull-request.open | "#{number} {title}" | link | none | click | Opens the pull request in the system browser | apps/desktop/src/renderer/workbench/changes-pull-request.tsx:196 |
| pull-request.checks | "{checks summary}" | toggle | circle-x, clock, checkmark or arrow-right | click | Expands or folds the list of checks | apps/desktop/src/renderer/workbench/changes-pull-request.tsx:211 |
| pull-request.check | "{check name}" (a link only when the check has a URL) | link | circle-x "Failed", clock "Pending", checkmark "Passed", arrow-right "Skipped" | click | Opens the check in the system browser | apps/desktop/src/renderer/workbench/changes-pull-request.tsx:160 |

## Change scope menu
Source: `apps/desktop/src/renderer/workbench/changes-toolbar.tsx#ChangesToolbar`
Opens from: the scope button in the [Changes panel].
States: repository (Commits submenu shows), no-default-branch (the Since row is absent), with-chat (This Chat and turn rows show), empty-turns-hidden (footer checkbox shows), counts-pending (row has no count yet)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| scope-menu.uncommitted | "Uncommitted" | menu-item | file | click | Panel shows all uncommitted files | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:503 |
| scope-menu.staged | "Staged" | menu-item | file | click | Panel shows staged files | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:503 |
| scope-menu.unstaged | "Unstaged" | menu-item | file | click | Panel shows unstaged files | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:503 |
| scope-menu.branch | "Since {base}" | menu-item | git-branch | click | Panel shows changes since the default branch; no [Commit bar] | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:507 |
| scope-menu.commits | "Commits" | menu-item | git | hover or click | Opens the [Commits submenu] | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:510 |
| scope-menu.chat | "This Chat" | menu-item | git-branch | click | Panel shows every change this chat made | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:530 |
| scope-menu.turn | "Latest" / "Turn {n}" | menu-item | git-branch, none when the turn changed nothing | click | Panel shows that turn's changes | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:533 |
| scope-menu.all-turns | "Show All Turns" | toggle | checkbox | click | Turns without file changes join the list; menu stays open | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:493 |

## Commits submenu
Source: `apps/desktop/src/renderer/workbench/changes-toolbar.tsx#CommitScopeItems`
Opens from: "Commits" in the [Change scope menu].
States: loading (disabled row "Reading history…"), empty (disabled row "No commits yet"), more (Load Older Commits shows up to ten pages of twenty)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| commits-menu.commit | "{subject}" with "{short id} · {author}" | menu-item | git | click | Panel shows that commit; the scope button reads the short id | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:517 |
| commits-menu.older | "Load Older Commits" | menu-item | clock | click | Adds the next twenty commits; menu stays open | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:301 |

## Changes options menu
Source: `apps/desktop/src/renderer/workbench/changes-toolbar.tsx#ChangesToolbar`
Opens from: "More changes options" in the [Changes panel].
States: all-collapsed (the collapse row reads "Expand All Files"), options-per-repository (layout and wrapping are kept for each repository)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| changes-options.layout | "Layout" with value "Split" or "Unified" | menu-item | split-right | hover or click | Opens the layout submenu | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:561 |
| changes-options.layout-unified | "Unified" | menu-item | list | click | Diffs draw in one column | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:570 |
| changes-options.layout-split | "Split" | menu-item | split-right | click | Diffs draw in two columns | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:570 |
| changes-options.whitespace | "Ignore Whitespace" (⌃⇧; / Ctrl+Shift+;) | toggle | checkbox | click | Diffs reload without whitespace-only changes | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:586 |
| changes-options.word-wrap | "Word Wrap" | toggle | checkbox | click | Long lines wrap or scroll | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:592 |
| changes-options.filter | "Filter Files" (⌘F / Ctrl+F) | menu-item | search | click | Opens the [Changed files sidebar] and focuses its filter | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:600 |
| changes-options.collapse-all | "Collapse All Files" / "Expand All Files" | menu-item | chevron-right / chevron-down | click | Every file folds or unfolds | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:606 |
| changes-options.refresh | "Refresh Changes" (⌘R / Ctrl+R) | menu-item | refresh | click | Re-reads the repository | apps/desktop/src/renderer/workbench/changes-toolbar.tsx:613 |

## Changed files sidebar
Source: `apps/desktop/src/renderer/workbench/changes-sidebar.tsx#ChangesSidebar`
Opens from: "Show file tree", Filter Files, or Cmd+F in the [Changes panel].
States: all-files (heading "{n} Files Changed" or "1 File Changed"), filtered (heading "{shown} of {n} Files Changed"), no-match (text "No files match this filter"), all-viewed (heading checkbox checked), some-viewed (heading checkbox mixed), active-file (row follows the diff scroll)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| changes-files.filter | "Filter changed files" (placeholder "Filter files") | field | none | type | Tree keeps matching paths | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:253 |
| changes-files.filters | "Change file filters" | icon-button | filters | click | Opens the [Change file filters menu]; stays pressed while any filter is on | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:255 |
| changes-files.view-all | "Mark all files viewed" / "Mark all files not viewed" | toggle | checkbox | click | Marks every listed file | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:311 |
| changes-files.file | "{file}" with "+{n} -{n}" | row | file icon from the tree | click or keyboard selection | Diff scrolls to that file | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:167 |
| changes-files.folder | "{folder}" | row | chevron from the tree | click | Folder folds or unfolds | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:319 |
| changes-files.resize | "Resize side panel" | drag | none | drag | Sidebar width follows the pointer; shared by every workbench side panel | apps/desktop/src/renderer/workbench/side-panel.tsx:130 |
| changes-files.resize-keys | "Resize side panel" | shortcut | none | ArrowLeft, ArrowRight, Shift+Arrow, Home, End on the handle | Sidebar width steps; double-click does nothing here | apps/desktop/src/renderer/workbench/side-panel.tsx:145 |

## Change file filters menu
Source: `apps/desktop/src/renderer/workbench/changes-sidebar.tsx#ChangesSidebar`
Opens from: "Change file filters" in the [Changed files sidebar].
States: open (status checkboxes keep the menu open)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| change-filters.added | "Added" | toggle | checkbox | click | Tree limits to the checked statuses | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:273 |
| change-filters.modified | "Modified" | toggle | checkbox | click | Tree limits to the checked statuses | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:273 |
| change-filters.deleted | "Deleted" | toggle | checkbox | click | Tree limits to the checked statuses | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:273 |
| change-filters.untracked | "Untracked" | toggle | checkbox | click | Tree limits to the checked statuses | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:273 |
| change-filters.conflicted | "Conflicted" | toggle | checkbox | click | Tree limits to the checked statuses | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:273 |
| change-filters.all | "All Files" | menu-item | radio | click | Shows viewed and not viewed files | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:287 |
| change-filters.viewed | "Viewed" | menu-item | radio | click | Shows viewed files only | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:287 |
| change-filters.not-viewed | "Not Viewed" | menu-item | radio | click | Shows files not viewed yet | apps/desktop/src/renderer/workbench/changes-sidebar.tsx:287 |

## Diff comment box
Source: `apps/desktop/src/renderer/shared/comment-box.tsx#CommentBox`
Opens from: a gutter press or "Comment on {path}" in the [Diff stack], or a comment action in [Review edits].
States: empty (Add to Chat disabled), one-line (heading "You on line {n}"), range (heading "You on lines {a}–{b}"), before-change (heading ends "before the change" for deleted lines), no-chat (toast "Couldn’t add the comment" with "Open a chat, then try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| diff-comment.text | "Comment" (placeholder "Comment for the agent") | field | none | type; Escape | Escape closes the box | apps/desktop/src/renderer/shared/comment-box.tsx:73 |
| diff-comment.send-key | Add to chat | shortcut | none | Cmd+Enter, Ctrl+Enter | Same as Add to Chat | apps/desktop/src/renderer/shared/comment-box.tsx:89 |
| diff-comment.cancel | "Cancel" | button | none | click | Closes the box and drops the text | apps/desktop/src/renderer/shared/comment-box.tsx:96 |
| diff-comment.send | "Add to Chat" | button | none | click | The excerpt and comment land in the chat composer and the box closes | apps/desktop/src/renderer/shared/comment-box.tsx:104 |

## Find in changes
Source: `apps/desktop/src/renderer/workbench/find-widget.tsx#FindWidget`
Opens from: Cmd+F inside the [Diff stack].
States: empty-query (no count), matches (text "{n} of {total}"), no-results (text "No results" with stepping disabled), invalid-pattern (text "Invalid pattern")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| find-changes.query | "Find in changes" (placeholder "Find") | field | none | type | Matches highlight across all files | apps/desktop/src/renderer/workbench/find-widget.tsx:211 |
| find-changes.case | "Match case" | toggle | text glyph Aa | click | Search becomes case-sensitive | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| find-changes.word | "Match whole word" | toggle | text glyph ab | click | Search matches whole words | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| find-changes.regex | "Use regular expression" | toggle | text glyph .* | click | Query is read as a pattern | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| find-changes.previous | "Previous match" | icon-button | arrow-up | click, Shift+Enter | Scrolls to the previous match | apps/desktop/src/renderer/workbench/find-widget.tsx:242 |
| find-changes.next | "Next match" | icon-button | arrow-down | click, Enter | Scrolls to the next match | apps/desktop/src/renderer/workbench/find-widget.tsx:251 |
| find-changes.close | "Close find" | icon-button | x | click, Escape | Widget closes and focus returns to the diff | apps/desktop/src/renderer/workbench/find-widget.tsx:259 |

## Revert changes dialog
Source: `apps/desktop/src/renderer/workbench/changes-panel.tsx#ChangesPanelView`
Opens from: "Revert {path}" in the [Diff stack].
States: revert (title "Revert Changes" with "{path} goes back to the last commit, and its changes are lost. This can’t be undone."), delete (title "Delete File" for an untracked or newly added file), pending (buttons disabled and the confirm button spins), error (reason above the buttons)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| revert-dialog.cancel | "Cancel" | button | none | click, Escape | Dialog closes and nothing changes | apps/desktop/src/renderer/workbench/changes-panel.tsx:561 |
| revert-dialog.confirm | "Revert Changes" / "Delete File" | button | none | click | File is restored or deleted, the dialog closes, and the list refreshes | apps/desktop/src/renderer/workbench/changes-panel.tsx:562 |

## Editor tab
Source: `apps/desktop/src/renderer/editor/editor-panel.tsx#EditorPanel`
Opens from: Editor in the rail or the new tab menu, or any file opened from a chat, search, or the explorer.
States: no-file (see [Editor empty state]), file-open (see [Code editor] and [File viewers] and [PDF viewer]), preview-tab (italic name that the next preview replaces), unsaved (yellow dot on the file tab and "●" labeled "Unsaved changes"), overflow (tabs that do not fit are only in the [Open files menu]), sidebar-open (see [Explorer sidebar]), cramped (sidebar hides itself below the width it needs), markdown (Document and Source toggle shows), external-file (path shown as plain text and Open in Nyte Code disabled), copy-error (alert "Could not copy path. {reason}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| editor.back | "Go back" | icon-button | arrow-left | click | Returns to the previous file and place | apps/desktop/src/renderer/editor/editor-panel.tsx:156 |
| editor.forward | "Go forward" | icon-button | arrow-right | click | Goes to the next file and place | apps/desktop/src/renderer/editor/editor-panel.tsx:164 |
| editor.back-keys | Go back or forward | shortcut | none | Cmd+[, Cmd+] (macOS only) | Same as Go back and Go forward | apps/desktop/src/renderer/editor/editor-panel.tsx:319 |
| editor.back-mouse | Go back or forward | gesture | none | mouse button 4 or 5 | Same as Go back and Go forward | apps/desktop/src/renderer/editor/editor-panel.tsx:257 |
| editor.select-file | "{file}" | tab | FileTypeIcon | click | Shows that file | apps/desktop/src/renderer/editor/editor-tabs.tsx:48 |
| editor.pin-file | "{file}" | gesture | none | double-click | Preview tab becomes permanent | apps/desktop/src/renderer/editor/editor-tabs.tsx:82 |
| editor.close-file | "Close {path}" | icon-button | x | click | Closes the file, or opens the [Discard changes dialog] when unsaved | apps/desktop/src/renderer/editor/editor-tabs.tsx:108 |
| editor.close-file-middle | "{file}" | gesture | none | middle click | Same as Close | apps/desktop/src/renderer/editor/editor-tabs.tsx:83 |
| editor.close-file-key | "{file}" | shortcut | none | Delete on the focused file tab | Same as Close | apps/desktop/src/renderer/editor/editor-tabs.tsx:88 |
| editor.drag-file | "{file}" | drag | none | drag onto the composer | File is mentioned in the message; dropping elsewhere inserts its path | apps/desktop/src/renderer/editor/editor-tabs.tsx:75 |
| editor.open-files | "Open files" (disabled with no files) | icon-button | chevron-down | click | Opens the [Open files menu] | apps/desktop/src/renderer/editor/editor-tabs.tsx:119 |
| editor.markdown-document | "Document" (group "Markdown View"; tooltip "View Document") | toggle | none | click | Rich document view replaces the source | apps/desktop/src/renderer/editor/editor-panel.tsx:193 |
| editor.markdown-source | "Source" (tooltip "View Source") | toggle | none | click | Source replaces the document view | apps/desktop/src/renderer/editor/editor-panel.tsx:193 |
| editor.markdown-key | Switch Markdown view | shortcut | none | Shift+Cmd+V, Ctrl+Shift+V | Swaps document and source | apps/desktop/src/renderer/editor/editor-panel.tsx:271 |
| editor.open-browser | "Open in Browser" (HTML files inside the folder) | icon-button | globe | click | Saves if needed and shows the file in a [Browser tab] | apps/desktop/src/renderer/editor/editor-panel.tsx:229 |
| editor.open-code | "Open in Nyte Code" | icon-button | code-brackets | click | Opens the [Nyte Code window] on the same file and line | apps/desktop/src/renderer/editor/editor-panel.tsx:237 |
| editor.options | "File options" | icon-button | more-horizontal | click | Opens the [File options menu] | apps/desktop/src/renderer/editor/file-options-menu.tsx:43 |
| editor.search | "Search Files" | toggle | search | click | Shows the [Workspace search]; pressing it again returns to the explorer | apps/desktop/src/renderer/editor/editor-sidebar.tsx:91 |
| editor.sidebar | "Editor Sidebar" | toggle | PanelToggleIcon right | click | Shows or hides the [Explorer sidebar] | apps/desktop/src/renderer/editor/editor-sidebar.tsx:101 |
| editor.save-key | Save | shortcut | none | Cmd+S, Ctrl+S | Saves; status line reads "Saving…" then "Saved" | apps/desktop/src/renderer/editor/editor-panel.tsx:313 |
| editor.search-key | Search files | shortcut | none | Shift+Cmd+F, Ctrl+Shift+F | Opens the [Workspace search] and focuses it | apps/desktop/src/renderer/editor/editor-panel.tsx:286 |
| editor.palette-key | Go to file | shortcut | none | Cmd+P, Ctrl+P | Opens the [Go to file palette] | apps/desktop/src/renderer/editor/editor-panel.tsx:294 |
| editor.symbol-key | Go to symbol | shortcut | none | Shift+Cmd+O, Ctrl+Shift+O | Opens the [Go to file palette] with "@" | apps/desktop/src/renderer/editor/editor-panel.tsx:296 |
| editor.line-key | Go to line | shortcut | none | Ctrl+G | Opens the [Go to file palette] with ":" | apps/desktop/src/renderer/editor/editor-panel.tsx:298 |

## Code editor
Source: `apps/desktop/src/renderer/editor/file-editor.tsx#WorkspaceFileEditor`
Opens from: a text file in the [Editor tab].
States: loading (text "Opening file…"), error (text "The file could not be opened." with the reason), missing (text "This file isn't on disk." with the path), saving (text "Saving…"), saved (text "Saved"), save-error (alert with Retry Save), conflict (alert "This file changed on disk. Your draft is preserved. Discard changes to reload the disk version."), selection (caret button reads "{n} lines selected"), blame (author and date and short commit for the caret line), blame-loading (text "Loading Git blame…"), blame-dirty (text "Save the file to see up-to-date Git blame."), blame-none (text "No Git blame for this line."), blame-error (the reason), markdown-document (rich text view and the status line shows only for save text)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-editor.edit | File text | field | none | type | Edits the file, marks it unsaved, and pins a preview tab | apps/desktop/src/renderer/editor/file-editor.tsx:439 |
| code-editor.retry | "Retry" (error state) | button | none | click | Opens the file again | apps/desktop/src/renderer/editor/file-editor.tsx:142 |
| code-editor.retry-save | "Retry Save" (save-error state) | button | none | click | Saves again | apps/desktop/src/renderer/editor/file-editor.tsx:497 |
| code-editor.problems | "Problems: {n} errors, {n} warnings" | button | DiagnosticIcon error and warning | click | Opens the [File problems menu] | apps/desktop/src/renderer/editor/file-problems.tsx:33 |
| code-editor.caret | "Ln {line}, Col {column}" or "{n} lines selected" (title "Go to Line (⌃G)") | button | none | click | Opens the [Go to file palette] with ":" | apps/desktop/src/renderer/editor/file-code-view.tsx:204 |
| code-editor.find-key | Find | shortcut | none | Cmd+F, Ctrl+F | Opens [Find in file] | apps/desktop/src/renderer/editor/file-editor.tsx:394 |
| code-editor.replace-key | Replace | shortcut | none | Cmd+Alt+F, Ctrl+Alt+F | Opens [Find in file] with its replace row | apps/desktop/src/renderer/editor/file-editor.tsx:394 |
| code-editor.markdown-link | Link in a Markdown document | link | none | click, or Cmd+click while editable | Opens the file in the [Editor tab] or the page in a [Browser tab] | apps/desktop/src/renderer/editor/file-editor.tsx:412 |

## Code intelligence
Source: `apps/desktop/src/renderer/language/intellisense.ts#useIntellisense`
Opens from: keys and mouse in the [Code editor] and in a [Code document]. Not available for files outside the folder in the main window.
States: working (a [Caret message] such as "Resolving definition…" after 300 ms), nothing-found (a [Caret message] such as "No definition found"), failed (a [Caret message] with the reason), snippet-active (Tab moves between placeholders), link-hint (token underlines while the primary key is held)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| intel.complete-type | Completions while typing | gesture | none | type a word or a trigger character | Opens [Completions] | apps/desktop/src/renderer/language/intellisense.ts:766 |
| intel.complete-key | Trigger completions | shortcut | none | Ctrl+Space | Opens [Completions], even when empty | apps/desktop/src/renderer/language/intellisense-keys.ts:29 |
| intel.parameters-key | Parameter hints | shortcut | none | Shift+Cmd+Space, Ctrl+Shift+Space | Opens [Parameter hints] | apps/desktop/src/renderer/language/intellisense-keys.ts:30 |
| intel.hover | Hover a token | gesture | none | hover 400 ms, 280 ms over a problem | Opens the [Hover card] | apps/desktop/src/renderer/language/intellisense.ts:890 |
| intel.hover-key | Show hover | shortcut | none | F1 | Opens a pinned [Hover card] at the caret | apps/desktop/src/renderer/language/intellisense-keys.ts:50 |
| intel.definition-key | Go to definition | shortcut | none | F12; also Cmd+B or Ctrl+B in the main window | Goes to the definition, lists usages when already on it, or opens the [Locations menu] | apps/desktop/src/renderer/language/intellisense-keys.ts:34 |
| intel.definition-click | Go to definition | gesture | none | Cmd+click, Ctrl+click; add Alt for a split in Nyte Code | Same as Go to definition | apps/desktop/src/renderer/language/intellisense.ts:933 |
| intel.definition-middle | Go to definition | gesture | none | middle click on a hovered token, main window only | Same as Go to definition | apps/desktop/src/renderer/editor/file-editor.tsx:376 |
| intel.type-definition-click | Go to type definition | gesture | none | Shift+Cmd+click, Ctrl+Shift+click | Goes to the type, or opens the [Locations menu] | apps/desktop/src/renderer/language/intellisense.ts:938 |
| intel.type-definition-key | Go to type definition | shortcut | none | Shift+Cmd+B, Ctrl+Shift+B, main window only | Goes to the type, or opens the [Locations menu] | apps/desktop/src/renderer/editor/editor-keys.ts:9 |
| intel.peek-key | Peek definition | shortcut | none | Alt+Space or Cmd+Y (macOS), Ctrl+Shift+I, main window only | Opens the [Definition peek] | apps/desktop/src/renderer/editor/editor-keys.ts:18 |
| intel.references-key | Find references | shortcut | none | Shift+F12 | Opens the [Locations menu] | apps/desktop/src/renderer/language/intellisense-keys.ts:35 |
| intel.implementation-key | Go to implementation | shortcut | none | Cmd+F12, Ctrl+F12 | Goes there, or opens the [Locations menu] | apps/desktop/src/renderer/language/intellisense-keys.ts:37 |
| intel.rename-key | Rename symbol | shortcut | none | F2, Shift+F6 | Opens the [Rename symbol popover] | apps/desktop/src/renderer/language/intellisense-keys.ts:39 |
| intel.actions-key | Code actions | shortcut | none | Cmd+., Ctrl+., Alt+Enter | Opens the [Code actions menu] | apps/desktop/src/renderer/language/intellisense-keys.ts:42 |
| intel.format-key | Format document | shortcut | none | Shift+Alt+F | Reformats the file, or shows "Format unavailable" | apps/desktop/src/renderer/language/intellisense-keys.ts:48 |
| intel.calls-key | Call hierarchy | shortcut | none | Shift+Alt+H | Opens the [Call hierarchy menu] | apps/desktop/src/renderer/language/intellisense-keys.ts:49 |
| intel.snippet-key | Snippet placeholders | shortcut | none | Tab, Shift+Tab, Escape | Moves between placeholders, or ends the snippet | apps/desktop/src/renderer/language/intellisense.ts:753 |
| intel.dismiss-key | Dismiss | shortcut | none | Escape | Closes the open popup | apps/desktop/src/renderer/language/intellisense.ts:740 |
| intel.next-occurrence-key | Select next occurrence | shortcut | none | Cmd+D, Ctrl+D | Adds a caret at the next match | apps/desktop/src/renderer/editing/editor-commands.ts:57 |
| intel.all-occurrences-key | Select all occurrences | shortcut | none | Cmd+F2, Ctrl+F2 | Adds a caret at every match | apps/desktop/src/renderer/editing/editor-commands.ts:58 |
| intel.delete-lines-key | Delete lines | shortcut | none | Shift+Cmd+K, Ctrl+Shift+K | Removes the lines | apps/desktop/src/renderer/editing/editor-commands.ts:60 |
| intel.toggle-case-key | Toggle case | shortcut | none | Shift+Cmd+U, Ctrl+Shift+U | Changes the case of the selection | apps/desktop/src/renderer/editing/editor-commands.ts:64 |
| intel.line-before-key | New line above | shortcut | none | Shift+Cmd+Enter, Ctrl+Shift+Enter | Starts a line above | apps/desktop/src/renderer/editing/editor-commands.ts:68 |
| intel.join-lines-key | Join lines | shortcut | none | Ctrl+J (macOS), Ctrl+Shift+J | Joins the lines | apps/desktop/src/renderer/editing/editor-commands.ts:73 |
| intel.caret-lines-key | Caret on each selected line | shortcut | none | Alt+Shift+I | Adds a caret per line | apps/desktop/src/renderer/editing/editor-commands.ts:77 |
| intel.clone-caret-key | Clone caret | shortcut | none | Cmd+Alt+ArrowUp or ArrowDown, Ctrl+Alt+ArrowUp or ArrowDown (not Linux); double-tap Alt then ArrowUp or ArrowDown | Adds a caret above or below | apps/desktop/src/renderer/editing/editor-commands.ts:83 |

## Completions
Source: `apps/desktop/src/renderer/language/popups.tsx#CompletionPopupCard`
Opens from: typing or Ctrl+Space with [Code intelligence].
States: list (one row selected), with-detail (signature and documentation beside the list), empty (text "No suggestions"), deprecated-item (label struck through)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| completions.pick | "{label}" | row | SymbolKindGlyph | click | Inserts the completion | apps/desktop/src/renderer/language/popups.tsx:419 |
| completions.accept-key | Accept | shortcut | none | Enter, Tab | Inserts the selected completion | apps/desktop/src/renderer/language/intellisense.ts:736 |
| completions.move-key | Move selection | shortcut | none | ArrowUp, ArrowDown, PageUp, PageDown | Selection moves and the detail follows | apps/desktop/src/renderer/language/intellisense.ts:726 |
| completions.link | Link in the documentation | link | drawn arrow for web links | click; Alt+click for a split in Nyte Code | Opens the file, or the web page outside | apps/desktop/src/renderer/language/hover-doc.tsx:379 |
| completions.close-key | Close | shortcut | none | Escape | List closes | apps/desktop/src/renderer/language/intellisense.ts:725 |

## Hover card
Source: `apps/desktop/src/renderer/language/hover-doc.tsx#HoverPopupCard`
Opens from: hovering a token or F1 with [Code intelligence].
States: documentation (signature and text), diagnostics (problem messages with their source), checking-fixes (text "Checking fixes…"), fixes (up to two fix buttons), applying (the chosen fix spins and others are disabled), pinned (stays until dismissed), hover (closes 280 ms after the pointer leaves)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| hover.fix | "{fix title}" | button | lightbulb | click | Applies the fix and closes, or shows a [Caret message] | apps/desktop/src/renderer/language/hover-doc.tsx:488 |
| hover.more-fixes | "More Fixes…" | button | none | click | Opens the [Code actions menu] with every fix | apps/desktop/src/renderer/language/hover-doc.tsx:499 |
| hover.link | Link in the documentation | link | drawn arrow for web links | click; Alt+click for a split in Nyte Code | Opens the file, or the web page outside | apps/desktop/src/renderer/language/hover-doc.tsx:379 |

## Locations menu
Source: `apps/desktop/src/renderer/language/popups.tsx#LocationsPickerMenu`
Opens from: a definition, type, implementation, reference, or usage lookup with more than one target.
States: loading-lines (spinner in the heading), ready (heading "Choose Definition", "Choose Type Definition", "Implementations of {name}", "References to {name}" or "Usages of {name}" with a count)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| locations.pick | "{line text}" with "{path}:{line}" | menu-item | none | click; Alt+click for a split in Nyte Code | Goes to that place | apps/desktop/src/renderer/language/popups.tsx:478 |

## Definition peek
Source: `apps/desktop/src/renderer/language/peek.tsx#PeekCard`
Opens from: Peek definition in the [Code editor], main window only.
States: one-definition (no stepping), many-definitions (count "{n}/{total}" with stepping)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| peek.previous | "Previous definition" | icon-button | arrow-left | click, ArrowLeft | Shows the previous definition | apps/desktop/src/renderer/language/peek.tsx:74 |
| peek.next | "Next definition" | icon-button | arrow-right | click, ArrowRight | Shows the next definition | apps/desktop/src/renderer/language/peek.tsx:82 |
| peek.edit | "Edit Source" with ↩ | button | none | click, Enter, F4 | Opens the definition in the editor | apps/desktop/src/renderer/language/peek.tsx:86 |

## Code actions menu
Source: `apps/desktop/src/renderer/language/popups.tsx#CodeActionsPopupMenu`
Opens from: the code actions keys, "More Fixes…" on the [Hover card], or Quick Fix… in the [Command menu].
States: grouped (headings "Quick Fix", "Extract", "Inline", "Rewrite", "Refactor", "Source", "More Actions"), disabled-action (reason shown at the end of the row), applying (row reads "Applying…" and others are disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-actions.pick | "{action title}" | menu-item | return after a preferred action | click | Applies the edit and closes, or shows a [Caret message] | apps/desktop/src/renderer/language/popups.tsx:540 |

## Rename symbol popover
Source: `apps/desktop/src/renderer/language/popups.tsx#RenamePopoverCard`
Opens from: F2, Shift+F6, or Rename Symbol in the [Command menu].
States: ready (current name selected), busy (button reads "Renaming…" and the field is read-only)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rename-symbol.name | "New symbol name" | field | none | type; Enter; Escape | Enter renames; Escape cancels | apps/desktop/src/renderer/language/popups.tsx:766 |
| rename-symbol.confirm | "Rename" / "Renaming…" | button | none | click | Renames everywhere and closes, or shows a [Caret message] | apps/desktop/src/renderer/language/popups.tsx:794 |
| rename-symbol.cancel | "Cancel" | button | none | click | Closes and changes nothing | apps/desktop/src/renderer/language/popups.tsx:797 |

## Parameter hints
Source: `apps/desktop/src/renderer/language/popups.tsx#SignatureHelpCard`
Opens from: typing inside a call, or the parameter hints keys.
States: one-signature (no stepping), overloads (count "{n}/{total}"), with-docs (documentation under the signature)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| parameters.previous | "Previous Signature" | icon-button | arrow-up | click, ArrowUp | Shows the previous overload | apps/desktop/src/renderer/language/popups.tsx:615 |
| parameters.next | "Next Signature" | icon-button | arrow-down | click, ArrowDown | Shows the next overload | apps/desktop/src/renderer/language/popups.tsx:627 |
| parameters.link | Link in the documentation | link | drawn arrow for web links | click | Opens the file, or the web page outside | apps/desktop/src/renderer/language/hover-doc.tsx:379 |

## Call hierarchy menu
Source: `apps/desktop/src/renderer/language/popups.tsx#CallHierarchyMenu`
Opens from: Shift+Alt+H or Show Call Hierarchy in the [Command menu].
States: incoming (heading "Calls to {name}"), outgoing (heading "Calls from {name}"), no-callers (disabled row "No callers found"), no-calls (disabled row "No calls found")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| calls.pick | "{name}" with "{path}:{line}" | menu-item | SymbolKindGlyph | click; Alt+click for a split in Nyte Code | Goes to that call | apps/desktop/src/renderer/language/popups.tsx:710 |
| calls.switch | "Show Outgoing Calls" / "Show Incoming Calls" | menu-item | none | click | Menu reloads in the other direction | apps/desktop/src/renderer/language/popups.tsx:724 |

## Caret message
Source: `apps/desktop/src/renderer/language/popups.tsx#IntellisensePopups`
Opens from: a [Code intelligence] request that is slow, empty, or fails.
States: busy (spinner with text such as "Finding references…" or "Preparing rename…"), empty (text such as "No code actions available" or "This symbol cannot be renamed"), error (text such as "Cannot find references" with the reason)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| caret-message.close | Dismiss | shortcut | none | Escape, any other key, or a press outside | Message closes | apps/desktop/src/renderer/language/popups.tsx:251 |

## Explorer sidebar
Source: `apps/desktop/src/renderer/editor/files-explorer.tsx#FilesExplorer`
Opens from: "Editor Sidebar" or Show Explorer in the [Editor tab], or a folder opened from a chat.
States: all (every file), changed (only changed files), no-changes (text "No changes" under Changed), no-match (text "No files match {filter}"), error (alert "Could not load files. {reason}"), naming (a row becomes a name field), git-colors (rows tinted by status), create-failed (toast "Couldn't create {path}"), rename-failed (toast "Couldn't rename {path}"), move-failed (toast "Couldn't move {name}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| explorer.new-file | "New File" | icon-button | file-add | click | A name field appears in the selected folder; Enter creates and opens the file | apps/desktop/src/renderer/editor/files-explorer.tsx:167 |
| explorer.new-folder | "New Folder" | icon-button | folder-add | click | A name field appears in the selected folder; Enter creates it | apps/desktop/src/renderer/editor/files-explorer.tsx:174 |
| explorer.collapse | "Collapse Folders" | icon-button | collapse | click | Every folder folds | apps/desktop/src/renderer/editor/files-explorer.tsx:181 |
| explorer.filter | "Filter files" | field | search | type; Escape; ArrowDown | Tree keeps matches; Escape clears; ArrowDown moves into the tree | apps/desktop/src/renderer/editor/files-explorer.tsx:192 |
| explorer.show-all | "All" (group "Show") | toggle | none | click | Tree shows every file | apps/desktop/src/renderer/editor/files-explorer.tsx:210 |
| explorer.show-changed | "Changed {n}" | toggle | none | click | Tree shows changed files only | apps/desktop/src/renderer/editor/files-explorer.tsx:210 |
| explorer.open | "{file}" | row | file icon from the tree | click, Enter | Opens the file as a preview tab | apps/desktop/src/renderer/editor/files-explorer.tsx:242 |
| explorer.open-pinned | "{file}" | gesture | none | double-click | Opens the file as a permanent tab | apps/desktop/src/renderer/editor/files-explorer.tsx:247 |
| explorer.toggle-folder | "{folder}" | row | chevron from the tree | click | Folder folds or unfolds | apps/desktop/src/renderer/editor/files-explorer.tsx:239 |
| explorer.rename-key | Rename | shortcut | none | F2 | Focused row becomes a name field | apps/desktop/src/renderer/editor/files-explorer.tsx:274 |
| explorer.move | "{file}" or "{folder}" | drag | none | drag onto a folder | Entry moves there and open tabs follow | apps/desktop/src/renderer/editor/files-explorer.tsx:85 |
| explorer.mention | "{file}" or "{folder}" | drag | none | drag onto the composer | Entry is mentioned in the message | apps/desktop/src/renderer/editor/explorer-tree.ts:86 |
| explorer.row-menu | "Options" | icon-button | drawn by the tree | click, or right click on the row | Opens the [Explorer row menu] | apps/desktop/src/renderer/editor/files-explorer.tsx:86 |
| explorer.resize | "Resize side panel" | drag | none | drag, or Arrow keys, Home and End on the handle | Sidebar width changes | apps/desktop/src/renderer/workbench/side-panel.tsx:130 |

## Explorer row menu
Source: `apps/desktop/src/renderer/editor/explorer-row-menu.tsx#ExplorerRowMenu`
Opens from: "Options" or right click on a row in the [Explorer sidebar].
States: file (Open File shows), folder (Open File absent), web (the reveal row is absent), trash-done (toast "Moved {name} to the Trash"), failed (toast "Couldn't delete {path}" or "Couldn't duplicate {path}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| explorer-row.open | "Open File" | context-item | none | click | Opens the file as a permanent tab | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:50 |
| explorer-row.new-file | "New File…" | context-item | none | click | A name field appears in that folder | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:52 |
| explorer-row.new-folder | "New Folder…" | context-item | none | click | A name field appears in that folder | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:53 |
| explorer-row.reveal | "Reveal in Finder" / "Reveal in File Explorer" / "Open Containing Folder" | context-item | none | click | System file manager shows the entry | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:58 |
| explorer-row.search | "Search Files" | context-item | none | click | Opens the [Workspace search]; not limited to that folder | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:60 |
| explorer-row.copy-path | "Copy Path" | context-item | none | click | Full path is copied | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:62 |
| explorer-row.copy-relative | "Copy Relative Path" | context-item | none | click | Relative path is copied | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:63 |
| explorer-row.rename | "Rename…" | context-item | none | click | Row becomes a name field | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:65 |
| explorer-row.duplicate | "Duplicate" | context-item | none | click | A copy appears named for editing; a file also opens as a preview | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:66 |
| explorer-row.trash | "Move to Trash" | context-item | none | click | Entry goes to the Trash with no confirmation | apps/desktop/src/renderer/editor/explorer-row-menu.tsx:67 |

## File outline
Source: `apps/desktop/src/renderer/editor/file-outline.tsx#FileOutline`
Opens from: the bottom of the [Explorer sidebar].
States: closed (heading only), no-file (text "Open a file to see its outline"), empty (text "No symbols"), ready (symbols indented by depth)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| outline.toggle | "Outline" with "{file}" | toggle | chevron | click | Opens or folds the outline; remembered everywhere | apps/desktop/src/renderer/editor/file-outline.tsx:35 |
| outline.symbol | "{name}, {kind}, line {n}" | row | SymbolKindGlyph | click | Editor goes to that line | apps/desktop/src/renderer/editor/file-outline.tsx:84 |

## Workspace search
Source: `apps/desktop/src/renderer/workbench/workspace-search.tsx#WorkspaceSearch`
Opens from: "Search Files" or Shift+Cmd+F in the [Editor tab].
States: idle (no results area text), searching (text "Searching…"), results (text "{n} matches in {n} files."), no-match (text "No matches found."), limited (text ends "Search limit reached. Narrow your query or filters."), error (the reason as an alert), options-hidden (search option toggles show on hover or focus or once text is typed)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| search.query | "Search workspace" (placeholder "Search") | field | search | type | Results stream in after 250 ms | apps/desktop/src/renderer/workbench/workspace-search.tsx:381 |
| search.case | "Match case" | toggle | text glyph Aa | click | Search runs again with case | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| search.word | "Match whole word" | toggle | text glyph ab | click | Search runs again on whole words | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| search.regex | "Use regular expression" | toggle | text glyph .* | click | Search runs again as a pattern | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| search.filters | "Search filters" | icon-button | filters | click | Shows or hides the two glob fields | apps/desktop/src/renderer/workbench/workspace-search.tsx:391 |
| search.include | "Files to include" | field | none | type globs split by semicolons | Search runs again | apps/desktop/src/renderer/workbench/workspace-search.tsx:403 |
| search.exclude | "Files to exclude" | field | none | type globs split by semicolons | Search runs again | apps/desktop/src/renderer/workbench/workspace-search.tsx:412 |
| search.result | "{path}, line {n}, column {n}: {snippet}" | row | none | click | Opens the file with the match selected | apps/desktop/src/renderer/workbench/workspace-search.tsx:478 |

## Go to file palette
Source: `apps/desktop/src/renderer/editor/file-palette.tsx#FilePalette`
Opens from: Cmd+P, Shift+Cmd+O, Ctrl+G, or the caret button in the [Editor tab].
States: files (headings "Recent" and "All files"), filtered (up to 50 matches), loading (text "Loading files…"), error (text "Could not load files."), empty-folder (text "No files in this folder"), no-match (text 'No files match "{query}"'), line-mode (text "Type a line number from 1 to {n}"), line-no-file (text "Open a file to go to a line"), symbol-mode (symbols of the open file), symbol-no-file (text "Open a file to go to a symbol"), symbol-empty (text "No symbols in this file" or "No symbols match")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| palette.query | "Go to file" (placeholder "Go to file, :line or @symbol") | field | none | type; Escape | Rows filter; ":" and "@" change mode; Escape closes | apps/desktop/src/renderer/editor/file-palette.tsx:147 |
| palette.file | "{file}" with its folder | row | FileTypeIcon | click, Enter | Opens the file as a permanent tab | apps/desktop/src/renderer/editor/file-palette.tsx:104 |
| palette.symbol | "{symbol}" with "{kind} · line {n}" | row | SymbolKindGlyph | click, Enter | Goes to the symbol | apps/desktop/src/renderer/editor/file-palette.tsx:113 |
| palette.line | "Go to line {n}" or "Go to line {n}, column {n}" | row | chevron-right | click, Enter | Goes to the line | apps/desktop/src/renderer/editor/file-palette.tsx:113 |
| palette.clear | "Clear Search" (no-match state) | button | none | click | Query empties and every file shows | apps/desktop/src/renderer/editor/file-palette.tsx:176 |

## Editor empty state
Source: `apps/desktop/src/renderer/editor/editor-empty-state.tsx#EditorEmptyState`
Opens from: the [Editor tab] with no file open.
States: start (heading "Start"), with-changes (heading "Changes" lists changed files that still exist), explorer-open (Show Explorer absent), typing (matches replace the sections), loading (text "Loading files…"), no-match (text "No files match “{query}”")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| editor-empty.query | "Go to file" (placeholder "Go to file…") | field | search | type; ArrowUp; ArrowDown; Enter; Escape | Lists matches; Enter opens the highlighted file; Escape clears | apps/desktop/src/renderer/editor/editor-empty-state.tsx:49 |
| editor-empty.match | "{file}" with its folder | row | file | click | Opens the file as a preview tab | apps/desktop/src/renderer/editor/editor-empty-state.tsx:99 |
| editor-empty.show-explorer | "Show Explorer" | row | folder-open | click | Opens the [Explorer sidebar] | apps/desktop/src/renderer/editor/editor-empty-state.tsx:113 |
| editor-empty.search | "Search in Files" with ⇧⌘F | row | search | click | Opens the [Workspace search] | apps/desktop/src/renderer/editor/editor-empty-state.tsx:122 |
| editor-empty.change | "{file}" with its folder | row | file | click | Opens the changed file | apps/desktop/src/renderer/editor/editor-empty-state.tsx:156 |

## Open files menu
Source: `apps/desktop/src/renderer/editor/editor-tabs.tsx#EditorTabs`
Opens from: "Open files" in the [Editor tab].
States: open (current file has a checkmark)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| open-files.pick | "{path}" | menu-item | checkmark on the current file | click | Shows that file and focuses its tab | apps/desktop/src/renderer/editor/editor-tabs.tsx:138 |

## File options menu
Source: `apps/desktop/src/renderer/editor/file-options-menu.tsx#FileOptionsMenu`
Opens from: "File options" in the [Editor tab].
States: no-file (every row but Git Blame disabled), clean (Save File and Discard Changes disabled), unsaved (Discard Changes in the danger color), external (Copy Relative Path disabled), web (the reveal row is absent)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| file-options.save | "Save File" (⌘S / Ctrl+S) | menu-item | none | click | Saves the file | apps/desktop/src/renderer/editor/file-options-menu.tsx:59 |
| file-options.copy-path | "Copy Path" | menu-item | none | click | Full path is copied | apps/desktop/src/renderer/editor/file-options-menu.tsx:69 |
| file-options.copy-relative | "Copy Relative Path" | menu-item | none | click | Relative path is copied | apps/desktop/src/renderer/editor/file-options-menu.tsx:78 |
| file-options.reveal | "Reveal in Finder" / "Reveal in File Explorer" / "Open Containing Folder" | menu-item | none | click | System file manager shows the file | apps/desktop/src/renderer/editor/file-options-menu.tsx:88 |
| file-options.blame | "Git Blame" | toggle | switch | click | Blame text shows or hides in the status line | apps/desktop/src/renderer/editor/file-options-menu.tsx:99 |
| file-options.discard | "Discard Changes…" | menu-item | none | click | Opens the [Discard changes dialog] | apps/desktop/src/renderer/editor/file-options-menu.tsx:108 |

## File breadcrumbs
Source: `apps/desktop/src/renderer/editor/file-breadcrumbs.tsx#FileBreadcrumbs`
Opens from: the [Editor tab] header, for the file in front.
States: root-file (no crumbs), folded (leading folders behind "…"), external (plain folder path), folder-open (popover with a file tree)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| breadcrumbs.folder | "{folder}" | button | none | click | Popover shows a tree of that folder | apps/desktop/src/renderer/editor/file-breadcrumbs.tsx:267 |
| breadcrumbs.hidden | "…" | button | none | click | Menu lists the folded folders | apps/desktop/src/renderer/editor/file-breadcrumbs.tsx:206 |
| breadcrumbs.hidden-folder | "{folder}" | menu-item | folder-open | click | Popover shows a tree of that folder | apps/desktop/src/renderer/editor/file-breadcrumbs.tsx:217 |
| breadcrumbs.file | "{file}" in the popover tree | row | file icon from the tree | click, Enter | Popover closes and the file opens as a preview | apps/desktop/src/renderer/editor/file-breadcrumbs.tsx:330 |

## Find in file
Source: `apps/desktop/src/renderer/editor/editor-find.tsx#EditorFind`
Opens from: Cmd+F or Cmd+Alt+F in the [Code editor].
States: find (one row), replace (second row), matches (text "{n} of {total}"), no-results (text "No results" with stepping and replacing disabled), invalid-pattern (text "Invalid pattern"), prefilled (starts with the selected text)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| find.toggle-replace | "Toggle replace" | icon-button | chevron-right / chevron-down | click | Shows or hides the replace row | apps/desktop/src/renderer/workbench/find-widget.tsx:198 |
| find.query | "Find in file" (placeholder "Find") | field | none | type | Matches highlight | apps/desktop/src/renderer/workbench/find-widget.tsx:211 |
| find.case | "Match case" | toggle | text glyph Aa | click | Search becomes case-sensitive | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| find.word | "Match whole word" | toggle | text glyph ab | click | Search matches whole words | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| find.regex | "Use regular expression" | toggle | text glyph .* | click | Query is read as a pattern | apps/desktop/src/renderer/workbench/find-widget.tsx:105 |
| find.previous | "Previous match" | icon-button | arrow-up | click, Shift+Enter | Goes to the previous match | apps/desktop/src/renderer/workbench/find-widget.tsx:242 |
| find.next | "Next match" | icon-button | arrow-down | click, Enter | Goes to the next match | apps/desktop/src/renderer/workbench/find-widget.tsx:251 |
| find.close | "Close find" | icon-button | x | click, Escape | Widget closes and the editor takes focus | apps/desktop/src/renderer/editor/file-editor.tsx:458 |
| find.replace-text | "Replace" | field | none | type; Enter; Cmd+Enter or Ctrl+Enter | Enter replaces one; with the primary key replaces all | apps/desktop/src/renderer/workbench/find-widget.tsx:266 |
| find.replace-one | "Replace" | button | none | click | Replaces the current match | apps/desktop/src/renderer/workbench/find-widget.tsx:287 |
| find.replace-all | "Replace All" | button | none | click | Replaces every match | apps/desktop/src/renderer/workbench/find-widget.tsx:290 |

## File problems menu
Source: `apps/desktop/src/renderer/editor/file-problems.tsx#FileProblems`
Opens from: the problem counts in the [Code editor] status line.
States: empty (disabled row "No Problems in This File"), ready (problems in line order)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| file-problems.go | "{message}" with "Ln {n}" | menu-item | DiagnosticIcon | click | Editor goes to the problem | apps/desktop/src/renderer/editor/file-problems.tsx:60 |

## Language server banner
Source: `apps/desktop/src/renderer/editor/language-bar.tsx#LanguageBar`
Opens from: above the [Code editor] when the file's language server is missing or failed.
States: missing (text "{language} code intelligence needs a language server: {reason}."), failed (text "{server} stopped. {reason}"), dismissed (hidden until the state changes)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| language-bar.retry | "Try Again" (failed state) | button | none | click | Starts the server again and asks for its state | apps/desktop/src/renderer/editor/language-bar.tsx:66 |
| language-bar.dismiss | "Dismiss" | icon-button | close | click | Banner hides | apps/desktop/src/renderer/editor/language-bar.tsx:76 |

## File viewers
Source: `apps/desktop/src/renderer/editor/file-viewers.tsx#FileImage`
Opens from: an image, video, binary, or oversized file in the [Editor tab].
States: image (picture with "{type} · {size}"), image-error (text "The image could not be loaded."), video (player with controls), video-error (text "The video could not be loaded."), video-unsupported (text "This video can't be played here."), binary (text "This file can't be shown here." with "Binary · {size}"), too-large (text "This file is too large to open here." with the limit)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| viewer.retry-image | "Retry" | button | none | click | Loads the image again | apps/desktop/src/renderer/editor/file-viewers.tsx:124 |
| viewer.retry-video | "Retry" | button | none | click | Loads the video again at the same time | apps/desktop/src/renderer/editor/file-viewers.tsx:177 |
| viewer.video-controls | Built-in video controls | slider | drawn by the platform | click, drag | Plays, seeks, and changes volume | apps/desktop/src/renderer/editor/file-viewers.tsx:189 |
| viewer.reveal | "Reveal in Finder" / "Reveal in File Explorer" / "Open Containing Folder" (absent on the web) | button | none | click | System file manager shows the file | apps/desktop/src/renderer/editor/file-viewers.tsx:105 |

## PDF viewer
Source: `apps/desktop/src/renderer/editor/pdf/pdf-viewer.tsx#PdfViewer`
Opens from: a PDF in the [Editor tab].
States: loading (text "Opening file…"), ready (text "Page {n} of {total}"), reopening (text "Opening…"), page-error (text "This page could not be drawn."), password (text "This PDF is password-protected."), error (text "This PDF could not be opened."), no-runtime (text "PDFs can't be previewed here.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pdf.zoom-out | "Zoom out" (disabled at 50%) | icon-button | text glyph − | click | Pages shrink by 25% | apps/desktop/src/renderer/editor/pdf/pdf-viewer.tsx:137 |
| pdf.zoom-in | "Zoom in" (disabled at 400%) | icon-button | text glyph + | click | Pages grow by 25% | apps/desktop/src/renderer/editor/pdf/pdf-viewer.tsx:147 |
| pdf.zoom-keys | Zoom | shortcut | none | Cmd or Ctrl with =, +, - or 0 | Pages grow, shrink, or return to 100% | apps/desktop/src/renderer/editor/pdf/pdf-viewer.tsx:101 |
| pdf.reveal | "Reveal in Finder" / "Reveal in File Explorer" / "Open Containing Folder" (error, password, and no-runtime states) | button | none | click | System file manager shows the file | apps/desktop/src/renderer/editor/file-pdf.tsx:89 |

## Discard changes dialog
Source: `apps/desktop/src/renderer/editor/discard-changes.tsx#DiscardChanges`
Opens from: Discard Changes… in the [File options menu], or closing an unsaved file (`apps/desktop/src/renderer/editor/file-closing.tsx#useFileClosing`).
States: from-menu (text "Your unsaved edits will be replaced by the current file on disk."), from-close (text "Your changes to {path} will be lost."), pending (buttons disabled), error (reason shown in the dialog from the menu, or toast "Couldn't discard {path}" when closing)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| discard-dialog.cancel | "Cancel" | button | none | click, Escape | Dialog closes and the edits stay | apps/desktop/src/renderer/editor/discard-changes.tsx:63 |
| discard-dialog.confirm-reload | "Discard Changes" (from-menu) | button | none | click | File reloads from disk | apps/desktop/src/renderer/editor/discard-changes.tsx:64 |
| discard-dialog.confirm-close | "Discard Changes" (from-close) | button | none | click | Edits are dropped and the file closes | apps/desktop/src/renderer/editor/file-closing.tsx:56 |

## Browser tab
Source: `apps/desktop/src/renderer/browser/browser-panel.tsx#BrowserPanel`
Opens from: Browser in the rail or the new tab menu, a web link in a chat or a Markdown document, "Open in Browser", or an agent that opens a page.
States: blank (text "Type an address or a search" with the address focused), loading (progress line and the reload button becomes stop), ready (web page fills the body), secure (lock icon in the address), permissions-blocked (circle-x icon labeled "Blocked by Nyte: {permissions}"), load-error (text "This page did not load" with the reason and code), untrusted-certificate (text "This connection isn’t private"), failure (banner with the reason), shared (agent toggle pressed), agent-held (share toggle absent), agent-active (sparkle badge labeled "Agent active"), design-mode (see [Design bar]), emulated (page drawn at a device size on a muted ground), fullscreen (page covers the window)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| browser.back | "Go back" | icon-button | arrow-left | click | Previous page | apps/desktop/src/renderer/browser/browser-panel.tsx:589 |
| browser.forward | "Go forward" | icon-button | arrow-right | click | Next page | apps/desktop/src/renderer/browser/browser-panel.tsx:596 |
| browser.reload | "Reload page" / "Stop loading page" | icon-button | refresh / x | click | Page reloads or stops | apps/desktop/src/renderer/browser/browser-panel.tsx:603 |
| browser.address | "Address" (placeholder "Search or enter address") | field | lock, circle-x | click, type, Enter | Opens the [Address suggestions]; Enter opens the address or searches | apps/desktop/src/renderer/browser/browser-address-field.tsx:272 |
| browser.share | "Share with Agents" (absent while an agent holds the page) | toggle | agent | click | Agents in this folder may or may not read and use the tab | apps/desktop/src/renderer/browser/browser-panel.tsx:643 |
| browser.design | "Design Mode" | toggle | bezier-pointer | click | [Design bar] appears and the page accepts picks | apps/desktop/src/renderer/browser/browser-panel.tsx:655 |
| browser.shield | "{n}", "paused" or "off" | button | shield | click | Opens the [Ad blocking menu] | apps/desktop/src/renderer/browser/browser-shield.tsx:61 |
| browser.external | "Open in system browser" (disabled off the web) | icon-button | globe | click | Page opens in the system browser | apps/desktop/src/renderer/browser/browser-panel.tsx:669 |
| browser.actions | "Browser actions" | icon-button | more-horizontal | click | Opens the [Browser actions menu] | apps/desktop/src/renderer/browser/browser-panel.tsx:681 |
| browser.dismiss-failure | "Dismiss browser error" | icon-button | close | click | Failure banner hides | apps/desktop/src/renderer/browser/browser-panel.tsx:721 |
| browser.retry | "Try Again" (load-error state) | button | none | click | Page reloads | apps/desktop/src/renderer/browser/browser-panel.tsx:786 |
| browser.trust | "Continue to {host}" (untrusted-certificate state) | button | none | click | Certificate is trusted and the page loads | apps/desktop/src/renderer/browser/browser-panel.tsx:798 |
| browser.back-key | Back or forward | shortcut | none | Cmd+[, Cmd+], Ctrl+[, Ctrl+]; Cmd+ArrowLeft or ArrowRight on the page (macOS); Alt+ArrowLeft or ArrowRight | Previous or next page | apps/desktop/src/renderer/browser/browser-panel.tsx:453 |
| browser.reload-key | Reload | shortcut | none | Cmd+R, Ctrl+R, F5 (not macOS) | Page reloads | apps/desktop/src/renderer/browser/browser-panel.tsx:455 |
| browser.hard-reload-key | Hard reload | shortcut | none | Shift+Cmd+R, Ctrl+Shift+R, Ctrl+F5 or Shift+F5 (not macOS) | Page reloads without its cache | apps/desktop/src/renderer/browser/browser-panel.tsx:456 |
| browser.address-key | Focus address | shortcut | none | Cmd+L, Ctrl+L | Address is selected and suggestions open | apps/desktop/src/renderer/browser/browser-panel.tsx:464 |
| browser.find-key | Find in page | shortcut | none | Cmd+F, Ctrl+F | Opens the [Browser find bar] | apps/desktop/src/renderer/browser/browser-panel.tsx:469 |
| browser.find-step-key | Next or previous match | shortcut | none | Cmd+G, Shift+Cmd+G, Ctrl+G, Ctrl+Shift+G, F3 or Shift+F3 (not macOS) | Moves between matches while the find bar is open | apps/desktop/src/renderer/browser/browser-panel.tsx:477 |
| browser.bookmark-key | Bookmark page | shortcut | none | Cmd+D, Ctrl+D | Adds or removes the bookmark; nothing visible unless the [Bookmark bar] is shown | apps/desktop/src/renderer/browser/browser-panel.tsx:483 |
| browser.history-key | Visit history | shortcut | none | Cmd+Y, Ctrl+H | Shows or hides the [Visit history panel] | apps/desktop/src/renderer/browser/browser-panel.tsx:488 |
| browser.zoom-key | Zoom | shortcut | none | Cmd or Ctrl with =, - or 0 | Page zooms in, out, or resets | apps/desktop/src/renderer/browser/browser-panel.tsx:457 |
| browser.devtools-key | Developer tools | shortcut | none | F12, Cmd+Alt+I, Ctrl+Shift+I | Developer tools open or close | apps/desktop/src/renderer/browser/browser-panel.tsx:460 |
| browser.design-key | Design Mode | shortcut | none | Shift+Cmd+L, Ctrl+Shift+L | Toggles Design Mode | apps/desktop/src/renderer/browser/browser-panel.tsx:492 |

## Address suggestions
Source: `apps/desktop/src/renderer/browser/browser-address-field.tsx#AddressField`
Opens from: focusing or typing in the address of the [Browser tab].
States: recent (up to eight visited pages when nothing is typed), typed (go and search rows then history and bookmarks), completed (inline completion selected in the field), previewing (field shows the highlighted row), closed (no rows)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| address.go | "Go to {address}" | row | globe | click, Enter | Opens the address | apps/desktop/src/renderer/browser/browser-address-field.tsx:334 |
| address.search | "Search for {words}" | row | search | click, Enter | Opens a web search | apps/desktop/src/renderer/browser/browser-address-field.tsx:334 |
| address.history | "{page title}" with its address | row | clock | click, Enter | Opens the page | apps/desktop/src/renderer/browser/browser-address-field.tsx:334 |
| address.bookmark | "{page title}" with its address | row | pin | click, Enter | Opens the page | apps/desktop/src/renderer/browser/browser-address-field.tsx:334 |
| address.move-key | Move selection | shortcut | none | ArrowUp, ArrowDown | Selection moves and the field previews it | apps/desktop/src/renderer/browser/browser-address-field.tsx:189 |
| address.complete-key | Accept completion | shortcut | none | Tab, ArrowRight | The inline completion becomes the text | apps/desktop/src/renderer/browser/browser-address-field.tsx:204 |
| address.forget-key | Remove from history | shortcut | none | Shift+Delete on a previewed history row | Row leaves the history | apps/desktop/src/renderer/browser/browser-address-field.tsx:212 |
| address.escape-key | Dismiss | shortcut | none | Escape | First closes the list, then restores the address and focuses the page | apps/desktop/src/renderer/browser/browser-address-field.tsx:220 |

## Browser actions menu
Source: `apps/desktop/src/main/browser/browser-actions.ts#showBrowserMenu`
Opens from: "Browser actions" in the [Browser tab]. A native menu.
States: blank-page (page rows disabled), no-console (Add Console Logs to Chat disabled), bookmarks-shown (Show Bookmark Bar checked), no-chat (banner "Open a chat, then try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| browser-menu.chat-screenshot | "Add Screenshot to Chat" | menu-item | none | click | Screenshot lands in the chat composer | apps/desktop/src/renderer/browser/browser-panel.tsx:534 |
| browser-menu.chat-console | "Add Console Logs to Chat" | menu-item | none | click | Console text lands in the chat composer | apps/desktop/src/renderer/browser/browser-panel.tsx:534 |
| browser-menu.screenshot | "Save Screenshot…" | menu-item | none | click | Native save dialog "Save Browser Screenshot" | apps/desktop/src/main/browser/browser-actions.ts:41 |
| browser-menu.hard-reload | "Hard Reload" | menu-item | none | click | Page reloads without its cache | apps/desktop/src/renderer/browser/browser-panel.tsx:532 |
| browser-menu.copy-url | "Copy Current URL" | menu-item | none | click | Address is copied | apps/desktop/src/main/browser/browser-actions.ts:44 |
| browser-menu.bookmarks | "Show Bookmark Bar" | menu-item | native checkmark | click | Shows or hides the [Bookmark bar] | apps/desktop/src/renderer/browser/browser-panel.tsx:531 |
| browser-menu.close-tabs | "Close All Browser Tabs" | menu-item | none | click | Every browser tab in this folder closes with no confirmation | apps/desktop/src/renderer/browser/browser-panel.tsx:533 |
| browser-menu.clear-history | "Clear Browsing History" | menu-item | none | click | Opens the [Clear browsing data dialog] | apps/desktop/src/main/browser/browser-actions.ts:54 |
| browser-menu.clear-cookies | "Clear Cookies" | menu-item | none | click | Opens the [Clear browsing data dialog] | apps/desktop/src/main/browser/browser-actions.ts:55 |
| browser-menu.clear-cache | "Clear Cache" | menu-item | none | click | Opens the [Clear browsing data dialog] | apps/desktop/src/main/browser/browser-actions.ts:56 |

## Clear browsing data dialog
Source: `apps/desktop/src/main/browser/browser-actions.ts#showBrowserMenu`
Opens from: a Clear row in the [Browser actions menu]. A native message box.
States: history (text "Clear browsing history for this folder?" or "Clear browsing history for Home?"), cookies (text "Clear cookies?" with "Every Browser tab shares them, so this may sign you out of websites everywhere."), cache (text "Clear the browser cache?")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| clear-browsing.cancel | "Cancel" | button | none | click, Escape | Nothing is cleared | apps/desktop/src/main/browser/browser-actions.ts:80 |
| clear-browsing.confirm | "Clear" | button | none | click | Data is cleared with no message; cleared history empties the [Visit history panel] | apps/desktop/src/main/browser/browser-actions.ts:80 |

## Ad blocking menu
Source: `apps/desktop/src/renderer/browser/browser-shield.tsx#ShieldMenu`
Opens from: the shield button in the [Browser tab].
States: on (heading "{n} blocked on this page"), paused (heading "Paused for {host}"), off (heading "Blocking off everywhere" with the site switch disabled), unavailable (heading "No filter lists in this build" with both switches disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| shield.site | "Block on {host}" or "Block on This Page" | toggle | switch | click | Blocking pauses or resumes for the site and the page reloads | apps/desktop/src/renderer/browser/browser-shield.tsx:77 |
| shield.everywhere | "Block Ads and Trackers" | toggle | switch | click | Blocking turns on or off everywhere and the page reloads | apps/desktop/src/renderer/browser/browser-shield.tsx:86 |

## Design bar
Source: `apps/desktop/src/renderer/browser/browser-design-bar.tsx#DesignBar`
Opens from: Design Mode, or a device or appearance chosen in the [Screen and appearance menu], in the [Browser tab].
States: design-on (hint "Click an element or drag an area to add it to the chat · ↑ for the parent · Esc to exit"), comment-on (hint says "comment on it"), emulation-only (text such as "Phone 390 × 844, Dark" and no view toggles)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| design.exit | "Exit Design Mode" / "Reset Screen and Appearance" | icon-button | x | click | Leaves Design Mode, or resets the device and appearance | apps/desktop/src/renderer/browser/browser-design-bar.tsx:73 |
| design.xray | "X-ray" (title "Outline every element (⇧X)") | toggle | eye | click, Shift+X | Element outlines show on the page | apps/desktop/src/renderer/browser/browser-design-bar.tsx:92 |
| design.rulers | "Rulers" (title "Page pixels along the edges. Press a ruler to add a guide (⇧R)") | toggle | ruler | click, Shift+R | Rulers show on the page | apps/desktop/src/renderer/browser/browser-design-bar.tsx:92 |
| design.grid | "Grid" (title "Grid and flex tracks and gaps (⇧G)") | toggle | canvas-grid | click, Shift+G | Tracks and gaps show on the page | apps/desktop/src/renderer/browser/browser-design-bar.tsx:92 |
| design.contrast | "Contrast" (title "Mark text below WCAG AA (⇧C)") | toggle | circles | click, Shift+C | Low-contrast text is marked | apps/desktop/src/renderer/browser/browser-design-bar.tsx:92 |
| design.comment | "Comment" (title "Write a comment on what you pick (⇧M)") | toggle | bubble | click, Shift+M | Later picks open the [Page comment popover] | apps/desktop/src/renderer/browser/browser-design-bar.tsx:92 |
| design.device | "Screen and Appearance" | icon-button | devices | click | Opens the [Screen and appearance menu] | apps/desktop/src/renderer/browser/browser-device-menu.tsx:33 |
| design.pick | An element or area on the page | gesture | none | click, or drag an area | Excerpt and image land in the composer, or the [Page comment popover] opens | apps/desktop/src/renderer/browser/browser-panel.tsx:397 |
| design.parent-key | Parent or child element | shortcut | none | ArrowUp, ArrowDown on the page | Outline moves to the parent or back | apps/desktop/src/preload/design-mode/design-mode.ts:318 |
| design.exit-key | Exit | shortcut | none | Escape | Cancels a drag, else leaves Design Mode | apps/desktop/src/preload/design-mode/design-mode.ts:304 |

## Screen and appearance menu
Source: `apps/desktop/src/renderer/browser/browser-device-menu.tsx#DeviceMenu`
Opens from: "Screen and Appearance" in the [Design bar].
States: fit (Rotate disabled), device (a screen row checked; still checked when rotated)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| screen-menu.fit | "Fit Panel" (heading "Screen") | menu-item | expand | click | Page fills the panel | apps/desktop/src/renderer/browser/browser-device-menu.tsx:48 |
| screen-menu.phone | "Phone 390 × 844" | menu-item | phone | click | Page draws at that size | apps/desktop/src/renderer/browser/browser-device-menu.tsx:48 |
| screen-menu.small-phone | "Small Phone 360 × 640" | menu-item | phone | click | Page draws at that size | apps/desktop/src/renderer/browser/browser-device-menu.tsx:48 |
| screen-menu.tablet | "Tablet 820 × 1180" | menu-item | devices | click | Page draws at that size | apps/desktop/src/renderer/browser/browser-device-menu.tsx:48 |
| screen-menu.laptop | "Laptop 1280 × 800" | menu-item | laptop | click | Page draws at that size | apps/desktop/src/renderer/browser/browser-device-menu.tsx:48 |
| screen-menu.desktop | "Desktop 1920 × 1080" | menu-item | imac | click | Page draws at that size | apps/desktop/src/renderer/browser/browser-device-menu.tsx:48 |
| screen-menu.rotate | "Rotate" | menu-item | refresh | click | Width and height swap | apps/desktop/src/renderer/browser/browser-device-menu.tsx:72 |
| screen-menu.system | "System" (heading "Appearance") | menu-item | computer | click | Page follows the system appearance | apps/desktop/src/renderer/browser/browser-device-menu.tsx:86 |
| screen-menu.light | "Light" | menu-item | sun | click | Page draws light | apps/desktop/src/renderer/browser/browser-device-menu.tsx:86 |
| screen-menu.dark | "Dark" | menu-item | moon | click | Page draws dark | apps/desktop/src/renderer/browser/browser-device-menu.tsx:86 |

## Page comment popover
Source: `apps/desktop/src/renderer/browser/browser-comment.tsx#CommentPopover`
Opens from: a pick in Design Mode while Comment is on in the [Design bar].
States: empty (Add to Chat disabled and a press outside closes), written (a press outside keeps it open)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| page-comment.text | "Comment" (placeholder "Comment for the agent") | field | none | type; Cmd+Enter or Ctrl+Enter; Escape | Primary key and Enter adds it; Escape closes | apps/desktop/src/renderer/browser/browser-comment.tsx:38 |
| page-comment.cancel | "Cancel" | button | none | click | Popover closes and the page takes focus | apps/desktop/src/renderer/browser/browser-comment.tsx:55 |
| page-comment.send | "Add to Chat" | button | none | click | Pick and comment land in the chat composer | apps/desktop/src/renderer/browser/browser-comment.tsx:63 |

## Browser find bar
Source: `apps/desktop/src/renderer/browser/browser-find.tsx#FindBar`
Opens from: Cmd+F or Ctrl+F in the [Browser tab].
States: empty-query (no count), matches (text "{n} of {total}"), no-match (text "No matches" with stepping disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| browser-find.query | "Find in page" | field | none | type | Matches highlight on the page | apps/desktop/src/renderer/browser/browser-find.tsx:93 |
| browser-find.previous | "Previous match" | icon-button | arrow-up | click, Shift+Enter | Goes to the previous match | apps/desktop/src/renderer/browser/browser-find.tsx:129 |
| browser-find.next | "Next match" | icon-button | arrow-down | click, Enter | Goes to the next match | apps/desktop/src/renderer/browser/browser-find.tsx:137 |
| browser-find.close | "Close find" | icon-button | x | click, Escape | Bar closes and the page takes focus | apps/desktop/src/renderer/browser/browser-find.tsx:139 |

## Downloads bar
Source: `apps/desktop/src/renderer/browser/browser-downloads.tsx#DownloadsBar`
Opens from: a download started by a page in the [Browser tab].
States: running (spinner with "{size} of {size}"), completed (checkmark with the size), cancelled (x with "Cancelled"), failed (x with "Failed")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| downloads.cancel | "Cancel" (running) | button | none | click | Download stops and reads "Cancelled" | apps/desktop/src/renderer/browser/browser-downloads.tsx:92 |
| downloads.reveal | "Reveal in Finder" / "Reveal in File Explorer" / "Open Containing Folder" (completed) | icon-button | folder-open | click | System file manager shows the file | apps/desktop/src/renderer/browser/browser-downloads.tsx:107 |
| downloads.dismiss | "Dismiss {file}" (not running) | icon-button | x | click | Row leaves the bar | apps/desktop/src/renderer/browser/browser-downloads.tsx:116 |

## Visit history panel
Source: `apps/desktop/src/renderer/browser/browser-panel.tsx#BrowserPanel`
Opens from: Cmd+Y or Ctrl+H in the [Browser tab]. No button or menu row opens it.
States: empty (text "No pages visited yet"), ready (heading "Visit History" with the current page selected)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| visits.open | "{page title}" with its address | row | globe | click | Opens the page in this tab | apps/desktop/src/renderer/browser/browser-panel.tsx:822 |
| visits.remove | "Remove from history: {page title}" | icon-button | x | click | Row leaves the history | apps/desktop/src/renderer/browser/browser-panel.tsx:847 |
| visits.resize | "Resize side panel" | drag | none | drag, or Arrow keys, Home and End on the handle | Panel width changes | apps/desktop/src/renderer/workbench/side-panel.tsx:130 |

## Bookmark bar
Source: `apps/desktop/src/renderer/browser/browser-panel.tsx#BrowserPanel`
Opens from: Show Bookmark Bar in the [Browser actions menu].
States: not-bookmarked (button "Bookmark Page"), bookmarked (button "Remove Bookmark"), off-web (button disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| bookmarks.toggle | "Bookmark Page" / "Remove Bookmark" | button | none | click | Page joins or leaves the bar | apps/desktop/src/renderer/browser/browser-panel.tsx:732 |
| bookmarks.open | "{title}" | link | none | click | Opens the page in this tab | apps/desktop/src/renderer/browser/browser-panel.tsx:745 |
| bookmarks.remove | "Remove bookmark: {title}" | icon-button | x | click | Bookmark leaves the bar | apps/desktop/src/renderer/browser/browser-panel.tsx:759 |

## Browser sign-in dialog
Source: `apps/desktop/src/renderer/browser/browser-login.tsx#LoginDialog`
Opens from: a page in the [Browser tab] that asks for HTTP credentials.
States: with-realm (text ends "for “{realm}”."), plain (text "{host} asks for a username and password.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| browser-login.username | "Username" | field | none | type | Holds the name | apps/desktop/src/renderer/browser/browser-login.tsx:71 |
| browser-login.password | "Password" | field | none | type | Holds the password | apps/desktop/src/renderer/browser/browser-login.tsx:82 |
| browser-login.show-password | "Show password" | toggle | drawn by PasswordField | click | Password shows or hides | apps/desktop/src/renderer/browser/browser-login.tsx:78 |
| browser-login.cancel | "Cancel" | button | none | click, Escape | Dialog closes and the page stays signed out | apps/desktop/src/renderer/browser/browser-login.tsx:86 |
| browser-login.submit | "Sign In" | button | none | click, Enter | Dialog closes and the page loads with the credentials | apps/desktop/src/renderer/browser/browser-login.tsx:48 |

## Terminal tab
Source: `apps/desktop/src/renderer/terminal/terminal-panel.tsx#TerminalPanel`
Opens from: Terminal in the rail or the new tab menu, Ctrl+\`, Ctrl+Shift+\`, or a running command in the chat's jobs tray.
States: starting (blank screen), running (live screen), sized-elsewhere (notice "Sized for {device}"), failed (alert with the reason), exited (notice "Shell exited" or "Shell exited with code {n}"), job-running (notice "Working" and read-only output), job-done (notice "Done"), job-failed (notice "Failed"), stream-failed (alert with the reason), job-missing (notice "The server no longer has this job."), unavailable (console icon with "Terminal unavailable."), program-status (tab glyph for working or waiting or done or failed), job-tab-running (tab spinner labeled "Running"), start-failed (toast "Couldn't start terminal" and no tab opens), write-failed (toast "Couldn't write to terminal")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal.input | "Terminal input" (shell) / "Command output" (job, read-only) | field | none | type, paste | Keys go to the shell; a job ignores them | apps/desktop/src/renderer/terminal/terminal-input.ts:187 |
| terminal.fit | "Fit to Window" (sized-elsewhere state) | button | none | click | This window takes the terminal's size; typing does the same | apps/desktop/src/renderer/terminal/terminal-panel.tsx:108 |
| terminal.retry | "Try Again" (failed state) | button | none | click | Starts the shell again | apps/desktop/src/renderer/terminal/terminal-panel.tsx:117 |
| terminal.restart | "Restart Terminal" (exited state) | button | none | click | Starts a new shell in the same tab | apps/desktop/src/renderer/terminal/terminal-panel.tsx:130 |
| terminal.stop-job | "Stop Command" (job-running state) | button | none | click | Command stops; button shows loading | apps/desktop/src/renderer/terminal/terminal-panel.tsx:92 |
| terminal.retry-output | "Try Again" (job output could not be drawn) | button | none | click | Draws the output again | apps/desktop/src/renderer/terminal/terminal-panel.tsx:79 |
| terminal.reconnect | "Reconnect" (stream-failed state) | button | none | click | Output resumes | apps/desktop/src/renderer/terminal/terminal-panel.tsx:212 |
| terminal.copy-key | Copy selection | shortcut | none | Cmd+C, Ctrl+Shift+C | Selected text is copied, or toast "Couldn't copy selection" | apps/desktop/src/renderer/terminal/terminal-input.ts:66 |
| terminal.line-edit-keys | Line editing (macOS) | shortcut | none | Cmd+ArrowLeft, Cmd+ArrowRight, Cmd+Backspace, Alt+ArrowLeft, Alt+ArrowRight | Moves to a line end, deletes to the start, or moves by word | apps/desktop/src/renderer/terminal/terminal-input.ts:34 |
| terminal.select | Screen text | gesture | none | drag; add Alt for a rectangle; add Shift when a program uses the mouse | Text is selected | apps/desktop/src/renderer/terminal/terminal-pointer.ts:132 |
| terminal.link | Web address in the output | link | none | Cmd+click, Ctrl+click | Address opens in the system browser; it underlines on hover with the key held | apps/desktop/src/renderer/terminal/terminal-pointer.ts:135 |
| terminal.scroll | Screen | gesture | none | wheel | Scrollback moves, or the program receives the wheel | apps/desktop/src/renderer/terminal/terminal-pointer.ts:178 |
| terminal.scrollbar | Scrollbar | drag | none | drag, or press the track | Scrollback jumps to that place | apps/desktop/src/renderer/terminal/terminal-runtime.ts:349 |

## Close terminal dialog
Source: `apps/desktop/src/renderer/terminal/terminal-close-dialog.tsx#TerminalCloseDialog`
Opens from: closing a [Terminal tab] whose shell is running something.
States: confirming (text "This ends this shell session and any processes running in it."), closing (buttons disabled), error (the reason above the buttons)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal-close.cancel | "Cancel" | button | none | click, Escape | Dialog closes and the shell keeps running | apps/desktop/src/renderer/terminal/terminal-close-dialog.tsx:32 |
| terminal-close.confirm | "Close Terminal" | button | none | click | Shell ends and the tab closes | apps/desktop/src/renderer/terminal/terminal-close-dialog.tsx:33 |

## Nyte Code window
Source: `apps/desktop/src/renderer/code/app.tsx#App`
Opens from: "Open in Nyte Code" in the [Editor tab], or the Nyte Code half of the window switch in the main window.
States: sidebar-open (file views on the left), sidebar-closed (panes fill the window), connection-away (banner "The Nyte server is away: {reason}"), connection-refused (banner with the server's message), no-host (Open Folder and New Window and the window switch absent outside the desktop app), problems-open (see [Problems panel]), chat-open (see [Chat dock]), edits-to-review (see [Review edits])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code.switch-nyte | "Nyte" (group "Window"; tooltip with ⌃⇧1) | toggle | moon | click | Main window comes forward on the docked chat | apps/desktop/src/renderer/code/app.tsx:568 |
| code.view-files | "Files" (group "Sidebar views") | toggle | folder | click | Sidebar shows the [Code explorer] | apps/desktop/src/renderer/code/app.tsx:574 |
| code.view-search | "Search" | toggle | search | click | Sidebar shows the [Code search] | apps/desktop/src/renderer/code/app.tsx:574 |
| code.view-changes | "Changes" or "Changes ({n})" | toggle | git-branch | click | Sidebar shows the [Code changes] | apps/desktop/src/renderer/code/app.tsx:574 |
| code.workspace-menu | "{folder}" | button | chevron-down | click | Opens the [Workspace menu] | apps/desktop/src/renderer/code/app.tsx:595 |
| code.new-file | "New File" (Files view) | icon-button | file-add | click | Opens the [Explorer name bar] | apps/desktop/src/renderer/code/app.tsx:632 |
| code.new-folder | "New Folder" (Files view) | icon-button | folder-add | click | Opens the [Explorer name bar] | apps/desktop/src/renderer/code/app.tsx:640 |
| code.retry-connection | "Retry" (connection-away and connection-refused states) | button | none | click | Connects to the server again | apps/desktop/src/renderer/code/app.tsx:649 |
| code.toggle-sidebar | "Show sidebar" / "Hide sidebar" (tooltip "Show Sidebar" / "Hide Sidebar") | toggle | PanelToggleIcon left | click | Sidebar slides open or closed | apps/desktop/src/renderer/code/app.tsx:848 |
| code.resize-sidebar | "Resize sidebar" | drag | none | drag; Arrow keys, Home, End; double-click resets | Sidebar width changes between 250 and 420 | apps/desktop/src/renderer/code/sidebar.tsx:62 |
| code.palette-key | Command menu | shortcut | none | Cmd+K, Shift+Cmd+P, Ctrl+K, Ctrl+Shift+P | Opens the [Command menu] on Commands | apps/desktop/src/renderer/code/app-commands.ts:197 |
| code.quick-open-key | Quick open | shortcut | none | Cmd+P, Ctrl+P | Opens the [Command menu] on Files | apps/desktop/src/renderer/code/app-commands.ts:198 |
| code.symbol-key | Go to symbol | shortcut | none | Shift+Cmd+O, Ctrl+Shift+O | Opens the [Command menu] on Symbols | apps/desktop/src/renderer/code/app-commands.ts:193 |
| code.workspace-symbol-key | Go to symbol in workspace | shortcut | none | Cmd+T, Ctrl+T | Opens the [Command menu] on Workspace Symbols | apps/desktop/src/renderer/code/app-commands.ts:194 |
| code.line-key | Go to line | shortcut | none | Ctrl+G | Opens the [Command menu] on Go to Line | apps/desktop/src/renderer/code/app-commands.ts:182 |
| code.sidebar-key | Toggle sidebar | shortcut | none | Cmd+B, Ctrl+B | Sidebar slides open or closed | apps/desktop/src/renderer/code/app-commands.ts:199 |
| code.search-key | Search in folder | shortcut | none | Shift+Cmd+F, Ctrl+Shift+F | Sidebar shows the [Code search]; its field is not focused | apps/desktop/src/renderer/code/app-commands.ts:200 |
| code.find-key | Find | shortcut | none | Cmd+F, Ctrl+F | Opens the [Code find bar] | apps/desktop/src/renderer/code/app-commands.ts:204 |
| code.replace-key | Find and replace | shortcut | none | Cmd+Alt+F, Ctrl+Alt+F | Opens the [Code find bar] with its replace row | apps/desktop/src/renderer/code/app-commands.ts:201 |
| code.new-file-key | New file | shortcut | none | Cmd+N, Ctrl+N | Opens the [Explorer name bar] | apps/desktop/src/renderer/code/app-commands.ts:192 |
| code.new-window-key | New window | shortcut | none | Shift+Cmd+N, Ctrl+Shift+N | Another Nyte Code window opens | apps/desktop/src/renderer/code/app-commands.ts:191 |
| code.open-folder-key | Open folder | shortcut | none | Cmd+O, Ctrl+O | Native folder picker; the window switches folder | apps/desktop/src/renderer/code/app-commands.ts:195 |
| code.close-tab-key | Close tab | shortcut | none | Cmd+W, Ctrl+W | Front tab closes; with no tab the window default applies | apps/desktop/src/renderer/code/app-commands.ts:206 |
| code.split-key | Split right | shortcut | none | Cmd+\\, Ctrl+\\ | Pane splits | apps/desktop/src/renderer/code/app-commands.ts:205 |
| code.terminal-key | Toggle terminal | shortcut | none | Ctrl+\` | Shows or hides every [Code terminal] | apps/desktop/src/renderer/code/app-commands.ts:169 |
| code.new-terminal-key | New terminal | shortcut | none | Ctrl+Shift+\` | Opens another [Code terminal] | apps/desktop/src/renderer/code/app-commands.ts:179 |
| code.chat-key | Toggle chat | shortcut | none | Cmd+Alt+B, Ctrl+Alt+B | Shows or hides the [Chat dock] | apps/desktop/src/renderer/code/app-commands.ts:186 |
| code.problems-key | Toggle problems | shortcut | none | Shift+Cmd+M, Ctrl+Shift+M | Shows or hides the [Problems panel] | apps/desktop/src/renderer/code/app-commands.ts:196 |
| code.settings-key | Settings | shortcut | none | Cmd+comma, Ctrl+comma | Opens the Settings window | apps/desktop/src/renderer/code/app-commands.ts:190 |
| code.review-next-key | Next or previous edit | shortcut | none | F7, Shift+F7 | Goes to the next or previous agent edit, across files | apps/desktop/src/renderer/code/app-commands.ts:155 |
| code.review-keep-key | Keep edit | shortcut | none | Cmd+Y, Ctrl+Y | Keeps the edit at the caret | apps/desktop/src/renderer/code/app-commands.ts:187 |
| code.review-undo-key | Undo edit | shortcut | none | Cmd+Alt+N, Ctrl+Alt+N | Undoes the edit at the caret | apps/desktop/src/renderer/code/app-commands.ts:188 |
| code.review-comment-key | Comment on selection | shortcut | none | Shift+Cmd+L, Ctrl+Shift+L | Opens the [Diff comment box] at the selection | apps/desktop/src/renderer/code/app-commands.ts:189 |

## Workspace menu
Source: `apps/desktop/src/renderer/code/app.tsx#App`
Opens from: the folder name in the [Nyte Code window] sidebar.
States: no-host (Open Folder… absent)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| workspace-menu.open-folder | "Open Folder…" (⌘O) | menu-item | folder-open | click | Native folder picker; the window switches folder | apps/desktop/src/renderer/code/app.tsx:609 |
| workspace-menu.commands | "Command Menu" (⌘K) | menu-item | command | click | Opens the [Command menu] | apps/desktop/src/renderer/code/app.tsx:616 |
| workspace-menu.settings | "Settings…" (⌘,) | menu-item | settings | click | Opens the Settings window | apps/desktop/src/renderer/code/app.tsx:619 |

## Code explorer
Source: `apps/desktop/src/renderer/code/explorer.tsx#Explorer`
Opens from: Files in the [Nyte Code window] sidebar.
States: loading (tree empty until the folder is listed), error (alert with the reason), ready (tree with git colors), naming (see [Explorer name bar]), move-warning (toast "Moved {name}, but some references weren’t updated"), move-failed (toast "Couldn't move {name}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-explorer.open | "{file}" | row | file icon from the tree | click, Enter | Opens the file as a preview tab | apps/desktop/src/renderer/code/explorer.tsx:424 |
| code-explorer.open-split | "{file}" | gesture | none | Alt+click | Opens the file in a split on the right | apps/desktop/src/renderer/code/explorer.tsx:428 |
| code-explorer.open-pinned | "{file}" | gesture | none | double-click | Opens the file as a permanent tab | apps/desktop/src/renderer/code/explorer.tsx:431 |
| code-explorer.toggle-folder | "{folder}" | row | chevron from the tree | click | Folder folds or unfolds; remembered | apps/desktop/src/renderer/code/explorer.tsx:216 |
| code-explorer.move | "{file}" or "{folder}" | drag | none | drag onto a folder | Entry moves there and tabs follow | apps/desktop/src/renderer/code/explorer.tsx:224 |
| code-explorer.rename-key | Rename | shortcut | none | F2 | Opens the [Explorer name bar] for the focused row | apps/desktop/src/renderer/code/explorer.tsx:368 |
| code-explorer.menu | "Explorer actions" | gesture | none | right click on a row or empty space | Opens the [Explorer actions menu] | apps/desktop/src/renderer/code/explorer.tsx:418 |

## Explorer actions menu
Source: `apps/desktop/src/renderer/code/explorer.tsx#Explorer`
Opens from: right click in the [Code explorer].
States: file (all entry rows), folder (Open in Split Right absent), empty-space (only New File and New Folder and Copy Full Path and Collapse Folders), confirm-off (label "Delete" after "Don't ask again" was chosen)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| explorer-menu.split | "Open in Split Right" | context-item | split-right | click | Opens the file in a split on the right | apps/desktop/src/renderer/code/explorer.tsx:458 |
| explorer-menu.new-file | "New File…" | context-item | file-add | click | Opens the [Explorer name bar] in that folder | apps/desktop/src/renderer/code/explorer.tsx:470 |
| explorer-menu.new-folder | "New Folder…" | context-item | folder-add | click | Opens the [Explorer name bar] in that folder | apps/desktop/src/renderer/code/explorer.tsx:479 |
| explorer-menu.rename | "Rename…" (F2) | context-item | pencil | click | Opens the [Explorer name bar] with the name | apps/desktop/src/renderer/code/explorer.tsx:492 |
| explorer-menu.copy-relative | "Copy Relative Path" | context-item | copy | click | Relative path is copied | apps/desktop/src/renderer/code/explorer.tsx:500 |
| explorer-menu.copy-full | "Copy Full Path" | context-item | none, copy on empty space | click | Full path is copied | apps/desktop/src/renderer/code/explorer.tsx:503 |
| explorer-menu.delete | "Delete…" / "Delete" | context-item | trash | click | Opens the [Delete entry dialog], or deletes at once when confirmation is off | apps/desktop/src/renderer/code/explorer.tsx:510 |
| explorer-menu.collapse | "Collapse Folders" (empty space only) | context-item | collapse | click | Every folder folds | apps/desktop/src/renderer/code/explorer.tsx:532 |

## Explorer name bar
Source: `apps/desktop/src/renderer/code/explorer-actions.tsx#ExplorerActionBar`
Opens from: New File, New Folder, or Rename in the [Nyte Code window].
States: new-file (heading "New File" with placeholder "filename.ts"), new-folder (heading "New Folder" with placeholder "folder-name"), rename (heading "Rename" with the name selected up to its extension), busy (field read-only and the confirm button spins), error (text such as "Enter a file name." or the server's reason)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| name-bar.name | "New file path" / "New folder path" / "New name" | field | none | type; Enter; Escape | Enter confirms; Escape cancels | apps/desktop/src/renderer/code/explorer-actions.tsx:277 |
| name-bar.confirm | "Confirm New File" / "Confirm New Folder" / "Confirm Rename" | icon-button | checkmark | click | Creates and opens the file, creates the folder, or renames | apps/desktop/src/renderer/code/explorer-actions.tsx:300 |
| name-bar.cancel | "Cancel" | icon-button | x | click | Bar closes | apps/desktop/src/renderer/code/explorer-actions.tsx:256 |

## Delete entry dialog
Source: `apps/desktop/src/renderer/code/explorer-actions.tsx#ExplorerDeleteDialog`
Opens from: "Delete…" in the [Explorer actions menu].
States: file (text "Move “{path}” to the Trash?"), folder (text "Move “{path}” and its contents to the Trash?"), failed (dialog already closed; toast "Couldn’t delete {name}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| delete-entry.dont-ask | "Don't ask again" | toggle | checkbox | click | Later deletes skip this dialog | apps/desktop/src/renderer/code/explorer-actions.tsx:346 |
| delete-entry.cancel | "Cancel" | button | none | click, Escape | Dialog closes and nothing changes | apps/desktop/src/renderer/code/explorer-actions.tsx:346 |
| delete-entry.confirm | "Delete" (title "Delete {name}?") | button | none | click | Entry goes to the Trash and its tabs close | apps/desktop/src/renderer/code/explorer-actions.tsx:358 |

## Editor pane
Source: `apps/desktop/src/renderer/code/editor.tsx#EditorPane`
Opens from: always in the center of the [Nyte Code window]; more panes come from splitting.
States: empty (text "Open a file from the explorer."), preview-tab (italic name), unsaved (yellow dot), has-errors (red dot), to-review (text "{n} to review" in the tab), deleted (name struck through with "deleted"), diff-tab (text "diff" in the tab), conflict (banner "The file changed on disk under your unsaved changes."), maximized (split buttons hide and Restore Pane shows), split (Maximize Pane and Close Pane show), pane-limit (split buttons disabled), dragging (tab dims with a floating copy and an insertion line or tinted drop zone), tab-error (text "{tab} encountered an error")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pane.select-tab | "{file}", "{file} diff" or "{terminal}" | tab | FileTypeIcon, console for a terminal | click | Shows that tab | apps/desktop/src/renderer/code/editor.tsx:246 |
| pane.pin-tab | "{file}" | gesture | none | double-click on a preview tab or its content | Tab becomes permanent | apps/desktop/src/renderer/code/editor.tsx:290 |
| pane.close-tab | "Close {path}" | icon-button | x | click, middle click on the tab | Tab closes with no confirmation; closing a terminal ends its shell | apps/desktop/src/renderer/code/editor.tsx:339 |
| pane.drag-tab | "{file}" | drag | none | drag within the strip or to another pane | Tab moves, joins a pane, or splits at an edge; Escape cancels | apps/desktop/src/renderer/code/tab-drag.ts:305 |
| pane.tear-off | "{file}" (files and diffs only) | drag | none | drag out of the window | Tab opens in a new or another Nyte Code window | apps/desktop/src/renderer/code/tab-drag.ts:444 |
| pane.open-file | "Open File" (empty state) | button | file | click | Opens the [Command menu] on Files | apps/desktop/src/renderer/code/editor.tsx:546 |
| pane.diff-unified | "Unified" (group "Diff view mode") | toggle | none | click | Diff draws in one column | apps/desktop/src/renderer/code/editor.tsx:361 |
| pane.diff-split | "Split" | toggle | none | click | Diff draws in two columns | apps/desktop/src/renderer/code/editor.tsx:361 |
| pane.open-editable | "Open Editable File" (diff tab) | icon-button | file-text | click | Opens the file itself | apps/desktop/src/renderer/code/editor.tsx:377 |
| pane.markdown-document | "Document" (group "Markdown view") | toggle | none | click | Rich document view replaces the source | apps/desktop/src/renderer/code/editor.tsx:389 |
| pane.markdown-source | "Source" | toggle | none | click | Source replaces the document view | apps/desktop/src/renderer/code/editor.tsx:389 |
| pane.markdown-key | Switch Markdown view | shortcut | none | Shift+Cmd+V, Ctrl+Shift+V | Swaps document and source | apps/desktop/src/renderer/code/editor.tsx:218 |
| pane.view-diff | "View Diff for {file}" (changed files) | icon-button | diff | click | Opens the [Diff document] | apps/desktop/src/renderer/code/editor.tsx:413 |
| pane.split-right | "Split Right" (⌘\\) | icon-button | SplitPreviewIcon right | click | New empty pane on the right; a terminal pane splits into a new terminal | apps/desktop/src/renderer/code/editor.tsx:424 |
| pane.split-down | "Split Down" | icon-button | SplitPreviewIcon down | click | New pane below | apps/desktop/src/renderer/code/editor.tsx:424 |
| pane.maximize | "Maximize Pane" / "Restore Pane" | icon-button | expand / minimize | click | Pane fills the stage, or returns; Escape also restores | apps/desktop/src/renderer/code/editor.tsx:433 |
| pane.close | "Close Pane" | icon-button | x | click | Pane closes | apps/desktop/src/renderer/code/editor.tsx:440 |
| pane.toggle-terminal | "Show terminal" / "Hide terminal" (tooltip "Show Terminal" / "Hide Terminal") | toggle | PanelToggleIcon bottom | click | Shows or hides every [Code terminal] | apps/desktop/src/renderer/code/editor.tsx:453 |
| pane.toggle-chat | "Show chat" / "Hide chat" (tooltip "Show Chat" / "Hide Chat") | toggle | PanelToggleIcon right | click | Shows or hides the [Chat dock] | apps/desktop/src/renderer/code/editor.tsx:474 |
| pane.save-key | Save | shortcut | none | Cmd+S, Ctrl+S | Saves the file | apps/desktop/src/renderer/code/editor.tsx:233 |
| pane.conflict-keep | "Keep Mine" | button | none | click | Your text overwrites the file | apps/desktop/src/renderer/code/editor.tsx:503 |
| pane.conflict-merge | "Merge" | button | none | click | Disk changes merge into your text | apps/desktop/src/renderer/code/editor.tsx:509 |
| pane.conflict-take | "Take the File's" | button | none | click | Your text is replaced by the file | apps/desktop/src/renderer/code/editor.tsx:522 |
| pane.reload-tab | "Reload Tab" (tab-error state) | button | none | click | Tab draws again | apps/desktop/src/renderer/code/tab-boundary.tsx:63 |
| pane.close-broken-tab | "Close Tab" (tab-error state) | button | none | click | Tab closes | apps/desktop/src/renderer/code/tab-boundary.tsx:67 |
| pane.resize | "Resize editor panes" | drag | none | drag; Arrow keys, Home, End; double-click evens the sizes | Neighboring panes resize | apps/desktop/src/renderer/layout/pane-layout.tsx:538 |
| pane.focus-key | Next or previous pane | shortcut | none | F6, Shift+F6 | Focus moves to the next or previous pane | apps/desktop/src/renderer/layout/pane-layout.tsx:233 |

## Code document
Source: `apps/desktop/src/renderer/code/document.tsx#DocumentView`
Opens from: a file tab in an [Editor pane].
States: loading (text "Loading…"), error (path and reason), source (editor with language colors), markdown-document (rich text view), edits-to-review (see [Review edits])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-document.edit | File text | field | none | type | Edits the file, marks it unsaved, and pins a preview tab; keys follow [Code intelligence] | apps/desktop/src/renderer/code/document.tsx:532 |
| code-document.retry | "Try Again" (error state) | button | none | click | Opens the file again | apps/desktop/src/renderer/code/document.tsx:272 |
| code-document.markdown-link | Link in a Markdown document | link | none | click, or Cmd+click while editable | Opens a file in the folder, or a web page in the system browser; a file outside the folder does nothing | apps/desktop/src/renderer/code/document.tsx:288 |

## Code breadcrumbs
Source: `apps/desktop/src/renderer/code/breadcrumbs.tsx#Breadcrumbs`
Opens from: above a [Code document].
States: folders (one crumb per folder), symbol (last crumb names the symbol at the caret), empty-folder (disabled row "No Files in Folder"), no-siblings (disabled row "No Sibling Files")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-crumbs.folder | "{folder}" | button | none | click | Menu lists up to 80 files in that folder | apps/desktop/src/renderer/code/breadcrumbs.tsx:129 |
| code-crumbs.file | "{file}" | button | FileTypeIcon | click | Menu lists the files beside this one | apps/desktop/src/renderer/code/breadcrumbs.tsx:197 |
| code-crumbs.pick-file | "{file}" | menu-item | FileTypeIcon | click | Opens that file in this pane | apps/desktop/src/renderer/code/breadcrumbs.tsx:167 |
| code-crumbs.symbol | "{symbol}" | button | SymbolKindGlyph | click | Menu lists every symbol in the file | apps/desktop/src/renderer/code/breadcrumbs.tsx:228 |
| code-crumbs.pick-symbol | "{symbol}" with its line | menu-item | SymbolKindGlyph | click | Editor goes to that symbol | apps/desktop/src/renderer/code/breadcrumbs.tsx:241 |

## Review edits
Source: `apps/desktop/src/renderer/code/review-view.tsx#FileReviewBar`
Opens from: a [Code document] an agent has edited, or "{n} Files to Review" in the [Status bar]. The inline toolbar is `apps/desktop/src/renderer/code/review-view.tsx#ReviewAnnotation`.
States: position (text "Edit {n} of {total}"), done (text "No edits left"), too-large (text "Too large to show its edits" and Undo File absent), one-edit (stepping disabled), hunk-active (inline toolbar on the hovered edit or the one at the caret), removed-lines (removed text drawn above the new lines), busy (file buttons disabled and the inline toolbar hidden), conflict (toast "The file changed while you reviewed it"), edit-moved (toast "The file changed under this edit"), failed (toast "Couldn’t finish the review")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| review.previous | "Previous Edit" | icon-button | arrow-up | click | Goes to the previous edit, opening its file if needed | apps/desktop/src/renderer/code/review-view.tsx:204 |
| review.next | "Next Edit" | icon-button | arrow-down | click | Goes to the next edit, opening its file if needed | apps/desktop/src/renderer/code/review-view.tsx:212 |
| review.undo-file | "Undo File" | button | none | click | Every edit is undone and saved; a file the agent created is deleted and its tab closes | apps/desktop/src/renderer/code/review-view.tsx:217 |
| review.keep-file | "Keep File" | button | none | click | Every edit is kept and the bar leaves | apps/desktop/src/renderer/code/review-view.tsx:226 |
| review.comment | "Comment" (toolbar "Review this edit") | icon-button | pencil | click | Opens the [Diff comment box] on this edit | apps/desktop/src/renderer/code/review-view.tsx:119 |
| review.undo | "Undo" | button | none | click | This edit is undone and saved | apps/desktop/src/renderer/code/review-view.tsx:121 |
| review.keep | "Keep" | button | none | click | This edit is kept and its color clears | apps/desktop/src/renderer/code/review-view.tsx:124 |

## Diff document
Source: `apps/desktop/src/renderer/code/diff-document.tsx#DiffDocumentView`
Opens from: "View Diff for {file}", View Diff, or a file in the [Code changes].
States: loading (text "Loading diff…"), empty (text "No uncommitted changes in {path}."), binary (text "Binary file diff cannot be displayed for {path}."), error (the reason), ready (read-only diff)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| diff-document.open-file | "Open File" (empty state) | button | none | click | Opens the file itself | apps/desktop/src/renderer/code/diff-document.tsx:192 |
| diff-document.retry | "Try Again" (error state) | button | none | click | Reads the diff again | apps/desktop/src/renderer/code/diff-document.tsx:211 |

## Code find bar
Source: `apps/desktop/src/renderer/code/find-bar.tsx#FindBar`
Opens from: Cmd+F or Cmd+Alt+F with a file in front in the [Nyte Code window].
States: find (one row), replace (second row), matches (text "{n} of {total}"), no-results (text "No results" with stepping and replacing disabled), invalid-pattern (text "Invalid pattern"), prefilled (starts with the selected text), document-view (hidden while a Markdown document shows)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-find.toggle-replace | "Toggle replace" | icon-button | chevron-right / chevron-down | click, Cmd+Alt+F, Ctrl+Alt+F | Shows or hides the replace row | apps/desktop/src/renderer/code/find-bar.tsx:326 |
| code-find.query | "Find in file" (placeholder "Find") | field | none | type | Nearest match is selected | apps/desktop/src/renderer/code/find-bar.tsx:338 |
| code-find.case | "Match case" | toggle | text glyph Aa | click | Search becomes case-sensitive | apps/desktop/src/renderer/code/find-bar.tsx:363 |
| code-find.word | "Match whole word" | toggle | text glyph ab | click | Search matches whole words | apps/desktop/src/renderer/code/find-bar.tsx:363 |
| code-find.regex | "Use regular expression" | toggle | text glyph .* | click | Query is read as a pattern | apps/desktop/src/renderer/code/find-bar.tsx:363 |
| code-find.previous | "Previous match" | icon-button | arrow-up | click, Shift+Enter | Goes to the previous match | apps/desktop/src/renderer/code/find-bar.tsx:381 |
| code-find.next | "Next match" | icon-button | arrow-down | click, Enter | Goes to the next match | apps/desktop/src/renderer/code/find-bar.tsx:390 |
| code-find.close | "Close find" | icon-button | x | click, Escape | Bar closes and the editor takes focus | apps/desktop/src/renderer/code/find-bar.tsx:398 |
| code-find.replace-text | "Replace" | field | none | type; Enter; Cmd+Enter or Ctrl+Enter | Enter replaces one; with the primary key replaces all | apps/desktop/src/renderer/code/find-bar.tsx:451 |
| code-find.replace-one | "Replace" | button | none | click | Replaces the current match | apps/desktop/src/renderer/code/find-bar.tsx:461 |
| code-find.replace-all | "Replace All" | button | none | click | Replaces every match | apps/desktop/src/renderer/code/find-bar.tsx:464 |

## Command menu
Source: `apps/desktop/src/renderer/code/command-menu.tsx#CommandMenu`
Opens from: Cmd+K, Cmd+P, the [Workspace menu], the caret position in the [Status bar], or "Open File" in an empty [Editor pane].
States: commands (grouped as Workspace, Navigation, Editor, Review, Layout, Application), files (up to 50 matches), symbols (symbols of the open file), workspace (project symbols), line (one row), commands-empty (text "No commands match “{query}”"), files-loading (text "Loading files…"), files-empty (text "No files in this folder" or "No files match “{query}”"), symbols-empty (text "No symbols in this file" or "No symbols match “{query}”"), workspace-idle (text "Type the name of a symbol"), workspace-searching (text "Searching…"), workspace-empty (text "No symbols in the project match “{query}”"), workspace-error (text "Open a source file to search its project's symbols" or the reason), line-hint (text "Type a line number from 1 to {n}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| command.query | "Run a command", "Open a file", "Go to symbol", "Search symbols in the project" or "Go to line (e.g. :42 or :42:10)" | field | none | type; Escape | Rows filter; ">", "@", "#" and ":" change mode; Escape closes | apps/desktop/src/renderer/code/command-menu.tsx:402 |
| command.tab-commands | "Commands" | tab | none | click | Lists commands | apps/desktop/src/renderer/code/command-menu.tsx:422 |
| command.tab-files | "Files" | tab | none | click | Lists files | apps/desktop/src/renderer/code/command-menu.tsx:422 |
| command.tab-symbols | "Symbols" | tab | none | click | Lists symbols of the open file | apps/desktop/src/renderer/code/command-menu.tsx:422 |
| command.tab-workspace | "Workspace Symbols" | tab | none | click | Searches symbols in the project | apps/desktop/src/renderer/code/command-menu.tsx:422 |
| command.tab-line | "Go to Line" | tab | none | click | Asks for a line number | apps/desktop/src/renderer/code/command-menu.tsx:422 |
| command.file | "{file}" with its folder | row | FileTypeIcon | click, Enter; Alt+click for a split | Opens the file | apps/desktop/src/renderer/code/command-menu.tsx:476 |
| command.symbol | "{symbol}" with "{kind} · line {n}" | row | SymbolKindGlyph | click, Enter | Goes to the symbol | apps/desktop/src/renderer/code/command-menu.tsx:488 |
| command.workspace-symbol | "{symbol}" with "{path}:{line}" | row | SymbolKindGlyph | click, Enter; Alt+click for a split | Opens the file at the symbol | apps/desktop/src/renderer/code/command-menu.tsx:500 |
| command.line | "Go to line {n}" or "Go to line {n}, column {n}" | row | chevron-right | click, Enter | Goes to the line | apps/desktop/src/renderer/code/command-menu.tsx:512 |
| command.new-window | "New Window" | row | window-app | click, Enter | Another Nyte Code window opens | apps/desktop/src/renderer/code/app-commands.ts:234 |
| command.open-folder | "Open Folder…" | row | folder-open | click, Enter | Native folder picker | apps/desktop/src/renderer/code/app-commands.ts:238 |
| command.open-nyte | "Switch to Nyte" | row | moon | click, Enter | Main window comes forward | apps/desktop/src/renderer/code/app-commands.ts:239 |
| command.new-file | "New File…" | row | file-add | click, Enter | Opens the [Explorer name bar] | apps/desktop/src/renderer/code/app-commands.ts:244 |
| command.new-folder | "New Folder…" | row | folder-add | click, Enter | Opens the [Explorer name bar] | apps/desktop/src/renderer/code/app-commands.ts:245 |
| command.search | "Search in Folder" | row | search | click, Enter | Sidebar shows the [Code search] | apps/desktop/src/renderer/code/app-commands.ts:246 |
| command.files | "Show Files" | row | folder | click, Enter | Sidebar shows the [Code explorer] | apps/desktop/src/renderer/code/app-commands.ts:247 |
| command.changes | "Show Changes" | row | git-branch | click, Enter | Sidebar shows the [Code changes] | apps/desktop/src/renderer/code/app-commands.ts:248 |
| command.outline | "Show Outline" | row | list | click, Enter | Sidebar shows the [Code outline] open | apps/desktop/src/renderer/code/app-commands.ts:249 |
| command.go-workspace-symbol | "Go to Symbol in Workspace…" | row | search | click, Enter | Menu reopens on Workspace Symbols | apps/desktop/src/renderer/code/app-commands.ts:250 |
| command.save | "Save File" (file tab) | row | checkmark | click, Enter | Saves the file | apps/desktop/src/renderer/code/app-commands.ts:255 |
| command.find | "Find in File" (file tab) | row | search | click, Enter | Opens the [Code find bar] | apps/desktop/src/renderer/code/app-commands.ts:256 |
| command.format | "Format Document" (file tab) | row | sparkle | click, Enter | Reformats the file | apps/desktop/src/renderer/code/app-commands.ts:257 |
| command.rename-symbol | "Rename Symbol" (file tab) | row | pencil | click, Enter | Opens the [Rename symbol popover] | apps/desktop/src/renderer/code/app-commands.ts:258 |
| command.parameter-hints | "Trigger Parameter Hints" (file tab) | row | brackets | click, Enter | Opens [Parameter hints] | apps/desktop/src/renderer/code/app-commands.ts:259 |
| command.definition | "Go to Definition" (file tab) | row | arrow-right | click, Enter | Goes there, or opens the [Locations menu] | apps/desktop/src/renderer/code/app-commands.ts:260 |
| command.type-definition | "Go to Type Definition" (file tab) | row | code-brackets | click, Enter | Goes there, or opens the [Locations menu] | apps/desktop/src/renderer/code/app-commands.ts:261 |
| command.implementation | "Go to Implementations" (file tab) | row | layers | click, Enter | Goes there, or opens the [Locations menu] | apps/desktop/src/renderer/code/app-commands.ts:262 |
| command.references | "Find All References" (file tab) | row | search | click, Enter | Opens the [Locations menu] | apps/desktop/src/renderer/code/app-commands.ts:263 |
| command.call-hierarchy | "Show Call Hierarchy" (file tab) | row | fork | click, Enter | Opens the [Call hierarchy menu] | apps/desktop/src/renderer/code/app-commands.ts:264 |
| command.quick-fix | "Quick Fix…" (file tab) | row | lightbulb | click, Enter | Opens the [Code actions menu] | apps/desktop/src/renderer/code/app-commands.ts:265 |
| command.view-diff | "View Diff" (changed file) | row | diff | click, Enter | Opens the [Diff document] | apps/desktop/src/renderer/code/app-commands.ts:268 |
| command.review-comment | "Comment on Selection" (file tab) | row | pencil | click, Enter | Opens the [Diff comment box] | apps/desktop/src/renderer/code/app-commands.ts:270 |
| command.review-keep | "Keep Edit" (edits to review) | row | checkmark | click, Enter | Keeps the edit at the caret | apps/desktop/src/renderer/code/app-commands.ts:273 |
| command.review-undo | "Undo Edit" (edits to review) | row | x | click, Enter | Undoes the edit at the caret | apps/desktop/src/renderer/code/app-commands.ts:274 |
| command.open-editable | "Open Editable File" (diff tab) | row | file-text | click, Enter | Opens the file itself | apps/desktop/src/renderer/code/app-commands.ts:278 |
| command.close-tab | "Close Tab" (any tab) | row | x | click, Enter | Front tab closes | apps/desktop/src/renderer/code/app-commands.ts:281 |
| command.review-next | "Next Edit to Review" (edits to review) | row | arrow-down | click, Enter | Goes to the next edit | apps/desktop/src/renderer/code/app-commands.ts:285 |
| command.review-previous | "Previous Edit to Review" (edits to review) | row | arrow-up | click, Enter | Goes to the previous edit | apps/desktop/src/renderer/code/app-commands.ts:286 |
| command.review-keep-all | "Keep All Edits" (edits to review) | row | checkmark | click, Enter | Every edit in every file is kept with no confirmation, or toast "Couldn’t keep the edits" | apps/desktop/src/renderer/code/app-commands.ts:287 |
| command.split-right | "Split Right" | row | split-right | click, Enter | Pane splits to the right | apps/desktop/src/renderer/code/app-commands.ts:293 |
| command.split-down | "Split Down" | row | split-down | click, Enter | Pane splits below | apps/desktop/src/renderer/code/app-commands.ts:294 |
| command.zoom-pane | "Zoom Pane" / "Restore Pane" (two or more panes) | row | expand / minimize | click, Enter | Pane fills the stage, or returns | apps/desktop/src/renderer/code/app-commands.ts:300 |
| command.close-pane | "Close Pane" (two or more panes) | row | x | click, Enter | Pane closes | apps/desktop/src/renderer/code/app-commands.ts:305 |
| command.toggle-sidebar | "Hide Sidebar" / "Show Sidebar" | row | panel-left | click, Enter | Sidebar slides open or closed | apps/desktop/src/renderer/code/app-commands.ts:311 |
| command.toggle-terminal | "Toggle Terminal" | row | panel-bottom | click, Enter | Shows or hides every [Code terminal] | apps/desktop/src/renderer/code/app-commands.ts:317 |
| command.toggle-chat | "Hide Chat" / "Show Chat" | row | panel-right | click, Enter | Shows or hides the [Chat dock] | apps/desktop/src/renderer/code/app-commands.ts:319 |
| command.new-terminal | "New Terminal" | row | console | click, Enter | Opens another [Code terminal] | apps/desktop/src/renderer/code/app-commands.ts:325 |
| command.toggle-problems | "Toggle Problems" | row | triangle-alert | click, Enter | Shows or hides the [Problems panel] | apps/desktop/src/renderer/code/app-commands.ts:326 |
| command.settings | "Settings…" | row | settings | click, Enter | Opens the Settings window | apps/desktop/src/renderer/code/app-commands.ts:327 |

## Code search
Source: `apps/desktop/src/renderer/code/search-panel.tsx#SearchPanel`
Opens from: Search in the [Nyte Code window] sidebar.
States: idle (controls only), searching (text "Searching…" while results stream), results (text "{n} results in {n} files"), limited (count ends with "+" at 400), no-match (text "No results for “{query}”."), error (alert with the reason)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-search.query | "Search files" (placeholder "Search") | field | none | type | Results stream in after 120 ms | apps/desktop/src/renderer/code/search-panel.tsx:198 |
| code-search.case | "Match case" | toggle | text glyph Aa | click | Search runs again with case | apps/desktop/src/renderer/code/search-panel.tsx:209 |
| code-search.word | "Match whole word" | toggle | text glyph ab | click | Search runs again on whole words | apps/desktop/src/renderer/code/search-panel.tsx:209 |
| code-search.regex | "Use regular expression" | toggle | text glyph .* | click | Search runs again as a pattern | apps/desktop/src/renderer/code/search-panel.tsx:209 |
| code-search.details | "Toggle search details" | icon-button | more-horizontal | click | Shows or hides the two glob fields | apps/desktop/src/renderer/code/search-panel.tsx:224 |
| code-search.include | "Files to include" | field | none | type globs split by commas | Search runs again | apps/desktop/src/renderer/code/search-panel.tsx:236 |
| code-search.exclude | "Files to exclude" | field | none | type globs split by commas | Search runs again | apps/desktop/src/renderer/code/search-panel.tsx:245 |
| code-search.result | "{path} line {n}" | row | none | click; Alt+click for a split; double-click for a permanent tab | Opens the file at the line | apps/desktop/src/renderer/code/search-panel.tsx:288 |

## Code changes
Source: `apps/desktop/src/renderer/code/changes-panel.tsx#ChangesPanel`
Opens from: Changes in the [Nyte Code window] sidebar.
States: not-a-repository (text "Not a git repository."), clean (text "Working tree clean."), ready (files with letters U and A and D and R and M), ahead (Push button and ↑ count), behind (↓ count), staged (commit button reads "Commit {n} staged"), committing (field read-only and button loading), error (alert with the reason)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-changes.push | "Push ↑{n}" (commits ahead) | button | arrow-up | click | Branch is pushed; button shows loading | apps/desktop/src/renderer/code/changes-panel.tsx:192 |
| code-changes.message | "Commit message" (placeholder "Message (⌘↵ to commit)") | field | none | type; Cmd+Enter; Ctrl+Enter | Primary key and Enter commits | apps/desktop/src/renderer/code/changes-panel.tsx:201 |
| code-changes.commit | "Commit {n} files" / "Commit {n} staged" | button | none | click | Commits the staged files, or every file when none is staged | apps/desktop/src/renderer/code/changes-panel.tsx:221 |
| code-changes.stage | "Stage {path}" | toggle | checkbox | click | File is staged or unstaged | apps/desktop/src/renderer/code/changes-panel.tsx:257 |
| code-changes.open | "Open diff for {path}" | row | FileTypeIcon | click; Alt+click for a split; double-click for a permanent tab | Opens the [Diff document] | apps/desktop/src/renderer/code/changes-panel.tsx:262 |
| code-changes.discard | "Discard changes in {path}" | icon-button | eraser | click | Opens the [Code discard dialog] | apps/desktop/src/renderer/code/changes-panel.tsx:282 |

## Code discard dialog
Source: `apps/desktop/src/renderer/code/changes-panel.tsx#ChangesPanel`
Opens from: "Discard changes in {path}" in the [Code changes].
States: tracked (title "Discard changes?" with "Discard uncommitted changes in {path}?"), untracked (title "Delete untracked file?" with "Remove untracked file {path} from disk?"), pending (buttons disabled), error (the reason above the buttons)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-discard.cancel | "Cancel" | button | none | click, Escape | Dialog closes and nothing changes | apps/desktop/src/renderer/code/changes-panel.tsx:294 |
| code-discard.confirm | "Discard Changes" / "Delete File" | button | none | click | File is restored or deleted and the dialog closes | apps/desktop/src/renderer/code/changes-panel.tsx:307 |

## Code outline
Source: `apps/desktop/src/renderer/code/outline.tsx#OutlineSection`
Opens from: under the [Code explorer], or Show Outline.
States: closed (heading only), no-file (text "Open a file to inspect its structure."), empty (text "No symbols found."), ready (symbols with the one at the caret selected), filtered (flat list)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-outline.toggle | "Outline" | toggle | chevron-down / chevron-right | click | Opens or folds the outline | apps/desktop/src/renderer/code/outline.tsx:63 |
| code-outline.filter | "Filter symbols" (placeholder "Filter symbols…") | field | none | type; Enter | List filters; Enter goes to the first match | apps/desktop/src/renderer/code/outline.tsx:106 |
| code-outline.symbol | "{name}, {kind}, line {n}" | row | SymbolKindGlyph | click | Editor goes to that line | apps/desktop/src/renderer/code/outline.tsx:142 |

## Problems panel
Source: `apps/desktop/src/renderer/code/problems-panel.tsx#ProblemsPanel`
Opens from: the problem counts in the [Status bar], or Shift+Cmd+M.
States: empty (text "No problems in open files."), no-errors (text "No errors." under Errors), no-warnings (text "No warnings." under Warnings), ready (rows by severity then path)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| problems.all | "All {n}" (group "Filter problems") | toggle | none | click | Lists every problem | apps/desktop/src/renderer/code/problems-panel.tsx:105 |
| problems.errors | "Errors {n}" | toggle | none | click | Lists errors only | apps/desktop/src/renderer/code/problems-panel.tsx:105 |
| problems.warnings | "Warnings {n}" | toggle | none | click | Lists warnings only | apps/desktop/src/renderer/code/problems-panel.tsx:105 |
| problems.hide | "Hide Problems" | icon-button | chevron-down | click | Panel closes | apps/desktop/src/renderer/code/problems-panel.tsx:139 |
| problems.go | "{severity}: {message}, {path}:{line}:{column}" | row | DiagnosticIcon | click | Opens the file at the line | apps/desktop/src/renderer/code/problems-panel.tsx:166 |

## Status bar
Source: `apps/desktop/src/renderer/code/status-bar.tsx#StatusBar`
Opens from: always at the bottom of the [Nyte Code window].
States: no-repository (branch button absent), no-file (caret and language absent), server-starting (text "Starting {server}…"), server-working (spinner with "{task} {n}%"), server-failed (button "{server} failed"), server-missing (button "{server} missing"), edits-to-review (review button shows)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| status.branch | "{branch}" with ↑ and ↓ counts (title ends "Switch branch") | button | git-branch | click | Opens the [Branches popover] | apps/desktop/src/renderer/code/git-branch-menu.tsx:171 |
| status.problems | "Problems: {n} errors, {n} warnings" | toggle | circle-x, triangle-alert | click | Shows or hides the [Problems panel] | apps/desktop/src/renderer/code/status-bar.tsx:259 |
| status.terminal | "Terminal" | toggle | console | click | Shows or hides every [Code terminal] | apps/desktop/src/renderer/code/status-bar.tsx:287 |
| status.review | "{n} Files to Review" (title "Next Edit to Review") | button | none | click | Goes to the next edit in [Review edits] | apps/desktop/src/renderer/code/status-bar.tsx:296 |
| status.caret | "Ln {line}, Col {column}" (title "Go to Line") | button | none | click | Opens the [Command menu] on Go to Line | apps/desktop/src/renderer/code/status-bar.tsx:307 |
| status.server | "{server} failed" / "{server} missing" | button | triangle-alert when failed, none when missing | click | Opens Settings on Editor | apps/desktop/src/renderer/code/status-bar.tsx:192 |
| status.language | "{language}" (title ends "Open Editor Settings") | button | none | click | Opens Settings on Editor | apps/desktop/src/renderer/code/status-bar.tsx:216 |

## Branches popover
Source: `apps/desktop/src/renderer/code/git-branch-menu.tsx#GitBranchMenu`
Opens from: the branch button in the [Status bar].
States: loading (text "Loading branches…"), empty (text "No local branches found."), ready (current branch first with a checkmark), busy (rows and field disabled), ahead (Push button shows), error (alert with the reason)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| branches.switch | "{branch}" with its upstream or short commit | row | git-branch, checkmark on the current one | click | Checks out the branch and closes; the current one only closes | apps/desktop/src/renderer/code/git-branch-menu.tsx:239 |
| branches.push | "Push ↑{n}" (commits ahead) | button | arrow-up | click | Branch is pushed | apps/desktop/src/renderer/code/git-branch-menu.tsx:202 |
| branches.new-name | "New branch name" (placeholder "New branch…") | field | none | type; Enter | Enter creates the branch | apps/desktop/src/renderer/code/git-branch-menu.tsx:264 |
| branches.create | "Create" | button | none | click | Creates and switches to the branch and closes | apps/desktop/src/renderer/code/git-branch-menu.tsx:276 |

## Chat dock
Source: `apps/desktop/src/renderer/code/chat-dock.tsx#ChatDock`
Opens from: "Show chat" in an [Editor pane], Cmd+Alt+B, Show Chat in the [Command menu], or a comment sent while the dock is closed on a chat.
States: chat (header shows the chat title and folder), new-chat (title "New Chat"), list (title "Chats"; see [Folder chats list]), offline (composer disabled), file-outside (toast "Couldn't open {file}." with "It isn't in {folder}."), closed (hidden but kept)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| dock.switch | "Switch Chat" | icon-button | chevron-up-down | click | Opens the [Chat switcher menu] | apps/desktop/src/renderer/code/chat-dock.tsx:412 |
| dock.open-nyte | "Open in Nyte" (⌃⇧1) | icon-button | moon | click | Main window comes forward on this chat | apps/desktop/src/renderer/code/chat-dock.tsx:331 |
| dock.close | "Close Chat" (⌥⌘B) | icon-button | x | click | Dock hides; the chat keeps running | apps/desktop/src/renderer/code/chat-dock.tsx:334 |
| dock.resize | "Resize chat" (title "Drag to resize. Double-click to reset.") | drag | none | drag; Arrow keys, Home, End; double-click resets | Dock width changes; remembered per folder | apps/desktop/src/renderer/code/chat-dock.tsx:286 |

## Chat switcher menu
Source: `apps/desktop/src/renderer/code/chat-dock.tsx#ChatSwitcher`
Opens from: "Switch Chat" in the [Chat dock].
States: no-drafts (Drafts group absent), no-chats (Recent Chats group absent), more (Show All Chats shows past ten chats)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-switcher.new | "New Chat" | menu-item | new-chat | click | Dock shows an empty new chat | apps/desktop/src/renderer/code/chat-dock.tsx:417 |
| chat-switcher.draft | "{draft title}" (heading "Drafts") | menu-item | new-chat | click | Dock shows that draft | apps/desktop/src/renderer/code/chat-dock.tsx:424 |
| chat-switcher.chat | "{chat title}" (heading "Recent Chats") | menu-item | bubble | click | Dock shows that chat | apps/desktop/src/renderer/code/chat-dock.tsx:435 |
| chat-switcher.all | "Show All Chats" | menu-item | list | click | Dock shows the [Folder chats list] | apps/desktop/src/renderer/code/chat-dock.tsx:450 |

## Folder chats list
Source: `apps/desktop/src/renderer/code/chat-dock.tsx#FolderChats`
Opens from: the [Chat dock] before any chat was docked, or Show All Chats.
States: loading (only the New Chat row), empty (text "No chats in {folder} yet."), ready (newest first), more (Show More shows)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-chats.new | "New Chat" | row | new-chat | click | Dock shows an empty new chat | apps/desktop/src/renderer/code/chat-dock.tsx:479 |
| folder-chats.open | "{chat title}" | row | bubble | click | Dock shows that chat | apps/desktop/src/renderer/code/chat-dock.tsx:493 |
| folder-chats.more | "Show More" | button | none | click | More chats load | apps/desktop/src/renderer/code/chat-dock.tsx:504 |

## Code terminal
Source: `apps/desktop/src/renderer/code/terminal-session.tsx#TerminalSession`
Opens from: the terminal toggle in an [Editor pane] or the [Status bar], Ctrl+\`, Ctrl+Shift+\`, or splitting a terminal pane. Tabs are named "Terminal {n}" until the shell sets a title.
States: starting (blank and input is held), running (live screen), hidden (shells keep running), exited (banner "Shell exited" or "Shell exited with code {n}"), failed (danger banner with the reason such as "This terminal was closed on the server.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-terminal.input | "Terminal input" | field | none | type, paste | Keys go to the shell | apps/desktop/src/renderer/code/terminal-session.tsx:163 |
| code-terminal.restart | "Restart" (exited and failed states) | button | refresh | click | Starts a new shell in the same tab | apps/desktop/src/renderer/code/terminal-session.tsx:770 |
| code-terminal.copy-key | Copy selection | shortcut | none | Cmd+C, Ctrl+Shift+C | Selected text is copied; a failure is silent | apps/desktop/src/renderer/code/terminal-session.tsx:167 |
| code-terminal.select | Screen text | gesture | none | drag; add Alt for a rectangle | Text is selected | apps/desktop/src/renderer/terminal/terminal-pointer.ts:132 |
| code-terminal.link | Web address in the output | link | none | Cmd+click, Ctrl+click | Address opens outside the window | apps/desktop/src/renderer/code/terminal-session.tsx:468 |
| code-terminal.scroll | Screen | gesture | none | wheel | Scrollback moves; there is no scrollbar | apps/desktop/src/renderer/terminal/terminal-pointer.ts:178 |

## Nyte Code application menu
Source: `apps/desktop/src/shared/code-contract.ts#CodeMenuCommand`
Opens from: the system menu bar while the [Nyte Code window] is in front. Built in `apps/desktop/src/main/code-menu.ts`. Standard system rows (Undo, Copy, Reload, Quit) are left out.
States: macos (app menu holds Settings… and Close Window is under File), other-platforms (Settings… and Quit are under File)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-menu.settings | "Settings…" | menu-item | none | click | Opens the Settings window | apps/desktop/src/main/code-menu.ts:19 |
| code-menu.new-file | File > "New File…" | menu-item | none | click, CommandOrControl+N | Opens the [Explorer name bar] | apps/desktop/src/main/code-menu.ts:48 |
| code-menu.new-window | File > "New Window" | menu-item | none | click, Shift+CommandOrControl+N | Another Nyte Code window opens | apps/desktop/src/main/code-menu.ts:49 |
| code-menu.open-folder | File > "Open Folder…" | menu-item | none | click, CommandOrControl+O | Native folder picker | apps/desktop/src/main/code-menu.ts:51 |
| code-menu.open-file | File > "Open File…" | menu-item | none | click | Opens the [Command menu] on Files | apps/desktop/src/main/code-menu.ts:52 |
| code-menu.save | File > "Save" | menu-item | none | click, CommandOrControl+S | Saves the file | apps/desktop/src/main/code-menu.ts:54 |
| code-menu.close-tab | File > "Close Tab" | menu-item | none | click, CommandOrControl+W | Front tab closes | apps/desktop/src/main/code-menu.ts:56 |
| code-menu.close-window | File > "Close Window" (macOS) | menu-item | none | click, Shift+CommandOrControl+W | Window closes | apps/desktop/src/main/code-menu.ts:59 |
| code-menu.find | Edit > "Find…" | menu-item | none | click, CommandOrControl+F | Opens the [Code find bar] | apps/desktop/src/main/code-menu.ts:75 |
| code-menu.replace | Edit > "Find and Replace…" | menu-item | none | click, CommandOrControl+Alt+F | Opens the [Code find bar] with its replace row | apps/desktop/src/main/code-menu.ts:77 |
| code-menu.format | Edit > "Format Document" | menu-item | none | click, Shift+Alt+F | Reformats the file | apps/desktop/src/main/code-menu.ts:81 |
| code-menu.nyte | View > "Nyte" | menu-item | none | click, Control+Shift+1 | Main window comes forward | apps/desktop/src/main/code-menu.ts:87 |
| code-menu.palette | View > "Command Palette…" | menu-item | none | click, CommandOrControl+Shift+P | Opens the [Command menu] | apps/desktop/src/main/code-menu.ts:90 |
| code-menu.sidebar | View > "Toggle Sidebar" | menu-item | none | click, CommandOrControl+B | Sidebar slides open or closed | apps/desktop/src/main/code-menu.ts:96 |
| code-menu.files | View > "Files" | menu-item | none | click | Sidebar shows the [Code explorer] | apps/desktop/src/main/code-menu.ts:100 |
| code-menu.search | View > "Search" | menu-item | none | click, CommandOrControl+Shift+F | Sidebar shows the [Code search] | apps/desktop/src/main/code-menu.ts:101 |
| code-menu.changes | View > "Changes" | menu-item | none | click | Sidebar shows the [Code changes] | apps/desktop/src/main/code-menu.ts:102 |
| code-menu.outline | View > "Outline" | menu-item | none | click | Sidebar shows the [Code outline] open | apps/desktop/src/main/code-menu.ts:103 |
| code-menu.problems | View > "Problems" | menu-item | none | click, CommandOrControl+Shift+M | Shows or hides the [Problems panel] | apps/desktop/src/main/code-menu.ts:106 |
| code-menu.terminal | View > "Terminal" | menu-item | none | click, Control+\` | Shows or hides every [Code terminal] | apps/desktop/src/main/code-menu.ts:110 |
| code-menu.chat | View > "Chat" | menu-item | none | click, CommandOrControl+Alt+B | Shows or hides the [Chat dock] | apps/desktop/src/main/code-menu.ts:111 |
| code-menu.split-right | View > "Split Right" | menu-item | none | click, CommandOrControl+\\ | Pane splits to the right | apps/desktop/src/main/code-menu.ts:113 |
| code-menu.split-down | View > "Split Down" | menu-item | none | click | Pane splits below | apps/desktop/src/main/code-menu.ts:114 |
| code-menu.zoom-pane | View > "Zoom Pane" | menu-item | none | click | Pane fills the stage, or returns | apps/desktop/src/main/code-menu.ts:115 |
| code-menu.close-pane | View > "Close Pane" | menu-item | none | click | Pane closes | apps/desktop/src/main/code-menu.ts:116 |
| code-menu.actual-size | View > "Actual Size" | menu-item | none | click, CommandOrControl+0 | Window zoom resets | apps/desktop/src/main/code-menu.ts:122 |
| code-menu.zoom-in | View > "Zoom In" | menu-item | none | click, CommandOrControl+Plus | Window zooms in | apps/desktop/src/main/code-menu.ts:123 |
| code-menu.zoom-out | View > "Zoom Out" | menu-item | none | click, CommandOrControl+- | Window zooms out | apps/desktop/src/main/code-menu.ts:124 |
| code-menu.go-file | Go > "Go to File…" | menu-item | none | click, CommandOrControl+P | Opens the [Command menu] on Files | apps/desktop/src/main/code-menu.ts:132 |
| code-menu.go-symbol | Go > "Go to Symbol…" | menu-item | none | click, CommandOrControl+Shift+O | Opens the [Command menu] on Symbols | apps/desktop/src/main/code-menu.ts:134 |
| code-menu.go-workspace-symbol | Go > "Go to Symbol in Workspace…" | menu-item | none | click, CommandOrControl+T | Opens the [Command menu] on Workspace Symbols | apps/desktop/src/main/code-menu.ts:139 |
| code-menu.go-line | Go > "Go to Line…" | menu-item | none | click, Control+G | Opens the [Command menu] on Go to Line | apps/desktop/src/main/code-menu.ts:143 |
| code-menu.definition | Go > "Go to Definition" | menu-item | none | click, F12 | Goes there, or opens the [Locations menu] | apps/desktop/src/main/code-menu.ts:145 |
| code-menu.type-definition | Go > "Go to Type Definition" | menu-item | none | click | Goes there, or opens the [Locations menu] | apps/desktop/src/main/code-menu.ts:146 |
| code-menu.implementation | Go > "Go to Implementations" | menu-item | none | click, CommandOrControl+F12 | Goes there, or opens the [Locations menu] | apps/desktop/src/main/code-menu.ts:148 |
| code-menu.references | Go > "Find All References" | menu-item | none | click, Shift+F12 | Opens the [Locations menu] | apps/desktop/src/main/code-menu.ts:152 |
| code-menu.call-hierarchy | Go > "Show Call Hierarchy" | menu-item | none | click | Opens the [Call hierarchy menu] | apps/desktop/src/main/code-menu.ts:153 |

## Not reachable
- Folder badge in the [Changes panel] and the "in {folder}" suffix on the [Commit bar] button. `apps/desktop/src/renderer/workbench/workbench-panel.tsx:196` always sets `isChatFolder` to true.
- "Pull requests apply to the working tree" at `apps/desktop/src/renderer/workbench/changes-commit-bar.tsx:128`. The [Commit bar] draws only in working tree scopes.
- `pendingLabel` ("Deleting…", "Reverting…") in `packages/sdk/src/view/git-changes.ts#revertConfirmation`. `ConfirmDialog` has no such prop, so the pending button keeps its label and spins.
- `setUpstream`, `skipBranch`, and `skipCommit` in `apps/desktop/src/renderer/workbench/changes-commit-bar.tsx#RunOptions`. No caller sets them.
- `newFile` on `apps/desktop/src/renderer/editor/files-explorer.tsx#ExplorerHandle`. The handle is filled but nothing calls it.
- `trigger-completion` in `apps/desktop/src/renderer/code/app-commands.ts:345`. No menu, command row, or shortcut sends it; Ctrl+Space goes straight to the editor.
- [Definition peek] in the [Nyte Code window]. The shared code supports it but no Nyte Code key or command asks for it.
- `onBranchChanged` on `apps/desktop/src/renderer/code/status-bar.tsx#StatusBar`. The window never passes it.

## Open questions
- [Visit history panel] has no visible control, only a shortcut. Should the port draw one, or keep it hidden?
- The Side Chat and Canvas panels, the chat and new chat screens inside the [Chat dock], the folder trust dialog, and the Markdown document view in `apps/desktop/src/renderer/editing/markdown-document.tsx` draw inside these surfaces but live outside this file's folders. Which sibling file covers them?
- The Design Mode overlay on the page (outlines, labels, rulers, guides) lives in `apps/desktop/src/preload/design-mode` and is listed here only through the [Design bar]. Does it need design files of its own?
