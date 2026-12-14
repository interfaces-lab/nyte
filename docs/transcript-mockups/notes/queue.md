# Queue & steer: legacy vs current (reference for mockups and fixes)

Area: messages the owner sends while a turn runs, which are either steered into the run or queued for after it. This covers the queued tray, the composer while running, pending and landed steers in the transcript, subagent reports, Stop and holds, and server delivery.

Path conventions:
- `L:` means `/tmp/nyte-legacy/apps/app/src/` (the legacy renderer).
- `LH:` means the legacy TS host, which only exists in git at `1794a418d1^` (`packages/core`, `packages/plugin`, `packages/schema`).
- Paths with no prefix are in this checkout.
- Token values are resolved to px and colours. **L** = light, **D** = dark. The gray theme is the default. Hex values converted from lab()/oklch() are within ±1 per channel.

---

## 0. TL;DR of the regressions (details in §3)

1. **The tray's Steer button does nothing while a run is live.** It calls `inbox.deliver`, which only starts a held or idle inbox.
2. **Steers wait out an entire waited subagent.** A waited `delegate` or `await` keeps its tool call open, and the server lands no steer while a call is open. Legacy ended the wait as soon as the owner sent a message. This is the "after subagent calls" bug.
3. **Background subagent reports look like the owner's messages.**
   - While waiting, a report shows as the owner's grey pending bubble "Lands at the next response".
   - Once it lands, it shows as a user bubble that sticks to the top, instead of legacy's `Done ⟨agent⟩ Title` line.
4. **"Enter to steer" in the tray header is false.** Enter on an empty composer is hard-coded not to steer a queued item.
5. **After Stop, pending steers are stuck.**
   - The chat is held, but the desktop never reads `chat.held` or `item.held`.
   - Steered items still say "Lands at the next response", and nothing on screen can deliver, edit or remove them.
6. **Pending steer bubbles stick to the top.** In legacy, pending tail rows never stuck.
7. **A landed steer opens a new turn section** instead of joining the running turn. It remounts (key changes from `steer:` to `prompt:`), the gap above it is 14px instead of 8px, and the Files Changed reservation moves.
8. **The queued tray lost its keyboard model, enter/exit motion and height spring**, and it has no states for rows being cancelled or sent.
9. **Editing a queued message over 1 KB truncates it**, because the client edits the clipped watch text. Only the first 10 queued items show, and the count ignores `waiting`.
10. **Smaller gaps:**
    - There is no setting for what Enter does while running, and the model's steer capability is ignored.
    - Saving a queued edit doesn't follow to the end.
    - The edit-lost notice always reads "already sent".
    - Failed text-only sends are dropped silently.
    - Late answers render as user bubbles.

---

## 1. LEGACY

### 1.1 Model and settings
- **The setting.** `preferences.runningMessage` has key `"nyte:running-message:v1"`, values `steer|queue`, default `steer` (`L:preferences/index.ts:53-57`).
  - It appears in Settings → General → "Chat", titled **"Messages while running"**, with the description `` `What Enter does while the agent works. ${modifier}Enter does the other` `` and the options **"Steer" / "Queue"** (`L:settings/general.tsx:63-73`).
  - `modifier` is `⌘` on Mac and `Ctrl+` elsewhere (`L:lib/format.ts:85-87`).
- **The model gate.** A model with `capabilities.steer === false` forces `queue` (`L:chat/composer/composer.tsx:105-109`, `L:models/model-picker-state.ts:42`).
- **Host fallback.** The host turned a steer into a queue item for models that can't steer (`LH:core/src/engine/send-schedule.ts:5-14`).
- **Message types.**
  - `DeliveryType = steer|queue|attach` (`LH:schema/src/messages.ts:6`).
  - The schedule is one of `joined{run}`, `next-turn{requested|idle|run-ended}`, `attached` or `deciding` (`messages.ts:119-142`).
  - The commit on a landed message carries `{kind:"user", message, content, source, delivery}`, so a steer keeps its delivery and source after it lands (`LH:schema/src/events.ts:26-33`).
  - Input events: `admitted`, `scheduled`, `landed`, `withdrawn`, `superseded` (`events.ts:86-119`).
- **Operations.**
  - `head.send` with `delivery`, `running: refuse|stop`, `position`, `id`.
  - `head.revise`, `head.reorder`, `head.hold` / `head.release` (a 20 s edit lease, `LH:core/src/contract/session.ts:80-96`).
  - `receipt.stop`, `session.stop`, `run.stop` (`LH:schema/src/wire/operations/session.ts:116-343`).

### 1.2 When a steer reached the model (legacy host)
- **Per step.** `agentLoop` ran the step's tool calls and then called `config.boundary()`. That landed every `steer` and `attach` item after each tool-result batch, never mid-stream (`LH:core/src/agent/agent-loop.ts:268-276`; `LH:core/src/drive/execution.ts:888-915`). If a steer, report or answer landed, the loop took one more step even when the model made no tool calls (`agent-loop.ts:278-287`).
- **Subagent waits.** `task` and `await` waited with `untilInput: true` (`LH:plugin/src/subagents.ts:143-147, 250-259`). Every owner admission called `kernel.waits.inputAdmitted` (`LH:core/src/engine/admission.ts:825-834`), which ended the wait with "is still working" (`subagents.ts:491-497`). The batch then finished, the steer landed at once, and the subagent kept running in the background and reported later.
- **Reports.** Reports were `attach` items with `source: child` (`LH:core/src/engine/reports.ts:55-67`).
  - A live parent took the report at its next boundary.
  - An idle parent whose last run had completed started a continuation run.
  - After a stopped or failed run the report was held (`reportsHeld`, `LH:core/src/watch/project.ts:6-8`).
- **Question or approval pending.** The call was parked; a steer waited and landed when the run resumed (`agent-loop.ts:275`).
- **Retrying.** Nothing landed during the retry backoff (`agent-loop.ts:189-253`).
- **End of turn.** The first non-attach item became the prompt, and every steer and attach rode along with it. Queued items ran one per run and were never merged (`execution.ts:920-956`).
- **Stop.** `session.stop` withdrew the whole inbox (`LH:core/src/engine/stop.ts:59-67`). `run.stop` left the inbox alone (`LH:core/src/engine/runs.ts:179-183, 231`).

### 1.3 Composer while a turn runs
Source: `L:chat/composer/composer-keys.ts:136-180` and `L:chat/composer/composer-frame.tsx:210-221, 554-556, 650-679`.

| Situation | Placeholder | Send `title` (native tooltip) | Enter | ⌘/Ctrl+Enter |
|---|---|---|---|---|
| Idle | "Add a follow-up" (`L:composer.tsx:435`) | "Send Message (Enter)" | send | send |
| Running, steer (default) | **"Steer without stopping"** (`composer-keys.ts:154`) | "Steer (Enter) · Queue (⌘Enter)" | steer | queue |
| Running, queue | **"Queue for next turn"** (`:149`) | "Queue (Enter) · Steer (⌘Enter)" | queue | steer |
| Answering a question in own words | "Answer in your own words" | "Send answer (Enter)" | answer | – |
| Editing a queued item that steers | unchanged | "Update (Enter) · Queue Instead (⌘Enter)" | save | save, flipping delivery |
| Editing a queued item that queues | unchanged | "Update (Enter) · Steer Instead (⌘Enter)" | save | save, flipping delivery |
| Dragging files | "Drop here to attach…" | | | |

- **Buttons.** Both are `iconOnly variant="solid" tone="primary" pill` and 28×28.
  - **Stop** uses icon `square`, `aria-label="Stop response"`, `title="Stop response (Esc)"` (`L:composer-frame.tsx:655-656`). It shows whenever a run is live and shows a spinner while stopping (`loading`, `aria-busy`).
  - **Send** uses icon `arrow-up` and `type=submit`. It shows when the chat is idle, the draft has content, or a send is in flight.
  - So a running chat with an empty draft shows **only Stop**. Once there is text, it shows **Stop then Send**, 8px apart.
  - The send label is "Send message", or "Send answer" while answering.
- **Keys** (`L:composer-keys.ts:44-120`):
  - Enter submits and ⌘/Ctrl+Enter submits the other delivery (`submissionDelivery`, `:182-184`).
  - A repeating Enter is swallowed. IME input (`isComposing` or keyCode 229) is ignored.
  - Shift+Enter inserts a newline.
  - **Enter on an empty composer steers the first queued item** (`steer-queued`). Conditions (`L:composer.tsx:322-326`): no question is open, nothing is being edited, the draft is empty, and some queued item is not already a steer and not busy. Commits: 0e6c01ffc9 "Enter on an empty composer sends the first queued follow-up now", b958a157bf "a whitespace-only Enter steering the queue".
  - Esc does the first of these that applies:
    1. Nothing, if a suggestion menu is open or the composer is disabled.
    2. Cancel the edit, or swallow Esc while the edit is saving.
    3. Close the open tray.
    4. Stop the run. A second Stop while one is pending is ignored (`L:composer.tsx:316-318`, commit 1a25a30d2c).
  - Ctrl+Option+Up/Down recalls up to 10 earlier prompts. It is off while editing.

### 1.4 Queued tray (`L:chat/composer/composer-queue.tsx`, `L:chat/trays/tray.tsx`)
**What goes in the tray.** It holds `queue` items that are pending, plus messages that failed to send (`L:chat/transcript/transcript-rows.ts:195-213`). A steer sent while running never appears in the tray; it shows in the transcript instead (commit 300f7fbd24).

DOM (`composer-queue.tsx:276-401`; tray shell at `tray.tsx:171-201`):
```html
<section data-slot="tray" tabindex="-1" aria-description="Queued messages">
  <div class="header">                       <!-- flex; gap 12; min-height 36; padding 8px 12px -->
    <span class="title truncate">2 queued messages<span class="text-sm"> · Enter to steer</span></span>
  </div>
  <div data-nyte-scrollport class="scroll">   <!-- max-height 260; overflow-y auto; height animated -->
    <div role="list" aria-label="Queued messages" class="list">   <!-- column; gap 1px; padding 6px -->
      <div data-slot="row" role="listitem" data-queue-row="{id}" [selected]>
        <div data-slot="row-primary" tabindex="0|-1"
             aria-keyshortcuts="ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Enter Space ArrowRight Escape Meta+Backspace"
             aria-description="Enter steers. Space or Right Arrow edits. Option+Up Arrow or Option+Down Arrow moves. Command+Backspace removes. Escape returns to the composer.">
          <span data-slot="row-body"><span title="{full text}" class="preview">…2-line clamp…</span>
            <p role="status|alert" class="text-sm">…</p></span>
        </div>
        <span data-slot="row-actions">…</span>
      </div>
```
- **Header** (`:314-318`): `{n} queued message` or `{n} queued messages`, plus ` · Enter to steer` in `text.sm` (12/16) when the Enter-steers conditions in §1.3 hold.
- **Preview** (`:112-123`): the message text. With no text it reads "1 image", "{n} images", "1 file" or "{n} files"; an action shows its label. The full text is in a native `title`.
- **Row buttons** (`:340-367`). All are ghost, iconOnly, 28×28, with a 16px glyph and no hover fill; the tooltip is the native `title`.

| # | icon | aria-label | title | shown when |
|---|---|---|---|---|
| 1 | `pencil` | "Edit queued message" | the label, or "Finish editing the queued message first." when disabled | the item is not an action; disabled while another edit is open |
| 2 | `arrow-up` | "Steer" | "Sends without stopping the agent" | `delivery !== "steer"` |
| 3 | `arrow-up` | "Move Up" | "Move Up" | not the first row |
| 4 | `arrow-down` | "Move Down" | "Move Down" | not the last row |
| 5 | `trash` | "Remove queued message" | the label | always |

  All five are hidden while the row is cancelling or sending, and on the row being edited. Unsent rows (`:370-397`) show "Send queued message" (`arrow-up`, only when expired) and the trash button.
- **Row states** (`:57, 63-93, 333-334, 385-388`):
  - **Cancelling:** status "Cancelling…".
  - **Sending:** the actions hide until the server answers `revised` or `moved`.
  - **Failed:** `role=alert` reading `Couldn't steer: …`, `Couldn't cancel: …` or `Couldn't move the message: …`; a stale move reads `…: the queue changed.` Failed rows show their actions all the time (`revealActions={!failed}`).
  - **Unsent:** `Couldn't send: {reason}. Retrying…`, or `Couldn't send: {reason}.` once expired.
  - **Editing:** the row is `selected`, filled with fillSecondary.
  - **Count 0:** the tray plays its exit animation.
- **Row keyboard** (`:190-268`):
  - Roving tabindex. ↑/↓ move between rows.
  - Option/Alt+↑/↓ reorders (`placeAfter`, `:167-175`) and focus follows the row.
  - Enter steers; Space or → edits; ⌘Backspace (Ctrl+Delete elsewhere) removes; Esc goes back to the composer (`tray.tsx:189-194`).
  - A locked row (repeating key, being edited, sending or cancelling) ignores everything except ↑/↓.
- **What the actions call.**
  - Steer: `session.revise(id, content, {delivery:"steer"})` (`:63-68`).
  - Move: `session.reorder(id, {after})` (`:86-93`).
  - Remove: `receipt.stop()`.
  - There is no drag and drop.
- **Motion** (`L:chat/trays/tray.tsx:171-187, 243-271`):
  - The tray uses `AnimatePresence initial={false} mode="popLayout" anchorY="bottom"`.
  - Enter: y 4px→0 and scale .99→1, no fade, 150ms `cubic-bezier(0.16,1,0.3,1)`.
  - Exit: opacity →0, y 4, scale .99.
  - The list height animates as a spring (duration 0.3, bounce 0).
  - Rows have no enter/exit animation. Reduced motion makes all durations 0.
- **Placement:** 8px above the composer; stacked trays are 8px apart.

### 1.5 Editing a queued message (it loads into the composer)
- **Opening** (`L:composer-session.ts:289-306`, `L:panes/composer-draft.ts:155-161`): the draft is stashed, the item's text replaces it, the server holds the item (`head.hold`, commit 3a11af23c6) and the composer takes focus.
- **Indicator** at the top of the frame (`L:composer-frame.tsx:338-357`): `pencil` (sm) + `<span role=status>Editing queued message</span>` + an xs ghost `x` button, aria "Cancel editing", title "Cancel Editing (Esc)". The frame becomes the 16px-radius card.
- **Saving:** Enter keeps the delivery and ⌘Enter flips it. The editor is read-only while saving. When the save lands, the stashed draft comes back and `transcript.end()` follows to the end (`L:composer.tsx:119-123`; movement rule 2).
- **Notices** (`L:composer-session.ts:53-57`): "That message was already sent.", "That message is no longer queued." and "Couldn't keep the message on hold."
- **Other errors:** "Commands can't run from a queued message." and "Couldn't update the message: …".

### 1.6 Transcript
- **Pending steer** (`L:chat/transcript/turn-view.tsx:249-256`, `turn.stylex.ts:11-14, 91-99`):
  - The normal user bubble with its text in contentTertiary.
  - Keyframes `userPendingIn`: opacity 0→1 and translateY 4px→0, 200ms ease-out (none under reduced motion).
  - Native title **"Lands at the next response"**. It can't be edited. There is no badge or icon.
  - It is a tail `prompt` row after all turns and before the retry and live rows (`L:transcript-rows.ts:459-469`), keyed `prompt:<id>`.
  - It is grouped `OUTSIDE`, so it **never sticks** (`:38, 46-78`).
  - `pending: running`: once the run has ended, the row loses its grey.
- **Landed steer.** It joins the running turn (`LH fold.ts landingTurn`; `opensTurn` false for a `joined` schedule, `L:transcript-rows.ts:219-226`).
  - It renders mid-turn between step groups with **the same DOM and key** `prompt:<id>` (movement rule 19). The gap above it drops from 14 to 8px, and it becomes editable.
  - A joining prompt doesn't move the Files Changed summary row (transcript.md, "Row identity" paragraph).
- **Sticky rules** (`L:chat/transcript/transcript.md:42-46`, rules 16-18):
  - The prompt of the turn being read sticks.
  - Reports and late answers don't stick (`sticksToTop`, `transcript-rows.ts:215-217`).
  - A joining prompt hands over from the earlier one, so only one prompt is stuck at a time (`stickySpans` handovers, `:46-108`).
  - A prompt as tall as the view or taller never sticks (`:98`).
- **Subagent report row:** `SubagentReportLine` (`L:chat/tools/subagent-call.tsx:451-508`) is a tool-line, not a bubble.
  - Layout: `[Done|Failed]` (MorphText, danger when failed) + `AgentLink` (AgentIcon + chat title, falling back to "Subagent"), clickable to open the child.
  - Held: ` · Held until your next message` in `intent.warning`.
  - Task labels: waiting "Needs attention", retrying "Retrying", working "Working", background "Working in the background", failed "Failed", done "Done" (`LH:plugin/src/client/presentation.ts:171-178`).
- **Late answer row** (`L:turn-view.tsx:488-509`): `Answered` + label + ` · after the agent moved on`.
- **Scrolling** (transcript.md):
  - Rule 2: sending, including saving an edited queued message, follows to the end.
  - The tray's Steer and a delivery landing never scroll.
  - Rule 15: a tray opening keeps the reading position.

---

## 2. CURRENT

### 2.1 Server delivery (`server/chats`)
- **`chats.send`** (`chats.go:242`; `entries.go:140-171`): delivery defaults to `steer` (`:169`). `enqueue` (`inbox.go:143-174`) then:
  1. Lifts the hold.
  2. If a run is live, appends to the inbox.
  3. If the chat is idle with an empty inbox, lands the message and admits a run.
  4. Otherwise enqueues and calls `dispatchFree`.
- **`dispatchFree`** (`inbox.go:198-212`): all waiting **steers** land together as one run's input; otherwise the **first queued** item lands alone. Steers go ahead of older queued items (`chats_test.go:532-543`).
- **Landing a steer in a live run** (`landSteers`, `runs.go:1308-1322`):
  - It happens only when the engine calls `runs.take`, and only when **no tool call is open** (`takeRead` `runs.go:833-841`, `takeOnce` `:878-884`). The claim also lands steers (`:322`).
  - The native loop calls take once per step, after all of that step's calls resolve (`packages/agent/src/api/loop.ts:134-146`; `engine.ts:571` `takeSteered` → `turn.ts:254-268`).
  - Each steer becomes one user entry with the running run's id (`land`, `inbox.go:236-248`; `appendItem` `:250-255`). **The delivery isn't stored on the entry.**
- **External harnesses** (Claude Code, Codex, ACP) forward steers with `take({wait:true})` → `session.steer` (`packages/agent/src/agents/external.ts:331-369`). If the agent refuses, the steer has already landed but only reaches the agent after its prompt ends (`:318-325`; `acp/engine.ts:410-424`).
- **Waited subagent:**
  - `delegate` `Await` watches only the child (`store.WatchChat(delegated.Chat)`, `delegate.go:62-84`).
  - `AwaitSubagent` watches the child, a timeout and cancellation (`subagents.go:52-123`). On timeout it sets `Background=true` and the report comes later (`:107-121`).
  - **Neither watches the parent's inbox**, so the open call blocks every steer until the child's run ends.
- **Background report:** `reportToParent` (`delegate.go:123-144`) enqueues `{Delivery: steer, Text: report, From: &child}` into the **parent's inbox**, then calls `dispatch`.
  - It travels in the same lane as owner steers. On an idle parent it starts a run that sweeps up every pending owner steer too.
  - The model reads it prefixed "Report from the chat you delegated to" (`packages/agent/src/api/transcript.ts:248-260`).
  - A child stopped by the owner sends no report; one stopped because its parent stopped reports to the parent's held inbox (`delegate.go:119-132`).
  - If a background child already reported, a later `await` returns the report again (`subagents.go:59-80` doesn't check `Reported`), so the model sees it twice.
- **Late answer:** `activity.Steer` (`server/activity/activity.go:449-476`) → `Chats.Steer` (`inbox.go:36-45`) sends an owner steer with no `From`.
- **Stop:**
  - `runs.stop` (`chats.go:251`) sets `chat.Held=true` (`runs.go:1054`).
  - `conclude` gives open calls an unknown outcome: "No result was saved for this call before its run ended. The tool may or may not have run." (`runs.go:1255-1266`). Unsaved text is kept (`:1267-1271`). `dispatch` then does nothing while the chat is held (`inbox.go:184-187`).
  - The hold lifts on `inbox.deliver`, a new send (`inbox.go:144-149`), an edit, or when the inbox empties (`inbox.go:63-69`; `runs.go:1289-1293`). Tests: `chats_test.go:571-610`.
  - The `inbox.held` column is never written; only `chats.held` is.
- **Failure / retry:**
  - Retries happen inside `respondWithRetries` (`loop.ts:60-78`), and nothing is taken during the backoff. `RunView.retry` carries `{attempt, until, reason}` (`turns.go:98`).
  - A failed run doesn't hold the inbox, so the next item starts (`chats_test.go:546-555`).
- **`pause.go`** is about the machine sleeping, not Stop. Runs with no open call are let go and requeued, and their steers land at reclaim (`pause.go:205-264`).
- **Inbox API** (`chats.go:247-250`; params in `api.gen.ts:1899-1928`):
  - `inbox.remove{chat,item}` is idempotent.
  - `inbox.deliver{chat}`: "Deliver a held inbox… **Nothing starts when a run is live**".
  - `inbox.edit{chat,item,text?,files?,delivery?}` keeps the id and place; it answers `conflict` once the item has landed and `not_found` once it is gone (`inbox.go:131-141`).
  - `inbox.move{chat,item,before?}` places the item before `before`, or last without it (`store.MoveWaiting`).
- **The model steer trait** `models.Steer` is published (`server/models/models.go:106`; `api.gen.ts:694 steer?: boolean`) and never read.

### 2.2 Composer (`apps/desktop/src/renderer/composer/composer.tsx`, `key-bindings.ts`)
- **`key-bindings.ts` is a near-verbatim copy of `L:composer-keys.ts`.** The diff is only imports, the `modifier` helper, and title-case labels "Send Message" / "Send Answer" (`key-bindings.ts:137-181`).
- **Placeholders:**
  - "Steer without stopping" while running (`key-bindings.ts:155`).
  - "Queue for next turn" (`:150`) can't be reached, because the preference is hard-coded to steer (`composer.tsx:239`).
  - Idle placeholder: "Add a follow-up" (`:250`).
  - The new chat placeholder is "Ask Nyte, or type / for skills and @ for context" (`:247`). Editing a sent message: "Edit message" (`:249`).
- **Buttons** (`composer.tsx:680-712`):
  - **Stop:** `square`, aria "Stop Response", title "Stop Response (Esc)", `data-testid=stop-button`, `loading={stopping}`. `force` is sent when the run is unresponsive (`chat-screen.tsx:477-486`).
  - **Send:** `arrow-up`, shown when `!running || hasSubmission || submitting` (same rule as legacy). Its title is `sendWaits ?? send.title`, where sendWaits is "Write a message first" or "Wait for the attachments to finish reading" (`:214-222`).
- **Keys:** `keySituation` passes **`steerQueued: false`** (`composer.tsx:341`) and `canCycleMode: false`, and the `steer-queued` action is never handled (`:589-606`). Esc order is as in legacy (`key-bindings.ts:88-96`).
- **Editing indicator** (`composer.tsx:350-367`):
  - Identical copy: "Editing queued message", plus a `x` button with aria "Cancel Editing" and title "Cancel Editing (Esc)".
  - Styles: `composer.stylex.ts:64-72` (flex, gap 6, margin-inline 12/10, padding-top 6, contentSecondary, 12/16).
- **Editing flow:**
  - State lives in `packages/sdk/src/view/queued-edit.ts`: `nextDraft` events `edit|save|saved|refused|lost|closed|…` (`:96-162`).
  - The edit opens with `textView(event.item.text)` (`:117-128`), the **clipped** watch text.
  - Notices are in `EDIT_ENDED_NOTICES` (`:47-50`).
  - Saving calls `inbox.edit` with `payload.delivery` (`chat-screen.tsx:390-421`). `conflict` gives "That message was already sent." and `not_found` gives "That message is no longer queued.". **There is no `follow()` after saving.**
  - When the item vanishes from the snapshot, the notice is always `EDIT_ENDED_NOTICES.sent` (`chat-screen.tsx:249-262`).
- **Send** (`chat-screen.tsx:423-467`):
  - `transcript.current?.follow()` runs, then `chats.send{delivery}`.
  - If the send fails, only an attachment send restores the draft (`:461-465`). A text-only failure is swallowed by `fire`, and there are no unsent rows (the sdk `connect/outbox.ts` isn't used).

### 2.3 Queued tray (`apps/desktop/src/renderer/composer/queued-tray.tsx`)
- **Data** (`chat-screen.tsx:246-248, 629-652`):
  - `items` = inbox with `delivery==="queue"`; `order` = `waiting_ids`.
  - `editBlock` is `"asking"` when a question is being answered in own words, or `"editing"`.
  - `enterSteers={activeRun !== undefined}`.
  - Steer → `inbox.deliver({chat})` (**the item is ignored**). Remove → `inbox.remove`. Move → `inbox.move`.
- **DOM** (`:183-268`):
```html
<section data-slot="tray" aria-label="Queued messages">        <!-- TraySurface, no motion -->
  <div class="header"><span class="truncate">1 queued message</span><span class="text-sm" style="white-space:pre"> · Enter to steer</span></div>
  <div data-nyte-scrollport class="scroll">                     <!-- max-height 260 -->
    <div role="list" aria-label="Queued messages" class="list">
      <div data-slot="row" role="listitem" data-queue-row="{id}" [selected]>   <!-- Row interactive revealActions -->
        <div data-slot="row-primary"><span data-slot="row-body"><span title="{preview}" class="preview">…</span>
          <span role="alert" class="text-sm">Couldn’t move the message: …</span></span></div>
        <span data-slot="row-actions">pencil · return · arrow-up · arrow-down · trash</span>
```
- **Buttons** (`:220-261`):

| icon | aria-label | title |
|---|---|---|
| `pencil` | "Edit Queued Message" | disabled reason "Finish editing the queued message first." (only when editing; `"asking"` disables it with no reason) |
| **`return`** (ArrowCornerDownLeft) | "Steer" | "Sends without stopping the agent" |
| `arrow-up` | "Move Up" | |
| `arrow-down` | "Move Down" | |
| `trash` | "Remove Queued Message" | |

  The actions are hidden on the row being edited and while a move is in flight.
- **States:** only `moving` and `failed` ("Couldn’t move the message: …", with a curly apostrophe). There is no "Cancelling…" and no failed steer or remove (both are `fire`-and-forget).
- **No keyboard:** Row.Primary isn't focusable, and the actions are `display:none` until hover or focus-within, so keyboard users can't reach them.
- **Preview:** text, else "1 image" / "{n} images" / "1 file" / "{n} files" (`:74-84`); 2-line clamp (`:64-71`).
- **Styles** (resolved):
  - Surface (`shared/tray-surface.tsx:11-25`): radius 11.5px (L, Retina) / 12px (D); bg bgElevated #ffffff / #202020; shadow shadowMdOutline; text contentSecondary #494846 / #bcbab6; 13/18.
    - L shadow: `0 0 0 HW #1b12001c, 0 0 0 HW #fff, 0 5px 12px HW rgba(0,0,0,.036)`.
    - D shadow: `inset 0 0 0 HW #fffff022`.
  - Header: padding-top 10 (`space.s2_5`), padding-inline 12.
  - List: gap 1px; padding-top 15 (calc(20 − 5)); padding-bottom 5; padding-inline 6 (`:37-46`).
  - Row: min-height 28 (`--nyte-row-height-md`); padding-inline 6; body margin-block 4; actions margin-inline-end −4px.
  - Row hover: fillTertiary ≈ #f5f3f2 on white (L) / #2d2d2d (D). Selected: fillSecondary ≈ #f0efed (L) / #333332 (D). Transition 100ms ease-out.
  - Row-button icon colour goes secondary → primary on hover, with no fill.
  - **Geometry check against paper** `parity/paper/chat-04-queued-follow-up-light.png`: tray top y≈662, header text centre 681, row text centre 719, bottom 738. The current CSS reproduces this. Legacy's 36px header + 6px list padding lands within about 1px of the same.
  - Failed status: `intent.danger` with no `color` set, so it probably renders **grey, not red** (`queued-tray.tsx:214, 61-63`).
- **Dock order** (`chat-screen.tsx:609-745`; `.dock` is a column with gap 8, `min(840px,100%)`, gutter 16):
  ApprovalCard → SecretCard → QuestionCard → **QueuedTray** → pills (Agents/Jobs) → Composer → footer bar.
  The tray sits in the flow (no overlay), and no `AnimatePresence` wraps it.

### 2.4 Transcript (`apps/desktop/src/renderer/chat/transcript.tsx`)
- `steered` = inbox items with `delivery==="steer"`, **including reports (`from` set) and items held after Stop** (`chat-screen.tsx:247`, `530`).
- Each steered row is `<div data-row-key="steer:{id}" class="steeredItem userSticky"><UserMessageView pending/></div>` (`transcript.tsx:190-198`).
  - Styles: `steeredItem` has padding-top 10 (`transcript.stylex.ts:71-74`), stacked on `userRow` padding-top 10 (`user-message.stylex.ts:71-83`).
  - **It is sticky** (`userSticky`, `:65-70`).
- **Placement:**
  - Inside the working turn: after the parts, answer and failure notice, and before the retry marker and live row (`transcript.tsx:375`).
  - Otherwise after all turns (`:402`, `joinsTurn` `:188-189`).
- **Pending style:** `userPending` gives contentTertiary #66635e / #a19e99 and `userPendingIn` 200ms ease-out (`user-message.stylex.ts:11-14, 84-92`). The `title` reads "Lands at the next response" (`user-message.tsx:249`), the same as legacy.
- **A landed steer is a new `ChatsTurn`** with the same `run` (`server/chats/turns.go:49-61, 228-233`).
  - It renders as its own `<section data-turn-id>` (`transcript.tsx:292`) with `turnGap` 14px, keyed `prompt:{id}`, so it remounts.
  - Only the latest turn is `working` (`packages/sdk/src/view/transcript-turns.ts:131`). The live row, the Files Changed slot (`latest`, `transcript.tsx:284-289`) and any failure notice (`lastOfRun`, `transcript-turns.ts:177`) all move to the new section.
  - Every prompt is `userSticky` (`transcript.tsx:297`); there is no handover logic and no rule against prompts taller than the view.
- **A landed report** (`turn.from`) renders as an ordinary user bubble that can't be edited (`transcript.tsx:303`). It sticks.
- **Live row while waiting** (`transcript-turns.ts:72-86`; `live-turn.tsx:32-57`):
  - "Waiting for your answer" (owner), or "Waiting on {title|subagent}" when the subagent isn't already shown by a running delegate row.
  - Retrying: "Retrying in {n} s · attempt {n+1}", then "Retrying…" (`live-turn.tsx:63-75`).
- **Paper** `chat-05-steered-message-light.png`: the grey bubble "Skip pinned chats, those already dedupe." sits under the turn's reply, and no live row shows below it.

---

## 3. REGRESSIONS

| # | What the user sees | Legacy | Current | Root cause | Fix direction |
|---|---|---|---|---|---|
| 1 | Clicking **Steer** on a queued row while the agent runs does nothing; the row stays queued. When the chat is idle or held, it starts *whichever* steers/first item, not the clicked one | `L:composer-queue.tsx:63-68` `revise(…{delivery:"steer"})` | `chat-screen.tsx:643` `inbox.deliver`; `server/chats/inbox.go:73-87, 188` returns early while live | renderer | Call `inbox.edit{chat,item,delivery:"steer"}` for a queued item, as iOS does (`apps/ios/src/chat/chat-actions.ts:101-108`). Use `inbox.deliver` only when `chat.held`. Add a "sending" row state until the item leaves |
| 2 | **Steering while a subagent works:** the message sits as "Lands at the next response" for the subagent's whole run, then lands after its report | `LH:plugin/src/subagents.ts:143-147, 491-497` (`untilInput`); `admission.ts:825-834` | `server/chats/delegate.go:62-84`, `subagents.go:52-123` watch only the child; `runs.go:833-841, 878-884` refuse to land while a call is open | server | In `Await`/`AwaitSubagent`, also watch the parent chat. On an owner steer (`Delivery==steer && From==nil`), do what the timeout branch does (`subagents.go:107-121`): background the child and answer "still working; its report will arrive as a message". Meanwhile, the UI could say "Lands after {agent} finishes" when `run.waiting.on==="subagent"` |
| 3 | A background subagent's **report shows as my own grey pending message** (full report text, "Lands at the next response"), then as a sticky user bubble with the report text | `L:chat/tools/subagent-call.tsx:451-508` `SubagentReportLine`; `transcript-rows.ts:215-217` reports never stick | `chat-screen.tsx:247` filters only on `delivery`; `transcript.tsx:297, 303` | renderer (data is there: `StoreItem.from`, `ChatsTurn.from`) | Leave `from` items out of `steered`. Render `turn.from` as a report line, `Done|Failed ⟨AgentIcon⟩ {child title}`, clickable to open the child, not sticky. Reuse `taskLabel` (`packages/sdk/src/view/task-state.ts:5`) |
| 4 | The tray header promises **"· Enter to steer"**, but Enter on an empty composer does nothing. The hint also shows while a draft is typed or an edit is open | `L:composer.tsx:322-326` (`emptyEnterSteers`); keys `composer-keys.ts:66-73` | `composer.tsx:341` `steerQueued: false`; `queued-tray.tsx:189` shows it when `activeRun` | renderer | Compute `steerQueued` the legacy way: no question, no edit, draft empty, a steerable item exists. Handle `steer-queued` by steering the first queued item (#1's call). Show the hint only under the same condition |
| 5 | **After Stop:** queued and steered messages are silently held. Steer bubbles keep saying "Lands at the next response" forever, and nothing can deliver, edit or remove a held steer | `L:transcript-rows.ts:465-466` (`pending: running`, `held`); `turn-view.tsx:505-509` "· Held until your next message" | `chat-screen.tsx` never reads `snapshot.chat.held` (`api.gen.ts:197`); `inbox.held` is never written server-side | renderer, plus server (per-item `held` unused) | When `chat.held`, show held items with a warning-tone "· Held until your next message" and offer **Send Now** (`inbox.deliver`) and **Remove** on steered items too (iOS: `chat-actions.ts:94-142`). Drop the pending grey when the run isn't running |
| 6 | **Pending steer bubbles stick** to the top and cover the turn's prompt while scrolling | `L:transcript-rows.ts:459-469` (tail rows are `OUTSIDE`, never sticky) | `transcript.tsx:194` `userSticky` on steered rows | renderer | Remove `userSticky` from the pending steer wrapper. Also drop the double padding-top (10 + 10) from `steeredItem` |
| 7 | When a steer lands, it **jumps into a new turn section**: it remounts, the gap above grows to 14px, the live row and Files Changed card move, and the earlier prompt has no sticky handover | `L:transcript-rows.ts:219-226` `opensTurn`; transcript.md rules 17, 19 | Server makes each user entry a `Turn` (`server/chats/turns.go:228-233`); `transcript-turns.ts:131`; `transcript.tsx:292, 297` | sdk view + server data shape (the landed entry carries no `joined` flag) | In `transcriptTurns`, fold a turn whose `run` equals the previous turn's run (`prompt-history.ts:108` already uses this test) into that turn as a mid-turn prompt part. Keep `data-row-key=prompt:{id}` for pending and landed alike, implement the sticky handover, and don't move the changes slot |
| 8 | The queued tray **pops in and out with no motion** and the list height snaps. Rows can't be focused or reordered from the keyboard; Esc doesn't return to the composer | `L:chat/trays/tray.tsx:171-201, 243-271`; `L:composer-queue.tsx:190-268, 297-298` | `queued-tray.tsx:183-268` uses `TraySurface` (`shared/tray-surface.tsx:44-56`), while the ported `chat/trays/tray.tsx:125-201` is unused here | renderer | Rebuild on the ported `Tray` (AnimatePresence popLayout, height spring). Restore roving tabindex, aria-keyshortcuts and description, Alt+↑/↓, Enter, Space/→, ⌘⌫ and Esc |
| 9 | Remove and steer give **no "Cancelling…"/sending state** and swallow failures; failed status text is grey | `L:composer-queue.tsx:57, 333-334` (`Tray.Status`, red) | `queued-tray.tsx:86-88, 213-217`; `chat-screen.tsx:643-644` (`fire`) | renderer | Add `cancelling`/`sending` row actions and failures "Couldn't steer: …" / "Couldn't cancel: …". Use `TrayStatus` (`tray-surface.tsx:88-100`) so danger is coloured |
| 10 | **Editing a long queued message (>1 KB) saves it truncated**; only 10 queued items ever show, and the count says 10 when there are more | legacy held the full message (`head.hold`) | `server/chats/watch.go:151-161` clips to `inboxLimit` 1 KB and `inboxItems` 10; `queued-edit.ts:117-128` edits `item.text`; header count is `items.length` (`queued-tray.tsx:179-187`) | renderer (ignores `clipped`, `waiting`, `full_inbox`) | Before editing an item with `clipped`, read it via `chats.read{full_inbox:true}` (`chats.go:235`). Count from `snapshot.waiting` and say "+N more" |
| 11 | The Steer row button uses a **`return` icon**; legacy used `arrow-up`. Copy is title case ("Edit Queued Message", "Remove Queued Message", "Stop Response") | `L:composer-queue.tsx:346-366`; `composer-frame.tsx:655-656` | `queued-tray.tsx:224-259`; `composer.tsx:685-686` | renderer | Decide with paper; legacy is `arrow-up`. Title case may be the new convention, so check the other ported buttons |
| 12 | There is **no "Messages while running" setting**, so Enter always steers; ⌘Enter queues. Models that can't steer still get steers | `L:preferences/index.ts:53-57`, `settings/general.tsx:63-73`, `composer.tsx:105-109` | `composer.tsx:239` hard-coded `"steer"`; `models.Steer` unused (`api.gen.ts:694`) | renderer + server (no fallback for refusing harnesses: `external.ts:318-325`) | Port the preference. Force `queue` when the model has `steer === false` |
| 13 | **Saving a queued edit doesn't scroll to the end** (rule 2) | `L:composer.tsx:119-123` | `chat-screen.tsx:390-421` (no `transcript.current?.follow()`) | renderer | Call `follow()` after `saved` |
| 14 | When an edited item disappears, the notice always says **"That message was already sent."**, even when it was removed | `L:composer-session.ts:53-57` | `chat-screen.tsx:255-256` | renderer | Tell sent (the id appears among `turns`) from removed (`EDIT_ENDED_NOTICES.missing`) |
| 15 | A **text-only send that fails vanishes** with no unsent row or retry | `L:composer-queue.tsx:370-397` (unsent rows) | `chat-screen.tsx:460-465` | renderer (sdk outbox unused) | Use `@nyte-ai/sdk/connect` outbox, or restore the draft and show an error for every failure |
| 16 | A **late answer** shows as a user bubble | `L:turn-view.tsx:491-499` "Answered {label} · after the agent moved on" | `server/activity/activity.go:449-476` → `Chats.Steer` sends plain text with no source | server data shape | Tag late answers (e.g. a `source` on `store.Item` and `Message`) and render the legacy line |
| 17 | **Duplicate report:** after `await` on a child that already reported, the model sees the report twice (as a tool result and as the landed report) | n/a | `server/chats/subagents.go:59-80` doesn't check `Reported` | server | Skip the inbox report, or the `await` result, when `Parent.Reported` is set |

---

## 4. DATA (what the UI renders from)

**`turns.watch` change: `ChatsChange`** (`packages/sdk/src/server/api.gen.ts:180-190`; Go `server/chats/watch.go:105-167`)
- `inbox: StoreItem[]`: the first 10 items, each with text clipped to 1 KB unless `full_inbox` is set.
- `waiting?: number`: the total.
- `waiting_ids?: IdEntry[]`: every id in delivery order, steers and queued items mixed.
- `chat: ChatsChatHeader` with **`held: boolean`** (`:191-202`).
- `runs: ChatsRunView[]`, `turns: ChatsTurn[]`, `live?: ChatsLive`.

**`StoreItem`** (`api.gen.ts:885-893`; Go `server/store/inbox.go:17-36`)
- `{ id, delivery: "steer"|"queue", text, clipped?, from?: IdChat, files?: StoreFile[], held?: boolean }`.
- `from` is set on subagent reports. `held` is never set by the server.

**`ChatsTurn`** (`api.gen.ts:384-396`; Go `turns.go:49-61`)
- `{ id, run, from?, text?, clipped?, files?, branch?, work{steps,calls,failed,last,compacted}, answer? }`.
- A steer that landed mid-run is a separate Turn with the same `run`.

**`ChatsRunView`** (`api.gen.ts:330-344`; Go `turns.go:86-100`)
- `status` is one of queued, running, stopping, unresponsive, stopped, failed, completed (`runIsActive`, `packages/sdk/src/view/format.ts:60-68`).
- `waiting?: {on:"owner"|"subagent", chat?, title?}` (`:420-424`).
- `retry?: {attempt, until, reason}` (`:302-306`).
- Also `error`, `failure`, `changes`.

**`ChatsRow`** (sidebar, `api.gen.ts:308-329`): `waiting?: number`, `retrying?: boolean`, `status`.

**Calls:**
- `chats.send{chat,id,text?,files?,delivery?}` (`:1436-1445`).
- `inbox.edit{chat,item,text?,files?,delivery?}`, `inbox.move{chat,item,before?}`, `inbox.remove{chat,item}`, `inbox.deliver{chat}` (`:1899-1928`).
- `runs.stop{chat,run,force?}` (`:2285-2292`).
- `chats.read{…, full_inbox?}` (`:1432`).

**What legacy had that the new server doesn't send:**
1. The delivery and schedule on a landed entry (`joined{run}` vs `next-turn`). Today's only proxy is "same `run` as the previous turn".
2. `source` on messages: child report, job report, action, late answer. Today there is only `from` (child chat).
3. Input lifecycle events (`admitted`, `scheduled`, `landed`, `withdrawn`, `superseded`).
4. Per-item hold or edit lease (`head.hold`). The new server has none (`queued-edit.ts:5-9`).
5. `reportsHeld`.
6. A steer→queue fallback for models that can't steer.
7. Waits that end on user input (`untilInput`).

---

## 5. MOCKUP SCRIPT

Shared fixture:
- Chat: "Keep pinned chats visible".
- Model chip: "Claude Sonnet 4.5 High".
- Footer: branch `big-refactor-2`, host "This Mac".
- Column: 840px measure, 16px gutter.

Build each state in **legacy** and **current** variants where they differ, in light and dark.

1. **Streaming, empty composer.**
   - Prompt: "Check the archive and search results too."
   - Step group header: "Working Checking archived chats ⌄".
   - Streaming reply: "I’ll check how search results and archived chats handle duplicate IDs."
   - Composer placeholder "Steer without stopping"; only the blue Stop square shows.
   - Hover Stop: "Stop response (Esc)" (legacy) vs "Stop Response (Esc)" (current).
2. **Typing while running.** Draft "Skip pinned chats, those already dedupe.". Stop and Send both show, 8px apart. Send title: "Steer (Enter) · Queue (⌘Enter)".
3. **Steer sent while text streams.**
   - A grey bubble "Skip pinned chats, those already dedupe." fades up (200ms, 4px) at the transcript tail, above the shimmering live line; hover title "Lands at the next response".
   - Current: scroll up and the bubble sticks over the prompt (#6).
4. **Steer lands between tools.**
   - The run has a step group of `Read src/sidebar/pinned.ts`, `Grep "dedupeById"` (3 matches), `Edit src/sidebar/archive.ts` (+12 −4).
   - Legacy: the bubble turns primary-coloured in place, 8px gap, mid-turn; the next step group `Run pnpm test sidebar` follows under it.
   - Current: a new turn section (14px gap) and a remount (#7).
5. **Steer while a tool runs.** `Run pnpm test --filter sidebar` takes 42 s. The steer stays grey until the result is in, then lands (both legacy and current).
6. **Waited subagent.**
   - The parent calls `delegate` → agent "Audit archive search" (task: "Find every place archived chats are filtered out of search and list them with file:line").
   - The Agents pill shows "1 agent · Working"; the live row reads "Waiting on Audit archive search" (when no running delegate row already shows it).
   - The owner steers "Also check the command palette."
   - Legacy: within a second the delegate call answers "still working", the steer lands, the parent continues, and later the report line "Done ⟨agent icon⟩ Audit archive search" appears.
   - Current: the grey bubble sits for the subagent's full 3 m 10 s, then lands after the delegate result (#2).
7. **Background subagent report arrives.**
   - The parent is mid-run with a background `delegate` ("Benchmark Electron cold start").
   - Report text: "Cold start median 1.84 s over 20 runs; 62% is preload of the terminal engine. Lazy-loading it saves ~0.7 s."
   - Legacy: report line "Done ⟨icon⟩ Benchmark Electron cold start".
   - Current: a grey user bubble with the report text, then a sticky user bubble (#3).
   - Variant on an idle parent: the report starts a new run.
8. **Question pending.**
   - Question card: "Which branch should I open the PR against?" with options `main` / `release/0.4`.
   - The tray holds 1 queued item. Legacy hides the Enter hint, and the pencil is disabled.
   - A steer sent now waits until the answer.
   - Late answer variant: "Answered Which branch… · after the agent moved on".
9. **Approval pending.** Approval card "Run `rm -rf dist`?" (Allow / Deny). A steer is pending under it.
10. **Queue while running** (⌘Enter, or the Queue preference).
    - Tray: "1 queued message · Enter to steer", row "Once tests pass, also capture dark mode screenshots for the model picker popover."
    - Hover the row to show pencil · Steer · trash.
    - The placeholder in queue mode is "Queue for next turn".
11. **Multiple queued (3).**
    - Rows: "Then run the tests.", "And open a PR.", and a two-line clamped one: "Rename `usePinned` to `usePinnedChats` everywhere, update the imports in the sidebar and command palette, and keep the old name as a deprecated re-export for one release."
    - Hover the middle row: pencil, Steer, Move Up, Move Down, trash.
    - Legacy keyboard: focus ring on a row; Alt+↓ moves it and focus follows.
12. **Reorder in flight / failed.** The row's actions hide during the move; on failure: "Couldn't move the message: the queue changed." (red in legacy, grey in current).
13. **Remove.** Legacy shows "Cancelling…" until the row leaves; the tray shrinks with the height spring, and the last removal plays the exit animation. Current: the row and tray vanish instantly.
14. **Steer from the tray.**
    - Legacy: the row hides its actions, leaves the tray, and appears as a grey tail bubble (no scroll).
    - Current while running: nothing happens (#1).
    - Empty composer + Enter: legacy steers the first queued item; current does nothing (#4).
15. **Edit a queued item.**
    - Click the pencil: the composer becomes a 16px-radius card with "✎ Editing queued message ✕", the row is selected (fillSecondary), and the Send title reads "Update (Enter) · Steer Instead (⌘Enter)".
    - Save: the stashed draft comes back.
    - Edit-lost variants: "That message was already sent." / "That message is no longer queued.".
    - Current: a 1.4 KB message comes back truncated (#10).
16. **Stop with items waiting.**
    - Stop spins (loading) and the run reads stopped.
    - An open tool row shows "No result was saved for this call before its run ended. The tool may or may not have run."
    - The tray keeps 2 queued items, and 1 steer is held.
    - Legacy: the held line "· Held until your next message" (warning tone).
    - Current: the grey "Lands at the next response" bubble is stuck forever, the tray Steer button calls `inbox.deliver` (which works here), and there's no Send Now for the steer (#5).
17. **Failure / retry.**
    - The live area shows "Retrying in 12 s · attempt 2" (title: "overloaded_error: Overloaded"), then "Retrying…". A steer stays pending during the backoff.
    - A failed run shows a danger marker with its recovery; the next queued item starts automatically.
18. **Turn ends with items queued.**
    - All steers land together as one new turn; otherwise the first queued item opens a new turn with its own sticky prompt, and the tray count drops 3 → 2.
    - With 12 items, current shows 10 rows and "10 queued messages" (#10).
19. **Unsent (legacy only).** Rows reading "Couldn't send: Network error. Retrying…", or once expired the Send button with "Couldn't send: Network error.". Current shows nothing (#15).
