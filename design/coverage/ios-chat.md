# iOS chat, composer, answers, changes, terminal and markup coverage

Scope: `apps/ios/src/{chat,composer,answers,changes,terminal,annotate}`. Icons are SF Symbols unless noted. "none" means the control has no icon. Native modules are cited where a scoped screen renders them.

## Chat screen

Source: `apps/ios/src/chat/chat-screen.tsx#ChatScreen`
Opens from: a chat row, search result, notification or deep link in the inbox; sending from [New agent screen]; a subagent row; Fork Chat
States: loading (no snapshot yet, spinner after 1 s, spoken "Loading chat"), loaded (transcript and dock), empty-starting (chat created locally, message not delivered), load-error ("Couldn't load this chat" with the server message, `exclamationmark.bubble`), offline-unsaved (host lost and nothing saved, "Chat not saved on this {iPhone or iPad}"), offline-saved (saved transcript, dock says Offline), untitled (no title capsule), away-from-end (jump button shown), asking (jump button becomes "Answer question"), subagent-chat (dock is [Subagent bar]), reduce-transparency (solid top strip instead of blur)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat.back | Native back button, no label set in source | icon-button | system chevron | click | Previous screen | apps/ios/src/inbox/inbox-tab-stack.tsx:25 |
| chat.back-swipe | Edge swipe back | gesture | none | swipe | Previous screen | apps/ios/src/inbox/inbox-tab-stack.tsx:16 |
| chat.back-key | Back | shortcut | none | Cmd+\[ | Previous screen | apps/ios/src/chat/chat-screen.tsx:27 |
| chat.options | Chat options | icon-button | ellipsis | click | Opens [Chat options menu] | apps/ios/src/chat/chat-header.tsx:48 |
| chat.jump-latest | Jump to latest | icon-button | arrow.down | click | Scrolls to the newest message; button hides | apps/ios/src/chat/chat-dock.tsx:70 |
| chat.answer-question | Answer question | button | arrow.down | click | Scrolls to the open ask card at the end | apps/ios/src/chat/chat-dock.tsx:71 |
| chat.offline-sign-in | Sign In to Tailscale | button | none | click | Starts Tailscale sign-in, then reconnects; only when sign-in is required | apps/ios/src/ui/offline-empty-state.tsx:34 |
| chat.offline-start-tailscale | Start Tailscale | button | none | click | Starts Tailscale, then reconnects; only when Tailscale stopped | apps/ios/src/ui/offline-empty-state.tsx:34 |

## Chat composer

Source: `apps/ios/src/composer/composer.tsx#Composer`
Opens from: docked at the bottom of [Chat screen], [New agent screen] and the inbox list
States: resting (one-line pill, options hidden), expanded (focused or has content, options row shown), sending (spinner in the trailing slot), dictating (field locked, timer and 8-bar waveform, spoken "Dictating, {m:ss}"), running-empty (trailing Stop), running-with-text (trailing Send with hold menu), stopping (Stop shows spinner, disabled), unresponsive (note "Not responding · stop again to force it"), answering (an open question takes typed text, model chip hidden, attach disabled), answer-waits (Send disabled, "Choose or type an answer first." or "Choose or type an answer to every question first."), editing-queued (note "Editing · a queued message"), editing-sent (note "Editing · the chat goes on from your edit"), preparing-attachments (Send disabled), blocked (new chat only: "Loading folders…", "Folders didn't load.", "No folders on {host} yet.", "Choose a folder first."), offline-queued ("Will send when {host} is back"), attachment-limit ("Up to 10 attachments"), error (red status line), notice (secondary status line from a command), drop-hover (ring around the capsule), folded (shrinks into the inbox home bar), large-text (options wrap to a column)

Placeholders: "Reply to agent…", "Reply to retry" (last run failed), "Answer in your own words", "Connecting…", "Offline", "Ask an agent…" (new chat). The placeholder is also the field's accessibility label.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| composer.field | {placeholder} | field | none | click | Focuses, springs open, shows the keyboard | apps/ios/src/composer/composer-capsule.tsx:455 |
| composer.type | Text entry; Return inserts a line | field | none | type | Draft is saved; `/` or `@` opens [Suggestion menu]; Send replaces the microphone | apps/ios/src/composer/composer-capsule.tsx:470 |
| composer.paste | Paste files or images in the field | gesture | none | system Paste | Attachments are staged in [Staged attachments] | apps/ios/modules/nyte-attach/ios/TextViewPasteHook.swift:23 |
| composer.drop | Drop files, photos or videos on the capsule | drag | none | drag and drop | Ring while hovering, then items are staged; refused when full or busy | apps/ios/src/composer/composer-drop-zone.tsx:19 |
| composer.add | Add attachment | icon-button | plus | click | Opens [Attachment menu] | apps/ios/src/composer/add-button.tsx:125 |
| composer.add-close | Close attachments | icon-button | plus, rotated | click | Closes the attachment menu or [Recent photos tray] | apps/ios/src/composer/add-button.tsx:47 |
| composer.add-hold | Add attachment, hint "Hold to pick a recent photo" | gesture | plus | long press (280 ms) | Fans out [Recent photos tray] | apps/ios/src/composer/add-button.tsx:71 |
| composer.add-hold-drag | Hold, drag onto a tile, release | drag | none | long press and drag | Attaches the photo under the finger; tray stays open | apps/ios/src/composer/add-button.tsx:96 |
| composer.add-recent-a11y | Show recent photos | gesture | none | VoiceOver action | Opens [Recent photos tray] | apps/ios/src/composer/add-button.tsx:129 |
| composer.model | {model name} {effort level}, label "Model, {name}, {level}", "Model" until known | button | chevron.down | click | Hides the keyboard, opens [Model picker] for the chat | apps/ios/src/composer/model-chip.tsx:21 |
| composer.send | Send message | icon-button | arrow.up | click | Sends; field clears; message appears in [Transcript]; a new chat opens [Chat screen] | apps/ios/src/composer/trailing-action.tsx:61 |
| composer.steer | Steer response | icon-button | arrow.up | click | Sends into the running agent; row says "Joins at the next step · Hold to send now" | apps/ios/src/composer/trailing-action.tsx:77 |
| composer.queue | Queue message | icon-button | arrow.up | click | Queues it; row says "Queued after this run"; shown when the delivery setting is Queue | apps/ios/src/composer/composer-state.ts:104 |
| composer.send-hold | Steer response or Queue message, hint "Hold to steer or queue it" | gesture | arrow.up | long press | Opens [Send menu]; only while a run is active | apps/ios/src/composer/trailing-action.tsx:76 |
| composer.save-edit | Save message | icon-button | arrow.up | click | Saves the edit; note closes; empty text shows "A message needs some text or a file." | apps/ios/src/composer/composer-state.ts:69 |
| composer.send-answer | Send answer | icon-button | arrow.up | click | Sends the answers of [Question card] | apps/ios/src/composer/composer-state.ts:98 |
| composer.next-question | Next question | icon-button | arrow.up | click | Moves [Question card] to the next question | apps/ios/src/composer/composer-state.ts:98 |
| composer.stop | Stop response | icon-button | stop.fill | click | Spinner, then the run ends as Stopped; unstarted messages return to the draft | apps/ios/src/composer/trailing-action.tsx:114 |
| composer.force-stop | Force stop | icon-button | stop.fill | click | Forces the unresponsive run to end | apps/ios/src/composer/trailing-action.tsx:115 |
| composer.force-stop-note | Force stop | button | exclamationmark.triangle on the note | click | Same as composer.force-stop | apps/ios/src/composer/composer-notes.tsx:39 |
| composer.dictate | Dictate | icon-button | mic | click | Asks for microphone and speech permission, then starts dictation; refusals show in the status line | apps/ios/src/composer/trailing-action.tsx:133 |
| composer.stop-dictation | Stop dictation | icon-button | stop.fill | click | Ends dictation; transcript stays in the field | apps/ios/src/composer/trailing-action.tsx:28 |
| composer.cancel-edit | Cancel, label "Cancel editing" | button | pencil on the note | click | Closes the edit; changed text is put in the draft | apps/ios/src/composer/composer-notes.tsx:25 |
| composer.send-key | Send | shortcut | none | Cmd+Return | Same as the trailing Send, with the default delivery | apps/ios/src/composer/composer-model.ts:183 |
| composer.stop-key | Stop Agent | shortcut | none | Escape | Stops the active run | apps/ios/src/composer/composer-model.ts:187 |
| composer.stop-key-alt | Stop Agent | shortcut | none | Cmd+. | Stops the active run | apps/ios/src/composer/composer-model.ts:187 |
| composer.escape-overlays | Close attachment overlays | gesture | none | VoiceOver escape | Closes [Attachment menu] and [Recent photos tray] | apps/ios/src/composer/composer-capsule.tsx:220 |

## Send menu

Source: `apps/ios/src/composer/trailing-action.tsx#TrailingAction`
Opens from: long press on the trailing Send of [Chat composer] while a run is active
States: default (only shown with content, not editing and not answering)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| send-menu.steer | Steer | menu-item | arrow.turn.down.right | click | Sends to join the run at its next step | apps/ios/src/composer/trailing-action.tsx:94 |
| send-menu.queue | Queue | menu-item | text.line.last.and.arrowtriangle.forward | click | Queues for after the run | apps/ios/src/composer/trailing-action.tsx:99 |

## Transcript

Source: `apps/ios/src/chat/transcript-list.tsx#Transcript`
Opens from: body of [Chat screen]
States: at-end (follows new content), scrolled-away (stops following), loading-earlier (marker "Loading earlier messages"), unread (marker "New"), timestamp ("Today {time}", "Yesterday {time}", "{weekday} {time}", "{month day}, {time}", after 15 min gaps), asking (ask cards in the footer), changes-ready (changes strip in the footer), stale (work line "Last seen working"), context-summarized (expandable or plain marker), job-marker ("Job {finished, failed or other end}: {command}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| transcript.load-earlier | Scroll to the top | gesture | none | scroll | Earlier turns load above the marker | apps/ios/src/chat/transcript-list.tsx:52 |
| transcript.dismiss-keyboard | Drag down over the keyboard | gesture | none | swipe | Keyboard follows the finger and hides | apps/ios/src/chat/message-scroller.tsx:180 |
| transcript.summary | Earlier context summarized | toggle | chevron.down or chevron.up | click | Expands or folds the summary text inline | apps/ios/src/chat/summary-line.tsx:15 |
| transcript.agent-row | {subagent title}, {status} | row | status glyph, chevron.right | click | Opens the subagent's [Chat screen] with [Subagent bar] | apps/ios/src/chat/agent-group.tsx:89 |
| transcript.agents-finished | {n} more finished, or {n} agents finished | toggle | checkmark.circle, chevron.down or chevron.up | click | Shows or folds the finished subagent rows | apps/ios/src/chat/agent-group.tsx:40 |
| transcript.parent-link | {parent chat title} asks, or Parent agent asks | link | none | click | Opens the parent [Chat screen] | apps/ios/src/chat/parent-message.tsx:23 |
| transcript.changes-strip | {n} files changed, +{added} −{removed} | row | changes activity icon, chevron.right | click | Opens [Changed files] for that turn | apps/ios/src/chat/transcript-list.tsx:99 |
| transcript.job-report | {Done, Stopped or Failed} · {command}, note is the exit line | row | failed glyph when failed, chevron.right | click | Opens [Terminal]; not tappable when the terminal is gone | apps/ios/src/chat/job-report-line.tsx:49 |
| transcript.output-show | {first or last line} Show output | button | none | click | Expands up to 40 lines | apps/ios/src/chat/tool-output.tsx:46 |
| transcript.output-all | Show all {n} lines | button | none | click | Expands the whole output | apps/ios/src/chat/tool-output.tsx:99 |
| transcript.output-link | {url} in output | link | none | click | Opens the browser, or [Forwarded page] for a localhost link | apps/ios/src/chat/tool-output.tsx:85 |
| transcript.output-select | Select output text | gesture | none | long press | System text selection | apps/ios/src/chat/tool-output.tsx:78 |

## User message

Source: `apps/ios/src/chat/user-message.tsx#UserMessage`
Opens from: a row in [Transcript]
States: sent (plain bubble), sending ("Sending…", spinner), waiting-for-host ("Will send when {host} is back", clock), refused ("Couldn't send · {reason}", exclamationmark.circle.fill), queued ("Queued after this run", clock), held ("Held until you send it", clock), joining ("Joins at the next step · Hold to send now", spinner), photo-loading (blank tile), photo-failed (exclamationmark.triangle tile), photo-removed ("Image removed to save space")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| user-message.hold | Message bubble | gesture | none | long press | Opens [User message menu] | apps/ios/src/chat/user-message.tsx:31 |
| user-message.photo | Photo, or Photo {i} of {n} | button | none | click | Opens [Photo viewer] at that photo | apps/ios/src/chat/message-photos.tsx:194 |
| user-message.photo-retry | {file name} didn’t load | button | exclamationmark.triangle | click | Loads the photo again | apps/ios/src/chat/message-photos.tsx:149 |
| user-message.file | {file name} | button | doc | click | Downloads, then opens [Quick Look]; failure shows [Error toast] | apps/ios/src/chat/message-photos.tsx:105 |
| user-message.attachment-hold | Any loaded, failed or removed attachment tile | gesture | none | long press | Opens [User message menu] | apps/ios/src/chat/message-photos.tsx:178 |

## User message menu

Source: `apps/ios/src/chat/message-context-menu.tsx#MessageContextMenu`
Opens from: long press on a bubble or attachment of [User message]; also VoiceOver actions
States: sent (Copy, Edit), queued (Send Now, Edit, Move Up when not first, Copy, Remove), held (Send Now, Edit, Copy, Remove), joining (Send Now, Copy, Remove), sending (Copy, Remove), refused (Edit, Copy, Remove), no-text (Copy hidden), offline-or-stale (server items fail with a toast: "{host} isn’t connected.", "This {device} is offline." or "This chat is still updating.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| user-message-menu.send-now | Send Now | context-item | paperplane | click | Queued: joins the run now. Held: delivered. Joining: stops the run and returns taken-back text to the draft | apps/ios/src/chat/chat-actions.ts:143 |
| user-message-menu.edit-sent | Edit Message | context-item | pencil | click | Composer enters the editing-sent state | apps/ios/src/chat/chat-actions.ts:72 |
| user-message-menu.edit-queued | Edit Message | context-item | pencil | click | Composer enters the editing-queued state | apps/ios/src/chat/chat-actions.ts:149 |
| user-message-menu.edit-refused | Edit Message | context-item | pencil | click | Row is removed and its text returns to the draft; a chat that never started goes back | apps/ios/src/chat/chat-actions.ts:205 |
| user-message-menu.move-up | Move Up | context-item | arrow.up | click | Moves one place earlier in the queue | apps/ios/src/chat/chat-actions.ts:162 |
| user-message-menu.copy | Copy Message | context-item | doc.on.doc | click | Copies the text; no confirmation | apps/ios/src/chat/chat-actions.ts:58 |
| user-message-menu.remove-queued | Remove | context-item | trash | click | Row disappears; no confirmation | apps/ios/src/chat/chat-actions.ts:172 |
| user-message-menu.remove-unsent | Remove | context-item | trash | click | Unsent row disappears; a chat that never started goes back | apps/ios/src/chat/chat-actions.ts:217 |

## Reply

Source: `apps/ios/src/chat/answer-text.tsx#AnswerText`
Opens from: agent reply rows in [Transcript]; the same Markdown view renders parent messages ("{name} asks"), subagent reports ("{subagent title} reports"), summaries and [Activity sheet] text
States: streaming (animated tail, no message items), complete, file-link-loading ("Loading {file}…" with spinner under the text), image-loading (placeholder, "{alt}, loading"), image-ready, image-failed ("{reason} Tap to try again."), skill-link (pill with the skill name), island-live (inline interactive view), island-drafting, island-failed ("This view couldn’t be drawn: {reason}" above its source)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| reply.select | Select text | gesture | none | long press | System selection with [Reply selection menu] | apps/ios/src/chat/markdown.tsx:72 |
| reply.web-link | {link text} | link | none | click | Opens the browser; failure shows "Couldn't open link" | apps/ios/src/chat/reply-links.tsx:72 |
| reply.loopback-link | {link text} to localhost | link | none | click | Opens [Forwarded page] | apps/ios/src/chat/reply-links.tsx:45 |
| reply.agent-link | {link text} to an `agent:` address | link | none | click | Opens that [Chat screen] | apps/ios/src/chat/reply-links.tsx:67 |
| reply.file-link | {link text} to a file, or a skill pill | link | none | click | Loads, then opens [Quick Look]; outside or folder paths show [Error toast] | apps/ios/src/chat/reply-links.tsx:76 |
| reply.link-hold | File or localhost link | gesture | none | long press | Opens [Reply link menu] | apps/ios/src/chat/reply-links.tsx:89 |
| reply.image | {alt text} or Image | button | none | click | Opens [Photo viewer] | apps/ios/src/chat/reply-image.tsx:264 |
| reply.image-retry | {alt}, {reason} Tap to try again. | button | photo | click | Loads the image again | apps/ios/src/chat/reply-image.tsx:221 |
| reply.inline-image | Image inside a line of text | button | none | click | Opens [Photo viewer] | apps/ios/src/chat/markdown.tsx:103 |
| reply.code-copy | Copy, in the code block header | icon-button | doc.on.doc | click | Copies the code | apps/ios/src/chat/markdown.tsx:65 |
| reply.block-hold | Code block, table or formula | gesture | none | long press | Library menu: Copy, Copy as Markdown | apps/ios/src/chat/markdown.tsx:65 |
| reply.island | Inline interactive view | gesture | none | click or scroll | Runs the view's own controls; state is saved | apps/ios/src/chat/reply-island.tsx:64 |

## Reply selection menu

Source: `apps/ios/src/chat/markdown.tsx#Markdown`
Opens from: selecting text in [Reply]
States: streaming (app items hidden), no-activity (View Activity hidden), no-fork (Fork From Here hidden on interim replies, parent and subagent messages)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| reply-menu.copy-message | Copy Message | context-item | doc.on.doc | click | Copies the whole reply | apps/ios/src/chat/markdown.tsx:77 |
| reply-menu.view-activity | View Activity | context-item | list.bullet | click | Opens [Activity sheet] | apps/ios/src/chat/markdown.tsx:83 |
| reply-menu.fork | Fork From Here | context-item | arrow.branch | click | Forks at this reply and opens the new [Chat screen] | apps/ios/src/chat/markdown.tsx:86 |
| reply-menu.system | System selection items, including Copy and Copy as Markdown | context-item | library default | click | Copies the selection | apps/ios/src/chat/markdown.tsx:65 |

## Reply link menu

Source: `apps/ios/src/chat/reply-links.tsx#useReplyLinks`
Opens from: long press on a file or localhost link in [Reply]
States: file-link (Quick Look, Copy Path), loopback-link (Copy Link)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| reply-link-menu.quick-look | Quick Look | context-item | eye | click | Loads, then opens [Quick Look] | apps/ios/src/chat/reply-links.tsx:91 |
| reply-link-menu.copy-path | Copy Path | context-item | doc.on.doc | click | Copies the path with its line suffix | apps/ios/src/chat/reply-links.tsx:93 |
| reply-link-menu.copy-link | Copy Link | context-item | doc.on.doc | click | Copies the URL | apps/ios/src/chat/reply-links.tsx:100 |

## Work line

Source: `apps/ios/src/chat/work-line.tsx#WorkLine`
Opens from: below the turn it belongs to in [Transcript]
States: planning ("Planning next moves"), working ("{verb} {detail}" · {elapsed} after 1 min), writing ("Writing"), waiting-on-owner ("Waiting for your answer"), waiting-on-subagent ("Waiting on {title}"), retrying ("Retrying · {reason}", note "Retrying in {n} s · attempt {n}" or "Retrying…"), stopping ("Stopping…"), unresponsive ("Not responding", note "Stop again to force it"), stale ("Last seen working"), failed ("Failed · {notice}", note "Reply to retry" when no recovery applies), stopped ("Stopped · {n} tools didn't finish"), finished-silent ("Finished without a reply"), recovery-compact (button below), recovery-model ("Choose another model below, then reply."), recovery-sign-in ("Sign in to the provider again on {host}, then reply.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| work-line.open | {status words}, hint "View activity" | row | status glyph, chevron.right | click | Opens [Activity sheet] for the turn | apps/ios/src/chat/work-line.tsx:135 |
| work-line.compact | Compact chat | button | arrow.down.right.and.arrow.up.left | click | Button spins while the chat is compacted; failure shows "Couldn't compact the chat" | apps/ios/src/chat/work-line.tsx:108 |

## Activity sheet

Source: `apps/ios/src/chat/run-sheet.tsx#RunSheetScreen`
Opens from: [Work line]; View Activity in [Reply selection menu]. A form sheet at half or full height, titled "Activity"
States: loading (spinner), steps (list), empty-live ("No steps yet"), empty-done ("No steps recorded"), unavailable-offline ("Not saved on this {device}"), unavailable-gone ("Not in this chat", "This work is no longer in the chat."), live (Stop Agent docked), stopping (button disabled "Stopping…"), unresponsive ("Force Stop", "Not responding. Stop again to force it."), retrying (countdown note), failed (failure notice), tool-running, tool-needs-input, tool-failed ("· Failed"), tool-stopped ("· Stopped" or "· Interrupted"), thinking ("Thinking" or "Thought {duration}"), compacted ("Compacted the conversation")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| activity.close | Close | icon-button | xmark | click | Closes the sheet | apps/ios/src/chat/run-sheet.tsx:97 |
| activity.resize | Sheet grabber | gesture | system grabber | swipe | Snaps between half and full height; down closes | apps/ios/src/inbox/inbox-tab-stack.tsx:37 |
| activity.stop | Stop Agent | button | stop.fill | click | Reads "Stopping…" until the run ends | apps/ios/src/chat/run-sheet.tsx:83 |
| activity.force-stop | Force Stop | button | stop.fill | click | Forces the run to end | apps/ios/src/chat/run-sheet.tsx:84 |
| activity.edit-row | {Edited or Editing} {path}, +{added} −{removed}, label "{words}. View changes" | row | tool activity icon or status glyph, chevron.right | click | Opens [Changed files] on that edit | apps/ios/src/chat/run-sheet-row.tsx:136 |
| activity.agent-row | {subagent title}, {status} | row | status glyph, chevron.right | click | Opens the subagent's [Chat screen] | apps/ios/src/chat/run-sheet-row.tsx:113 |
| activity.delegate-row | {verb} {subagent title} | row | tool activity icon or status glyph, chevron.right | click | Opens the subagent's [Chat screen] | apps/ios/src/chat/run-sheet-row.tsx:118 |
| activity.output-show | {line} Show output | button | none | click | Expands the command and output, same as [Transcript] | apps/ios/src/chat/run-sheet-row.tsx:162 |
| activity.markdown | Links, images, selection and code copy in thoughts and text | link | none | click | Same as [Reply], without the message items | apps/ios/src/chat/run-sheet-row.tsx:64 |

## Chat options menu

Source: `apps/ios/src/chat/chat-header.tsx#ChatHeader`
Opens from: Chat options in the header of [Chat screen]
States: context-known (usage item shown), context-unknown (usage item hidden), context-high (gauge.high at 80% or more), pinned (Unpin Chat), unpinned (Pin Chat)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chat-menu.context | {n}% of Context Used, subtitle "{used} of {window} tokens" | menu-item | gauge.medium or gauge.high | none, disabled | Display only | apps/ios/src/chat/chat-header.tsx:51 |
| chat-menu.changed-files | Changed Files | menu-item | doc.on.doc | click | Opens [Changed files] for the whole chat | apps/ios/src/chat/chat-header.tsx:61 |
| chat-menu.terminals | Terminals | menu-item | apple.terminal | click | Opens [Terminals] for the chat | apps/ios/src/chat/chat-header.tsx:66 |
| chat-menu.model | Model… | menu-item | cpu | click | Opens [Model picker] | apps/ios/src/chat/chat-header.tsx:71 |
| chat-menu.rename | Rename Chat… | menu-item | pencil | click | Opens [Rename chat prompt] | apps/ios/src/chat/chat-header.tsx:77 |
| chat-menu.pin | Pin Chat | menu-item | pin | click | Pins the chat; menu then reads Unpin Chat | apps/ios/src/chat/chat-header.tsx:80 |
| chat-menu.unpin | Unpin Chat | menu-item | pin.slash | click | Unpins the chat | apps/ios/src/chat/chat-header.tsx:80 |
| chat-menu.fork | Fork Chat | menu-item | arrow.branch | click | Opens a new [Chat screen] with the copied history | apps/ios/src/chat/chat-header.tsx:86 |
| chat-menu.delete | Delete Chat | menu-item | trash | click | Opens [Delete chat alert] | apps/ios/src/chat/chat-header.tsx:90 |

## Rename chat prompt

Source: `apps/ios/src/inbox/session-actions.ts#useSessionActions`
Opens from: Rename Chat… in [Chat options menu]
States: open (title "Rename Chat", field holds the current title), refused-offline (toast "Couldn't rename", prompt never opens)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| rename-chat.field | Title text, no label in source | field | none | type | Edits the title | apps/ios/src/inbox/session-actions.ts:52 |
| rename-chat.confirm | System confirm button, no label in source | button | none | click | Header title changes; empty text does nothing | apps/ios/src/inbox/session-actions.ts:55 |
| rename-chat.cancel | System cancel button, no label in source | button | none | click | Closes | apps/ios/src/inbox/session-actions.ts:52 |

## Delete chat alert

Source: `apps/ios/src/inbox/session-actions.ts#useSessionActions`
Opens from: Delete Chat in [Chat options menu]
States: open ("Delete “{title}”?", "This chat and its history are deleted."), refused-offline (toast "Couldn't delete", alert never opens)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| delete-chat.cancel | Cancel | button | none | click | Closes | apps/ios/src/inbox/session-actions.ts:78 |
| delete-chat.confirm | Delete | button | none | click | Deletes the chat and leaves the screen | apps/ios/src/inbox/session-actions.ts:80 |

## Approval card

Source: `apps/ios/src/answers/approval-card.tsx#ApprovalCard`
Not drawn: no board. Nothing in the repository opens this card. Agents run with full access and ask only questions and secrets, so only an outside caller of `activity.notify` with kind permission or auth reaches it.
Opens from: footer of [Transcript] when the agent, or a waiting subagent, asks for permission or sign-in
States: actions (server-provided buttons), text-reply (no actions, field and Send), from-subagent ("{subagent title} asks"), with-detail (monospaced detail), pending (chosen button spins, all disabled), done (disabled until the card goes away), failed (red message), offline (disabled with the reason)

Title is the request title, else "Authentication required", "Permission required" or "Action needed".

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| approval.action | {action label from the server}; the first is solid, the rest outline | button | none | click | Spins, then the card leaves and the run goes on | apps/ios/src/answers/approval-card.tsx:118 |
| approval.field | {title}, placeholder "Enter response" | field | none | type | Enables Send | apps/ios/src/answers/approval-card.tsx:80 |
| approval.field-send | Keyboard Send key | shortcut | none | Return | Sends the text | apps/ios/src/answers/approval-card.tsx:89 |
| approval.send | Send | button | none | click | Sends the text; card leaves | apps/ios/src/answers/approval-card.tsx:105 |

## Question card

Source: `apps/ios/src/answers/question-card.tsx#QuestionCard`
Opens from: footer of [Transcript] when the agent, or a waiting subagent, asks a question
States: single-choice (radio), multiple-choice ("Choose any that apply."), free-text (no options), multi-step ("{i} of {n}", Back after the first), last-step (Send Answer), late ("This chat kept going. You can still answer."), from-subagent ("{subagent title} asks"), unanswered (send disabled with a reason), pending (button spins), sent ("Answers sent."), failed (red message), offline (disabled with the reason), typed-in-card (subagent chats have no composer, so the field is here)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| question.option | {option label}, {option description} | select | checkmark.circle.fill when chosen | click | Selects it; multiple-choice toggles it | apps/ios/src/answers/question-choices.tsx:44 |
| question.own-answer | Your own answer to {header}, placeholder "Answer in your own words" | field | none | type | Used as the answer; only in subagent chats | apps/ios/src/answers/question-choices.tsx:87 |
| question.own-answer-submit | Keyboard Send or Next key | shortcut | none | Return | Next question, or sends the answers | apps/ios/src/answers/question-choices.tsx:98 |
| question.send-answered | Send Answered | button | none | click | Replaces Dismiss once one of several questions has an answer. Sends those and leaves the rest unanswered. Hidden on the last question once all are answered | apps/ios/src/answers/question-card.tsx:59 |
| question.dismiss | Dismiss | button | none | click | Closes the question without an answer; no confirmation | apps/ios/src/answers/question-card.tsx:59 |
| question.back | Back | button | none | click | Previous question | apps/ios/src/answers/question-card.tsx:69 |
| question.next | Next | button | none | click | Next question | apps/ios/src/answers/question-card.tsx:78 |
| question.send | Send Answer | button | none | click | Spins, then "Answers sent." and the card leaves | apps/ios/src/answers/question-card.tsx:78 |

## Secret card

Source: `apps/ios/src/answers/secret-card.tsx#SecretCard`
Opens from: footer of [Transcript] when the agent asks for a key, token or password
States: empty, missing (red ring, "Paste the {label} first."), hidden (secure text), revealed, saving (Save spins), declining (Decline spins), done (disabled), failed (red message), offline (disabled with the reason), with-link, from-subagent ("{subagent title} asks"), never-delete (warning triangle on the lifetime)

Caption: "Saved to a private file only the agent's commands can read."

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| secret.link | Open {host name of the URL} | link | globe | click | Opens the browser, or [Forwarded page] for localhost | apps/ios/src/answers/secret-card.tsx:114 |
| secret.field | {label}, placeholder "Paste it here" | field | none | type | Holds the value; clears the missing state | apps/ios/src/answers/secret-card.tsx:129 |
| secret.field-done | Keyboard Done key | shortcut | none | Return | Same as Save | apps/ios/src/answers/secret-card.tsx:149 |
| secret.show | Show {label} | toggle | eye | click | Shows the value | apps/ios/src/answers/secret-card.tsx:165 |
| secret.hide | Hide {label} | toggle | eye.slash | click | Masks the value | apps/ios/src/answers/secret-card.tsx:165 |
| secret.lifetime | {lifetime}, label "Delete after, {lifetime}" | select | chevron.up.chevron.down | click | Opens [Secret lifetime menu] | apps/ios/src/answers/secret-card.tsx:184 |
| secret.decline | Decline | button | none | click | Refuses; card leaves | apps/ios/src/answers/secret-card.tsx:186 |
| secret.save | Save | button | none | click | Saves; card leaves; empty value shows the missing state | apps/ios/src/answers/secret-card.tsx:195 |

## Secret lifetime menu

Source: `apps/ios/src/answers/secret-card.tsx#LifetimeMenu`
Opens from: the lifetime control of [Secret card]
States: default (24 hours checked), chosen (checkmark on the choice)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| secret-lifetime.1-day | Delete after 24 hours | menu-item | checkmark when chosen | click | Sets the lifetime | packages/sdk/src/view/open-asks.ts:36 |
| secret-lifetime.3-days | Delete after 3 days | menu-item | checkmark when chosen | click | Sets the lifetime | packages/sdk/src/view/open-asks.ts:37 |
| secret-lifetime.7-days | Delete after 7 days | menu-item | checkmark when chosen | click | Sets the lifetime | packages/sdk/src/view/open-asks.ts:38 |
| secret-lifetime.30-days | Delete after 30 days | menu-item | checkmark when chosen | click | Sets the lifetime | packages/sdk/src/view/open-asks.ts:39 |
| secret-lifetime.never | Never delete | menu-item | checkmark when chosen | click | Sets it and shows the warning triangle | packages/sdk/src/view/open-asks.ts:40 |

## Subagents pill

Source: `apps/ios/src/chat/agents-pill.tsx#AgentsPill`
Opens from: above the composer or [Subagent bar] while a subagent is going
States: hidden (none going), working ("{n} working", sparkles), retrying ("{n} retrying"), needs-you ("{n} needs you", questionmark.bubble.fill, prominent), mixed (parts joined with " · ")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| agents-pill.open | {counts}, label "Subagents: {counts}" | button | sparkles or questionmark.bubble.fill, chevron.down | click | Opens [Subagents menu] | apps/ios/src/chat/agents-pill.tsx:53 |

## Subagents menu

Source: `apps/ios/src/chat/agents-pill.tsx#AgentsPill`
Opens from: [Subagents pill]
States: sections shown only when filled: Needs You, Working, Failed; finished agents sit in a submenu

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| agents-menu.agent | {title}, subtitle {status} | menu-item | state symbol | click | Opens the subagent's [Chat screen] | apps/ios/src/chat/agents-pill.tsx:82 |
| agents-menu.stop-workflow | {title}, subtitle {note or status} | menu-item | stop.circle | click | Stops that inner subagent; no confirmation | apps/ios/src/chat/agents-pill.tsx:99 |
| agents-menu.workflow-ended | {title}, subtitle {status} | menu-item | state symbol | none, disabled | Display only | apps/ios/src/chat/agents-pill.tsx:102 |
| agents-menu.finished | {n} agent finished or {n} agents finished | menu-item | checkmark.circle | click | Opens a submenu of finished agents | apps/ios/src/chat/agents-pill.tsx:65 |

## Terminals pill

Source: `apps/ios/src/chat/terminals-pill.tsx#TerminalsPill`
Opens from: above the composer or [Subagent bar] while a background job runs
States: hidden (no running jobs), one ("1 terminal"), many ("{n} terminals")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminals-pill.open | {n} terminals, label "Background terminals: {n} terminals running" | button | apple.terminal, chevron.down | click | Opens [Background terminals menu] | apps/ios/src/chat/terminals-pill.tsx:28 |

## Background terminals menu

Source: `apps/ios/src/chat/terminals-pill.tsx#TerminalsPill`
Opens from: [Terminals pill]
States: stoppable (stop icon), not-stoppable (disabled item with its note), two-or-more-stoppable (Stop All shown)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminals-menu.stop-job | {command}, subtitle "Running · {elapsed}" | menu-item | stop.circle | click | Stops the job; no confirmation | apps/ios/src/chat/terminals-pill.tsx:50 |
| terminals-menu.job | {command}, subtitle {note} | menu-item | none | none, disabled | Display only | apps/ios/src/chat/terminals-pill.tsx:42 |
| terminals-menu.stop-all | Stop All | menu-item | stop.fill | click | Stops every stoppable job; no confirmation | apps/ios/src/chat/terminals-pill.tsx:64 |
| terminals-menu.show | Show Terminals | menu-item | apple.terminal | click | Opens [Terminals] for the chat | apps/ios/src/chat/terminals-pill.tsx:72 |

## Subagent bar

Source: `apps/ios/src/chat/subagent-bar.tsx#SubagentBar`
Opens from: replaces the composer in a subagent's [Chat screen]
States: working ("Working · {elapsed}"), retrying, needs-you ("Needs you"), finished ("Finished in {duration}"), failed ("Failed in {duration}"), stopped ("Stopped"), stale ("Last seen working"), stopping (button disabled), unresponsive (Force Stop)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| subagent-bar.stop | Stop | button | stop.fill | click | Reads "Stopping…", then the status changes | apps/ios/src/chat/subagent-bar.tsx:51 |
| subagent-bar.force-stop | Force Stop | button | stop.fill | click | Forces the run to end | apps/ios/src/chat/subagent-bar.tsx:74 |
| subagent-bar.parent | Open Parent | button | arrow.up.backward | click | Goes back to the parent [Chat screen] | apps/ios/src/chat/subagent-bar.tsx:58 |

## Suggestion menu

Source: `apps/ios/src/composer/suggestion-menu.tsx#SuggestionMenu`
Opens from: typing `/` or `@` in [Chat composer]; hidden while an attachment overlay is open or a question takes the text
States: files ("@"), commands-and-skills ("/"), loading-files ("Looking for files…"), loading-commands ("Loading commands and skills…"), no-files ("No matching files"), no-commands ("No matching commands or skills"), no-project ("Choose a project to mention its files."), failed (red server message), scrolling (more than 5 rows)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| suggestions.file | {file name} · {folder} | row | file or folder icon (bundled SVG) | click | Inserts the file reference | apps/ios/src/composer/suggestion-menu.tsx:172 |
| suggestions.command | /{command} · {description} | row | command icon (bundled SVG) | click | Inserts the command; it runs on Send | apps/ios/src/composer/suggestion-menu.tsx:172 |
| suggestions.skill | {skill} · {description} | row | skill icon (bundled SVG) | click | Inserts the skill reference | apps/ios/src/composer/suggestion-menu.tsx:172 |

## Staged attachments

Source: `apps/ios/src/composer/composer-capsule.tsx#AttachmentStrip`
Opens from: top of [Chat composer] once something is attached
States: empty (no height), photo-preparing (dimmed with spinner), photo-ready (shows its markup), file ("{size}"), video ("{m:ss} · {size}"), video-exporting ("Preparing · {n}%"), sending (controls disabled), leaving (thumbnail folds away)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| staged.photo | Mark up photo {n} | button | none | click | Opens [Markup] | apps/ios/src/composer/staged-thumb.tsx:93 |
| staged.photo-remove | Remove photo {n} | icon-button | xmark | click | Thumbnail folds away | apps/ios/src/composer/staged-thumb.tsx:112 |
| staged.photo-cancel | Cancel photo {n} | icon-button | xmark | click | Drops a photo still being prepared | apps/ios/src/composer/staged-thumb.tsx:115 |
| staged.file-remove | Remove {file name} | icon-button | xmark | click | Chip disappears; an export is cancelled | apps/ios/src/composer/staged-file.tsx:62 |
| staged.file-remove-a11y | Remove | gesture | none | VoiceOver action | Same as staged.file-remove | apps/ios/src/composer/staged-file.tsx:46 |

## Attachment menu

Source: `apps/ios/src/composer/attachment-surface.tsx#AttachmentSurface`
Opens from: Add attachment in [Chat composer]; morphs out of the capsule over the keyboard
States: menu, paste-offered (clipboard holds attachments), asking-permission (spinner on the chosen row)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| attach-menu.camera | Camera | row | camera | click | Asks for access once, then opens [Camera panel] | apps/ios/src/composer/attachment-surface.tsx:52 |
| attach-menu.photos | Photos | row | photo.on.rectangle | click | Asks for access once, then opens [Photos panel] | apps/ios/src/composer/attachment-surface.tsx:53 |
| attach-menu.files | Files | row | paperclip | click | Closes, then opens [Files picker] | apps/ios/src/composer/attachment-surface.tsx:54 |
| attach-menu.paste | Paste | row | doc.on.clipboard | click | Closes and stages the clipboard; empty shows "There's nothing to attach on the clipboard." | apps/ios/src/composer/attachment-surface.tsx:57 |
| attach-menu.close | Close attachments | button | none | click outside | Folds back into the capsule | apps/ios/src/composer/attachment-surface.tsx:151 |
| attach-menu.escape | Close | gesture | none | VoiceOver escape | Closes; from a panel, goes back to the choices | apps/ios/src/composer/attachment-surface.tsx:149 |

## Photos panel

Source: `apps/ios/src/composer/attachment-photo-grid.tsx#AttachmentPhotoGrid`
Opens from: Photos in [Attachment menu]; Photos or Open Album in [Recent photos tray]
States: grid (3 columns, newest 24), undetermined ("Allow photo access"), denied ("Photo access is off"), empty ("No shared photos"), failed ("Couldn't load photos"), limited (manage button shown), full (unselected cells disabled), selected (shrunk with a numbered badge)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| photos-panel.add | Photo, or Video, {duration} | toggle | none; video.fill on videos | click | Photo flies to Done; numbered badge appears | apps/ios/src/composer/attachment-photo-grid.tsx:90 |
| photos-panel.remove | {Photo or Video}, attached {n} | toggle | numbered badge | click | Badge clears and the item is removed | apps/ios/src/composer/attachment-photo-grid.tsx:190 |
| photos-panel.peek | Any cell | gesture | none | long press (400 ms) | Opens [Photo peek] | apps/ios/src/composer/attachment-photo-grid.tsx:119 |
| photos-panel.back | Back to attachment choices | icon-button | chevron.left | click | Shrinks to [Attachment menu] | apps/ios/src/composer/attachment-surface.tsx:300 |
| photos-panel.manage | Manage photo access | icon-button | ellipsis | click | Closes and opens the system photo sharing picker | apps/ios/src/composer/attachment-surface.tsx:323 |
| photos-panel.done | Done, or Done · {n} | button | none | click | Closes; items stay in [Staged attachments] | apps/ios/src/composer/attachment-surface.tsx:342 |
| photos-panel.allow | Allow Photos | button | none | click | System permission prompt, then the grid | apps/ios/src/composer/attachment-surface.tsx:254 |
| photos-panel.settings | Open Settings | button | none | click | Opens iOS Settings | apps/ios/src/composer/attachment-surface.tsx:266 |

## Photo peek

Source: `apps/ios/modules/nyte-photo-access/ios/PhotoPeekView.swift#PhotoPeekOverlay`
Opens from: long press on a cell in [Photos panel]
States: photo, video (muted loop), unselected (Add to Message), selected (Remove from Message), full (action disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| photo-peek.add | Add to Message | button | plus.circle | click | Closes and stages the item | apps/ios/src/composer/attachment-photo-grid.tsx:121 |
| photo-peek.remove | Remove from Message | button | minus.circle | click | Closes and removes the item | apps/ios/src/composer/attachment-photo-grid.tsx:121 |
| photo-peek.dismiss-tap | Photo or background | gesture | none | click | Shrinks back to the cell | apps/ios/modules/nyte-photo-access/ios/PhotoPeekView.swift:116 |
| photo-peek.dismiss-drag | Drag the photo down | gesture | none | swipe | Shrinks back to the cell | apps/ios/modules/nyte-photo-access/ios/PhotoPeekView.swift:115 |

## Camera panel

Source: `apps/ios/src/composer/camera-panel.tsx#CameraPanel`
Opens from: Camera in [Attachment menu]
States: starting (shutter disabled), live, capturing (shutter busy), capture-failed ("Couldn't take photo. Try again."), access-off ("Camera access is off"), unavailable ("Camera unavailable", no action)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| camera.shutter | Take photo | icon-button | ring drawing | click | Takes one photo, closes the panel and stages it | apps/ios/src/composer/camera-panel.tsx:163 |
| camera.retry | Try again | button | none | click | Takes the photo again | apps/ios/src/composer/camera-panel.tsx:132 |
| camera.settings | Open Settings | button | none | click | Opens iOS Settings | apps/ios/src/composer/camera-panel.tsx:97 |
| camera.back | Back to attachment choices | icon-button | chevron.left | click | Shrinks to [Attachment menu] | apps/ios/src/composer/attachment-surface.tsx:313 |

## Files picker

Source: `apps/ios/src/composer/use-attachment-surface.ts#useAttachmentSurface`
Opens from: Files in [Attachment menu]. System document picker, multiple selection when room is over 1
States: open, failed ("Couldn't open Files."), refused-empty ("{name} is empty."), refused-size ("{name} is over 100 MB, the most a file can be."), video-too-large ("{name} is over 100 MB even at a lower quality, the most a file can be.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| files-picker.pick | System picker rows and buttons | row | system | click | Images become photos, videos are exported, other files become chips | apps/ios/src/composer/use-attachment-surface.ts:80 |

## Recent photos tray

Source: `apps/ios/src/composer/hold-tray.tsx#HoldTray`
Opens from: holding Add attachment in [Chat composer]
States: fanned (up to 4 tiles), selected (ring and checkmark badge), full (unselected tiles do nothing, spoken "The message is full"), undetermined ("Quick photo previews"), denied ("Photo access is off"), empty ("No recent photos"), closing

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| hold-tray.tile | Recent photo {i} of {n}, or Recent video {i} of {n}, {duration} | toggle | checkmark when attached; video.fill on videos | click | Attaches or removes it; tray stays open | apps/ios/src/composer/hold-tray.tsx:109 |
| hold-tray.photos | Photos | button | photo.on.rectangle | click | Opens [Photos panel] | apps/ios/src/composer/hold-tray.tsx:217 |
| hold-tray.close | Close recent photos | button | none | click outside | Tiles fold back into the plus button | apps/ios/src/composer/hold-tray.tsx:187 |
| hold-tray.swipe | Swipe the tiles down | gesture | none | swipe | Closes | apps/ios/src/composer/hold-tray.tsx:125 |
| hold-tray.allow | Allow Photos | button | photo.on.rectangle.angled on the card | click | System permission prompt, then tiles | apps/ios/src/composer/hold-tray.tsx:326 |
| hold-tray.choose | Choose Photos | button | photo.on.rectangle.angled on the card | click | Opens the system photo sharing picker | apps/ios/src/composer/hold-tray.tsx:322 |
| hold-tray.settings | Open Settings | button | photo.on.rectangle.angled on the card | click | Closes and opens iOS Settings | apps/ios/src/composer/hold-tray.tsx:318 |
| hold-tray.album | Open Album | button | none | click | Opens [Photos panel] | apps/ios/src/composer/hold-tray.tsx:330 |

## Model picker

Source: `apps/ios/src/composer/model-picker-screen.tsx#ModelPickerScreen`
Opens from: the model chip in [Chat composer]; Model… in [Chat options menu]. A form sheet at half height, titled "Model"
States: loading ("Loading models…"), failed ("Couldn't load models"), no-models ("No models available", "Enable a model on your Mac, then come back."), wheel (rows fade away from the centre), all-hidden ("Every model is hidden. Show some in Settings › Models."), no-match ("No models match that."), saving (spinner on the row, others disabled), save-failed (red message on top), offline ("Can't change the model. {reason}", rows disabled), no-effort-choice (chosen row is not a button), start (choice kept for the next new chat), chat (applies to the chat and becomes the default)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| model-picker.close | Close | icon-button | xmark | click | Closes the sheet | apps/ios/src/composer/model-picker-screen.tsx:115 |
| model-picker.search | Search models | field | magnifyingglass | type | Filters the wheel | apps/ios/src/composer/model-picker-screen.tsx:243 |
| model-picker.scroll | Model wheel | gesture | none | scroll | Moves through models; nothing is chosen by scrolling | apps/ios/src/composer/model-picker-screen.tsx:343 |
| model-picker.model | {model name}, label "{model name}, {provider}" | row | none | click | Becomes the chosen row and centres; the sheet stays open | apps/ios/src/composer/model-picker-screen.tsx:498 |
| model-picker.effort | {model name} with effort chip, label "{model name}, chosen, effort {level}" | row | effort dots, chevron.right | click | Slides to [Effort page] | apps/ios/src/composer/model-picker-screen.tsx:468 |

## Effort page

Source: `apps/ios/src/composer/model-picker-screen.tsx#EffortPage`
Opens from: the chosen row in [Model picker]; the title becomes "Effort"
States: resting ({level} in large type), dragging (level previews live), offline (dimmed, slider disabled)

Levels, as the model allows: Off, Minimal, Low, Medium, High, Extra High, Max, Ultra, Persistent.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| effort.back | Back to models | icon-button | arrow.left | click | Slides back to [Model picker] | apps/ios/src/composer/model-picker-screen.tsx:115 |
| effort.slider | Effort, value {level} | slider | none | drag or click | Previews while dragging, saves on release; the page stays open | apps/ios/src/composer/effort-slider.tsx:52 |
| effort.step | Increment or decrement | slider | none | VoiceOver adjust | Moves one level and saves | apps/ios/src/composer/effort-slider.tsx:97 |
| effort.escape | Back to models | gesture | none | VoiceOver escape | Slides back to [Model picker] | apps/ios/src/composer/model-picker-screen.tsx:111 |

## New agent screen

Source: `apps/ios/src/composer/new-agent-screen.tsx#NewAgentScreen`
Opens from: the new chat controls and Cmd+N in the inbox; `/new` links. Titled "New Agent". The same composer is docked on the inbox list
States: ready (blank body above the composer), loading ("Loading folders…"), failed ("Couldn't load folders"), no-folders ("No folders on {host}", "Add a folder in Nyte on your Mac, then start an agent here."), offline ("No folders saved on this {device}", with the Tailscale button of [Chat screen] when it applies)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| new-agent.back-key | Back | shortcut | none | Cmd+\[ | Previous screen | apps/ios/src/composer/new-agent-screen.tsx:23 |
| new-agent.project | {project name}, label "Project, {project name}"; "Loading…" or "No Folders" when there is none | select | folder, chevron.down | click | Opens [Project menu]; disabled with no folders | apps/ios/src/composer/start-options.tsx:66 |
| new-agent.model | {model name} {effort level} | button | chevron.down | click | Opens [Model picker] for the next chat | apps/ios/src/composer/start-options.tsx:46 |
| new-agent.send | Send message | icon-button | arrow.up | click | Creates the chat and opens [Chat screen] without a push animation | apps/ios/src/composer/composer-submit.ts:90 |

## Project menu

Source: `apps/ios/src/composer/start-options.tsx#ProjectChip`
Opens from: the project chip on [New agent screen] and the inbox composer
States: default (checkmark on the chosen project)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| project-menu.project | {project name} | menu-item | checkmark when chosen | click | Chip shows the project; the choice is remembered | apps/ios/src/composer/start-options.tsx:99 |

## Changed files

Source: `apps/ios/src/changes/changed-files-screen.tsx#ChangedFilesScreen`
Opens from: Changed Files in [Chat options menu] (whole chat); the changes strip in [Transcript] (one turn); an edit row in [Activity sheet] (one edit). Titled "Changed Files"
States: loading ("Reading changes from {host}…"), files, collapsed (default when over 3 files), expanded-head (first 400 lines), expanded-whole, not-expandable (no text diff), grouped (All Changes: Staged, Unstaged, Untracked with counts), stale ("Updated {time}" while offline), empty-agent ("The agent hasn’t changed any files in this chat."), empty-mac ("These files have no changes on {host} now. They may have been committed or undone."), empty-all ("Nothing has changed on {host} since the last commit."), not-a-repository ("This chat’s folder isn’t a Git repository, so its changes aren’t kept."), failed ("Couldn’t load changes" with Reload), offline ("Couldn’t load changes" with the reason, no Reload), previewing (row spinner), merge-hidden, merge-disabled (a run is active or a message is sending)

File status words: New, Conflicted, Deleted (struck through), Renamed; modified has none.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| changes.tab-agent | Agent Edits | tab | none | click | Files the agent changed, for the chat, turn or edit | apps/ios/src/changes/changed-files-screen.tsx:32 |
| changes.tab-mac | On Mac | tab | none | click | Current state of those files on the host | apps/ios/src/changes/changed-files-screen.tsx:37 |
| changes.tab-all | All Changes | tab | none | click | Every uncommitted change, grouped | apps/ios/src/changes/changed-files-screen.tsx:43 |
| changes.file | {file name}, {folder}, {status}, +{added} −{removed} | row | doc.fill, chevron.right that turns | click | Expands or folds the diff | apps/ios/src/changes/file-row.tsx:64 |
| changes.file-hold | File row | gesture | none | long press | Opens [File menu] | apps/ios/src/changes/file-row.tsx:163 |
| changes.show-more | Show {n} more lines | button | none | click | Shows the rest of the diff | apps/ios/src/changes/file-diff-list.tsx:162 |
| changes.refresh | Pull to refresh | gesture | system spinner | swipe | Reloads the list | apps/ios/src/changes/file-diff-list.tsx:102 |
| changes.reload | Reload | button | none | click | Tries the failed load again | apps/ios/src/changes/changed-files-screen.tsx:263 |
| changes.more | More | icon-button | ellipsis | click | Opens [Changes menu]; hidden until GitHub status is known | apps/ios/src/changes/changed-files-screen.tsx:142 |
| changes.merge | Ask to Merge | button | none | click | Opens [Ask to merge alert] | apps/ios/src/changes/changed-files-screen.tsx:149 |

## File menu

Source: `apps/ios/src/changes/file-row.tsx#FileContextMenu`
Opens from: long press on a file in [Changed files]; also VoiceOver actions
States: default, deleted-file (no Quick Look), revertable (On Mac and All Changes only), refused (section title gives the reason; items that need the host are disabled), folder-unknown (no menu)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| file-menu.quick-look | Quick Look | context-item | eye | click | Row spins, then opens [Quick Look] | apps/ios/src/changes/file-actions.ts:102 |
| file-menu.copy-path | Copy Path | context-item | doc.on.doc | click | Copies the absolute path | apps/ios/src/changes/file-actions.ts:112 |
| file-menu.discard | Discard Changes | context-item | arrow.uturn.backward | click | Opens [Discard file alert] | apps/ios/src/changes/file-actions.ts:126 |
| file-menu.delete | Delete File | context-item | trash | click | Opens [Discard file alert]; new or untracked files | apps/ios/src/changes/file-actions.ts:126 |

## Discard file alert

Source: `apps/ios/src/changes/file-actions.ts#useFileActions`
Opens from: Discard Changes or Delete File in [File menu]
States: revert ("Revert Changes", "{path} goes back to the last commit, and its changes are lost. This can’t be undone."), delete ("Delete File", "{path} is untracked, so reverting it deletes the file permanently. This can’t be undone.", or "is new since the last commit"), failed (toast "Couldn’t discard {file}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| discard-file.cancel | Cancel | button | none | click | Closes | apps/ios/src/changes/file-actions.ts:76 |
| discard-file.revert | Revert Changes | button | none | click | The file leaves the list | apps/ios/src/changes/file-actions.ts:78 |
| discard-file.delete | Delete File | button | none | click | The file is deleted and leaves the list | apps/ios/src/changes/file-actions.ts:78 |

## Changes menu

Source: `apps/ios/src/changes/changed-files-screen.tsx#PullRequestItem`
Opens from: More in [Changed files]
States: ready, open-pull-request, busy (subtitle "Opening…", disabled), blocked (disabled, subtitle: "Install the GitHub CLI (gh) to open pull requests", "Sign in to the GitHub CLI to open pull requests", "This repository has no GitHub remote", "HEAD is detached, so there is no branch", "This branch has no commits yet" or the GitHub problem)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| changes-menu.create-pr | Create Pull Request… | menu-item | arrow.triangle.pull | click | Opens [Create pull request alert] | apps/ios/src/changes/changed-files-screen.tsx:196 |
| changes-menu.create-pr-disabled | Create Pull Request | menu-item | arrow.triangle.pull | none, disabled | Display only, with the reason | apps/ios/src/changes/changed-files-screen.tsx:190 |
| changes-menu.open-pr | Open Pull Request #{number} | menu-item | arrow.up.right.square | click | Opens the pull request in the browser | apps/ios/src/changes/changed-files-screen.tsx:175 |

## Create pull request alert

Source: `apps/ios/src/changes/pull-request.ts#usePullRequest`
Opens from: Create Pull Request… in [Changes menu]
States: open ("Create Pull Request?", "Pushes {branch} to its remote and opens a pull request on GitHub, titled from its commits.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| create-pr.cancel | Cancel | button | none | click | Closes | apps/ios/src/changes/pull-request.ts:97 |
| create-pr.draft | Create Draft | button | none | click | Pushes, opens a draft, then [Pull request result alert] | apps/ios/src/changes/pull-request.ts:98 |
| create-pr.create | Create | button | none | click | Pushes, opens it, then [Pull request result alert] | apps/ios/src/changes/pull-request.ts:99 |

## Pull request result alert

Source: `apps/ios/src/changes/pull-request.ts#showResult`
Opens from: a finished create in [Create pull request alert]
States: with-url (two buttons), without-url (OK only), failed ([Error toast] instead)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| pr-result.ok | OK | button | none | click | Closes | apps/ios/src/changes/pull-request.ts:134 |
| pr-result.open | Open on GitHub | button | none | click | Opens the pull request in the browser | apps/ios/src/changes/pull-request.ts:135 |

## Ask to merge alert

Source: `apps/ios/src/changes/merge-request.ts#useMergeAction`
Opens from: Ask to Merge in [Changed files]
States: open ("Ask to Merge?", "The agent on {host} squashes these changes and merges the branch into its base.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| ask-merge.cancel | Cancel | button | none | click | Closes | apps/ios/src/changes/merge-request.ts:64 |
| ask-merge.confirm | Ask to Merge | button | none | click | Sends a merge message and opens the [Chat screen] | apps/ios/src/changes/merge-request.ts:65 |

## Terminals

Source: `apps/ios/src/terminal/terminals-screen.tsx#TerminalsScreen`
Opens from: Terminals in [Chat options menu]; Show Terminals in [Background terminals menu]; [Folder terminals row]. Titled with the folder's name
States: loading (spinner, "Loading terminals"), failed ("Couldn’t load terminals"), empty ("No terminals", "Start a shell on {host} here."), closed ("Terminal closed", "This terminal is no longer on the server."). With terminals it is [Terminal], on the one last looked at in that chat or folder

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminals.new-empty | New Terminal | button | apple.terminal on the empty state | click | Starts a shell and opens [Terminal] ready to type | apps/ios/src/terminal/terminals-screen.tsx:487 |

## Terminal grid

Source: `apps/ios/src/terminal/terminal-grid.tsx#TerminalGrid`
Opens from: All Terminals in [Terminal]. Titled with the folder's name
States: a live picture per terminal in the order they started, ring on the one last shown, dot on the tile while it runs or after it fails, cannot-start (New Terminal disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal-grid.new | New Terminal | icon-button | plus | click | Starts a shell and opens [Terminal] ready to type | apps/ios/src/terminal/terminals-screen.tsx:204 |
| terminal-grid.show | {title}, {status} | card | program tile | click | Opens [Terminal] on it | apps/ios/src/terminal/terminal-grid.tsx:103 |
| terminal-grid.hold | {title}, {status} | gesture | none | long press | Opens [Terminal card sheet]; nothing for an exited agent job | apps/ios/src/terminal/terminal-grid.tsx:107 |

## Terminal card sheet

Source: `apps/ios/src/terminal/terminal-grid.tsx#showOptions`
Opens from: long press on a card in [Terminal grid]
States: running-shell (Rename…, Stop, Close Terminal), exited-shell (Rename…, Rerun, Close Terminal), running-job (Stop)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal-card.rename | Rename… | button | none | click | Asks for a name; empty takes it away | apps/ios/src/terminal/terminal-grid.tsx:156 |
| terminal-card.stop | Stop | button | none | click | Stops it; the card shows its exit | apps/ios/src/terminal/terminal-grid.tsx:157 |
| terminal-card.rerun | Rerun | button | none | click | Runs the shell again | apps/ios/src/terminal/terminal-grid.tsx:161 |
| terminal-card.close | Close Terminal | button | none | click | Stops and removes it; no confirmation | apps/ios/src/terminal/terminal-grid.tsx:163 |

## Terminal

Source: `apps/ios/src/terminal/terminals-screen.tsx#Pager`
Opens from: [Terminals]; a card in [Terminal grid]; a job report in [Transcript]. Titled with the owner's name for it, its command, its program's title, "Claude Code", "Codex" or "Shell"
States, under the title: connecting ("Connecting…"), reconnecting ("Reconnecting…", the last output stays), sized-elsewhere ("Sized for {device} · {columns} × {rows}"), typing ("Idle" or "Running"), agent-job ("Agent job · Running", read-only), exited ("Exited with code {n} · {age}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal.options | Terminal options | icon-button | ellipsis | click | Opens [Terminal options menu] | apps/ios/src/terminal/terminal-header.tsx:90 |
| terminal.all | All Terminals | icon-button | square.grid.2x2 | click | Opens [Terminal grid] | apps/ios/src/terminal/terminal-dock.tsx:53 |
| terminal.show | {title}, {status} | tab | program tile | click | Turns to that terminal | apps/ios/src/terminal/terminal-dock.tsx:150 |
| terminal.turn | Swipe across the canvas | gesture | none | swipe | Turns to the next or previous terminal; right from the first goes back | apps/ios/src/terminal/terminals-screen.tsx:357 |
| terminal.new | New Terminal | icon-button | plus | click | Starts a shell and turns to it, ready to type | apps/ios/src/terminal/terminal-dock.tsx:62 |
| terminal.type | Show Keyboard | icon-button | keyboard | click | Shows the keyboard and [Terminal key bar]; disabled while connecting | apps/ios/src/terminal/terminal-dock.tsx:98 |
| terminal.take | Type Here | button | keyboard | click | Resizes to this device and shows the keyboard | apps/ios/src/terminal/terminal-dock.tsx:88 |
| terminal.stop-job | Stop | button | stop.fill | click | Stops the agent's job | apps/ios/src/terminal/terminal-dock.tsx:80 |
| terminal.rerun | Rerun | button | arrow.clockwise | click | Runs the shell again | apps/ios/src/terminal/terminal-dock.tsx:72 |
| terminal.focus | Terminal canvas | gesture | none | click | Shows the keyboard when this phone has the size | apps/ios/modules/nyte-terminal/ios/TerminalView.swift:110 |
| terminal.copy-text | Terminal canvas | gesture | none | long press | Opens [Terminal text sheet] | apps/ios/modules/nyte-terminal/ios/TerminalView.swift:111 |
| terminal.scrollback | Drag the canvas | gesture | none | swipe | Scrolls history, or sends wheel input to full-screen programs | apps/ios/modules/nyte-terminal/ios/TerminalView.swift:301 |
| terminal.zoom | Pinch the canvas while another device has the size | gesture | none | pinch | Zooms up to 3x; drag pans | apps/ios/modules/nyte-terminal/ios/TerminalView.swift:279 |
| terminal.hardware-keys | Hardware keyboard | shortcut | none | arrows, Escape, Tab, Return, Delete, Home, End, Page Up, Page Down, F1 to F12, Ctrl or Option with a letter | Sent to the terminal | apps/ios/modules/nyte-terminal/ios/UIKey+TerminalInput.swift:4 |

## Terminal options menu

Source: `apps/ios/src/terminal/terminal-header.tsx#TerminalMenu`
Opens from: Terminal options in [Terminal]
States: running-shell (every item), exited-shell (no Stop or size), agent-job (Select Text…, Refresh Screen, Send Output to Chat, Text Size)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal-menu.rename | Rename… | menu-item | pencil | click | Asks for a name; empty takes it away | apps/ios/src/terminal/terminal-header.tsx:93 |
| terminal-menu.select-text | Select Text… | menu-item | text.cursor | click | Opens [Terminal text sheet] | apps/ios/src/terminal/terminal-header.tsx:97 |
| terminal-menu.refresh | Refresh Screen | menu-item | arrow.clockwise | click | Refreshes the terminal display | apps/ios/src/terminal/terminal-header.tsx:100 |
| terminal-menu.send-output | Send Output to Chat | menu-item | text.bubble | click | Sends the last 200 lines; only in a chat's terminal | apps/ios/src/terminal/terminal-header.tsx:104 |
| terminal-menu.larger | Text Size › Larger | menu-item | textformat.size.larger | click | One point larger, kept for every terminal | apps/ios/src/terminal/terminal-header.tsx:111 |
| terminal-menu.smaller | Text Size › Smaller | menu-item | textformat.size.smaller | click | One point smaller, kept for every terminal | apps/ios/src/terminal/terminal-header.tsx:118 |
| terminal-menu.default-size | Text Size › Default Size | menu-item | arrow.counterclockwise | click | Back to 11.5 points | apps/ios/src/terminal/terminal-header.tsx:125 |
| terminal-menu.give-back | Use {host}’s Size | menu-item | macbook | click | Returns the size to the other device; keyboard hides | apps/ios/src/terminal/terminal-header.tsx:134 |
| terminal-menu.stop | Stop | menu-item | stop.circle | click | The note under the title shows the exit | apps/ios/src/terminal/terminal-header.tsx:147 |
| terminal-menu.close | Close Terminal | menu-item | xmark.circle | click | Stops and removes it, then turns to the next; no confirmation | apps/ios/src/terminal/terminal-header.tsx:152 |

## Terminal key bar

Source: `apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift#TerminalKeyBar`
Opens from: above the keyboard in [Terminal] while typing
States: default, latched (ctrl or alt filled, value "On")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal-keys.escape | esc, label "Escape" | button | none | click | Sends Escape | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:23 |
| terminal-keys.tab | tab, label "Tab" | button | none | click | Sends Tab | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:24 |
| terminal-keys.control | ctrl, label "Control" | toggle | none | click | Latches Control for the next key | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:25 |
| terminal-keys.option | alt, label "Option" | toggle | none | click | Latches Option for the next key | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:26 |
| terminal-keys.arrows | Arrow keys | gesture | chevrons and a knob | drag; tap an end for Left or Right | Sends an arrow, repeats while held, faster further out | apps/ios/modules/nyte-terminal/ios/TerminalStick.swift:76 |
| terminal-keys.interrupt | ^C, label "Control C" | button | none | click | Sends Control C | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:27 |
| terminal-keys.paste | Paste | icon-button | document.on.clipboard | click | Types the clipboard text; empty does nothing | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:28 |
| terminal-keys.hide | Hide keyboard | icon-button | keyboard.chevron.compact.down | click | Hides the keyboard; tap the canvas to show it | apps/ios/modules/nyte-terminal/ios/TerminalKeyBar.swift:29 |

## Terminal text sheet

Source: `apps/ios/modules/nyte-terminal/ios/TerminalCopySheet.swift#TerminalCopySheet`
Opens from: long press on the canvas in [Terminal]; Select Text… in [Terminal options menu]. Titled "Terminal Text", half or full height
States: default (scrolled to the end, text selectable)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminal-text.copy-all | Copy All | button | none | click | Copies everything and closes | apps/ios/modules/nyte-terminal/ios/TerminalCopySheet.swift:22 |
| terminal-text.done | System Done button | button | system | click | Closes | apps/ios/modules/nyte-terminal/ios/TerminalCopySheet.swift:24 |
| terminal-text.select | Terminal text | gesture | none | long press | System text selection | apps/ios/modules/nyte-terminal/ios/TerminalCopySheet.swift:33 |
| terminal-text.link | Detected links | link | none | click | Opens the link | apps/ios/modules/nyte-terminal/ios/TerminalCopySheet.swift:34 |

## Folder terminals row

Source: `apps/ios/src/terminal/folder-terminals-row.tsx#FolderTerminalsRow`
Opens from: a project page in the inbox
States: none (label only), counted ("{n} running · {n} exited"), folder-missing (no context menu)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| folder-terminals.open | Terminals, {summary} | row | apple.terminal, chevron.right | click | Opens [Terminals] for the folder | apps/ios/src/terminal/folder-terminals-row.tsx:29 |
| folder-terminals.new | New Terminal | context-item | plus | long press, then click | Starts a shell and opens [Terminal] | apps/ios/src/terminal/folder-terminals-row.tsx:51 |

## Photo viewer

Source: `apps/ios/src/chat/photo-viewer.tsx#PhotoViewer`
Opens from: a photo in [User message]; an image in [Reply]. Full screen, dark, grows out of the thumbnail
States: loading (spinner), ready, failed (photo.badge.exclamationmark), chrome-hidden, zoomed, one-photo, many-photos (paging), saving (Save disabled), saved (checkmark, "Saved to Photos"), dragging-away (background fades)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| photo-viewer.close | Close | icon-button | xmark | click | Shrinks back to the thumbnail | apps/ios/src/chat/photo-viewer.tsx:630 |
| photo-viewer.share | Share | icon-button | square.and.arrow.up | click | Opens the system share sheet; failure opens [Photo failure alert] | apps/ios/src/chat/photo-viewer.tsx:771 |
| photo-viewer.save | Save to Photos | icon-button | square.and.arrow.down | click | Icon becomes a checkmark; no permission opens [Photo permission alert] | apps/ios/src/chat/photo-viewer.tsx:778 |
| photo-viewer.toggle-chrome | Photo | gesture | none | click | Hides or shows the buttons | apps/ios/src/chat/photo-viewer.tsx:545 |
| photo-viewer.double-tap | Photo | gesture | none | double click | Zooms to the point, or back to fit | apps/ios/src/chat/photo-viewer.tsx:527 |
| photo-viewer.pinch | Photo | gesture | none | pinch | Zooms | apps/ios/src/chat/photo-viewer.tsx:488 |
| photo-viewer.pan | Zoomed photo | gesture | none | drag | Moves around the photo | apps/ios/src/chat/photo-viewer.tsx:435 |
| photo-viewer.page | Next or previous photo | gesture | none | swipe left or right | Turns the page | apps/ios/src/chat/photo-viewer.tsx:446 |
| photo-viewer.dismiss | Unzoomed photo | gesture | none | swipe down | Shrinks back to the thumbnail | apps/ios/src/chat/photo-viewer.tsx:474 |
| photo-viewer.adjust | {i} of {n} | gesture | none | VoiceOver adjust | Turns the page | apps/ios/src/chat/photo-viewer.tsx:606 |
| photo-viewer.escape | Close | gesture | none | VoiceOver escape | Closes | apps/ios/src/chat/photo-viewer.tsx:587 |

## Photo permission alert

Source: `apps/ios/src/chat/photo-viewer.tsx#PhotoActions`
Opens from: Save to Photos in [Photo viewer] without permission
States: open ("Allow Nyte to Add Photos", "Turn on Photos for Nyte in Settings to save this photo.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| photo-permission.cancel | Cancel | button | none | click | Closes | apps/ios/src/chat/photo-viewer.tsx:751 |
| photo-permission.settings | Open Settings | button | none | click | Opens iOS Settings | apps/ios/src/chat/photo-viewer.tsx:752 |

## Photo failure alert

Source: `apps/ios/src/chat/photo-viewer.tsx#PhotoActions`
Opens from: a failed Share or Save in [Photo viewer]
States: share-failed ("Couldn't Share the Photo", "Try again."), save-failed ("Couldn't Save the Photo", "Try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| photo-failure.dismiss | System default button, no label in source | button | none | click | Closes | apps/ios/src/chat/photo-viewer.tsx:764 |

## Canvas card

Source: `apps/ios/src/chat/canvas-card.tsx#CanvasCard`
Opens from: a canvas row in [Transcript]
States: drafting ("Drafting"), ready, loading (spinner), superseded ("{title}: updated to version {n} below", text only), failed ("This canvas couldn’t be loaded."), runtime-too-new ("Update Nyte to see this canvas.", no expand button), script-error (red message under the canvas), crashed ("This canvas stopped responding."), scrolls (content over the height limit)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| canvas-card.expand | Open Full Screen | icon-button | arrow.up.left.and.arrow.down.right | click | Opens [Canvas screen] | apps/ios/src/chat/canvas-card.tsx:97 |
| canvas-card.content | {canvas title} | gesture | rectangle.3.group.fill on the header | click or scroll | Runs the canvas's own controls; state is saved | apps/ios/src/chat/canvas-card.tsx:114 |
| canvas-card.link | Link inside the canvas | link | none | click | Opens the browser, or [Forwarded page] for localhost | apps/ios/src/chat/canvas-web-view.tsx:129 |

## Canvas screen

Source: `apps/ios/src/chat/canvas-screen.tsx#CanvasScreen`
Opens from: Open Full Screen on [Canvas card]. Full-screen modal, dark, titled {title} or "{title}, version {n}"
States: loading (spinner), content, offline ("Couldn't load the canvas" with the host status), gone ("Canvas not found", "It's no longer in this chat."), failed ("Canvas unavailable", "This canvas can't be shown.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| canvas.close | Close canvas | icon-button | xmark | click | Closes | apps/ios/src/chat/canvas-screen.tsx:131 |
| canvas.dismiss-swipe | Swipe to close | gesture | none | swipe | Closes | apps/ios/src/app/_layout.tsx:151 |
| canvas.content | {canvas title} | gesture | none | click or scroll | Runs the canvas's own controls; state is saved | apps/ios/src/chat/canvas-screen.tsx:172 |

## Markup

Source: `apps/ios/src/annotate/annotate-screen.tsx#AnnotateScreen`
Opens from: a staged photo in [Staged attachments]. Full-screen modal, dark, titled "Markup"
States: sizing (spinner), empty (hint "Draw on the photo, or add a point and say what should change."), marked, point-selected (ring, comment field replaces the hint), saving ("Saving markup…", controls disabled), save-failed ("Couldn't save the markup. Try again."), photo-gone ("This photo is gone", "It was sent or removed from the draft.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| markup.cancel | Cancel markup | icon-button | xmark | click | Closes, or opens [Discard markup alert] when something changed | apps/ios/src/annotate/annotate-screen.tsx:133 |
| markup.undo | Undo last mark | icon-button | arrow.uturn.backward | click | Removes the newest stroke or point; disabled with none | apps/ios/src/annotate/annotate-screen.tsx:141 |
| markup.save | Save markup | icon-button | checkmark | click | Saves and closes; the staged photo shows the marks | apps/ios/src/annotate/annotate-screen.tsx:147 |
| markup.draw | Photo | gesture | none | drag | Draws a stroke in the chosen ink | apps/ios/src/annotate/markup-canvas.tsx:72 |
| markup.place | Photo | gesture | none | click | Adds a numbered point and selects it | apps/ios/src/annotate/markup-canvas.tsx:64 |
| markup.select-point | Point {n} on the photo | gesture | none | click | Selects it and shows its comment | apps/ios/src/annotate/markup-canvas.tsx:68 |
| markup.move-point | Selected point | drag | none | drag | Moves the point | apps/ios/src/annotate/markup-canvas.tsx:102 |
| markup.point-edit-a11y | Edit comment | gesture | none | VoiceOver action | Selects the point | apps/ios/src/annotate/markup-marker.tsx:51 |
| markup.point-left | Move left | gesture | none | VoiceOver action | Moves the point 5% | apps/ios/src/annotate/markup-marker.tsx:16 |
| markup.point-right | Move right | gesture | none | VoiceOver action | Moves the point 5% | apps/ios/src/annotate/markup-marker.tsx:17 |
| markup.point-up | Move up | gesture | none | VoiceOver action | Moves the point 5% | apps/ios/src/annotate/markup-marker.tsx:18 |
| markup.point-down | Move down | gesture | none | VoiceOver action | Moves the point 5% | apps/ios/src/annotate/markup-marker.tsx:19 |
| markup.ink-red | Red ink | select | colour dot | click | Sets the ink; default | apps/ios/src/annotate/markup-controls.tsx:26 |
| markup.ink-yellow | Yellow ink | select | colour dot | click | Sets the ink | apps/ios/src/annotate/markup-controls.tsx:27 |
| markup.ink-green | Green ink | select | colour dot | click | Sets the ink | apps/ios/src/annotate/markup-controls.tsx:28 |
| markup.ink-blue | Blue ink | select | colour dot | click | Sets the ink | apps/ios/src/annotate/markup-controls.tsx:29 |
| markup.ink-white | White ink | select | colour dot | click | Sets the ink | apps/ios/src/annotate/markup-controls.tsx:30 |
| markup.add-point | Add Point | button | plus | click | Adds a point at the centre and selects it | apps/ios/src/annotate/markup-controls.tsx:84 |
| markup.point-chip | Point {n} | button | numbered badge | click | Selects that point | apps/ios/src/annotate/markup-controls.tsx:88 |
| markup.comment | Comment for point {n}, placeholder "What should change here?" | field | none | type | Saves the comment on the point | apps/ios/src/annotate/markup-controls.tsx:133 |
| markup.comment-done | Keyboard Done key | shortcut | none | Return | Deselects the point; hint returns | apps/ios/src/annotate/markup-controls.tsx:144 |

## Discard markup alert

Source: `apps/ios/src/annotate/annotate-screen.tsx#MarkupEditor`
Opens from: Cancel markup in [Markup] with changes
States: open ("Discard Changes", "Your changes to this photo's markup are lost.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| discard-markup.keep | Keep Editing | button | none | click | Stays in [Markup] | apps/ios/src/annotate/annotate-screen.tsx:98 |
| discard-markup.discard | Discard Changes | button | none | click | Closes without saving | apps/ios/src/annotate/annotate-screen.tsx:99 |

## Quick Look

Source: `apps/ios/src/chat/server-files.ts#quickLookServerFile`
Opens from: a file in [User message]; a file link in [Reply]; Quick Look in [Reply link menu] and [File menu]. System preview
States: loading (spinner where it was opened, spoken "Loading {file}"), showing, busy (a second open is ignored), failed ("Couldn't preview {file}"), refused ("Can't preview {file}": folder not known, outside the folder, or a folder)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| quick-look.system | System preview controls, no labels in source | button | system | click | Closes or shares, as iOS provides | apps/ios/src/chat/server-files.ts:60 |

## Forwarded page

Source: `apps/ios/src/computers/forwarded-page.ts#openForwardedPage`
Opens from: a localhost link in [Reply], [Transcript] output, [Secret card] or a canvas. Safari view inside the app
States: showing, failed ("Couldn't open {address}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| forwarded-page.done | System Done button | button | system | click | Closes and ends forwarding | apps/ios/modules/nyte-forward/ios/NyteForwardModule.swift:59 |

## Not found

Source: `apps/ios/src/ui/not-found.tsx#NotFound`
Opens from: a route with missing or bad parameters
States: chat ("Chat not found", "This chat doesn’t exist."), work ("Work not found", "This work isn't in a chat."), model ("No chat here", "Open the chat, then choose its model."), terminal ("Terminal not found", "This terminal doesn’t exist."), terminals ("Terminals not found", "Open terminals from a folder or a chat."), canvas ("Canvas not found", "This canvas doesn’t exist."), photo ("No photo to mark up", "Attach a photo first, then open markup."), photo-gone (see [Markup])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| not-found.back | Back to Inbox | button | questionmark.circle on the screen | click | Opens the inbox | apps/ios/src/ui/not-found.tsx:12 |

## Error toast

Source: `apps/ios/src/ui/toast.tsx#Toaster`
Opens from: failed actions on the surfaces above; up to 3 stacked over the composer for 4 s each
States: title-and-reason. Titles raised in scope: "Couldn't send", "Couldn't edit", "Couldn't move", "Couldn't remove", "Couldn't fork", "Couldn't stop", "Couldn't force stop", "Couldn't compact the chat", "Couldn't rename", "Couldn't pin", "Couldn't unpin", "Couldn't delete", "Couldn't open link", "Couldn't open {address}", "Can't preview {file}", "Couldn't preview {file}", "Couldn’t discard {file}", "Couldn’t ask to merge", "Couldn't start terminal", "Couldn't rerun", "Couldn't close terminal"

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| toast.dismiss | {title}, {reason} | gesture | exclamationmark.circle.fill | click or swipe down | Dismisses it early | apps/ios/src/ui/notice-card.tsx:91 |
| toast.close | Dismiss {title} | icon-button | xmark | click | Dismisses it early | apps/ios/src/ui/notice-card.tsx:150 |

## Not reachable

- "Couldn't open camera" (`apps/ios/src/composer/use-attachment-surface.ts:14`): the camera branch of `panelAccess` always answers ready, so the camera panel never gets this notice.
- `FAILURES.paste` (`apps/ios/src/composer/use-attachment-surface.ts:18`): never read. The visible "Couldn't paste." comes from `apps/ios/src/composer/use-attachments.ts:453`.
- `onReceiving` (`apps/ios/modules/nyte-attach/ios/AttachDropZoneView.swift:54`): the native drop zone sends it and no component listens, so nothing shows while dropped items load.
- `case "canvas"` in `apps/ios/src/chat/run-sheet-row.tsx:87`: returns nothing, and the sheet filters canvases out first (`apps/ios/src/chat/run-sheet.tsx:181`).
- "needs input" tool tone (`apps/ios/src/chat/run-sheet-row.tsx:238`): no tool phase maps to it in `packages/sdk/src/view/tool-words.ts:17`, so tool rows never show it.

## Open questions

- Attachments added while editing a queued message are not sent with the edit and stay staged (`packages/sdk/src/view/composer-edit.ts:92`, `apps/ios/src/composer/composer-submit.ts:192`). Should the port disable attaching there?
- Files already on a message being edited are kept but not shown in the composer (`apps/ios/src/composer/composer-capsule.tsx:272` reads only staged items). Should the design show them?
- Effort changes made while a model choice is still saving are ignored without a message (`apps/ios/src/composer/model-picker-screen.tsx:681`), though the slider stays enabled. Is a disabled state wanted?
- "Send output to chat" and Rerun in the terminal header swallow errors (`apps/ios/src/terminal/terminal-screen.tsx:178`, `apps/ios/src/terminal/terminal-screen.tsx:193`). Should the design include a result or error state?
- "This phone" is fixed text in the terminal header, also on iPad (`apps/ios/src/terminal/terminal-screen.tsx:234`). Should it name the device?
- Which wording is canonical for a file revert: "Discard Changes" (menu), "Revert Changes" (alert) or "discard" (toast)?
- With 10 attachments staged, the photo panel's Manage photo access button is enabled but does nothing (`apps/ios/src/composer/use-attachment-surface.ts:88`). Should it be disabled?
- A long press on an exited agent job in the terminals list opens a menu with no items (`apps/ios/src/terminal/terminals-screen.tsx:228`). Should the row have no menu?
