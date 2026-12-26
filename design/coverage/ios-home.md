# iOS home, hosts, settings and system surfaces: screens, states and actions

Scope: `apps/ios/src/{app,inbox,computers,settings,activity,ui}`, plus App Intents, Live Activity, deep links and notices in `apps/ios`. Chat, composer, changes, terminal and annotate screens belong to sibling files; they appear here only as routes and destinations.

Conventions: `{name}` is dynamic text. `{device}` is `iPhone` or `iPad` (`apps/ios/src/ui/device.ts`). `{host}` is the active host's name. "None" in Icon means the control draws no symbol. System controls with no label in source are marked as such.

## Route map

The root layout picks one of two stacks. The paired stack is `HostTree`; the unpaired stack is `PairingStack`, which holds only `/welcome`, `/connect`, `/pair` and `/scan` and redirects every other route to `/welcome`. In the paired stack `/welcome` redirects to `/`. Both are in `apps/ios/src/app/_layout.tsx`.

| Route | Presentation | Screen | Source | Drawn in design/mobile/ios/screens |
| --- | --- | --- | --- | --- |
| `/` (`?active=1` or `0`) | Card, root of the inbox stack, back gesture off | [Home] | `apps/ios/src/app/(inbox)/(agents)/index.tsx` | `home.elyx`: home, homeActive, homeCollapsed, homeEmpty, homeNothingActive, homeEmptyFolder; `command-panel.elyx`: homePull |
| `/archived` | Card, title "Archived chats" | [Archived chats] | `apps/ios/src/app/(inbox)/(agents)/archived.tsx` | `archived.elyx`: archivedPage, archivedFailed |
| `/project/[id]` | Card, title is the folder name, or "Folder" | [Folder] | `apps/ios/src/app/(inbox)/(agents)/project/[id].tsx` | `folder.elyx`: folderPage, folderTerminalsMenu, folderEmpty |
| `/spending` | Card, no bar title | [Spending] | `apps/ios/src/app/(inbox)/(agents)/spending.tsx` | `spending.elyx`: spending, spendingChats |
| `/new` in the inbox stack | Card, title "New Agent" | New Agent (composer, out of scope) | `apps/ios/src/app/(inbox)/(agents)/new.tsx` | `chat/composer.elyx`: newAgentScreen, newAgentNoFolders |
| `/chat/[id]` | Card, no animation when `from=new` | Chat (out of scope) | `apps/ios/src/app/(inbox)/(agents)/chat/[id].tsx` | `chat/chat.elyx`: chatLoaded, scrolledAway, scrolledAwayFromAsk, tailscaleSignIn, startTailscale |
| `/chat/[id]/run` | Form sheet, detents 0.5 and 1, header shown | Run sheet (out of scope) | `apps/ios/src/app/(inbox)/(agents)/chat/[id]/run.tsx` | `chat/activity.elyx`: activityLive, activityDone, activityForceStop |
| `/new` in the root stack | Card, title "New Agent" | New Agent (composer, out of scope) | `apps/ios/src/app/new.tsx` | `chat/composer.elyx`: newAgentScreen, newAgentNoFolders |
| `/model` (`?chat=`) | Form sheet, detent 0.5, no grabber, header shown | Model picker (out of scope) | `apps/ios/src/app/model.tsx` | `chat/composer.elyx`: modelPicker |
| `/settings` | Form sheet, detent 1, grabber | [Settings] | `apps/ios/src/app/settings.tsx` | `settings.elyx`: settings, settingsHostActions |
| `/connection` (`?from=settings`) | Form sheet, detents 0.4 and 1, grabber | [Connection] | `apps/ios/src/app/connection.tsx` | `hosts.elyx`: connection |
| `/hosts/[id]` | Form sheet, detents 0.33 and 1, grabber | [Rename Host] | `apps/ios/src/app/hosts/[id].tsx` | `hosts.elyx`: renameHost |
| `/connect` | Form sheet, detent 1, grabber | [Paste Pairing Link] | `apps/ios/src/app/connect.tsx` | `pairing.elyx`: pasteLink |
| `/pair` (`?address&server&name&token`) | Form sheet, detents 0.4 and 1, grabber | [Pair with host] | `apps/ios/src/app/pair.tsx` | `pairing.elyx`: pairConfirm, pairUnreachable, pairSignIn, pairClosed |
| `/scan` | Full screen modal, dismiss gesture on | [Pairing scanner] | `apps/ios/src/app/scan.tsx` | `pairing.elyx`: scanner, scannerCameraOff |
| `/welcome` | Card, unpaired stack only | [Welcome] | `apps/ios/src/app/welcome.tsx` | `welcome.elyx`: welcome, welcomeRepair |
| `/host/[host]` | Card | [Host link] | `apps/ios/src/app/host/[host]/index.tsx` | `launch.elyx`: hostLinkOpening, hostLinkUnknown |
| `/host/[host]/[...rest]` | Card | [Host link] | `apps/ios/src/app/host/[host]/[...rest].tsx` | `launch.elyx`: hostLinkOpening, hostLinkUnknown |
| `/changes/[id]` | Card, title "Changed Files" | Changed files (out of scope) | `apps/ios/src/app/changes/[id].tsx` | `chat/changes.elyx`: changedFiles, longDiff, allChanges, noAgentChanges, changedFilesFailed |
| `/canvas/[id]` | Full screen modal, dismiss gesture on | Canvas (out of scope) | `apps/ios/src/app/canvas/[id].tsx` | `chat/viewers.elyx`: canvasScreen |
| `/terminals` (`?workspace` or `?chat`) | Card, title "Terminals" | Terminals (out of scope) | `apps/ios/src/app/terminals.tsx` | `chat/terminals.elyx`: terminals, terminalsSwipeStop, terminalsSwipeClose, noTerminals |
| `/terminal/[id]` (`?take=1`) | Card, title "Terminal" | Terminal (out of scope) | `apps/ios/src/app/terminal/[id].tsx` | `chat/terminals.elyx`: terminal, terminalTyping, terminalAgentJob, terminalExited |
| `/annotate` (`?photo&chat`) | Full screen modal, dark, title "Markup" | Markup (out of scope) | `apps/ios/src/app/annotate.tsx` | `chat/viewers.elyx`: markup, markupMarked, markupPointSelected |
| Any other path | Card | [Not found] | `apps/ios/src/app/+not-found.tsx` | No |

Pages pushed inside the Settings sheet are SwiftUI navigation destinations, not routes: [Tailscale], [Folders], [Models] and one [Host settings page] per section the host serves. `settings-pages.elyx` draws modelsPage, notificationsPage and foldersPage.

The inbox stack keeps two levels. Opening a second detail replaces the first, so Back always returns to [Home] (`apps/ios/src/inbox/inbox-stack-policy.tsx`).

## Home

Source: `apps/ios/src/inbox/inbox-screen.tsx#InboxScreen`

Opens from: app launch with a saved host; Back from any detail; `{scheme}://`; "Back to Inbox" on [Not found]; switching or forgetting a host.

States: all-chats (default, "Pinned" first when a chat is pinned, then a section per folder), active-only (`active=1`, sections "Needs You", "Failed", "Finished", "Working", each with a count; read finished chats hidden, nothing in the bar says so), folder-filtered (a folder chosen in [Filter chats menu]; filter icon changes and is tinted), loading (no list yet; spinner only after 1 second), empty (host has no chats: "No chats on {host}"), nothing-active (active-only with no match: "No active chats"), empty-folder (filter has no match: "No chats in {folder}" or "No active chats in {folder}"), unreachable (host lost and nothing saved: [Offline empty state]), saved-while-offline (host lost, saved rows stay, [Connection banner] adds "Saved {time} ago"), more-available ("Show more" footer), loading-more ("Loading more chats", button busy), bar-buttons (Home Bar set to "Three buttons": three discs), bar-ask-field (Home Bar set to "Ask field": Settings, Search, then an "Ask an agent…" capsule; large text falls back to three discs), composer-open (field focused, a draft, a note or an attachment panel is up; the composer covers the bar and the New chat button leaves), sidebar-open ([Sidebar] over the page), notice-shown ([Chat notice] under the bar)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| home.open-chat | Chat row, label "{title}, {status}, Unread, {detail}, {time}, {folder}" | row | Status glyph, see [Chat row] | press | Pushes the chat | apps/ios/src/inbox/session-row.tsx:64 |
| home.chat-menu | Chat row | gesture | None | long press | Opens [Chat row menu] with the system link preview | apps/ios/src/inbox/session-row.tsx:65 |
| home.new-chat | "New chat" | icon-button | square.and.pencil | press | Opens the composer over the bar with the keyboard up; does not push a screen | apps/ios/src/inbox/home-bar.tsx:55 |
| home.ask-field | "New chat", visible text "Ask an agent…" | button | square.and.pencil | press | Same as home.new-chat; only with Home Bar set to "Ask field" | apps/ios/src/inbox/home-bar.tsx:57 |
| home.search | "Search" | icon-button | magnifyingglass | press | Opens [Command palette] | apps/ios/src/inbox/home-bar.tsx:52 |
| home.settings | "Settings" | icon-button | gearshape | press | Opens [Settings] | apps/ios/src/inbox/home-bar.tsx:51 |
| home.host-menu | "Host {host}, switch host"; while not connected "Host {host}, {status}, switch host" | button | Machine symbol (laptopcomputer, macmini, macstudio, macpro.gen3 or desktopcomputer) and chevron.down | press | Opens [Host menu] | apps/ios/src/inbox/host-menu.tsx:43 |
| home.filter | "Filter chats, {folder}" or "Filter chats, All folders"; hint "Choose a folder or open archived chats" | icon-button | line.3.horizontal.decrease; line.3.horizontal.decrease.circle.fill when a folder is chosen | press | Opens [Filter chats menu] | apps/ios/src/inbox/inbox-toolbar.tsx:35 |
| home.open-sidebar | List area | gesture | None | swipe right anywhere on the list, 88 pt or a fling | Opens [Sidebar]; the only way to open it | apps/ios/src/ui/drawer.tsx:77 |
| home.show-more | "Show more" | button | None | press | Loads older chats; label becomes "Loading more chats" | apps/ios/src/inbox/inbox-list.tsx:75 |
| home.empty-new-chat | "New chat" | button | None (tray.fill above the title) | press | Pushes the New Agent screen; empty state only | apps/ios/src/inbox/inbox-empty.tsx:37 |
| home.empty-show-all-chats | "Show all chats" | button | None (eye above the title) | press | Leaves active-only and shows every chat | apps/ios/src/inbox/inbox-empty.tsx:56 |
| home.empty-show-all-folders | "Show all folders" | button | None (folder.fill above the title) | press | Clears the folder filter | apps/ios/src/inbox/inbox-empty.tsx:65 |
| home.shortcut-new-agent | "New Agent" | shortcut | None | Cmd+N | Pushes the New Agent screen, in the filtered folder when one is chosen | apps/ios/src/inbox/inbox-screen.tsx:37 |
| home.shortcut-palette | "Command Palette" | shortcut | None | Cmd+K | Opens [Command palette] | apps/ios/src/inbox/command-palette.tsx:90 |

## Chat row

Source: `apps/ios/src/inbox/session-row.tsx#SessionRow`

Opens from: drawn in [Home], [Folder] and [Archived chats].

States: finished (checkmark.circle in grey, no status text), working (progress.indicator, animated, no status text), retrying (arrow.clockwise, "Retrying"), needs-you (questionmark.bubble.fill, "Needs you"), failed (xmark.circle.fill, "Failed"), stale (dimmed progress.indicator, "Last seen working · {time}" while the host is lost), unread (bold title and a blue dot by the time), untitled ("New Chat" in grey), with-folder (folder name on the second line; archived list only), large-text (time moves under the title, lines wrap), pressed (tinted background), swiped (action strip revealed; not in [Home])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-row.swipe-pin | "Pin" or "Unpin" | gesture | pin.fill or pin.slash.fill | swipe right, then press; or swipe past half the row | Pins or unpins; the row moves section. [Folder] and [Archived chats] only | apps/ios/src/inbox/session-row.tsx:48 |
| chat-row.swipe-archive | "Archive" or "Unarchive" | gesture | archivebox.fill or tray.and.arrow.up.fill | swipe left, then press; or swipe past half the row | Archives or unarchives; the row leaves the list. [Folder] and [Archived chats] only | apps/ios/src/inbox/session-row.tsx:55 |

## Chat row menu

Source: `apps/ios/src/inbox/session-row.tsx#sessionMenu`

Opens from: long press on a [Chat row].

States: default (chat not pinned, not archived, read), pinned ("Unpin" replaces "Pin"), unread (adds "Mark as Read"), archived ("Unarchive" replaces "Archive"), host-unavailable (every action raises an [Error toast] with "{host} isn’t connected." or "This {device} is offline."; items are not disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-menu.pin | "Pin" or "Unpin" | context-item | pin or pin.slash | press | Pins or unpins; the row moves section | apps/ios/src/inbox/session-row.tsx:115 |
| chat-menu.rename | "Rename…" | context-item | pencil | press | Opens [Rename Chat] | apps/ios/src/inbox/session-row.tsx:118 |
| chat-menu.mark-read | "Mark as Read" | context-item | envelope.open | press | Dot and bold title clear; unread chats only | apps/ios/src/inbox/session-row.tsx:122 |
| chat-menu.archive | "Archive" or "Unarchive" | context-item | archivebox or tray.and.arrow.up | press | The row leaves the list | apps/ios/src/inbox/session-row.tsx:126 |
| chat-menu.delete | "Delete…" | context-item | trash | press | Opens [Delete chat] | apps/ios/src/inbox/session-row.tsx:132 |

## Host menu

Source: `apps/ios/src/inbox/host-menu.tsx#HostMenu`

Opens from: the host name in the leading corner of [Home].

States: connected (no "Connection" item), not-connected ("Connection" section on top; any status but live), one-host (one checked row under "Hosts"), several-hosts (one row per saved host)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| host-menu.connection | "Connection" | menu-item | network | press | Opens [Connection]; hidden while connected | apps/ios/src/inbox/host-menu.tsx:61 |
| host-menu.switch-host | "{name}", under the title "Hosts" | menu-item | checkmark on the active host, None on others | press | Switches host and redraws [Home] for it; the active host does nothing | apps/ios/src/inbox/host-menu.tsx:66 |
| host-menu.scan | "Scan Pairing Code" | menu-item | qrcode.viewfinder | press | Opens [Pairing scanner] | apps/ios/src/inbox/host-menu.tsx:77 |
| host-menu.add-host | "Add Host by Address" | menu-item | plus | press | Opens [Paste Pairing Link] | apps/ios/src/inbox/host-menu.tsx:82 |

## Filter chats menu

Source: `apps/ios/src/inbox/inbox-toolbar.tsx#InboxToolbar`

Opens from: the filter button in the trailing corner of [Home].

States: all-folders ("All folders" checked), folder-chosen (that folder checked), no-folders (only "All folders"; folders loading, failed or none)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| filter-menu.archived | "Archived chats" | menu-item | archivebox | press | Pushes [Archived chats] | apps/ios/src/inbox/inbox-toolbar.tsx:46 |
| filter-menu.all-folders | "All folders" | menu-item | System check when on | press | Clears the folder filter | apps/ios/src/inbox/inbox-toolbar.tsx:50 |
| filter-menu.folder | "{folder}" | menu-item | System check when on | press | Shows only that folder's chats; the filter button is tinted | apps/ios/src/inbox/inbox-toolbar.tsx:57 |

## Command palette

Source: `apps/ios/src/inbox/command-palette.tsx#CommandPalette`

Opens from: "Search" on [Home]; Cmd+K on [Home], [Archived chats], [Folder] and [Spending].

States: no-query (groups "Quick actions", "Active chats" with up to 5, "Chat views", "Start in folder", "Hosts"), query ("Chats" first, then matching command groups; the match is bold), loading-chats ("Loading chats…" row, disabled), more-chats ("Load more chats" row), retry ("Retry chat search" row), no-matches ("No matches"), not-connected (status and "Updated {time} ago" under the field; no paging rows while lost), highlighted (one row filled after typing or arrow keys), large-text (placeholder "Search", Cancel becomes xmark, chat status under the title), closing (field locked, rows inert)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| palette.search | "Search chats and commands" | field | magnifyingglass | type; Return on the keyboard | Filters commands at once and searches chats on the host after 250 ms; Return runs the highlighted row | apps/ios/src/inbox/command-palette.tsx:401 |
| palette.clear | System clear button, no label in source | icon-button | System | press | Empties the field | apps/ios/src/inbox/command-palette.tsx:411 |
| palette.cancel | "Cancel" | button | None; xmark at large text | press | Closes the palette | apps/ios/src/inbox/command-palette.tsx:421 |
| palette.backdrop | "Close" | button | None | press outside the panel | Closes the palette | apps/ios/src/inbox/command-palette.tsx:294 |
| palette.fling-up | Grabber and search row | gesture | None | swipe up | Closes the palette | apps/ios/src/inbox/command-palette.tsx:280 |
| palette.chat | "{title}, {status}" | row | Status glyph | press | Closes and opens the chat | apps/ios/src/inbox/command-palette.tsx:229 |
| palette.more-chats | "Load more chats" or "Retry chat search" | row | arrow.down.circle | press | Loads the next page of matches in place | apps/ios/src/inbox/command-palette.tsx:237 |
| palette.new-agent | "New Agent" | row | square.and.pencil, blue tile | press | Closes and pushes the New Agent screen | apps/ios/src/inbox/palette-commands.ts:49 |
| palette.settings | "Settings" | row | gearshape.fill, gray tile | press | Closes and opens [Settings] | apps/ios/src/inbox/palette-commands.ts:57 |
| palette.view-active | "Active chats" | row | eye.fill, indigo tile | press | Shows [Home] active-only; left out when already there | apps/ios/src/inbox/palette-commands.ts:25 |
| palette.view-all | "All chats" | row | message.fill, indigo tile | press | Shows [Home] with every chat; left out when already there | apps/ios/src/inbox/palette-commands.ts:24 |
| palette.view-archived | "Archived chats" | row | archivebox.fill, indigo tile | press | Opens [Archived chats]; left out when already there | apps/ios/src/inbox/palette-commands.ts:26 |
| palette.start-in-folder | "{folder}", spoken "New agent in {folder}" | row | folder.fill, blue tile | press | Chooses the folder and pushes the New Agent screen; available folders only | apps/ios/src/inbox/palette-commands.ts:71 |
| palette.switch-host | "Switch to {name}" | row | desktopcomputer, blue tile | press | Switches host and shows its [Home]; other saved hosts only | apps/ios/src/inbox/palette-commands.ts:84 |
| palette.scan | "Scan Pairing Code" | row | qrcode.viewfinder, teal tile | press | Closes and opens [Pairing scanner] | apps/ios/src/inbox/palette-commands.ts:92 |
| palette.add-host | "Add Host by Address" | row | plus, green tile | press | Closes and opens [Paste Pairing Link] | apps/ios/src/inbox/palette-commands.ts:100 |
| palette.shortcut-previous | "Previous Result" | shortcut | None | Up Arrow | Moves the highlight up | apps/ios/src/inbox/command-palette.tsx:264 |
| palette.shortcut-next | "Next Result" | shortcut | None | Down Arrow | Moves the highlight down | apps/ios/src/inbox/command-palette.tsx:265 |
| palette.shortcut-run | "Send" | shortcut | None | Cmd+Return | Runs the highlighted row | apps/ios/src/inbox/command-palette.tsx:269 |
| palette.shortcut-escape | "Stop Agent" | shortcut | None | Esc or Cmd+. | Closes the palette | apps/ios/src/inbox/command-palette.tsx:266 |
| palette.shortcut-back | "Back" | shortcut | None | Cmd+[ | Closes the palette | apps/ios/src/inbox/command-palette.tsx:267 |
| palette.shortcut-toggle | "Command Palette" | shortcut | None | Cmd+K | Closes the palette | apps/ios/src/inbox/command-palette.tsx:268 |
| palette.shortcut-new-agent | "New Agent" | shortcut | None | Cmd+N | Closes and pushes the New Agent screen | apps/ios/src/inbox/command-palette.tsx:270 |

## Sidebar

Source: `apps/ios/src/inbox/home-sidebar.tsx#HomeSidebar`

Opens from: a right swipe on the [Home] list. It covers the full width. No button opens it.

States: closed (nothing drawn), dragging (panel and backdrop follow the finger), open (rows update live), pinned-section ("Pinned" with pin.fill; only with pinned chats), folder-section (one per folder, "No folder" for the rest), folder-collapsed (rows hidden, chevron.right), more-in-folder (over 5 chats: "Show {count} more"), row-with-status (second line "Needs you", "Working", "Working in the background", "Retrying", "Failed" or "Last seen working"), empty (no chats: only the close and New buttons), reduce-transparency (solid fill), reduce-motion (fades in place)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| sidebar.close | "Close sidebar" | icon-button | xmark | press | Closes the sidebar | apps/ios/src/inbox/home-sidebar.tsx:161 |
| sidebar.chat | "{title}, {status}, {time}" | row | Status glyph; none for needs-you | press | Closes and pushes the chat | apps/ios/src/inbox/home-sidebar.tsx:256 |
| sidebar.toggle-folder | "{folder}" | button | folder, with chevron.down or chevron.right | press | Folds or unfolds the section; not kept after the app closes | apps/ios/src/inbox/home-sidebar.tsx:225 |
| sidebar.show-more | "Show {count} more" | button | None | press | Shows 5 more chats in that folder | apps/ios/src/inbox/home-sidebar.tsx:134 |
| sidebar.new | "New" | button | square.and.pencil | press | Closes and pushes the New Agent screen | apps/ios/src/inbox/home-sidebar.tsx:178 |
| sidebar.swipe-close | Panel | gesture | None | swipe left | Closes the sidebar | apps/ios/src/ui/drawer.tsx:262 |
| sidebar.shortcut-back | "Back" | shortcut | None | Cmd+[ | Closes the sidebar | apps/ios/src/ui/drawer.tsx:259 |
| sidebar.shortcut-escape | "Stop Agent" | shortcut | None | Esc or Cmd+. | Closes the sidebar | apps/ios/src/ui/drawer.tsx:260 |

## Settings

Source: `apps/ios/src/settings/settings-screen.tsx#SettingsScreen`

Opens from: "Settings" on [Home]; "Settings" in [Command palette]; `{scheme}://settings`.

States: with-subscriptions (one section per account with limits, titled "{provider} · {plan or account}"), no-subscriptions (starts at "Spending"), limit-normal (blue bar), limit-near (70 percent or more, warning ink), limit-nearly-out (90 percent or more, error ink), no-limits ("No limits reported."), refreshing (system pull to refresh), refresh-failed ([Error toast] "Couldn’t refresh usage"), host-pages-loading (only "Models" under "On {host}"), host-pages-failed (footer "Can’t load the settings: {message}"), folders-loading (no count on "Folders")

Content without actions: limit rows show "{window}", "{n}%", a bar and "Resets in {time}". Section titles are "Hosts", "On {host}" and "Display". Footers are "Steer adjusts the current response. Queue waits until the agent finishes." and "Nyte {version}".

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| settings.close | System close button, no label in source | icon-button | System | press | Closes the sheet | apps/ios/src/settings/settings-screen.tsx:125 |
| settings.refresh | Form | gesture | System spinner | pull down | Asks the host for fresh plan limits | apps/ios/src/settings/settings-screen.tsx:58 |
| settings.spending | "Spending" | row | chart.bar.fill, green tile; chevron.right | press | Closes the sheet and opens [Spending] | apps/ios/src/settings/settings-screen.tsx:71 |
| settings.active-host | "{host}" with its status; hint "Shows connection details" | row | desktopcomputer, blue tile; info.circle | press | Opens [Connection] on top | apps/ios/src/settings/hosts-screen.tsx:84 |
| settings.other-host | "{name}" with its address; hint "Switches to this host" | row | desktopcomputer, gray tile | press | Closes the sheet and switches host | apps/ios/src/settings/hosts-screen.tsx:84 |
| settings.rename-host | "Rename" | gesture | pencil | swipe left on the active host, then press | Opens [Rename Host] | apps/ios/src/settings/hosts-screen.tsx:50 |
| settings.forget-host | "Forget" | gesture | trash | swipe left on any host, then press | Opens [Forget host] | apps/ios/src/settings/hosts-screen.tsx:42 |
| settings.add-host | "Add Host" | button | plus, green tile; system menu indicator | press | Opens [Add Host menu] | apps/ios/src/settings/hosts-screen.tsx:60 |
| settings.tailscale | "Tailscale", value "Tailscale App", "Off", "Starting…", "Not signed in", "Waiting for approval", "Connected" or "Stopped" | row | globe, gray tile | press | Pushes [Tailscale] | apps/ios/src/settings/settings-screen.tsx:85 |
| settings.folders | "Folders", value is the count | row | folder.fill, blue tile | press | Pushes [Folders] | apps/ios/src/settings/settings-screen.tsx:90 |
| settings.while-working | "While Working": "Steer", "Queue" | select | arrow.turn.up.right, teal tile | press | Menu of choices; sets how a message sent during a run is delivered | apps/ios/src/settings/settings-screen.tsx:99 |
| settings.models | "Models", value "{n} Starred" or the shown count | row | cube.fill, orange tile | press | Pushes [Models] | apps/ios/src/settings/settings-screen.tsx:182 |
| settings.host-page | "{section}", such as "Notifications", "Chats", "Agents", "Storage" | row | bell.badge.fill red, cpu indigo, internaldrive.fill gray, gearshape.fill gray ("General"), else puzzlepiece.extension.fill gray | press | Pushes [Host settings page] | apps/ios/src/settings/settings-screen.tsx:191 |
| settings.appearance | "Appearance": "System", "Light", "Dark" | select | circle.lefthalf.filled, black tile | press | Menu of choices; the app changes at once | apps/ios/src/settings/settings-screen.tsx:106 |
| settings.home-bar | "Home Bar": "Three buttons", "Ask field" | select | dock.rectangle, blue tile | press | Menu of choices; changes the bar on [Home] | apps/ios/src/settings/settings-screen.tsx:112 |
| settings.message-font | "Message Font": "System", "Monospaced" | select | textformat, indigo tile | press | Menu of choices; changes the chat transcript font | apps/ios/src/settings/settings-screen.tsx:116 |

## Add Host menu

Source: `apps/ios/src/settings/hosts-screen.tsx#HostsSection`

Opens from: "Add Host" in [Settings].

States: default (always the same two items)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| add-host-menu.paste | "Paste Pairing Link" | menu-item | doc.on.clipboard | press | Opens [Paste Pairing Link] | apps/ios/src/settings/hosts-screen.tsx:64 |
| add-host-menu.scan | "Scan Pairing Code" | menu-item | qrcode.viewfinder | press | Opens [Pairing scanner] | apps/ios/src/settings/hosts-screen.tsx:69 |

## Folder

Source: `apps/ios/src/inbox/projects-screen.tsx#ProjectScreen`

Opens from: a folder row in [Spending]; `{scheme}://project/{id}` or `{scheme}://host/{server}/project/{id}`.

States: rows (path, "Terminals" row, then chats in the same sections as [Home]), unavailable-folder ("This folder cannot start a chat right now." under the path; "New chat" disabled), empty ("No chats in {folder}"), loading-chats (spinner after 1 second), folders-loading (spinner, "Loading folders"), folders-failed ("Couldn’t load folders" with the message), not-found ("Folder not found", "This folder is no longer available on this host."), unreachable ([Offline empty state]), more-available ("Show more"), loading-more ("Loading more chats"), terminals-summary ("{n} running · {n} exited" on the Terminals row)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Home] | apps/ios/src/ui/stack-options.ts:13 |
| folder.new-chat | "New chat" | icon-button | square.and.pencil | press | Chooses this folder and pushes the New Agent screen; disabled when the folder is unavailable | apps/ios/src/inbox/inbox-toolbar.tsx:69 |
| folder.terminals | "Terminals, {summary}" | row | apple.terminal; chevron.right | press | Pushes Terminals for this folder | apps/ios/src/terminal/folder-terminals-row.tsx:29 |
| folder.new-terminal | "New Terminal" | context-item | plus | long press on "Terminals", then press | Starts a terminal here and opens it; not offered when the folder is unavailable | apps/ios/src/terminal/folder-terminals-row.tsx:51 |
| folder.open-chat | "{title}, {status}, {time}" | row | Status glyph | press | Opens the chat in place of this screen; also has [Chat row menu] and both swipes | apps/ios/src/inbox/inbox-list.tsx:51 |
| folder.show-more | "Show more" | button | None | press | Loads older chats | apps/ios/src/inbox/inbox-list.tsx:75 |
| folder.show-all-folders | "Show all folders" | button | None (folder.fill above the title) | press | Opens [Spending]; empty state only | apps/ios/src/inbox/inbox-empty.tsx:65 |
| folder.shortcut-new-agent | "New Agent" | shortcut | None | Cmd+N | Pushes the New Agent screen in this folder; nothing when the folder is unavailable | apps/ios/src/inbox/projects-screen.tsx:48 |
| folder.shortcut-palette | "Command Palette" | shortcut | None | Cmd+K | Opens [Command palette] | apps/ios/src/inbox/projects-screen.tsx:40 |

## Archived chats

Source: `apps/ios/src/inbox/inbox-screen.tsx#InboxScreen`

Opens from: "Archived chats" in [Filter chats menu] or [Command palette].

States: rows (sections "Pinned", "Today", "Yesterday", "This week", "Earlier"; each row names its folder), loading (spinner after 1 second), load-failed ("Couldn’t load chats"), empty ("Hold a chat and choose Archive"), unreachable ([Offline empty state]), more-available ("Show more"), loading-more ("Loading more chats"), more-failed ("Try again" footer)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| archived.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Home] | apps/ios/src/ui/stack-options.ts:13 |
| archived.open-chat | "{title}, {status}, {time}, {folder}" | row | Status glyph | press | Opens the chat in place of this screen; also has [Chat row menu] and both swipes | apps/ios/src/inbox/inbox-list.tsx:51 |
| archived.show-more | "Show more"; "Try again" after a failure | button | None | press | Loads older archived chats | apps/ios/src/inbox/inbox-list.tsx:75 |
| archived.retry | "Try again" | button | None (exclamationmark.arrow.circlepath above the title) | press | Loads the list again | apps/ios/src/inbox/inbox-empty.tsx:30 |
| archived.shortcut-new-agent | "New Agent" | shortcut | None | Cmd+N | Pushes the New Agent screen | apps/ios/src/inbox/inbox-screen.tsx:37 |
| archived.shortcut-palette | "Command Palette" | shortcut | None | Cmd+K | Opens [Command palette]; no visible control does here | apps/ios/src/inbox/inbox-screen.tsx:24 |

## Spending

Source: `apps/ios/src/inbox/projects-screen.tsx#SpendingScreen`

Opens from: "Spending" in [Settings]; "Show all folders" on an empty [Folder].

States: loading ("Loading usage…"), no-usage ("No usage recorded for this period."), cost (dollars large, tokens under it), tokens (tokens large, cost under it), missing-cost ("Reported cost" and "Some runs have no reported cost."), range-7 (weekday under each bar, last is "Today"), range-30 (three dates under the chart), range-90 (weekly bars), bar-selected (other bars dimmed; totals, models and rows cover that bar), saved ("Showing saved usage." with "Retry", host not connected), not-connected ("Connect to the host to load usage." with "Retry"), update-failed ("Couldn’t update usage." with "Retry"), split-folders (folder rows with amounts, "Other folders" last), split-chats (chat rows with amounts, "Untitled chat" when unnamed), folders-loading (spinner, "Loading folders"), folders-failed ("Couldn’t load folders"), no-folders ("No folders", "Add a folder on your Mac to see it here."), unreachable ([Offline empty state] when no folders are saved), folder-unavailable (folder.badge.questionmark, "Unavailable"), folder-needs-you (dot on the folder icon)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| spending.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Home] | apps/ios/src/ui/stack-options.ts:13 |
| spending.new-chat | "New chat" | icon-button | square.and.pencil | press | Pushes the New Agent screen | apps/ios/src/inbox/inbox-toolbar.tsx:69 |
| spending.range | "Spending period": "7 days", "30 days", "90 days" | select | None | press a segment | Reloads for that period and clears the selected bar | apps/ios/src/inbox/usage-header.tsx:63 |
| spending.retry | "{notice}" and "Retry" | button | None | press | Asks the host for usage again | apps/ios/src/inbox/usage-header.tsx:76 |
| spending.toggle-measure | "{total}. Show tokens" or "{total} tokens. Show cost" | button | arrow.up.arrow.down | press | Swaps cost and tokens everywhere on the page | apps/ios/src/inbox/usage-header.tsx:95 |
| spending.bar | "{day}, {amount}" | button | None | press | Selects that day or week; press again to clear | apps/ios/src/inbox/usage-header.tsx:118 |
| spending.split | "Break down usage by": "Folders", "Chats" | select | None | press a segment | Swaps the rows below | apps/ios/src/inbox/usage-header.tsx:191 |
| spending.open-folder | "{folder}, {detail}, {path}, {amount}" | row | folder.fill or folder.badge.questionmark; chevron.right | press | Opens [Folder] in place of this screen | apps/ios/src/inbox/projects-screen.tsx:215 |
| spending.open-chat | "{title}" with its amount | row | chevron.right | press | Opens the chat in place of this screen | apps/ios/src/inbox/projects-screen.tsx:144 |
| spending.shortcut-new-agent | "New Agent" | shortcut | None | Cmd+N | Pushes the New Agent screen | apps/ios/src/inbox/projects-screen.tsx:48 |
| spending.shortcut-palette | "Command Palette" | shortcut | None | Cmd+K | Opens [Command palette]; no visible control does here | apps/ios/src/inbox/projects-screen.tsx:40 |

## Models

Source: `apps/ios/src/settings/models-page.tsx#ModelsPage`

Opens from: "Models" in [Settings].

States: ready (one section per signed-in provider, titled "{provider}", "{provider} · harness" or "{provider} · ACP agent"), one-account ("Account" row), several-accounts (a row each, "In Use" on the active one), loading (spinner), load-failed ("Can’t load models" with the message), no-providers ("No providers signed in", "Sign in to a provider in Nyte’s Settings on {host}."), starred (star.fill), hidden (name in grey, star disabled), change-failed ([Error toast] "Couldn’t change {model}", the control goes back)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| models.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Settings] | apps/ios/src/settings/settings-screen.tsx:135 |
| models.star | "Star {model}" or "Unstar {model}" | icon-button | star or star.fill | press | Moves the model to or from the top of the model menu; disabled when the model is off | apps/ios/src/settings/models-page.tsx:136 |
| models.show | "Show {model}" | toggle | None | press | Shows or hides the model in the model menu | apps/ios/src/settings/models-page.tsx:142 |

## Folders

Source: `apps/ios/src/settings/projects-screen.tsx#ProjectsPage`

Opens from: "Folders" in [Settings].

States: ready ("Folders on {host}", each row with its location and "Trusted"), pinned (pin.fill, "Pinned"), unavailable (row disabled, folder.badge.questionmark, "Unavailable"), loading (spinner), load-failed ("Can’t load folders" with the message), empty ("No folders on {host}"), saved (host not connected; the footer ends with "Updated {time} ago.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folders.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Settings] | apps/ios/src/settings/settings-screen.tsx:132 |
| folders.start-agent | "{folder}"; hint "Starts a new agent in this folder" | row | folder.fill; square.and.pencil | press | Chooses the folder and replaces Settings with the New Agent screen | apps/ios/src/settings/projects-screen.tsx:77 |
| folders.pin | "Pin" or "Unpin" | gesture | pin or pin.slash | swipe right, then press; full swipe also runs it | Pin mark appears or clears | apps/ios/src/settings/projects-screen.tsx:83 |
| folders.trust | "Trust" | gesture | checkmark.shield | swipe right, then press | Opens [Trust folder] | apps/ios/src/settings/projects-screen.tsx:89 |
| folders.untrust | "Untrust" | gesture | shield.slash | swipe right on a trusted folder, then press | "Trusted" clears with no confirmation | apps/ios/src/settings/projects-screen.tsx:89 |
| folders.remove | "Remove" | gesture | trash | swipe left, then press | Opens [Remove folder] | apps/ios/src/settings/projects-screen.tsx:97 |
| folders.rename | "Rename" | gesture | pencil | swipe left, then press | Opens [Rename Folder] | apps/ios/src/settings/projects-screen.tsx:104 |
| folders.add | "Add Folder…" | button | folder.badge.plus | press | Opens [Add Folder] | apps/ios/src/settings/projects-screen.tsx:113 |
| folders.empty-add | "Add Folder…" | button | None (folder above the title) | press | Opens [Add Folder]; empty state only | apps/ios/src/settings/projects-screen.tsx:131 |

## Host settings page

Source: `apps/ios/src/settings/server-settings-page.tsx#ServerSettingsPage`

Opens from: a section row under "On {host}" in [Settings]. The title is the section name. Rows come from the host's settings feed, so labels are "{title}" with an optional "{description}".

States: one-source (no group titles), several-sources (a group per source, titled with it), pending (new value shown before the host confirms), change-failed ([Error toast] "Couldn’t change {title}", the control goes back), invalid-number ([Invalid number]), secret-saved (placeholder "Saved", remove button shown), secret-not-set (placeholder "Not set"), secret-typed (save button shown)

Built-in rows today, from `server/app/app.go`: Notifications has "Include subagent chats" and "Badge and bounce the Dock icon"; Chats has "Settle stopped chats after"; Agents has "Keep the Mac awake" and "Inline UI in replies"; Storage has "Keep run snapshots for (days)". The host's "Notify me when a chat" is not drawn, see [Not reachable].

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| host-settings.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Settings] | apps/ios/src/settings/settings-screen.tsx:139 |
| host-settings.switch | "{title}" | toggle | None | press | Turns the setting on or off on the host | apps/ios/src/settings/server-settings-page.tsx:113 |
| host-settings.choice | "{title}": one entry per choice | select | None | press | Menu of choices; the picked one is saved | apps/ios/src/settings/server-settings-page.tsx:125 |
| host-settings.text | "{title}", placeholder "{title}" | field | None | type, then Return or leave the field | Saves the text | apps/ios/src/settings/server-settings-page.tsx:208 |
| host-settings.number | "{title}", placeholder "Number" | field | None | type, then Return or leave the field | Saves the number, or opens [Invalid number] | apps/ios/src/settings/server-settings-page.tsx:208 |
| host-settings.secret | "{title}", placeholder "Saved" or "Not set" | field | None | type, then Return | Saves the secret and empties the field | apps/ios/src/settings/server-settings-page.tsx:249 |
| host-settings.save-secret | "Save {title}" | button | None | press | Same as Return; shown only with text typed | apps/ios/src/settings/server-settings-page.tsx:256 |
| host-settings.remove-secret | "Remove {title}" | button | None | press | Clears the saved secret with no confirmation; shown only when one is saved | apps/ios/src/settings/server-settings-page.tsx:258 |

## Tailscale

Source: `apps/ios/src/settings/tailscale-screen.tsx#TailscalePage`

Opens from: "Tailscale" in [Settings].

States: route-nyte ("This Device" section shown; footer "Nyte connects this {device} directly to your tailnet. No separate VPN app is needed."), route-app (no "This Device"; footer "Turn on the Tailscale app on this {device} and use the same tailnet as your Mac."), connected ("Account", "Device Name", "Tailnet" rows and "Sign Out…"), starting ("Starting…"), signed-out ("Not signed in"), waiting-for-approval (admin text and "Sign Out…"), off ("Off"), stopped ("Stopped" and the message), host-details ("Mac Account" and "Secure Address": "Ready", "Getting ready…" or "Off", once the host answers)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tailscale.back | System back button, no label in source | icon-button | System | press, or swipe from the edge | Returns to [Settings] | apps/ios/src/settings/settings-screen.tsx:129 |
| tailscale.route | "Connect through": "Nyte", "Tailscale App" | select | None | press a segment | Changes route at once and reconnects to the host | apps/ios/src/settings/tailscale-screen.tsx:51 |
| tailscale.sign-in | "Sign In to Tailscale" | button | None | press | Opens [Tailscale sign-in]; signed-out only | apps/ios/src/settings/tailscale-screen.tsx:81 |
| tailscale.start | "Start Tailscale" | button | None | press | Starts it, with [Tailscale sign-in] when needed; off or stopped only | apps/ios/src/settings/tailscale-screen.tsx:84 |
| tailscale.sign-out | "Sign Out…" | button | None | press | Opens [Sign out of Tailscale] | apps/ios/src/settings/tailscale-screen.tsx:111 |
| tailscale.copy-value | Account, device name, tailnet, address and Mac account values | gesture | None | long press | System text selection with Copy | apps/ios/src/settings/tailscale-screen.tsx:70 |

## Connection

Source: `apps/ios/src/computers/connection-screen.tsx#ConnectionScreen`

Opens from: "Connection" in [Host menu]; the active host in [Settings]. The title is the host name.

States: connected ("Status" "Connected", "Version" row), too-old (version text asks to update Nyte on this device or on the host), connecting ("Connecting…"), reconnecting ("Reconnecting…", "Last seen" and "Next try" rows counting down), unreachable ("Can’t reach" with help), keeps-dropping ("Keeps dropping" with help), offline ("Offline" with help), not-paired ("Not paired", fix text and "Pair Again"), another-server ("Another server", fix text and "Pair Again"), tailscale-sign-in ("Sign in", fix text and button), needs-approval ("Needs approval", fix text, no button), tailscale-stopped ("Tailscale stopped", fix text and "Start Tailscale"), reconnected-before ("Last reconnect" row and "Copy Reconnect Log")

Below, "opens on top" becomes "replaces this sheet" when the user came from [Settings].

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| connection.close | System close button, no label in source | icon-button | System | press | Closes the sheet | apps/ios/src/ui/form-sheet.tsx:38 |
| connection.sign-in | "Sign In to Tailscale" or "Start Tailscale" | button | person.badge.key | press | Opens [Tailscale sign-in], then reconnects | apps/ios/src/computers/connection-screen.tsx:116 |
| connection.pair-again | "Pair Again" | button | qrcode.viewfinder | press | Opens [Pairing scanner] on top | apps/ios/src/computers/connection-screen.tsx:123 |
| connection.copy-log | "Copy Reconnect Log" | button | doc.on.doc | press | Copies the log; nothing on screen changes | apps/ios/src/computers/connection-screen.tsx:130 |
| connection.rename | "Rename" | button | pencil | press | Opens [Rename Host] on top | apps/ios/src/computers/connection-screen.tsx:136 |
| connection.switch-host | "Switch Host" | button | arrow.left.arrow.right; system menu indicator | press | Opens [Switch Host menu] | apps/ios/src/computers/connection-screen.tsx:137 |
| connection.copy-value | Address and version values | gesture | None | long press | System text selection with Copy | apps/ios/src/computers/connection-screen.tsx:69 |

## Switch Host menu

Source: `apps/ios/src/computers/connection-screen.tsx#ConnectionScreen`

Opens from: "Switch Host" in [Connection].

States: other-hosts (a row for each other saved host), only-host (just the two pairing items)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| switch-host-menu.host | "{name}" | menu-item | desktopcomputer | press | Closes sheets and shows [Home] for that host | apps/ios/src/computers/connection-screen.tsx:142 |
| switch-host-menu.paste | "Paste Pairing Link" | menu-item | doc.on.clipboard | press | Opens [Paste Pairing Link] | apps/ios/src/computers/connection-screen.tsx:150 |
| switch-host-menu.scan | "Scan Pairing Code" | menu-item | qrcode.viewfinder | press | Opens [Pairing scanner] | apps/ios/src/computers/connection-screen.tsx:155 |

## Welcome

Source: `apps/ios/src/computers/welcome-screen.tsx#WelcomeScreen`

Opens from: launch with no saved host; forgetting the last host.

States: first-launch ("Pair with Your Mac", "On your Mac, open Nyte › Settings › Remote Access › Pair Device."), repair (adds "Pair with your Mac again to restore access." when saved hosts can't be read)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| welcome.scan | "Scan Pairing Code" | button | None | press | Opens [Pairing scanner] | apps/ios/src/computers/welcome-screen.tsx:46 |
| welcome.paste | "Paste Pairing Link" | button | None | press | Opens [Paste Pairing Link] | apps/ios/src/computers/welcome-screen.tsx:52 |

## Pairing scanner

Source: `apps/ios/src/computers/scan-screen.tsx#ScanScreen`

Opens from: every "Scan Pairing Code" control; "Pair Again" in [Connection]; "Scan a New Code" in [Pair with host].

States: permission-prompt (system camera prompt on first open), looking (live camera, corner reticle, "Point at the pairing code on your Mac"), invalid (exclamationmark.circle.fill, "That’s not a Nyte pairing code"; scanning goes on), connecting (camera paused, spinner, "Connecting…"), camera-denied ("Camera access is off", no camera feed), no-camera ("No camera on this device", no "Allow Camera"), camera-error ([Error toast] "The camera stopped"). Always dark.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| scanner.read-code | Camera feed | gesture | None | a QR code enters the frame | A valid code replaces the scanner with [Pair with host] | apps/ios/src/computers/scan-screen.tsx:39 |
| scanner.close | "Close scanner" | icon-button | xmark | press | Closes the scanner | apps/ios/src/computers/scan-screen.tsx:76 |
| scanner.paste | "Paste Link" | button | doc.on.clipboard | press | Replaces the scanner with [Paste Pairing Link] | apps/ios/src/computers/scan-screen.tsx:90 |
| scanner.allow-camera | "Allow Camera" | button | None | press | System camera prompt, or the iOS Settings app once denied | apps/ios/src/computers/scan-screen.tsx:163 |
| scanner.paste-fallback | "Paste Pairing Link" | button | None | press | Same as scanner.paste; shown without a camera feed | apps/ios/src/computers/scan-screen.tsx:167 |

## Paste Pairing Link

Source: `apps/ios/src/computers/host-form-screen.tsx#PasteLinkForm`

Opens from: every "Paste Pairing Link" and "Paste Link" control; "Add Host by Address" in [Host menu] and [Command palette].

States: empty ("Pair" disabled, keyboard up), typed ("Pair" enabled), invalid (exclamationmark.circle.fill with "That isn't a Nyte pairing link.", "That pairing link is incomplete. Show a new one on the server's Mac." or "That pairing link has no Tailscale address. Show a new one on the server's Mac.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| paste-link.close | System close button, no label in source | icon-button | System | press | Closes the sheet | apps/ios/src/ui/form-sheet.tsx:38 |
| paste-link.field | "Pairing link", placeholder "nyte://pair?…" | field | None | type or paste; Go on the keyboard | Go does the same as "Pair" | apps/ios/src/computers/host-form-screen.tsx:86 |
| paste-link.route | "Connect Through": "Built-in Tailscale", "Tailscale App" | select | None | press | Menu of choices; changes the route for the whole app at once | apps/ios/src/computers/host-form-screen.tsx:102 |
| paste-link.pair | "Pair" | button | None | press | Replaces the sheet with [Pair with host], or shows the problem | apps/ios/src/computers/host-form-screen.tsx:116 |

## Pair with host

Source: `apps/ios/src/computers/pairing-code-screen.tsx#PairingCodeScreen`

Opens from: a scanned code; a pasted link; `{scheme}://pair?…`. The title is "Pair with {name}". Pairing starts by itself.

States: connecting (spinner, "Connecting to {name}…", address in the footer), tailscale-sign-in ([Tailscale sign-in] opens by itself when the built-in route needs it), waiting (large code, "Confirm this code on your Mac", "Pair only if {name} shows the same code.", "Waiting for {name}…"), paired (host saved; the app redraws on that host's [Home]), not-allowed ("Not allowed"), closed ("Pairing closed"), denied ("Link no longer works"), unreachable ("Can’t reach {name}"), sign-in-needed ("Sign in to Tailscale"), waiting-for-approval ("Waiting for approval"), tailscale-stopped ("Tailscale stopped"), not-saved ("Couldn’t save"), already-used (a link paired in this session goes to [Home]), bad-link ([Not found] "Can’t pair")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pair.close | System close button, no label in source | icon-button | System | press, or swipe down | Stops pairing and closes the sheet | apps/ios/src/ui/form-sheet.tsx:38 |
| pair.try-again | "Try Again" | button | None | press | Starts pairing again; unreachable, waiting-for-approval, tailscale-stopped and not-saved | apps/ios/src/computers/pairing-code-screen.tsx:91 |
| pair.sign-in | "Sign In to Tailscale" | button | None | press | Starts again, which opens [Tailscale sign-in]; sign-in-needed | apps/ios/src/computers/pairing-code-screen.tsx:91 |
| pair.scan-new-code | "Scan a New Code" | button | None | press | Replaces the sheet with [Pairing scanner]; not-allowed, closed and denied | apps/ios/src/computers/pairing-code-screen.tsx:91 |

## Tailscale sign-in

Source: `apps/ios/modules/nyte-tailscale/ios/TailnetSignIn.swift#TailnetSignIn`

Opens from: "Sign In to Tailscale" and "Start Tailscale" in [Tailscale], [Connection], [Offline empty state] and [Pair with host]; by itself while pairing.

States: system-web-sheet (Apple's sign-in web sheet with Tailscale's page), signed-in (closes and Nyte reconnects), cancelled (closes, nothing changes; pairing shows sign-in-needed), failed ([Error toast] "Couldn’t sign in to Tailscale")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tailscale-sign-in.page | Tailscale's web page and the system cancel button, no label in source | link | System | press | Signs in or cancels | apps/ios/modules/nyte-tailscale/ios/TailnetSignIn.swift:21 |

## Rename Host

Source: `apps/ios/src/computers/host-form-screen.tsx#RenameForm`

Opens from: "Rename" in [Connection]; swipe "Rename" on the active host in [Settings].

States: ready (footer "The name is kept on the host. Every paired device shows it."), empty-name ("Save" disabled), host-unavailable ("Save" disabled, footer "{host} isn’t connected." or "This {device} is offline."), failed ([Error toast] "Couldn’t rename {host}"), not-active-host ([Not found] "Host not found")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rename-host.close | System close button, no label in source | icon-button | System | press | Closes the sheet | apps/ios/src/ui/form-sheet.tsx:38 |
| rename-host.name | "Name", placeholder "{host}" | field | None | type; Done on the keyboard | Done does the same as "Save" | apps/ios/src/computers/host-form-screen.tsx:149 |
| rename-host.save | "Save" | button | None | press | Renames the host and closes the sheet | apps/ios/src/computers/host-form-screen.tsx:160 |

## Connection banner

Source: `apps/ios/src/ui/status-line.tsx#StatusLine`

Opens from: shows by itself across the top of every inbox-stack screen while the host is not connected, after a 3 second grace.

States: hidden (connected, updating, or within the grace), connecting ("Connecting to {host}…", arrow.triangle.2.circlepath), reconnecting ("Reconnecting to {host}…", same icon), unreachable ("Can’t reach {host}", desktopcomputer.trianglebadge.exclamationmark), keeps-dropping ("Connection to {host} keeps dropping", same warning icon), offline ("This {device} is offline", wifi.slash), blocked-pairing ("Pair with {host} again to reconnect", lock.fill), blocked-sign-in ("Tailscale sign-in required", lock.fill), blocked-approval ("Waiting for device approval", lock.fill), blocked-stopped ("Tailscale stopped in Nyte", lock.fill), with-saved-time (adds " · Saved {time} ago"; on [Home] with chats only)

No controls. Pressing the banner does nothing.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |

## Chat notice

Source: `apps/ios/src/inbox/inbox-tabs.tsx#InboxTabsFrame`

Opens from: a chat finishes or fails while the app is in front, by the host's notification settings, and that chat is not open. It is an in-app card at the top, up for 5 seconds.

States: finished (checkmark.circle, "{chat title}", "Done"), failed (xmark.circle.fill, "{chat title}", "Failed"), held-back (a sheet is over the inbox or [Sidebar] is open; shows when that ends)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-notice.open | "{chat title}"; hint "Opens the chat" | button | Status glyph; chevron.right | press | Opens the chat | apps/ios/src/inbox/inbox-tabs.tsx:74 |
| chat-notice.dismiss | Card | gesture | None | swipe up | The card leaves | apps/ios/src/ui/notice-card.tsx:91 |

## Waiting banner

Source: `apps/ios/src/inbox/waiting-alert.tsx#WaitingAlert`

Opens from: a chat starts to need an answer while the app is in front and that chat is not open. Up for 5 seconds. On [Home], [Settings] and [Folder] there is only a haptic and a VoiceOver announcement.

States: shown (questionmark.bubble.fill, "{chat title} needs you"), replaced (a newer chat takes the card), cleared (the chat is answered or opened)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| waiting-banner.open | "{chat title} needs you"; hint "Opens the chat" | button | questionmark.bubble.fill; chevron.right | press | Closes any sheet and opens the chat | apps/ios/src/inbox/waiting-alert.tsx:84 |
| waiting-banner.dismiss | Card | gesture | None | swipe up | The card leaves | apps/ios/src/ui/notice-card.tsx:91 |

## Error toast

Source: `apps/ios/src/ui/toast.tsx#Toaster`

Opens from: a failed action. Sits above the bottom edge or the keyboard for 4 seconds.

States: title-only (one line), with-detail (up to two lines under the title), stacked (up to 3, newest on top)

Titles raised in this scope: "Couldn't pin", "Couldn't unpin", "Couldn't rename", "Couldn't archive", "Couldn't unarchive", "Couldn't mark as read", "Couldn't delete", "Couldn’t refresh usage", "Couldn’t change {title}", "Couldn’t rename {name}", "Couldn’t pin {folder}", "Couldn’t unpin {folder}", "Couldn’t change trust for {folder}", "Couldn’t remove {folder}", "Couldn’t forget {name}", "Couldn’t sign in to Tailscale", "Couldn’t sign out of Tailscale", "Couldn’t open Settings.", "The camera stopped", "Couldn’t switch to {name}", "Couldn’t open the link".

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| toast.dismiss | "Dismiss {title}" | icon-button | xmark (exclamationmark.circle.fill leads the card) | press | The toast leaves | apps/ios/src/ui/notice-card.tsx:150 |
| toast.tap | Card | gesture | None | press anywhere on the card | The toast leaves | apps/ios/src/ui/notice-card.tsx:109 |
| toast.swipe | Card | gesture | None | swipe down | The toast leaves | apps/ios/src/ui/notice-card.tsx:91 |

## Offline empty state

Source: `apps/ios/src/ui/offline-empty-state.tsx#OfflineEmptyState`

Opens from: [Home], [Folder], [Archived chats] and [Spending] when the host is lost and nothing is saved.

States: no-chats ("No chats saved on this {device}", drawer illustration), no-folders ("No folders saved on this {device}", drawer illustration), offline (detail "Connect to Wi-Fi or cellular data. Nyte will reconnect to {host} automatically."), host-away (detail "Nyte will reconnect when {host} is back on Tailscale."), sign-in ("Connect through Nyte", tailnet illustration, button), approval ("Waiting for your admin", tailnet illustration), stopped ("Tailscale stopped", tailnet illustration, button), not-paired ("Not paired", no button), another-server ("Another Nyte answered", no button)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| offline.sign-in | "Sign In to Tailscale" or "Start Tailscale" | button | None | press | Opens [Tailscale sign-in], then reconnects | apps/ios/src/ui/offline-empty-state.tsx:34 |

## Rename Chat

Source: `apps/ios/src/inbox/session-actions.ts#useSessionActions`

Opens from: "Rename…" in [Chat row menu]. System prompt titled "Rename Chat", filled with the title.

States: default (text entered is saved), empty-text (OK closes and changes nothing)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rename-chat.title | Title, no label in source | field | None | type | Edits the name | apps/ios/src/inbox/session-actions.ts:52 |
| rename-chat.confirm | System OK button, no label in source | button | None | press | Renames the chat | apps/ios/src/inbox/session-actions.ts:55 |
| rename-chat.cancel | System Cancel button, no label in source | button | None | press | Closes the prompt | apps/ios/src/inbox/session-actions.ts:52 |

## Delete chat

Source: `apps/ios/src/inbox/session-actions.ts#useSessionActions`

Opens from: "Delete…" in [Chat row menu]. System alert titled "Delete “{title}”?" with "This chat and its history are deleted."

States: confirmation (always)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| delete-chat.confirm | "Delete" | button | None | press | The row leaves the list | apps/ios/src/inbox/session-actions.ts:80 |
| delete-chat.cancel | "Cancel" | button | None | press | Closes the alert | apps/ios/src/inbox/session-actions.ts:78 |

## Add Folder

Source: `apps/ios/src/settings/folder-actions.ts#promptAddFolder`

Opens from: "Add Folder…" in [Folders]; "Edit" in [Couldn't add the folder]. System prompt titled "Add Folder" with "Its path on {host}, such as ~/Developer/app."

States: empty (first open), refilled (after a failure, with the text typed before)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| add-folder.path | Path, no label in source | field | None | type | Edits the path | apps/ios/src/settings/folder-actions.ts:33 |
| add-folder.confirm | "Add" | button | None | press | The folder joins the list, or opens [Couldn't add the folder] | apps/ios/src/settings/folder-actions.ts:39 |
| add-folder.cancel | "Cancel" | button | None | press | Closes the prompt | apps/ios/src/settings/folder-actions.ts:37 |

## Couldn't add the folder

Source: `apps/ios/src/settings/folder-actions.ts#promptAddFolder`

Opens from: "Add" in [Add Folder] with a bad path or a refusal from the host. System alert titled "Couldn’t add the folder".

States: no-path ("Type the folder’s path."), not-absolute ("Type the folder’s full path, starting with / or ~/."), home-unknown ("Type the folder’s full path, starting with /."), host-refused (the host's message)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| add-folder-failed.edit | "Edit" | button | None | press | Opens [Add Folder] with the same text | apps/ios/src/settings/folder-actions.ts:27 |
| add-folder-failed.cancel | "Cancel" | button | None | press | Closes the alert | apps/ios/src/settings/folder-actions.ts:25 |

## Rename Folder

Source: `apps/ios/src/settings/folder-actions.ts#promptRenameFolder`

Opens from: swipe "Rename" in [Folders]. System prompt titled "Rename Folder", filled with the name.

States: default (text entered is saved), unchanged (empty or same name closes and changes nothing)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rename-folder.name | Name, no label in source | field | None | type | Edits the name | apps/ios/src/settings/folder-actions.ts:65 |
| rename-folder.confirm | "Rename" | button | None | press | The row shows the new name | apps/ios/src/settings/folder-actions.ts:71 |
| rename-folder.cancel | "Cancel" | button | None | press | Closes the prompt | apps/ios/src/settings/folder-actions.ts:69 |

## Trust folder

Source: `apps/ios/src/settings/folder-actions.ts#changeFolderTrust`

Opens from: swipe "Trust" in [Folders]. System alert titled "Trust {folder}?" with "Its context files, system prompt and skills go into every agent’s prompt in this folder. Trust only folders you know."

States: confirmation (trusting only; "Untrust" skips it)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| trust-folder.confirm | "Trust" | button | None | press | "Trusted" shows on the row | apps/ios/src/settings/folder-actions.ts:153 |
| trust-folder.cancel | "Cancel" | button | None | press | Closes the alert | apps/ios/src/settings/folder-actions.ts:152 |

## Remove folder

Source: `apps/ios/src/settings/folder-actions.ts#confirmRemoveFolder`

Opens from: swipe "Remove" in [Folders]. System alert titled "Remove {folder}?" with "It leaves your folders. Its chats stay and move to Home, and its files stay on disk."

States: confirmation (always), busy (second alert "Couldn’t remove {folder}" with "A chat in this folder is still working. Stop it, then try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| remove-folder.confirm | "Remove" | button | None | press | The row leaves, or the busy alert shows | apps/ios/src/settings/folder-actions.ts:99 |
| remove-folder.cancel | "Cancel" | button | None | press | Closes the alert | apps/ios/src/settings/folder-actions.ts:97 |
| remove-folder.busy-ok | System OK button, no label in source | button | None | press | Closes the busy alert | apps/ios/src/settings/folder-actions.ts:104 |

## Forget host

Source: `apps/ios/src/computers/host-actions.ts#confirmForget`

Opens from: swipe "Forget" on a host in [Settings]. System alert titled "Forget {name}?" with "This {device} stops showing its agents and clears what it saved. They keep running on {name}. To remove this {device} from {name}, use Settings › Remote Access there."

States: confirmation (always)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| forget-host.confirm | "Forget" | button | None | press | Active host: sheets close, then another host's [Home], or [Welcome] when none is left. Other host: the row leaves | apps/ios/src/computers/host-actions.ts:18 |
| forget-host.cancel | "Cancel" | button | None | press | Closes the alert | apps/ios/src/computers/host-actions.ts:17 |

## Sign out of Tailscale

Source: `apps/ios/src/settings/tailscale-screen.tsx#confirmSignOut`

Opens from: "Sign Out…" in [Tailscale]. System alert titled "Sign out of Tailscale?" with "Nyte can’t reach your Mac until you sign in again, and this {device} has to pair again. Your Mac keeps running."

States: confirmation (always)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tailscale-sign-out.confirm | "Sign Out" | button | None | press | [Tailscale] shows "Not signed in"; the host disconnects | apps/ios/src/settings/tailscale-screen.tsx:150 |
| tailscale-sign-out.cancel | "Cancel" | button | None | press | Closes the alert | apps/ios/src/settings/tailscale-screen.tsx:149 |

## Invalid number

Source: `apps/ios/src/settings/server-settings-page.tsx#FieldRow`

Opens from: leaving a number field in [Host settings page] with text the setting does not accept. System alert titled "Couldn’t change {title}".

States: out-of-range (the rule, such as "Enter {kind} from {min} to {max}."; the field goes back to the saved value)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| invalid-number.ok | System OK button, no label in source | button | None | press | Closes the alert | apps/ios/src/settings/server-settings-page.tsx:195 |

## Live Activity

Source: `apps/ios/src/activity/live-activity.tsx#WorkActivity`

Opens from: starts by itself on the Lock Screen while the app is in front and a chat works or needs an answer. One per host. Ends when nothing works or waits. The app has no switch for it.

States: working-one ("Working" and a running clock, chat title, moon mark), working-many ("{n} working", up to 2 chats each with a clock, "+{n} more"), needs-you-one (hand.raised.fill, "1 needs you", title, "Needs your answer", "Needs your approval", "Needs a secret" or "Needs you to sign in"), needs-you-many ("{n} need you", up to 2 chats, "+{n} more · +{n} working"), not-live ("Not live" replaces the clocks; host unreachable, or 15 minutes with no update)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| live-activity.open-chat | "{chat title}" | link | None | press | Opens the app at that chat through [Host link] | apps/ios/src/activity/live-activity.tsx:170 |
| live-activity.open-only-chat | "{chat title}", single chat layout | link | Moon mark | press | Opens the app at that chat through [Host link] | apps/ios/src/activity/live-activity.tsx:142 |
| live-activity.open-host | "{headline}" | link | hand.raised.fill or moon mark | press | Opens [Home] for that host through [Host link] | apps/ios/src/activity/live-activity.tsx:103 |
| live-activity.open-background | Rest of the card | link | None | press | Opens [Home] for that host through [Host link] | apps/ios/src/activity/activity-sync.ts:138 |

## Dynamic Island

Source: `apps/ios/src/activity/live-activity.tsx#WorkActivity`

Opens from: the same activity as [Live Activity], on devices that have the island.

States: minimal (glyph only), compact (glyph leading; clock for one working chat, else the count), expanded (headline leading, clock or rest text trailing, chat rows below, no large moon), not-live (count instead of the clock; "Not live" when expanded)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| island.open | Compact or minimal island | link | hand.raised.fill or moon mark | press | Opens [Home] for that host through [Host link] | apps/ios/src/activity/activity-sync.ts:138 |
| island.expand | Island | gesture | None | long press | System expands the island | apps/ios/src/activity/live-activity.tsx:92 |
| island.open-chat | "{chat title}" when expanded | link | None | press | Opens the app at that chat through [Host link] | apps/ios/src/activity/live-activity.tsx:95 |
| island.open-host | "{headline}" when expanded | link | hand.raised.fill or moon mark | press | Opens [Home] for that host through [Host link] | apps/ios/src/activity/live-activity.tsx:93 |

## App Shortcuts

Source: `apps/ios/plugins/app-intents/NyteAppIntents.swift#NyteShortcuts`

Opens from: Siri, Spotlight and the Shortcuts app. The app publishes up to 20 recent chats and the available folders per saved host.

States: with-choices (recent chats and folders listed, host name as the subtitle), no-choices (nothing published yet; empty lists), stale-choice (an item no longer published shows as "Chat" or "Project")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| shortcut.start-agent | "Start an Agent"; phrases "Start an agent in Nyte", "New Nyte agent" | shortcut | square.and.pencil | press or say the phrase | Opens the New Agent screen | apps/ios/plugins/app-intents/NyteAppIntents.swift:212 |
| shortcut.start-agent-project | "Project" parameter, optional | select | None | choose in Shortcuts | Opens New Agent on that host with the folder chosen, through [Host link] | apps/ios/plugins/app-intents/NyteAppIntents.swift:169 |
| shortcut.open-chat | "Open Chat"; phrases "Open a chat in Nyte", "Open a Nyte chat" | shortcut | bubble.left.and.bubble.right | press or say the phrase | Asks for a chat, then opens it through [Host link] | apps/ios/plugins/app-intents/NyteAppIntents.swift:221 |
| shortcut.open-chat-choice | "Chat" parameter, required | select | None | choose or search by title | Sets the chat to open | apps/ios/plugins/app-intents/NyteAppIntents.swift:189 |
| shortcut.active-agents | "Active Agents" ("Show Active Agents" in Shortcuts); phrases "Show active agents in Nyte", "What's running in Nyte" | shortcut | bolt.horizontal | press or say the phrase | Opens [Home] active-only | apps/ios/plugins/app-intents/NyteAppIntents.swift:230 |

## Deep links

Source: `apps/ios/app.config.ts#VARIANTS`

Opens from: any app, web page or QR code. The scheme is `nyte`, `nyte-preview` or `nyte-dev` by build. Every route in the route map also opens by its path.

States: paired (opens the target), unpaired (only pair links work; the rest land on [Welcome]), wrong-host ([Host link] switches host first)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| deep-link.pair | `{scheme}://pair?address&server&name&token` | link | None | open the link | Opens [Pair with host], or [Not found] "Can’t pair" with the reason | apps/ios/src/app/pair.tsx:8 |
| deep-link.host | `{scheme}://host/{server}` | link | None | open the link | [Host link], then [Home] | apps/ios/src/activity/host-path.ts:3 |
| deep-link.host-chat | `{scheme}://host/{server}/chat/{chat}` | link | None | open the link | [Host link], then the chat | apps/ios/src/activity/host-path.ts:9 |
| deep-link.host-new | `{scheme}://host/{server}/new?project={id}` | link | None | open the link | [Host link], then New Agent with the folder chosen | apps/ios/src/activity/host-link.tsx:109 |
| deep-link.active | `{scheme}://?active=1` | link | None | open the link | Opens [Home] active-only | apps/ios/src/app/(inbox)/(agents)/index.tsx:6 |
| deep-link.new | `{scheme}://new` | link | None | open the link | Opens the New Agent screen | apps/ios/plugins/app-intents/NyteAppIntents.swift:178 |

## Host link

Source: `apps/ios/src/activity/host-link.tsx#HostLinkScreen`

Opens from: `{scheme}://host/…` links, [Live Activity], [Dynamic Island] and [App Shortcuts].

States: opening (spinner, no text), switching-host (the link's host is not active; the target opens once it connects), timed-out (60 seconds: [Error toast] "Couldn’t open the link", "{name} didn’t connect."), switch-failed ([Error toast] "Couldn’t switch to {name}", then [Home]), unknown-host ("Mac not found", "This link opens a Mac this {device} isn’t connected to. Connect to it, then try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| host-link.back-to-inbox | "Back to Inbox" | button | None (questionmark.circle above the title) | press | Shows [Home]; unknown-host only | apps/ios/src/ui/not-found.tsx:12 |

## Not found

Source: `apps/ios/src/ui/not-found.tsx#NotFound`

Opens from: a link or route with a bad path or parameter.

States: page ("Page not found", "This page doesn’t exist in Nyte."), chat ("Chat not found", "This chat doesn’t exist."), work ("Work not found", "This work isn't in a chat."), folder ("Folder not found", "This folder doesn’t exist."), host ("Host not found", "This {device} has no saved host by that link."), pair ("Can’t pair" with the reason), model ("No chat here", "Open the chat, then choose its model."), terminals ("Terminals not found", "Open terminals from a folder or a chat."), terminal ("Terminal not found", "This terminal doesn’t exist."), canvas ("Canvas not found", "This canvas doesn’t exist."), photo ("No photo to mark up", "Attach a photo first, then open markup.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| not-found.back-to-inbox | "Back to Inbox" | button | None (questionmark.circle above the title) | press | Shows [Home], or [Welcome] when unpaired | apps/ios/src/ui/not-found.tsx:12 |

## Saved connections unavailable

Source: `apps/ios/src/app/_layout.tsx#Gate`

Opens from: launch when saved hosts can't be read, such as before the first unlock. Takes the whole screen.

States: loading (blank page while saved hosts are read), unavailable (exclamationmark.circle, "Can’t open saved connections", "Make sure your device is unlocked, then try again."; retries by itself when the app comes back to the front)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| saved-connections.try-again | "Try Again" | button | None | press | Reads saved hosts again, then [Home], [Welcome] or this screen | apps/ios/src/app/_layout.tsx:98 |

## Keyboard command list

Source: `apps/ios/modules/nyte-native/ios/NyteNativeModule.swift#keyCommands`

Opens from: holding Cmd on a hardware keyboard. iOS lists only the commands bound on the current screen.

States: per-screen (the bindings listed under each surface above)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| keyboard.show-commands | "New Agent", "Command Palette", "Send", "Stop Agent", "Back", "Previous Result", "Next Result" | shortcut | None | hold Cmd | System list of the commands bound now | apps/ios/modules/nyte-native/ios/NyteNativeModule.swift:143 |

## Development menu

Source: `apps/ios/src/development/development-menu.ts#DevelopmentMenu`

Opens from: the Expo dev menu, in development builds only.

States: paired (every item works), unpaired (screen items show an alert "Development action failed", "Pair with your Mac first."), no-chats (chat items show the same alert, "There are no conversations on your Mac.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| dev-menu.open-inbox | "Open Inbox" | menu-item | None | press | Shows [Home] | apps/ios/src/development/development-menu.ts:10 |
| dev-menu.open-settings | "Open Settings" | menu-item | None | press | Opens [Settings] | apps/ios/src/development/development-menu.ts:11 |
| dev-menu.open-conversation | "Open conversation" | menu-item | None | press | Opens the current or newest chat | apps/ios/src/development/development-menu.ts:12 |
| dev-menu.open-changes | "Open changed files" | menu-item | None | press | Opens that chat's changed files | apps/ios/src/development/development-menu.ts:13 |
| dev-menu.preview-working | "Live Activity: working preview" | menu-item | None | press | Starts a sample [Live Activity], working | apps/ios/src/development/development-menu.ts:52 |
| dev-menu.preview-needs-you | "Live Activity: needs you preview" | menu-item | None | press | Starts a sample [Live Activity], needs you | apps/ios/src/development/development-menu.ts:57 |
| dev-menu.stop-preview | "Stop Live Activity preview" | menu-item | None | press | Ends the sample | apps/ios/src/development/development-menu.ts:62 |

## Not reachable

- "Notify me when a chat" (`notifications.when`): the host sends it as a `multiple` setting, and `FIELD_TYPES` in `apps/ios/src/settings/server-settings.ts:33` leaves that type out. So `MultipleRow` (`apps/ios/src/settings/server-settings-page.tsx:140`) never renders. `design/mobile/ios/screens/settings-pages.elyx` draws these rows.
- "On" or "Off" beside "Notifications": `pageSummary` looks for `notifications.enabled` (`apps/ios/src/settings/server-settings.ts:18`), which the host no longer declares.
- `trayActivity` (`apps/ios/src/inbox/sessions.ts:61`): no caller.
- `openPalette` on the inbox actions (`apps/ios/src/inbox/inbox-actions.ts:52`): no control calls it; "Search" and Cmd+K call the palette directly.
- `show` on the drawer control (`apps/ios/src/ui/drawer.tsx:223`): no caller, so only the swipe opens [Sidebar].
- "Developer" command group (`apps/ios/src/inbox/palette-commands.ts:12`): declared, no command uses it.
- `Unarchive` for a chat row in [Home] or [Folder]: those lists leave archived chats out.
- `SearchField` (`apps/ios/src/ui/search-field.tsx`), `ActivityIcon` (`apps/ios/src/ui/activity-icon.tsx`) and `pushMenuAction` (`apps/ios/src/ui/navigation-menu.tsx`): rendered only by out-of-scope screens.
- Home Screen quick actions: none declared in the app config or native modules.
- Home Screen and Lock Screen widgets: none; the widget extension holds only the Live Activity.
- System notifications and notification actions: `expo-notifications` is installed and the push entitlement is set, but no JavaScript imports it, asks for permission or registers a token. [Chat notice] and [Waiting banner] are in-app only.

## Open questions

- [Home] turns row swipes off so the right swipe can open [Sidebar] (`apps/ios/src/ui/swipe-actions.tsx:46`). Should a left swipe to archive work there?
- "Add Host by Address" opens a sheet that takes a pairing link, not an address. Which name stays?
- "Show all folders" clears a filter on [Home] but opens [Spending] from [Folder]. Is [Spending] meant to be the folder list?
- [Waiting banner] does not read "Notify me when a chat", while [Chat notice] does. Is that intended?
- `/new` exists in both the root stack and the inbox stack. [Folders] and `{scheme}://new` use the bare path; which one should they land on?
