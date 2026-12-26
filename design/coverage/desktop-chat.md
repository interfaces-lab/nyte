# Desktop chat, composer, editing, images and canvas

Paths in the Source column are relative to `apps/desktop/src/renderer/` unless they start with `packages/`. Labels in braces are dynamic. "SDK label" means the text comes from `packages/sdk/src/view/`.

## Chat transcript

Source: `apps/desktop/src/renderer/chat/transcript.tsx#ChatTranscript`
Opens from: selecting a chat in the sidebar, the code window chat dock, or a side chat tab
States: loading (role status "Loading Chat", drawn after 1 s), empty ("No messages yet."), load-error ("Couldn’t load this chat." with the cause as title), loading-earlier ("Loading Earlier Steps" with a loader at the top while older turns load), earlier-stalled (the loader is replaced by a button), working (shimmer line: "Planning next moves", then "Taking longer than expected…" after 15 s, or the live wait label), retrying ("Retrying in {n} s · attempt {n}", then "Retrying…", reason as title), compacting ("Summarizing chat context…"), unread (divider "New" above the first unseen reply), scrolled-up (scroll button shown past 60 px from the end), top-fade (scrolled with no prompt stuck to the top), sticky-prompt (the current prompt sticks to the top unless it is taller than the viewport), message-too-long ("Message is too long to display" for a prompt over 100,000 characters)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| transcript.show-earlier | Show Earlier Steps | button | none | click | Older turns load above and the view keeps its place. Shown only when automatic loading stalled | chat/transcript.tsx:451 |
| transcript.show-earlier-steps-of-turn | Show Earlier Steps | button | none | click | Marker turns into "Loading Earlier Steps", then the turn's earlier steps appear | chat/earlier-steps.tsx:32 |
| transcript.try-again | Try Again | button | none | click | Transcript reloads | chat/transcript.tsx:478 |
| transcript.context-summary | Chat context summarized | toggle | chevron-right | click | Expands or collapses the summary text | chat/compaction-marker.tsx:23 |
| transcript.scroll-to-bottom | Scroll to bottom | icon-button | arrow-down | click | Jumps to the latest message, follows new output and focuses the composer | chat/scroll/scroll-to-bottom.tsx:19 |
| transcript.scroll-keys | Messages region | shortcut | none | ArrowUp, ArrowDown, PageUp, PageDown, Home, End, Space, Shift+Space, Tab | Scrolls or moves focus. Moving up stops following new output | chat/scroll/viewport-input.tsx:45 |
| transcript.page-from-composer | Composer | shortcut | none | PageUp, PageDown | Scrolls the transcript by 90% of its visible height. Not in side chats | chat/scroll/dock-input.tsx:25 |
| transcript.wheel-over-dock | Dock below the transcript | gesture | none | wheel | Scrolls the transcript when the pointer is over a part of the dock that does not scroll | chat/scroll/dock-input.tsx:38 |
| transcript.drop-files | Whole chat area | drag | none | drop files or folders from the OS | Images attach to the composer, other files become [Reference chip] mentions. Refused while offline | composer/file-drop.ts:62 |

There is no context menu on messages, replies, tool calls or images.

## Reply

Source: `apps/desktop/src/renderer/chat/markdown-answer.tsx#MarkdownAnswer`
Opens from: the model's answer in [Chat transcript]
States: streaming (text animates in, no actions), ended (action row drawn), latest (the newest reply uses its own action row style), worked ("Worked for {duration}" above the text), copied (checkmark and "Copied"), diagram-loading ("Rendering diagram…"), diagram-failed (falls back to a mermaid code block)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| reply.copy | Copy reply | icon-button | copy, checkmark when copied | click | Copies the whole reply as Markdown. Tooltip changes from "Copy reply" to "Copied" | chat/markdown-answer.tsx:62 |
| reply.fork | Fork chat from here | icon-button | fork | click | A new chat is created from this reply. Nothing opens it from here | chat/markdown-answer.tsx:81 |
| reply.time | {age} ago | row | none | hover or focus | Tooltip with the full date and time, and "Worked for {duration}" on a second line. Not clickable | chat/markdown-answer.tsx:92 |
| reply.file-link | {file name} | link | file type icon or folder | click | Opens the file, at the cited lines when there are any. Tooltip shows the path | packages/ui/src/markdown/markdown.tsx:678 |
| reply.web-link | {link text} | link | none | click | Opens the URL in the workbench browser, or in the system browser in the code window or without a folder. Tooltip shows the URL | packages/ui/src/markdown/markdown.tsx:678 |
| reply.anchor-link | {link text} | link | none | click | Scrolls to the anchor in the reply | packages/ui/src/markdown/markdown.tsx:678 |
| reply.agent-link | {label or agent title} | link | agent, or a task state mark while not done | click | Opens the subagent's chat | chat/tools/agent-citation.tsx:78 |
| reply.agent-link-hover | {label or agent title} | link | agent | hover 400 ms | Opens [Agent preview card] | chat/tools/agent-citation.tsx:97 |
| reply.copy-code | Copy {language} code block, or Copy code block | icon-button | copy, checkmark when copied | click | Copies the code. Tooltip "Copy code", then "Copied". Drawn on hover or focus | packages/ui/src/markdown/code-block.tsx:182 |
| reply.diagram-source | Show Source, Show Diagram | toggle | none | click | Swaps a Mermaid diagram for its source and back | packages/ui/src/markdown/mermaid.tsx:75 |
| reply.table-resize | Column edge | drag | none | drag | Resizes the table column | packages/ui/src/table.tsx:385 |
| reply.table-fit | Column edge | gesture | none | double click | Fits the column to its widest cell | packages/ui/src/table.tsx:390 |

Images in reply Markdown are drawn as their alt text, not as pictures. Interactive views inside a reply are listed under [Canvas].

## User message

Source: `apps/desktop/src/renderer/chat/user-message.tsx#UserMessageView`
Opens from: any prompt the user sent, in [Chat transcript]
States: default (bubble with images above the text), collapsed (long text is cut with a fade), pending (dimmed, title "Lands at the next response", not editable), image-loading, image-failed and image-removed (see [Attachments])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| user-message.edit | Edit Message | row | none | click anywhere on the bubble | Opens [Message editor] in place. The label is for screen readers only | chat/user-message.tsx:299 |
| user-message.edit-key | Edit Message | shortcut | none | F2 | Opens [Message editor] in place | chat/user-message.tsx:300 |
| user-message.show-more | Show More, Show Less | toggle | none | click | Expands or collapses long text. Only drawn on pending messages, which cannot be edited | chat/user-message.tsx:97 |
| user-message.image | Preview {name} | button | none | click | Opens [Image viewer] | images/image-viewer.tsx:131 |
| user-message.chip | {reference label} | link | see [Reference chip] | click | Opens the referenced file, skill file, changed file or page | composer/reference-chip.tsx:83 |
| user-message.url | {url} | link | none | click or middle click | Opens the URL in the system browser | composer/editor-surface.tsx:97 |

## Message editor

Source: `apps/desktop/src/renderer/chat/user-message.tsx#UserMessageView` (the branch that draws `Composer` with `editing.kind` "message")
Opens from: [User message] click or F2
States: editing (same fields as [Composer], placeholder "Edit message"), saving (aria-busy, controls disabled), empty-error ("A message cannot be empty."), save-error (one line above the field, full text in a tooltip), attachment-error, dismissible (nothing changed yet, so an outside click closes it)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| message-editor.field | Message | field | none | type | Edits the text. Clears the error | chat/user-message.tsx:333 |
| message-editor.send | Send Message (title "Send Edited Message (Enter)") | icon-button | arrow-up | click or Enter | The chat continues from the edited message. The editor closes and focus moves to the transcript | chat/user-message.tsx:240 |
| message-editor.cancel | Message | shortcut | none | Escape | Closes the editor and drops the changes, without a confirmation | chat/user-message.tsx:199 |
| message-editor.click-away | Outside the message | gesture | none | click | Closes the editor. Only when nothing changed | chat/user-message.tsx:392 |
| message-editor.remove-kept-file | Remove {name} | icon-button | x | click | Removes a file the original message had | composer/composer.tsx:521 |
| message-editor.add | Add to Message | icon-button | plus | click | Opens [Add to Message menu], below the button | composer/composer.tsx:665 |
| message-editor.model | {model name} {effort} | button | chevron-down | click | Opens [Model picker]. The choice applies to the chat when the edit is sent | chat/user-message.tsx:358 |

## Composer

Source: `apps/desktop/src/renderer/composer/composer.tsx#Composer`
Opens from: always shown under [Chat transcript]. The new chat screen and side chats draw it with other variants, see [New chat composer] and [Side chat composer]
States: empty (placeholder "Add a follow-up", Send disabled with reason "Write a message first"), compact (one line with controls inline), expanded (text wraps past 1.5 lines), collapsed (frame under 320 px wide and not focused), running-steer (placeholder "Steer without stopping"), running-queue (placeholder "Queue for next turn", when the model cannot be steered), stopping (Stop shows a loader), sending (Send shows a loader), answering (placeholder "Answer in your own words", label "Send Answer", model picker hidden, Add to Message disabled), editing-queued (row "Editing queued message" above the field), attachments-reading ("Reading attachments…"), attachment-error (also used for notices such as "That message was already sent." and send failures), offline (Send disabled with reason "Wait for the server to answer", text stays editable), disabled (closed while an answer is being sent), dragging-files (highlighted frame, placeholder "Drop here to attach…"), dragging-mention (highlighted frame only)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| composer.field | Message | field | none | type | Edits the draft, which is kept per chat. Typing / or @ opens [Suggestion menu] | composer/composer.tsx:595 |
| composer.send | Send Message (title "Send Message (Enter)", or "Steer (Enter) · Queue (⌘Enter)", or "Queue (Enter) · Steer (⌘Enter)") | icon-button | arrow-up | click | The message appears in the transcript, or in [Queued messages] when queued. Hidden while a run is going and the draft is empty | composer/composer.tsx:736 |
| composer.enter | Message | shortcut | none | Enter | Same as Send | composer/key-bindings.ts:113 |
| composer.enter-alternate | Message | shortcut | none | Meta+Enter, Ctrl+Enter | Sends with the other delivery: queue instead of steer, or steer instead of queue | composer/key-bindings.ts:111 |
| composer.newline | Message | shortcut | none | Shift+Enter | New line | composer/draft-document.ts:113 |
| composer.steer-next | Message | shortcut | none | Enter with an empty draft | Sends the next queued message into the running turn | composer/key-bindings.ts:67 |
| composer.stop | Stop Response (title "Stop Response (Esc)") | icon-button | square | click | The run stops. A prompt the server hands back returns to the draft | composer/composer.tsx:721 |
| composer.stop-key | Message | shortcut | none | Escape | Stops the run when no menu, edit or question is open | composer/key-bindings.ts:97 |
| composer.recall-older | Message | shortcut | none | Ctrl+Alt+ArrowUp | Replaces the draft with an earlier prompt. On failure shows "Couldn't read earlier prompts: {cause}" | composer/key-bindings.ts:119 |
| composer.recall-newer | Message | shortcut | none | Ctrl+Alt+ArrowDown | Goes back toward the draft | composer/key-bindings.ts:121 |
| composer.undo | Message | shortcut | none | Mod+Z | Undoes the last edit | composer/draft-document.ts:117 |
| composer.redo | Message | shortcut | none | Shift+Mod+Z, Mod+Y | Redoes the edit | composer/draft-document.ts:118 |
| composer.type-anywhere | Chat pane | shortcut | none | any printable key, or Meta+V (Ctrl+V off macOS), while no control owns the keyboard | Focuses the composer, and the key lands in it | composer/type-to-compose.ts:20 |
| composer.paste-files | Message | shortcut | none | paste files | Images attach, other files become [Reference chip] mentions | composer/editor.tsx:189 |
| composer.paste-long-text | Message | shortcut | none | paste long text | The text folds into a "Clipboard ({n} lines)" [Reference chip]. Pasting the same text again right after the chip expands it | composer/editor.tsx:199 |
| composer.drop-files | Message frame | drag | none | drop files | Images attach, other files become [Reference chip] mentions | composer/composer.tsx:447 |
| composer.drop-workbench-file | Message frame | drag | none | drop rows dragged from the workbench file tree | Mentions the files at the drop point | composer/composer.tsx:449 |
| composer.open-url | {url} in the draft | link | none | click or middle click | Opens the URL in the system browser | composer/editor-surface.tsx:97 |
| composer.add | Add to Message | icon-button | plus | click | Opens [Add to Message menu] | composer/composer.tsx:665 |
| composer.model | {model name} {effort} · {modes} | button | chevron-down | click | Opens [Model picker] | models/picker.tsx:255 |
| composer.cancel-queued-edit | Cancel Editing (title "Cancel Editing (Esc)") | icon-button | x | click or Escape | Leaves the queued message as it was and restores the previous draft | composer/composer.tsx:387 |
| composer.save-queued-edit | Send Message (title "Update (Enter) · Queue Instead (⌘Enter)" or "Update (Enter) · Steer Instead (⌘Enter)") | icon-button | arrow-up | click, Enter or Meta+Enter | Saves the queued message, with the delivery the key names | composer/key-bindings.ts:174 |
| composer.dismiss-question | Message | shortcut | none | Escape while answering | Dismisses [Question card], unless one of several questions has an answer | composer/key-bindings.ts:95 |

The titles use "Ctrl+" in place of "⌘" off macOS.

## Add to Message menu

Source: `apps/desktop/src/renderer/composer/composer.tsx#Composer` (the `Menu` in the controls row)
Opens from: [Composer], [Message editor] and [New chat composer] plus button
States: commands-and-skills (default first item), skills-only (first item reads "Skills" with the skills icon while editing or with attachments), no-attach (Attach Files is missing when files cannot be taken)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| add-menu.commands | Commands and Skills, or Skills | menu-item | command, or skills | click | Inserts / and opens [Suggestion menu]. Meta text "/" | composer/composer.tsx:680 |
| add-menu.mention | Mention Context | menu-item | at | click | Inserts @ and opens [Suggestion menu]. Meta text "@" | composer/composer.tsx:687 |
| add-menu.attach | Attach Files… | menu-item | paperclip | click | Opens the system file picker, multiple files allowed | composer/composer.tsx:693 |

## Suggestion menu

Source: `apps/desktop/src/renderer/composer/use-suggestions.tsx#useComposerSuggestions`
Opens from: typing / or @ in [Composer], a command that takes a listed argument, or [Add to Message menu]
States: slash (list labeled "Commands and skills", or "Skills" when commands are off), mention ("Mention files and context"), argument ("/{command} suggestions"), loading ("Loading commands and skills…", "Loading skills…" or "Loading files…"), error ("Couldn’t load commands and skills", "Couldn’t load skills" or "Couldn’t load workspace files"), empty ("No matches", or "No context found" for mentions), grouped (separator between recent, commands and skills), closed-when-complete (closes once a command that takes no text is typed in full)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| suggestions.pick-command | {command name} | row | command | click | Inserts "/{command} ". Runs it at once when it takes no text and the draft holds nothing else | composer/use-suggestions.tsx:384 |
| suggestions.pick-skill | {skill name} | row | skills | click | Inserts a skill [Reference chip]. Picking one that is already there only clears the typed text | composer/use-suggestions.tsx:397 |
| suggestions.pick-file | {file name} | row | file type icon, or folder | click | Inserts a file [Reference chip] | composer/use-suggestions.tsx:403 |
| suggestions.pick-conversation | Current conversation | row | more | click | Inserts the conversation chip. Side chats only | composer/suggestion-ranking.ts:6 |
| suggestions.pick-argument | {option label} | row | command | click | Replaces the typed argument with the option | composer/use-suggestions.tsx:382 |
| suggestions.hover | {suggestion} | row | none | pointer move | Selects the row, which may open [Suggestion preview] | composer/use-suggestions.tsx:557 |
| suggestions.next | List | shortcut | none | ArrowDown, Ctrl+N, Ctrl+J | Selects the next row, wrapping | composer/suggestion-menu.ts:257 |
| suggestions.previous | List | shortcut | none | ArrowUp, Ctrl+P, Ctrl+K | Selects the previous row, wrapping | composer/suggestion-menu.ts:258 |
| suggestions.first-last | List | shortcut | none | Home, End | Selects the first or last row | composer/suggestion-menu.ts:263 |
| suggestions.page | List | shortcut | none | PageUp, PageDown | Moves the selection by 8 rows | composer/suggestion-menu.ts:267 |
| suggestions.accept | List | shortcut | none | Enter, Tab | Picks the selected row | composer/suggestion-menu.ts:274 |
| suggestions.dismiss | List | shortcut | none | Escape | Closes the menu and leaves the text. It stays closed for that trigger | composer/suggestion-menu.ts:255 |

In the main window the slash list also holds `sidechat` ("Ask in a side chat without interrupting this one"), which opens a side chat instead of sending.

## Suggestion preview

Source: `apps/desktop/src/renderer/composer/use-suggestions.tsx#SuggestionPreview`
Opens from: selecting a file row, or a command or skill row whose description is cut off, in [Suggestion menu]
States: file (path drawn as a folder tree, leading folders joined past 4 levels), skill (title, skill path, full description), command (title, "Created by {owner}", full description)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| suggestion-preview.card | Details for {label} | row | folder, file type icon, command or skills | row selected | Read only, no controls | composer/use-suggestions.tsx:612 |

## Reference chip

Source: `apps/desktop/src/renderer/composer/reference-chip.tsx#ComposerChipView`
Opens from: a mention, skill, pasted text or excerpt in [Composer] or [User message]
States: removable (in the composer), read-only (in a sent message), selected (inside a text selection), not-openable (plain label: pasted text, conversation, terminal, chat and design excerpts, old side of a diff, skill without a path, any chip in a chat without a folder)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| chip.open-file | {name}:{start}-{end} | link | file type icon, or folder | click | Opens the file at its lines, or shows the folder. Tooltip shows the path | editing/reference-opener.ts:15 |
| chip.open-skill | /{skill} | link | skills | click | Opens the skill file | editing/reference-opener.ts:21 |
| chip.open-diff | {file}:{lines}, or Comment · {file}:{lines} | link | diff | click | Opens the file at the lines | editing/reference-opener.ts:33 |
| chip.open-page | {element}, Area {w} × {h}, Page or Console, with "Comment · " before it for a comment | link | code-brackets | click | Opens the page | editing/reference-opener.ts:27 |
| chip.remove | Remove {label} | icon-button | x | click | Removes the chip from the draft | composer/reference-chip.tsx:104 |
| chip.remove-key | Chip next to the caret | shortcut | none | Backspace, Delete | Removes the chip | composer/draft-document.ts:115 |
| chip.preview | Clipboard ({n} lines), or an excerpt label | row | copy, diff, console, code-brackets, bubble-question or bezier-pointer | hover | Card with the pasted or quoted text. Accessible name "Pasted text" or the excerpt title | composer/reference-chip.tsx:122 |

## Attachments

Source: `apps/desktop/src/renderer/composer/composer.tsx#Composer` (the "Attachments" list) and `apps/desktop/src/renderer/images/blob-image.tsx#BlobImage`
Opens from: attaching, pasting or dropping images in a composer. The same thumbnails appear in [User message] and tool calls
States: image (thumbnail, smaller in the composer and in tool calls), file (file icon and name), loading (blank box), failed (warning icon, "{name} failed to load"), removed ("Image removed", title "Removed to save space"), upload-error ("Couldn’t upload {names}. {cause}"), unreachable ("Save {names} to disk, then attach it again." or "them")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| attachments.preview | Preview {name} | button | none | click | Opens [Image viewer] | images/image-viewer.tsx:131 |
| attachments.remove | Remove {name} | icon-button | x | click | Removes the attachment | composer/composer.tsx:567 |

## Model picker

Source: `apps/desktop/src/renderer/models/picker.tsx#ModelPicker`
Opens from: the model button in [Composer], [New chat composer], [Message editor] and [Run failure]
States: trigger-loading (loader in the button), trigger-unset ("Choose a model"), no-models-to-pick (the button becomes "Add Provider"), disabled, list (search on top, groups below), grouped (headings "Starred" and provider names, shown with 2 or more groups), not-connected (heading "{provider} · Not connected"), no-match ("No models match “{query}”"), no-models ("No models available"), all-hidden ("Every model is hidden", "Enable models in Settings › Providers."), no-providers ("No providers connected", "Connect a provider in Settings › Providers."), current (checkmark on the row), changed (row shows a reset icon while highlighted)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| model-picker.add-provider | Add Provider | button | plus | click | Opens Settings at Providers | models/picker.tsx:227 |
| model-picker.search | Search models (placeholder "Search models") | field | search | type | Filters by model name, model ID and provider name | models/picker.tsx:286 |
| model-picker.pick | {model name} {effort} · {modes} | menu-item | provider icon | click or Enter | Uses the model with its saved effort and modes, and closes the picker | models/picker.tsx:317 |
| model-picker.edit | Edit | menu-item | none | click the word at the end of a highlighted row | Switches to the model and opens [Model settings] beside the row | models/picker.tsx:312 |
| model-picker.reset | Reset icon at the end of a row | menu-item | refresh, mirrored | click | Puts the model's effort and modes back to default, switches to it, keeps the picker open. No label or tooltip | models/picker.tsx:438 |
| model-picker.peek | {model name} | menu-item | none | hover 600 ms | Opens [Model card] | models/picker.tsx:442 |
| model-picker.manage | Manage Providers… | menu-item | settings | click | Opens Settings at Providers | models/picker.tsx:332 |

## Model settings

Source: `apps/desktop/src/renderer/models/picker.tsx#ModelRow` (its `MenuSubContent`)
Opens from: Edit on a row in [Model picker]
States: no-effort (the Effort group is missing for models with one level), no-modes (no switches), default (Reset to Default disabled), starred (item reads "Unstar")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| model-settings.effort | Effort: Off, Minimal, Low, Medium, High, Extra High, Max, Ultra, Persistent (only the model's levels) | select | none | click | Sets the effort. The menu stays open | models/picker.tsx:472 |
| model-settings.mode | Fast, Daybreak, Ultracode (only the model's modes) | toggle | none | click | Turns the mode on or off. The menu stays open | models/picker.tsx:492 |
| model-settings.reset | Reset to Default | menu-item | none | click | Puts effort and modes back to default | models/picker.tsx:509 |
| model-settings.star | Star, Unstar | menu-item | none | click | Adds the model to "Starred" or removes it. The open list keeps its order until reopened | models/picker.tsx:514 |

## Model card

Source: `apps/desktop/src/renderer/models/picker.tsx#ModelCard`
Opens from: hovering a row in [Model picker] while no settings are open
States: with-usage ("{provider} · {window} limit {n}% used"), with-meta ("{n} context window", "{effort} effort" or "Sets its own reasoning")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| model-card.card | {model name} | row | none | hover | Read only, no controls | models/picker.tsx:461 |

## Step group

Source: `apps/desktop/src/renderer/chat/steps/group.tsx#StepGroupFactsView`
Opens from: consecutive reasoning and tool steps in [Chat transcript]
States: running-preview (shimmer headline over a short pinned preview of the newest steps), collapsed (headline only, the default once finished), expanded, no-content (headline without a chevron), thinking-only (headline "Thinking", then the reasoning's title or "Thought" and its duration), summary (SDK label: "Edited {file}", "Explored {n} files, {n} searches", "Ran {n} commands"), summary-with-trouble ("{n} files edited, {n} failed"), with-stats (added and removed line counts)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| step-group.toggle | {verb} {detail} | toggle | chevron-right | click | Expands or collapses the steps. The choice is kept per chat | chat/steps/group.tsx:192 |
| step-group.open-preview | Live preview area | gesture | none | click | Expands the running group. Links and tool rows inside keep their own click | chat/steps/group.tsx:202 |
| step-group.scroll-preview | Live preview area | gesture | none | wheel or drag | Stops pinning to the newest step until scrolled back to the end | chat/steps/group.tsx:128 |
| step-group.show-earlier | Show {n} earlier steps | button | none | click | Draws the rest of a group with more than 200 steps | chat/steps/group.tsx:211 |
| step-group.thought | Thinking, Thought, or the reasoning's title | toggle | chevron-right | click | Expands or collapses the reasoning. Reasoning watched live stays open without a toggle | chat/steps/thinking-line.tsx:62 |

A click that ends a text selection, or a click with Shift held, does not toggle any of the disclosures in this file.

## Tool call line

Source: `apps/desktop/src/renderer/chat/tools/tool-line.tsx#ToolLineView`
Opens from: read, list, search and other built-in or extension tools in [Step group]
States: running (shimmer verb, SDK label such as "Reading", "Listing", "Searching", "Finding files"), done ("Read", "Listed", "Searched", "Found files"), failed ("· Failed"), stopped ("· Stopped"), interrupted ("· Interrupted"), plain (no output, not clickable), with-images (thumbnails below)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tool-line.open-file | Read {file} | link | none | click | Opens the file. Only for a read that succeeded | chat/tools/tool-line.tsx:297 |
| tool-line.toggle | {verb} {detail} | toggle | chevron-right | click | Shows or hides the "Tool output" region | chat/tools/tool-line.tsx:316 |
| tool-line.peek | {verb} {detail} | row | none | hover while collapsed and not running | Card with the start of the output | chat/tools/tool-line.tsx:323 |
| tool-line.show-rest | Show {size} KB more, or Show {size} MB more | button | none | click | Draws the hidden middle of long output | chat/tools/tool-output.tsx:65 |
| tool-line.image | Preview {name} | button | none | click | Opens [Image viewer] | images/image-viewer.tsx:131 |

## Shell call

Source: `apps/desktop/src/renderer/chat/tools/shell-call.tsx#ShellCallView`
Opens from: a shell tool call in [Step group]
States: running (output pinned to its end), done, failed, stopped, described (the line shows the call's description and no verb), copied

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| shell-call.toggle | {description}, or Ran {command} | toggle | chevron-right | click | Shows or hides "Command output": the command, its output and its duration | chat/tools/shell-call.tsx:295 |
| shell-call.copy | Copy command | icon-button | copy, checkmark when copied | click | Copies the command. Tooltip changes to "Copied" | chat/tools/shell-call.tsx:227 |

## Edit call

Source: `apps/desktop/src/renderer/chat/tools/edit-call.tsx#EditCallView`
Opens from: a file edit in [Step group], one line per file
States: running ("Editing"), edited ("Edited"), created ("Created"), failed (file name, then "edit"), stopped (dimmed), diff-loading ("Loading the diff…"), diff-failed ("Couldn't load the diff: {cause}"), diff-unavailable ("The diff is binary or too large to show."), no-diff (not expandable)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| edit-call.toggle | Edited {file} +{n} -{n} | toggle | chevron-right | click | Shows or hides the inline diff | chat/tools/edit-call.tsx:155 |
| edit-call.open-file | {file} | link | none | click | Opens the file. Tooltip shows the path | chat/tools/edit-call.tsx:177 |

## Plan call

Source: `apps/desktop/src/renderer/chat/tools/plan-call.tsx#PlanCallView`
Opens from: a plan update in [Step group]
States: collapsed ("Updated plan", "{n} of {n} done"), expanded (region "Plan"), step-pending (ring, "Pending"), step-active (arrow-right, "In progress"), step-done (circle-check, "Done"), no-steps (drawn as [Tool call line])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| plan-call.toggle | Updated plan {n} of {n} done | toggle | chevron-right | click | Shows or hides the steps. Steps have no controls | chat/tools/plan-call.tsx:130 |

## Tool card

Source: `apps/desktop/src/renderer/chat/tools/tool-card.tsx#ToolCard`
Opens from: MCP calls, scripts and runs of 2 or more browser steps in [Step group]
States: running (spinner in place of the icon, except scripts), done, failed (error text on the card), with-images (thumbnails on the collapsed card), more-calls ("+{n} more" in a script)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tool-card.toggle-mcp | Ran {title} in {server} | toggle | server icon or mcp, chevron-up-down | click | Shows or hides "Input", "Output" or "Error", and the duration | chat/tools/mcp-call.tsx:62 |
| tool-card.toggle-script | Ran script {n} calls in {servers} | toggle | script, chevron-up-down | click | Shows or hides the script's code. Its calls are listed on the card either way | chat/tools/script-call.tsx:63 |
| tool-card.toggle-browser | Browsed {page}, with {n} steps on the right | toggle | browser, chevron-up-down | click | Shows or hides the steps | chat/tools/browser-call.tsx:63 |
| tool-card.show-rest | Show {size} KB more, or Show {size} MB more | button | none | click | Draws the hidden middle of long MCP output | chat/tools/tool-output.tsx:65 |
| tool-card.image | Preview {name} | button | none | click | Opens [Image viewer] | images/image-viewer.tsx:131 |

A single browser step is a plain line without a toggle. Its icons are globe, refresh, arrow-left, arrow-right, x, list, eye, cursor-click, keyboard, return, mouse-scroll-up, mouse-scroll-down, hourglass, console, camera, code-brackets and bubble.

## Web call

Source: `apps/desktop/src/renderer/chat/tools/web-call.tsx#SearchCallView`
Opens from: web searches and page reads in [Step group]
States: searching ("Searching web"), searched ("Searched web {query}"), reading ("Reading"), read ("Read"), failed ("· Failed"), more-sources ("+{n} more" past 4 sites, not clickable)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| web-call.open-source | {site} | link | site icon or globe | click | Opens the result in the workbench browser or the system browser. Title is the page title or URL | chat/tools/web-call.tsx:160 |
| web-call.open-page | {site} {path} | link | site icon or globe | click | Opens the fetched page the same way | chat/tools/web-call.tsx:136 |

## Question and secret records

Source: `apps/desktop/src/renderer/chat/tools/question-call.tsx#QuestionCallView` and `apps/desktop/src/renderer/chat/tools/secret-call.tsx#SecretCallView`
Opens from: a question or secret request in [Chat transcript]
States: question-waiting ("Asked {headers} · Needs input"), question-answered (card of questions and answers, 3 lines each), question-missing ("Not answered", "Unanswered" or "Skipped"), secret-waiting ("Waiting for {label}"), secret-saved ("Got {label} {name}"), secret-not-saved ("Asked for {label}"), secret-dismissed ("· Dismissed")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| ask-record.question | Questions | row | bubble-question | none | Read only. Cut answers have no way to expand | chat/tools/question-call.tsx:87 |
| ask-record.secret | {verb} {label} | row | key | none | Read only | chat/tools/secret-call.tsx:14 |

## Subagent row

Source: `apps/desktop/src/renderer/chat/tools/subagent-call.tsx#SubagentGroupView`
Opens from: agents the chat started, in [Chat transcript]
States: group-running ("Running {n} agents…", "({n} done)"), group-done ("{n} agents done", "· {n} failed"), starting ("Starting up"), working (shimmer activity such as "Reading {file}", "Thinking" or "Writing a response"), waiting ("Waiting for you"), retrying ("Retrying"), background ("Running in background"), failed ("Failed"), done ("Done"), stopped (circle-ban, "Stopped"), unread (dot), not-openable (no child chat yet)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| subagent.open | {title} {model}, status below | row | task state mark | click | Opens the subagent's chat | chat/tools/subagent-call.tsx:305 |
| subagent.line-open | {verb} {title} | link | agent | click | Opens the subagent's chat. For messages, waits, transcript reads and stops | chat/tools/subagent-call.tsx:460 |
| subagent.line-toggle | Show result | toggle | chevron-right | click | Shows or hides "Result". Clicking the verb does the same | chat/tools/subagent-call.tsx:473 |

## Agent preview card

Source: `apps/desktop/src/renderer/chat/tools/agent-citation.tsx#AgentCitationLink`
Opens from: hovering an agent link in [Reply]
States: default (title, folder and model), no-folder, no-model, unknown-agent (no card)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| agent-preview.card | {title} | row | folder, provider icon | hover | Read only, no controls | chat/tools/agent-citation.tsx:98 |

## Report line

Source: `apps/desktop/src/renderer/chat/report-line.tsx#ReportLine`
Opens from: a message a subagent, background job or late answer added to the chat
States: done ("Done"), failed ("Failed"), stopped ("Stopped"), late-answer ("Answered {question} · after the agent moved on"), waiting-next ("· Lands at the next response"), waiting-held ("· Held until your next message")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| report.open-agent | {agent title}, or Subagent | link | agent | click | Opens the subagent's chat. Job and late answer lines have no control | chat/report-line.tsx:147 |

## Files changed card

Source: `apps/desktop/src/renderer/chat/files-changed-card.tsx#FilesChangedCard`
Opens from: the end of [Chat transcript] after a run that changed files
States: one ("1 File Changed"), many ("{n} Files Changed"), collapsed (4 files and "Show {n} more" when there are over 5), overflow ("+{n} more files", not clickable), read-only (no folder: no Review, rows disabled), reserved-space (blank while a run is going)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| files-changed.review | Review | button | none | click | Opens Changes for the folder | chat/files-changed-card.tsx:77 |
| files-changed.open-file | Open {path} in Changes | row | file type icon | click | Opens Changes at the file, or the file itself in the code window. Tooltip shows the path | chat/files-changed-card.tsx:42 |
| files-changed.show-more | Show {n} more | row | more-horizontal | click | Lists every file. There is no way to collapse it again | chat/files-changed-card.tsx:94 |

## Run failure

Source: `apps/desktop/src/renderer/chat/turn-failure.tsx#TurnFailure`
Opens from: the end of a run that failed or stopped, in [Chat transcript]
States: stopped ("Run stopped."), rate-limit ("Rate limit reached. Try again shortly."), context-window ("This chat no longer fits the model's context window."), quota ("Provider quota reached." or "Provider quota reached. Resets in {time}."), auth ("The provider rejected the sign-in."), overloaded ("The model is temporarily unavailable. Try again shortly."), network ("Connection lost. Check your network and try again."), other (the provider's message on one line, or "Request failed.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| failure.compact | Compact Chat | button | none | click | Loader in the button, then "Summarizing chat context…". On failure a toast "Couldn't compact the chat". Context window only | chat/turn-recovery.tsx:61 |
| failure.sign-in | Sign In Again | button | none | click | Opens Settings at Providers. Auth only | chat/turn-recovery.tsx:23 |
| failure.switch-model | {model name} | button | chevron-down | click | Opens [Model picker]. Quota only | chat/turn-recovery.tsx:28 |

No failure offers a retry of the run.

## Question card

Source: `apps/desktop/src/renderer/chat/question-card.tsx#QuestionCard`
Opens from: the agent or a subagent asks a question. Shown above [Composer]
States: single ("Question"), several ("{n} of {n} questions" with one numbered step each), one-choice, multiple-choice, no-options (only the composer answers), collapsed (choices hidden), late ("{chat title} kept going. You can still answer." or "This chat kept going. You can still answer."), incomplete (Submit disabled: "Choose or type an answer first." or "Choose or type an answer to every question first."), sending ("Sending answers…"), sent ("Answers sent."), error (cause, "Couldn't send answers." or "Couldn't dismiss question."), offline (all disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| question.choose | {option} with its description | select | checkmark | click | Selects the option, or toggles it for multiple choice | chat/question-card.tsx:157 |
| question.choose-key | Choices | shortcut | none | 1 to 9 while the card has focus | Picks that option. The numbers are not drawn | chat/question-card.tsx:83 |
| question.enter-key | Choices | shortcut | none | Enter on a chosen option | Shows the next question. Does nothing on the last one | chat/question-card.tsx:84 |
| question.focus-key | Choices | shortcut | none | ArrowUp, ArrowDown | Moves focus between the choices | chat/question-card.tsx:68 |
| question.own-words | Message | field | none | type in [Composer] | Answers in the user's own words. Replaces a single choice | screens/chat-screen.tsx:852 |
| question.jump | {header}, question {n} | tab | number, or checkmark once answered | click | Shows that question | chat/question-card.tsx:116 |
| question.collapse | Hide choices, Show choices | toggle | chevron-down, chevron-right | click | Hides or shows the choices | chat/question-card.tsx:130 |
| question.back | Back | button | none | click | Shows the previous question | chat/question-card.tsx:182 |
| question.next | Next | button | none | click | Shows the next question | chat/question-card.tsx:191 |
| question.submit | Submit | button | none | click | Sends all answers, then the card closes | chat/question-card.tsx:191 |
| question.submit-key | Submit, Next | shortcut | none | Meta+Enter, Ctrl+Enter | Next question, or sends. Does nothing on the last question while a choice has focus | chat/question-card.tsx:59 |
| question.send-answered | Submit Answered | button | none | click | Replaces Dismiss once one of several questions has an answer. Sends those and leaves the rest unanswered. Hidden on the last question once all are answered | chat/question-card.tsx:172 |
| question.dismiss | Dismiss | button | none | click | Closes the card without an answer | chat/question-card.tsx:172 |
| question.dismiss-key | Dismiss | shortcut | none | Escape | Same as Dismiss, and does nothing while Dismiss is replaced. The button does not announce it | chat/question-card.tsx:62 |
| question.open-asker | Asked by {chat title} | link | none | click | Opens the subagent's chat. Reads "Asked by this chat" without a link for the chat's own question | chat/ask-origin.tsx:41 |

## Approval card

Source: `apps/desktop/src/renderer/chat/approval-card.tsx#ApprovalCard`
Opens from: the agent or a subagent needs permission or a sign-in. Shown above [Composer] and takes focus
States: permission (title from the server, or "Permission required"), auth ("Authentication required"), other ("Action needed"), with-detail (code block), text-answer (field and Send when the server lists no actions), sending ("Sending your answer…", loader in the pressed button), error (cause or "Action failed"), disabled (offline)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| approval.act | {action label from the server} | button | none | click | Sends the choice, then the card closes. The first action is solid, the rest outlined | chat/approval-card.tsx:184 |
| approval.deny-key | {deny action} | shortcut | none | Escape | Sends the deny action, or the last action when none is named as one | chat/approval-card.tsx:131 |
| approval.move | Actions | shortcut | none | ArrowRight, ArrowDown, ArrowLeft, ArrowUp | Moves focus between actions, wrapping | chat/approval-card.tsx:26 |
| approval.text | {title} (placeholder "Enter response…") | field | none | type | Enables Send | chat/approval-card.tsx:158 |
| approval.send | Send | button | none | click or Enter | Sends the text, then the card closes | chat/approval-card.tsx:160 |
| approval.open-asker | Asked by {chat title} | link | none | click | Opens the subagent's chat | chat/ask-origin.tsx:41 |

## Secret card

Source: `apps/desktop/src/renderer/chat/secret-card.tsx#SecretCard`
Opens from: the agent asks for an API key, token or password. Shown above [Composer]
States: default (label or "Secret", reason, note "Saved to a private file only the agent's commands can read."), missing ("Paste the {label} first."), saving (loader in Save), declining, error (cause, "Couldn't save secret." or "Couldn't dismiss secret request."), never-delete (warning icon on the lifetime), revealed, disabled (offline)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| secret.field | {label} (placeholder "Paste it here") | field | none | type or paste | Clears the missing state | chat/secret-card.tsx:185 |
| secret.reveal | Show {label} | toggle | eye-slash, eye | click | Shows or hides the value. The label does not change | packages/ui/src/password-field.tsx:81 |
| secret.open-page | Open {host} | link | globe | click | Opens the page in the system browser | chat/secret-card.tsx:150 |
| secret.lifetime | Delete after: Delete after 24 hours, Delete after 3 days, Delete after 7 days, Delete after 30 days, Never delete | select | chevron-down, warning for Never delete | click | Sets how long the secret is kept. Starts at 24 hours | chat/secret-card.tsx:210 |
| secret.save | Save | button | none | click | Sends the secret, then the card closes. With an empty field shows the missing state | chat/secret-card.tsx:240 |
| secret.save-key | {label} | shortcut | none | Enter | Same as Save | chat/secret-card.tsx:189 |
| secret.decline | Decline | button | none | click or Escape | Declines, then the card closes | chat/secret-card.tsx:231 |
| secret.open-asker | Asked by {chat title} | link | none | click | Opens the subagent's chat | chat/ask-origin.tsx:41 |

## Queued messages

Source: `apps/desktop/src/renderer/composer/queued-tray.tsx#QueuedTray`
Opens from: sending with queue delivery while a run is going. Shown above [Composer]
States: one ("1 queued message"), many ("{n} queued messages"), can-steer ("· Enter to steer"), held ("· Held until your next message", Steer becomes Send Now), sending ("Sending…"), cancelling ("Cancelling…"), moving (row actions hidden), failed ("Couldn't steer: {cause}", also "send", "cancel" and "move the message", with actions always shown), editing (row selected, no actions), edit-blocked (reason "Finish editing the queued message first.", or no reason while a question is open), more ("+{n} more"), files-only ("1 image", "{n} images", "1 file", "{n} files")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| queued.edit | Edit Queued Message | icon-button | pencil | click | Loads the message into [Composer] with "Editing queued message" | composer/queued-tray.tsx:357 |
| queued.edit-key | Queued message row | shortcut | none | Space, ArrowRight | Same as Edit | composer/queued-tray.tsx:291 |
| queued.steer | Steer (title "Sends without stopping the agent") | icon-button | arrow-up | click | Moves the message into the running turn | composer/queued-tray.tsx:362 |
| queued.send-now | Send Now (title "Starts the next turn with what's waiting") | icon-button | arrow-up | click | Delivers every held message, not only this one | composer/queued-tray.tsx:123 |
| queued.steer-key | Queued message row | shortcut | none | Enter | Same as Steer or Send Now | composer/queued-tray.tsx:283 |
| queued.move-up | Move Up | icon-button | arrow-up | click | Moves the row up. Missing on the first row | composer/queued-tray.tsx:368 |
| queued.move-down | Move Down | icon-button | arrow-down | click | Moves the row down. Missing on the last row | composer/queued-tray.tsx:370 |
| queued.move-key | Queued message row | shortcut | none | Alt+ArrowUp, Alt+ArrowDown | Moves the row and keeps focus on it | composer/queued-tray.tsx:244 |
| queued.remove | Remove Queued Message | icon-button | trash | click | Removes the message without a confirmation | composer/queued-tray.tsx:371 |
| queued.remove-key | Queued message row | shortcut | none | Meta+Backspace (Control+Delete off macOS) | Same as Remove | composer/queued-tray.tsx:269 |
| queued.focus | Queued message rows | shortcut | none | ArrowUp, ArrowDown | Moves focus between rows | composer/queued-tray.tsx:255 |
| queued.return | Queued messages | shortcut | none | Escape | Focuses the composer. The tray stays | composer/queued-tray.tsx:299 |

Row actions are drawn on hover or focus.

## Agents tray

Source: `apps/desktop/src/renderer/chat/trays/agents.tsx#SubagentTray`
Opens from: the agents pill above [Composer], shown while the chat has subagents
States: pill-running (count and task mark), pill-done (count only), pill-failed, open, running-section ("Running {n}"), finished-section ("Finished {n}"), stop-armed (Stop All turns red and reads "Stop {n}?"), stopping (loader), stop-failed ("Couldn’t stop the agent. Try again."), unread (dot), plain-row (a subagent without its own chat cannot be opened)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| agents-tray.toggle | Agents {n} | toggle | agent | click | Opens or closes the tray | chat/trays/task-list.tsx:446 |
| agents-tray.open-agent | Open {title} | row | task state mark, circle-check, circle-x or circle-ban | click | Closes the tray and opens the subagent's chat | chat/trays/agents.tsx:54 |
| agents-tray.stop | Stop {title} | icon-button | square | click | Stops the agent | chat/trays/task-list.tsx:253 |
| agents-tray.clear | Clear {title} | icon-button | eraser | click | Hides the finished agent from the tray until the window reloads | chat/trays/task-list.tsx:262 |
| agents-tray.stop-all | Stop All (title "Stop all {n} running agents") | button | square | click | Arms the button: "Stop {n}?", title "Press again to stop {n} agents". With 2 or more running | chat/trays/task-list.tsx:300 |
| agents-tray.stop-all-confirm | Stop {n}? | button | square | click | Stops every running agent | chat/trays/task-list.tsx:303 |
| agents-tray.stop-all-disarm | Stop {n}? | shortcut | none | Escape, or focus leaves | Goes back to "Stop All" | chat/trays/task-list.tsx:306 |
| agents-tray.clear-all | Clear All | button | eraser | click | Hides every finished agent. With 2 or more finished | chat/trays/task-list.tsx:348 |
| agents-tray.close | Tray | shortcut | none | Escape | Closes the tray and focuses the composer | shared/tray.tsx:169 |

## Terminals tray

Source: `apps/desktop/src/renderer/chat/trays/jobs.tsx#BackgroundWork`
Opens from: the terminals pill above [Composer], shown while the chat has background jobs
States: same as [Agents tray] with "terminal" and "terminals", plus job-missing ("The server no longer has this job.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| terminals-tray.toggle | Terminals {n} | toggle | console | click | Opens or closes the tray | chat/trays/task-list.tsx:446 |
| terminals-tray.open | Open {command} | row | loader, circle-check, circle-x or circle-ban | click | Opens the job in a workbench terminal tab and closes the tray. Without a workbench or a terminal opens [Job output] | chat/trays/jobs.tsx:98 |
| terminals-tray.stop | Stop {command} | icon-button | square | click | Stops the job | chat/trays/task-list.tsx:253 |
| terminals-tray.clear | Clear {command} | icon-button | eraser | click | Hides the finished job from the tray | chat/trays/task-list.tsx:262 |
| terminals-tray.stop-all | Stop All, then Stop {n}? | button | square | click twice | Stops every running job | chat/trays/task-list.tsx:300 |
| terminals-tray.clear-all | Clear All | button | eraser | click | Hides every finished job | chat/trays/task-list.tsx:348 |
| terminals-tray.close | Tray | shortcut | none | Escape | Closes the tray and focuses the composer | shared/tray.tsx:169 |

## Job output

Source: `apps/desktop/src/renderer/chat/trays/job-output.tsx#JobOutput`
Opens from: a job in [Terminals tray], in the code window, in a chat without a folder, or for a job without a terminal
States: empty ("No output yet." or the job's exit note), following (pinned to the end), scrolled-up (stays put), cut ("Earlier output is no longer kept."), error ("Couldn’t read the output: {cause}"), running (Stop shown)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| job-output.back | Back to terminals | icon-button | arrow-left | click | Shows [Terminals tray] | chat/trays/task-list.tsx:488 |
| job-output.stop | Stop {command} | icon-button | square | click | Stops the job | chat/trays/task-list.tsx:496 |
| job-output.close | Close terminals | icon-button | close | click or Escape | Closes the tray and focuses the composer | chat/trays/task-list.tsx:505 |

## Composer footer bar

Source: `apps/desktop/src/renderer/composer/context-bar.tsx#ComposerFooterBar`
Opens from: always shown under [Composer] in a chat
States: no-repository (no branch button), detached ("Detached {hash}"), no-usage (no context meter), context-warning (meter in the warning color from 80%)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| footer-bar.branch | Branch: {branch} | button | git-branch, chevron-down | click | Opens [Branch menu] | composer/context-bar.tsx:134 |
| footer-bar.host | Host: {machine} | button | laptop, chevron-down | click | Opens [Host menu] | composer/context-bar.tsx:229 |
| footer-bar.context | {n}% used, {tokens} / {window} | row | ruler | none | Read only, no tooltip or click | composer/context-meter.tsx:17 |

## Branch menu

Source: `apps/desktop/src/renderer/composer/context-bar.tsx#BranchMenu`
Opens from: the branch button in [Composer footer bar] or [New chat composer]
States: loading ("Loading Branches…"), error ("Couldn’t List Branches"), detached (Copy Commit Hash in place of Copy Branch Name), new-worktree (new chats only: the button reads "Worktree from {branch}" with the fork icon, New Branch is hidden), switch-refused (toast "Switching to {branch} didn’t go through."), untrusted (toast "Trust this workspace to let Nyte write to Git, then try again.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| branch-menu.pick | {branch} | select | git-branch | click | Switches the folder to the branch. With New Worktree on, sets the branch the worktree starts from | composer/context-bar.tsx:181 |
| branch-menu.new-worktree | New Worktree | toggle | fork | click | The new chat will start in its own worktree. The menu stays open. New chats only | composer/context-bar.tsx:151 |
| branch-menu.new-branch | New Branch… | menu-item | plus | click | Opens [New Branch dialog] | composer/context-bar.tsx:161 |
| branch-menu.copy-name | Copy Branch Name | menu-item | copy | click | Copies the name. No confirmation, but a toast "Couldn’t copy the branch name." on failure | composer/context-bar.tsx:172 |
| branch-menu.copy-hash | Copy Commit Hash | menu-item | copy | click | Copies the hash. No confirmation, but a toast "Couldn’t copy the commit hash." on failure | composer/context-bar.tsx:167 |

## New Branch dialog

Source: `apps/desktop/src/renderer/composer/new-branch-dialog.tsx#NewBranchDialog`
Opens from: New Branch… in [Branch menu]
States: empty (Create Branch disabled), creating (loader, Cancel disabled, cannot be closed), error (cause above the buttons)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| new-branch.name | Name (placeholder "feature/name") | field | none | type | Enables Create Branch. Hint: "Starts from the current commit and switches to it. Uncommitted changes come along." | composer/new-branch-dialog.tsx:53 |
| new-branch.create | Create Branch | button | none | click or Enter | Creates the branch, switches to it and closes the dialog | composer/new-branch-dialog.tsx:74 |
| new-branch.cancel | Cancel | button | none | click, Escape or outside click | Closes the dialog | composer/new-branch-dialog.tsx:73 |

## Host menu

Source: `apps/desktop/src/renderer/composer/context-bar.tsx#MachineMenu`
Opens from: the host button in [Composer footer bar]
States: connected (the server's name), unknown ("This Mac", "This PC" or "This Computer")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| host-menu.machine | {machine} | select | laptop | click | Closes the menu. It is the only option and changes nothing | composer/context-bar.tsx:233 |

## New chat composer

Source: `apps/desktop/src/renderer/composer/composer.tsx#Composer` (variant "new-chat")
Opens from: New Chat, in the main window or the code window dock
States: empty (placeholder "Ask Nyte, or type / for skills and @ for context"), no-provider (Send disabled: "Add a model provider first"), starting (Send shows a loader), retrying (Send disabled: "Wait for the chat to start"), start-failed ("Couldn’t start the chat." with the cause and Try Again), offline

Every control in [Composer] except stopping, steering, queueing and recall applies. The picker lists only the models of the chosen answerer.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| new-chat.send | Send Message (title "Send Message (Enter)") | icon-button | arrow-up | click or Enter | Creates the chat and shows it | screens/new-chat-screen.tsx:250 |
| new-chat.workspace | Workspace: {folder} | button | folder, chevron-down | click | Opens [Workspace menu] | composer/context-bar.tsx:282 |
| new-chat.branch | Branch: {branch}, or New worktree: Worktree from {branch} | button | git-branch or fork, chevron-down | click | Opens [Branch menu]. Only with a folder in a repository | composer/context-bar.tsx:330 |
| new-chat.try-again | Try Again | button | none | click | Sends the same message again | screens/new-chat-screen.tsx:316 |

## Answerer bar

Source: `apps/desktop/src/renderer/composer/harness-bar.tsx#HarnessBar`
Opens from: above [New chat composer]
States: nyte-only (Chat and the host), with-agents (divider, then a scrolling strip of "Harnesses" and "Agents"), needs-provider (title "Add a model provider first" on Chat and the host, which stay clickable), disabled (offline)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| answerer.chat | Chat | toggle | bubble | click | The new chat reads and searches but does not edit files | composer/harness-bar.tsx:91 |
| answerer.code | {machine} | toggle | laptop | click | The new chat works on the machine with every tool | composer/harness-bar.tsx:92 |
| answerer.agent | {provider name} | toggle | provider icon | click | The new chat is answered by that harness or agent, with its last used model | composer/harness-bar.tsx:104 |
| answerer.manage | Harnesses and Agents | icon-button | plus | click | Opens [Harnesses and Agents menu] | composer/harness-bar.tsx:121 |

## Harnesses and Agents menu

Source: `apps/desktop/src/renderer/composer/harness-bar.tsx#HarnessBar` (its `Menu`)
Opens from: the plus button in [Answerer bar]
States: groups ("Harnesses", "Agents"), none-installed (only Set Up Provider), switch-failed (toast "Couldn’t switch that agent on or off.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| harness-menu.switch | {provider name} | toggle | provider icon | click | Shows or hides the provider in [Answerer bar]. The menu stays open | composer/harness-bar.tsx:144 |
| harness-menu.set-up | Set Up Provider | menu-item | plus | click | Opens Settings at Providers | composer/harness-bar.tsx:155 |

## Workspace menu

Source: `apps/desktop/src/renderer/composer/context-bar.tsx#WorkspaceContextBar`
Opens from: the workspace button in [New chat composer]
States: home (no folder), folder (current folder listed under Home), recent (heading "Recent Workspaces", up to 5), more (submenu past 5)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| workspace-menu.home | Home | select | folder | click | The new chat has no folder | composer/context-bar.tsx:306 |
| workspace-menu.current | {folder name} | select | folder | click | Closes the menu, no change | composer/context-bar.tsx:310 |
| workspace-menu.recent | {folder name}, parent path as meta | select | folder | click | The new chat uses the folder. Title shows the path | composer/context-bar.tsx:298 |
| workspace-menu.more | More Workspaces | menu-item | folder | click or hover | Opens a submenu with the remaining folders | composer/context-bar.tsx:322 |
| workspace-menu.open-folder | Open Folder… | menu-item | folder-add | click | Opens the system folder picker | composer/context-bar.tsx:289 |

## Side chat composer

Source: `apps/desktop/src/renderer/composer/composer.tsx#Composer` (variant "side-chat")
Opens from: a side chat tab
States: first-question (placeholder "Ask on the side", no suggestions and no attachments), starting (disabled), chat (as [Composer], with field label "Side chat message")

It draws no Add to Message button and no model picker. Typing / and @, pasting and dropping still work once the side chat exists.

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| side-composer.field | Side chat message | field | none | type | Edits the draft | composer/composer.tsx:597 |
| side-composer.send | Send Message | icon-button | arrow-up | click or Enter | Starts the side chat, or sends to it | side-chat/side-chat-panel.tsx:267 |
| side-composer.stop | Stop Response | icon-button | square | click or Escape | Stops the side chat's run | composer/composer.tsx:721 |

## Image viewer

Source: `apps/desktop/src/renderer/images/image-viewer.tsx#ImageViewer`
Opens from: any image thumbnail in [User message], [Attachments], [Tool call line] or [Tool card]
States: loading ("Loading image viewer…"), error ("The image viewer could not be opened. Close it and try again."), preview (image with its name and two buttons), marking (see [Image markup])

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| image-viewer.markup | Markup | toggle | pencil | click | Switches to [Image markup] and back. Marks are kept while the viewer is open | images/image-viewer.deferred.tsx:723 |
| image-viewer.close | Close Image Preview | icon-button | x | click | Closes the viewer. Marks are lost without a confirmation | images/image-viewer.deferred.tsx:736 |
| image-viewer.close-key | Viewer | shortcut | none | Escape | Cancels an unfinished mark first, then closes | images/image-viewer.tsx:86 |
| image-viewer.click-away | Backdrop | gesture | none | click | Closes the viewer | images/image-viewer.tsx:86 |

## Image markup

Source: `apps/desktop/src/renderer/images/image-viewer.deferred.tsx#ImageViewerPopup`
Opens from: Markup in [Image viewer]
States: unchanged (the add button is disabled), drawing (the add button is disabled until the mark is finished), changed, cropping (outside area dimmed, thirds grid, size "{w} × {h}"), straightening (same grid and size), panning (grab cursor), erasing (touched marks fade), saving (loader, tools inert), error (message over the image, such as "Open a chat, then try again."), keyboard-drawing (crosshair ring at the drawing point), narrow (toolbar wraps to two rows at 640 px)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| markup.pen | Pen | toggle | drawn pen in the current ink | click or P | Draws freehand strokes. The starting tool | images/markup-tray.tsx:60 |
| markup.highlighter | Highlighter | toggle | drawn highlighter in the current ink | click or H | Draws highlights | images/markup-tray.tsx:60 |
| markup.eraser | Eraser | toggle | drawn eraser | click or E | Erases whole marks | images/markup-tray.tsx:60 |
| markup.move | Move | toggle | custom four-way arrow | click or V | Dragging pans the photo inside the crop | images/image-viewer.deferred.tsx:518 |
| markup.circle | Circle | toggle | custom ellipse | click or O | Dragging draws a circle | images/image-viewer.deferred.tsx:518 |
| markup.arrow | Arrow | toggle | custom arrow | click or A | Dragging draws an arrow | images/image-viewer.deferred.tsx:518 |
| markup.box | Box | toggle | custom rectangle | click or R | Dragging draws a box | images/image-viewer.deferred.tsx:518 |
| markup.ink | Ink and Size, {ink} (title "Ink and Size (1–6)") | icon-button | swatch of the ink | click | Opens [Ink and Size popover] | images/image-viewer.deferred.tsx:532 |
| markup.ink-key | Viewer | shortcut | none | 1, 2, 3, 4, 5, 6 | Picks black, red, amber, green, blue or purple | images/image-viewer.deferred.tsx:437 |
| markup.rotate | Rotate Left | icon-button | custom rotate | click | Turns the photo 90 degrees to the left | images/image-viewer.deferred.tsx:599 |
| markup.straighten | Straighten | slider | none | drag | Tilts the photo by up to 45 degrees either way. The angle is drawn beside it. It glides after a flick and catches at 0 | images/straighten-dial.tsx:260 |
| markup.straighten-step | Straighten | shortcut | none | ArrowLeft, ArrowDown, ArrowRight, ArrowUp | Steps by 1 degree, or by 10 with Shift | images/straighten-dial.tsx:222 |
| markup.straighten-jump | Straighten | shortcut | none | PageUp, PageDown, Home, End, 0 | Steps by 10 degrees, goes to either limit, or back to 0 | images/straighten-dial.tsx:230 |
| markup.flip | Flip Horizontal | icon-button | custom flip | click | Mirrors the photo | images/image-viewer.deferred.tsx:639 |
| markup.aspect | Aspect Ratio: Free, Original, Square, 4:3, 16:9 | select | chevron-down | click | Fits the crop to the ratio. Edge handles are hidden for a fixed ratio | images/image-viewer.deferred.tsx:646 |
| markup.reset-crop | Reset Crop | icon-button | refresh | click | Restores the whole photo, its angle and its direction. Marks stay | images/image-viewer.deferred.tsx:670 |
| markup.undo | Undo (title "Undo (⌘/Ctrl+Z)") | icon-button | custom undo | click, Meta+Z or Ctrl+Z | Undoes the last mark or crop | images/image-viewer.deferred.tsx:682 |
| markup.redo | Redo (title "Redo (⇧⌘/Ctrl+Z)") | icon-button | custom redo | click, Shift+Meta+Z or Shift+Ctrl+Z | Redoes it | images/image-viewer.deferred.tsx:693 |
| markup.drag-out | Drag Marked Image (title "Drag into the chat or another app") | drag | thumbnail of the result | drag | The viewer hides during the drag. Dropping in the app closes it, dropping elsewhere brings it back. Before the image is ready nothing visible happens and a screen reader hears "Preparing the image. Drag it again in a moment." | images/markup-drag-out.tsx:174 |
| markup.add-to-chat | Add to Chat | button | paperclip | click | Attaches the marked image to [Composer] and closes the viewer | images/image-viewer.deferred.tsx:715 |
| markup.replace-attachment | Replace Attachment | button | paperclip | click | Replaces the attachment the viewer was opened from, and closes the viewer. For draft attachments in place of Add to Chat | composer/composer.tsx:538 |
| markup.draw | Image markup | drag | none | drag | Draws with the current tool. Shift straightens a highlight | images/markup-stage.tsx:267 |
| markup.crop | Crop corners and edges | drag | none | drag | Resizes the crop, at least 48 px a side | images/markup-stage.tsx:314 |
| markup.pan | Image markup | drag | none | middle button drag, or drag with Space held | Pans the photo | images/markup-stage.tsx:272 |
| markup.wheel | Image markup | gesture | none | wheel, pinch or Ctrl+wheel | Wheel pans the photo, pinch zooms it at the pointer | images/markup-stage.tsx:206 |
| markup.key-move | Image markup | shortcut | none | ArrowLeft, ArrowRight, ArrowUp, ArrowDown | Moves the drawing point by 5 px, or by 20 px with Shift | images/markup-stage.tsx:500 |
| markup.key-draw | Image markup | shortcut | none | Enter | Starts or finishes a mark. With the eraser, erases at the drawing point | images/markup-stage.tsx:478 |

## Ink and Size popover

Source: `apps/desktop/src/renderer/images/image-viewer.deferred.tsx#ImageViewerPopup` (its `Popover`)
Opens from: the ink button in [Image markup]
States: with-size, move-tool (no Size row), no-ink-chosen (no checkmark while the eraser or Move is active)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| ink-popover.ink | Black, Red, Amber, Green, Blue, Purple | toggle | swatch, checkmark on the chosen one | click | Sets the ink. With the eraser or Move active also switches to the pen | images/image-viewer.deferred.tsx:561 |
| ink-popover.size | Fine, Medium, Bold | toggle | dot of that size | click | Sets the size of the current tool | images/image-viewer.deferred.tsx:579 |

## Canvas

Source: `apps/desktop/src/renderer/canvas/transcript-canvas.tsx#TranscriptCanvasView` and `apps/desktop/src/renderer/canvas/reply-island.tsx#ReplyIsland`
Opens from: a chart, table or view the agent renders, on its own in [Chat transcript] or inside [Reply]
States: drafting (title and "Drafting" while the agent writes it), live (title, or "{title}, version {n}"), superseded ("{title}: updated to version {n} below"), loading (blank space of the canvas's height), missing ("This canvas couldn’t be loaded."), too-new ("Update Nyte to see this canvas."), render-error (red dot and the message under the canvas), inline (inside a reply: no title or pin), inline-failed ("This view couldn’t be drawn: {cause}" over its source as a code block)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| canvas.pin | Pin in Workbench | icon-button | pin | click | Opens [Canvas tab]. Main window only, in a chat with a folder | canvas/transcript-canvas.tsx:180 |
| canvas.open-link | Links the canvas draws | link | none | click | Web links open in the system browser, file paths open the file at the line | canvas/canvas-frame.tsx:251 |
| canvas.change-state | Controls the canvas draws | field | none | click or type | The canvas updates and its state is saved after 300 ms. Not saved while drafting | canvas/canvas-frame.tsx:261 |
| canvas.copy-source | Copy tsx code block | icon-button | copy, checkmark when copied | click | Copies the source of an inline view that failed | canvas/reply-island.tsx:137 |

## Canvas tab

Source: `apps/desktop/src/renderer/canvas/canvas-panel.tsx#CanvasPanel`
Opens from: Pin in Workbench in [Canvas]
States: loading (blank), live, missing ("This canvas couldn’t be loaded."), too-new, render-error. The tab is named "Canvas v{n}" with the canvas-grid icon

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| canvas-tab.body | Controls the canvas draws | field | none | click or type | The canvas updates and its state is saved | canvas/canvas-panel.tsx:51 |
| canvas-tab.open-link | Web links the canvas draws | link | none | click | Opens the system browser. File paths do nothing here, since the panel has no file opener | canvas/canvas-frame.tsx:251 |

## Markdown document

Source: `apps/desktop/src/renderer/editing/markdown-document.tsx#MarkdownDocument`
Opens from: opening a Markdown file in the workbench file editor or the code window, in its document view
States: with-properties (frontmatter list "Properties", read only), diagram (Mermaid with its source hidden), diagram-source, image (from the workspace or inline data), image-missing (alt text or file name), code-block (highlighted, no copy button)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| markdown.field | {path} | field | none | type | Edits the document | editing/markdown-document.tsx:147 |
| markdown.open-link | {link text} | link | none | Meta+click or Ctrl+click | Opens the page or the workspace file. A plain click only places the caret | editing/markdown-document.tsx:181 |
| markdown.task | Task checkbox | toggle | none | click | Checks or unchecks the task | editing/markdown-schema.ts:205 |
| markdown.edit-diagram | Edit Diagram, Hide Diagram Source | toggle | none | click | Shows or hides the editable source under the diagram | editing/markdown-document.tsx:283 |
| markdown.diagram-source | Show Source, Show Diagram | toggle | none | click | Swaps the diagram for its read only source | packages/ui/src/markdown/mermaid.tsx:75 |
| markdown.bold | Document | shortcut | none | Mod+B | Toggles bold | editing/markdown-schema.ts:499 |
| markdown.italic | Document | shortcut | none | Mod+I | Toggles italic | editing/markdown-schema.ts:512 |
| markdown.strike | Document | shortcut | none | Mod+Shift+S | Toggles strikethrough | editing/markdown-schema.ts:532 |
| markdown.code | Document | shortcut | none | Mod+E | Toggles inline code | editing/markdown-schema.ts:547 |
| markdown.undo | Document | shortcut | none | Mod+Z | Undoes the last edit | editing/markdown-schema.ts:558 |
| markdown.redo | Document | shortcut | none | Mod+Shift+Z, Mod+Y | Redoes the edit | editing/markdown-schema.ts:559 |
| markdown.line-break | Document | shortcut | none | Shift+Enter | Inserts a line break | editing/markdown-schema.ts:424 |
| markdown.split-item | List item | shortcut | none | Enter | Starts a new item, unchecked in a task list | editing/markdown-schema.ts:234 |
| markdown.indent | List item | shortcut | none | Tab, Shift+Tab | Indents or outdents the item | editing/markdown-schema.ts:243 |
| markdown.next-cell | Table cell | shortcut | none | Tab, Shift+Tab | Moves to the next or previous cell | editing/markdown-schema.ts:316 |
| markdown.typed-block | Document | shortcut | none | #, >, -, +, *, 1., ``` or --- and a space at the start of a line | Turns the line into a heading, quote, list, code block or rule | editing/markdown-schema.ts:78 |
| markdown.typed-mark | Document | shortcut | none | **text**, *text*, _text_, ~~text~~ or `text` | Formats the text as it is closed | editing/markdown-schema.ts:502 |

## Code editor commands

Source: `apps/desktop/src/renderer/editing/editor-commands.ts#createEditorCommands`
Opens from: the caret in a code file, in the workbench file editor or the code window
States: none of its own. The surrounding editors belong to the workbench and code window inventories

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| code-editor.next-occurrence | Selection | shortcut | none | Meta+D (Ctrl+D off macOS) | Selects the word, then adds its next occurrence | editing/editor-commands.ts:57 |
| code-editor.all-occurrences | Selection | shortcut | none | Meta+F2 (Ctrl+F2 off macOS) | Selects every occurrence | editing/editor-commands.ts:58 |
| code-editor.delete-line | Selection | shortcut | none | Meta+Shift+K (Ctrl+Shift+K off macOS) | Deletes the lines | editing/editor-commands.ts:60 |
| code-editor.toggle-case | Selection | shortcut | none | Meta+Shift+U (Ctrl+Shift+U off macOS) | Switches the case of the selection | editing/editor-commands.ts:64 |
| code-editor.line-above | Selection | shortcut | none | Meta+Shift+Enter (Ctrl+Shift+Enter off macOS) | Starts a new line above | editing/editor-commands.ts:68 |
| code-editor.join-lines | Selection | shortcut | none | Ctrl+J (Ctrl+Shift+J off macOS) | Joins the lines | editing/editor-commands.ts:73 |
| code-editor.caret-per-line | Selection | shortcut | none | Alt+Shift+I | Adds a caret to each selected line | editing/editor-commands.ts:77 |
| code-editor.clone-caret | Selection | shortcut | none | Meta+Alt+ArrowUp, Meta+Alt+ArrowDown (Ctrl+Alt on Windows, none on Linux) | Adds a caret above or below | editing/editor-commands.ts:83 |
| code-editor.clone-caret-tap | Selection | shortcut | none | tap Alt twice, hold it, then ArrowUp or ArrowDown | Adds a caret above or below | editing/editor-commands.ts:112 |
| code-editor.add-caret | Text | gesture | none | Alt+Shift+click | Adds a caret at the pointer | editing/pierre-editor.ts:27 |

## File tree drop

Source: `apps/desktop/src/renderer/editing/tree-drop.ts#saveDrop`
Opens from: dragging rows in the workbench explorer or the code window explorer
States: move-failed (rows go back, toast "Couldn't move {name}" or "Couldn't move {n} items" with the cause)

| ID | Control | Kind | Icon | Trigger | Result | Source |
| --- | --- | --- | --- | --- | --- | --- |
| tree-drop.move | {file or folder} | drag | none | drop on a folder or the root | Moves the entries. Open tabs follow them | editing/tree-drop.ts:10 |

## Not reachable

- `composer/key-bindings.ts:77` Shift+Tab "cycle-mode": `composer/composer.tsx:376` always passes `canCycleMode: false`, and the composer has no branch for the action. There is no composer mode control. Fast, Daybreak and Ultracode in [Model settings] are model modes.
- `chat/trays/task-list.tsx:504` `detail.actions`: its only caller, `chat/trays/jobs.tsx:77`, passes `null`.
- `chat/user-message.tsx:97` Show More and Show Less on a sent message: every chat screen passes `messageEditing`, so only pending messages draw them.
- `chat/secret-card.tsx:104` the plain dismiss path runs only for a request without actions. It looks the same to the user.
- No component in the five folders is unrendered. `canvas/canvas-tab.tsx` has no importer by name but is loaded for its side effect in `shell/workbench-tabs.ts:6`.

## Open questions

- `chat/question-card.tsx:84` ignores a form submit on the last question, and the questionnaire library handles Meta+Enter before the card does. By reading, Meta+Enter does not submit from a focused choice, although Submit announces that shortcut. This was not run. Is it intended?
- `canvas/canvas-frame.tsx:264` drops the `act` message a canvas can send, without a reply. Should a canvas on desktop be able to ask for an action, and what should it show until then?
- `images/image-viewer.deferred.tsx:396` clears the saving state only when the viewer is still open. Closing during a save cancels it silently. Is a notice wanted?
- Approval action labels come only from the server or an extension. No labels are defined in the renderer, so the design needs sample text from the owner.
