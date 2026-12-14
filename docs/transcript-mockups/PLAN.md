# Transcript, subagents and queue: implementation plan

24 commits, stacked in the order below. Each one ships a change a user can see and names the mockup scenario that shows the before and after (`docs/transcript-mockups/index.html#<id>/99/compare`). The regression numbers point into `notes/` (`Q#` = `notes/queue.md` §3, `SA#` = `notes/subagents.md` §3, `T#` = `notes/transcript.md` §3).

The commits are grouped into **12 lanes**. A lane is one agent in its own git worktree under `/Users/workgyver/Developer/nyte-lanes/<lane>`, on branch `lane/<lane>`, producing its commits in order. Lanes don't wait on each other: every commit that needs a server field is in the same lane as that field.

The shared checkout carries a lot of uncommitted work from other chats (a rework of tabs, desks, the workbench and `app.tsx`). So there are two kinds of lane:

- **Clean lanes** (AE, B, C, D, F, G, H, I, J) start from `HEAD` plus commit 1 and never see that work. Their commits build and pass alone.
- **Dirty lanes** (T, K, L) hook into files that work is rewriting, so they start from `HEAD` plus a `baseline` commit that snapshots the shared checkout's uncommitted state. That baseline is never merged; only the lane's own commits are picked.

Once every lane is done, the stack is assembled in table order (see Integration).

## Decisions baked in

Flip any of these before dispatch; each one names the commit it changes.

| # | Decision | Default in this plan | Commit |
| --- | --- | --- | --- |
| D1 | Paper chat-03's "Working ⟨headline⟩" vs legacy's tally headline | Legacy's headline ("Exploring 3 files…"). **Decided:** the chevron stays always visible, as now, because it is what says the group expands | 6 |
| D2 | Agents tray: what picking an agent does | **Open, not built.** The owner said "in tray → expand makes more sense" and my reading of it was wrong. The tray keeps today's behaviour until that's settled | — |
| D6 | Prompt bubble fill vs the composer's | **Open, not built.** The bubble keeps today's `bgMuted` | — |
| D3 | Stop with messages waiting | Keep the new server's hold and show it: "· Held until your next message" with Send Now and Remove | 7 |
| D4 | Queued row Steer icon | **Decided:** `arrow-up`, as legacy | 8 |
| D5 | "Messages while running" setting (Enter steers or queues) | Not ported: Enter steers and ⌘Enter queues already give both. A model with `steer: false` always queues | 7 |

Out of scope unless you say otherwise: the density setting (T15), copy drift you may have meant ("just now", "Waiting for you", title case on tray buttons: Q11, T33, SA15), virtualizing long chats (T46), the shell row's "Move to background" and "Open in terminal" (T23, needs a call-to-job link on the server).

## The stack

| # | Lane | Commit message | Mockups |
| --- | --- | --- | --- |
| 1 | — | docs: interactive mockups of the transcript, subagent and queue flows | all |
| 2 | B | server: an owner's steer ends the parent's wait on a subagent | QS3 |
| 3 | AE | server: a message says whether it is a subagent's report and how that run ended, or a late answer | — |
| 4 | AE | sdk, desktop: reports and late answers are one line in the transcript, not the owner's prompt | SA4, SA5, QS4, T5 |
| 5 | AE | sdk, desktop: sticky prompts work as they did before the port, and a steer joins its running turn | QS1, QS11, T5 |
| 6 | AE | sdk, desktop: the reply and its step groups keep their rows when the turn ends | T1, T2, T3, T4 |
| 7 | F | desktop: Steer, Enter to steer and Stop's hold work in the queued tray | QS2, QS6, QS9, QS10 |
| 8 | F | desktop: the queued tray moves, works from the keyboard and edits whole messages | QS5, QS7, QS11 |
| 9 | C | server: a subagent has a short title and a line saying what it is doing | — |
| 10 | C | sdk, desktop: subagent cards follow the agent and use its name | SA1, SA2, SA6, SA7 |
| 11 | C | desktop: agent links in replies draw as agents, and finished agents show unread in the tray | SA8, SA9 |
| 11b | T | desktop: a subagent opens as a preview tab beside its parent, and can't be pinned | SA10 |
| 12 | D | sdk, desktop: a subagent's question is answered from its parent, and "waiting" means someone asked | SA3, SA7, QS8 |
| 13 | G | desktop: the composer floats over the transcript again | T8 |
| 14 | G | desktop: the transcript keeps its place through selection, edits and tab switches | T5, T8 |
| 15 | I | server: compaction no longer rewrites the turn before it, and a quota failure says when it resets | — |
| 16 | I | sdk, desktop: Files Changed counts every file, clipped replies and thoughts load whole, and compaction and Stop show | T7, T9, T10 |
| 17 | I | desktop: opening a chat shows a skeleton and holds each turn until its steps load | T11 |
| 18 | H | sdk, desktop: MCP, secret and question calls get their cards back | T6, T7 |
| 19 | H | sdk, desktop: browser calls merge into one card, and every tool reads by its own title | T6 |
| 20 | J | desktop: the window takes its tint, theme and fonts from Appearance again | — |
| 21 | J | desktop: Settings has Appearance and Themes | — |
| 22 | K | desktop: the sidebar footer names this Mac or the GitHub account, and its menu reaches them | — |
| 23 | L | desktop: the workbench rail is back: cost, context, branch, changes and what to open | — |

---

## 1. docs: interactive mockups of the transcript, subagent and queue flows

Already written. Stage `docs/transcript-mockups/` only.

## 2. server: an owner's steer ends the parent's wait on a subagent (lane B)

**After:** while a parent waits on a subagent (a waited `delegate`, or `await`), a message the owner sends reaches the parent within its next step. The child keeps running in the background, and its report arrives later as a message. Today the steer waits out the child's whole run (Q2).

- `server/chats/subagents.go` `Await`/`AwaitSubagent` and `server/chats/delegate.go:62-84`: also watch the parent's inbox. When an owner's steer arrives (`Delivery == steer && From == nil`), do what the timeout branch does (`subagents.go:107-121`): background the child and answer the call with "Still working. Its report will arrive as a message." The call closes, so `runs.go:833-841, 878-884` lands the steer.
- Don't hand over a report twice (Q17): when `await` returns a report the parent already has (`Reported` set), skip the inbox copy (`subagents.go:59-80`).
- Tests (real socket, no sleeps), in `server/chats/waits_test.go` or a new `subagents_test.go`: a waited delegate plus an owner steer lands the steer in the same run before the child ends, and the child's report then arrives once; `await` on an already reported child returns it without a second inbox item.

## 3. server: a message says whether it is a subagent's report and how that run ended, or a late answer (lane AE)

**After:** clients can tell a report or a late answer from the owner's own words without guessing. Nothing renders differently yet.

- `server/store/inbox.go` `Item` and `server/chats/turns.go` `Turn`: beside `from`, add `end: "completed" | "stopped" | "failed"`, set from the child run that wrote the report (not the child row's latest status, which can belong to a later run after `send`).
- Late answers (`server/activity/activity.go:449-476` steering plain text through `Chats.Steer`): add `answers: {question: string}` (the ask's label) to the item and the turn.
- Delete `Item.held` (`server/store/inbox.go`): nothing sets it. A held chat says so once, in `chat.held`.
- `pnpm --dir packages/sdk generate` for `server/schema.json` and `packages/sdk/src/server/api.gen.ts`.
- Tests: a report turn carries `from` and the right `end` for a completed, a failed and a stopped child, including a child that was sent more work after reporting; a late answer carries `answers`.

## 4. sdk, desktop: reports and late answers are one line in the transcript, not the owner's prompt (lane AE, after 3)

**After:** a subagent's report reads `Done ⟨agent icon⟩ Prototype search index` (or `Failed …`, `Stopped …`) on one line that opens the child, never sticks, and while it waits reads "· Lands at the next response", or "· Held until your next message" after Stop. A late answer reads "Answered ⟨question⟩ · after the agent moved on". Today both are full owner bubbles that stick (SA1, SA2, Q3, Q16, T6, T7).

- Port `SubagentReportLine` from `/tmp/nyte-legacy/apps/app/src/chat/tools/subagent-call.tsx:451-508` into a new `apps/desktop/src/renderer/chat/report-line.tsx`, with the late-answer line from `L:chat/transcript/turn-view.tsx:491-499`. Use `taskLabel` (`packages/sdk/src/view/task-state.ts:5`) for the state word.
- `packages/sdk/src/view/transcript-turns.ts`: a turn with `from` or `answers` is a report turn, not a prompt.
- `apps/desktop/src/renderer/chat/transcript.tsx:185-198, 291-306`: draw report turns and pending `from` items with the line, outside `userSticky`. `screens/chat-screen.tsx:247`: leave `from` items out of the steered bubbles.
- Keep `apps/ios` typechecking; its `job-report-line.tsx` can read the same turn kind later.
- Tests: `packages/sdk/test/view/transcript-turns.test.ts` (report and answer turns); `apps/desktop/src/renderer/chat/chat.test.tsx` (the line's copy, held suffix, click opens the child, not sticky).

## 5. sdk, desktop: sticky prompts work as they did before the port, and a steer joins its running turn (lane AE, after 4)

**After:** sticky prompts behave exactly as legacy (decided: T5 is legacy, rules 16–18 of `/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript.md`). One prompt is stuck at a time and hands over at turn boundaries. Reports, late answers and pending steers never stick. A prompt or edit box as tall as the view never sticks. When nothing is stuck and the view is scrolled, a 32px top fade shows. A steer appears under the running turn, lands in place (same row, no remount, 8px gap), and pushes the earlier prompt off the top instead of opening a new section. The live row, retry row and Files Changed space sit below the turn, so the stuck prompt never covers them (Q6, Q7, T1, T2, T6, T35, T38).

- `packages/sdk/src/view/transcript-turns.ts:131`: fold a turn whose `run` equals the previous turn's run into that turn as a mid-turn prompt part (`prompt-history.ts:108` already uses this test). One row key, `prompt:{id}`, for pending and landed alike.
- Keep CSS sticky; don't port legacy's `stickySpans` / `stuckPrompt` / `transcript-scroll.ts`. Legacy's behaviour comes from structure: wrap each prompt with the rows it heads (up to the next prompt) in a span and make the prompt sticky inside it. The span's end pushes it off and the next prompt takes over, so only one sticks and the handover is legacy rule 17. The stuck look stays `@container scroll-state(stuck: top)` (`chat/user-message.stylex.ts:65-83`). Reports and pending rows sit outside every span.
- What CSS can't know: in the transcript's existing scroll handler, drop sticky from a prompt at least as tall as the view (legacy `LT:transcript-scroll.ts:60`), and show the 32px top fade when the view is scrolled and nothing is stuck.
- Leave the bubble's fill alone (D6, open).
- `apps/desktop/src/renderer/chat/transcript.tsx:190-198, 375-397`: pending steers lose `userSticky` and the doubled top padding; steered, retry, live and changes rows render outside the prompt's span with `turnGap` above.
- `chat/transcript.stylex.ts`, `chat/user-message.stylex.ts`: the gaps above.
- Tests: transcript-turns folds same-run turns and keeps keys stable from pending to landed; a desktop test that a pending steer and a report aren't sticky, a prompt taller than the view isn't, and a landed steer keeps its DOM node.

## 6. sdk, desktop: the reply and its step groups keep their rows when the turn ends (lane AE, after 5)

**After:** when a turn ends nothing flashes: the streamed reply becomes the answer in the same row, an open live group stays open, a thought keeps its "Thinking" → title morph, and groups you opened are still open after a reload. "Worked for" is the turn's own time, rounded up, with hours (T3, T4, T9, T11, T18).

- Stable keys from live to saved. Live items use their own ids (`server/chats/live.go:181, 263`) and saved steps use `"<entry>:<part>"` or `"call:<id>"` (`server/chats/work.go:176`). Prefer a client mapping in `packages/sdk/src/view/transcript-turns.ts` / `work-to-messages.ts:384` (the nth text or thinking item of the live message ↔ the nth of the newest entry; tool items by call id). If that can't be made exact, add the future key to `LiveItem` in `live.go`, regenerate, and say so in the commit.
- `apps/desktop/src/renderer/chat/transcript.tsx:138-149, 330-353`: the reply row renders `MarkdownAnswer` both while streaming and after.
- `chat/steps/use-group-open.ts:11, 57`: key by the stable key, persist per chat (legacy `L:drafts/drafts.ts:338-347`).
- D1: keep the legacy headline. Leave the chevron as it is (always visible, `chat/steps/group.stylex.ts:12`).
- "Worked for": per turn from its step times, `formatWholeDuration` with ceil and hours (`packages/sdk/src/view/format.ts:31-37`, `transcript.tsx:272-280`, legacy `transcript-rows.ts:365-403`).
- Tests: transcript-turns keeps a reply's and a group's key across live → saved; group-headline / format tests for "1h 12m" and ceil; desktop test that the reply node survives the turn ending.

## 7. desktop: Steer, Enter to steer and Stop's hold work in the queued tray (lane F)

**After:** Steer on a queued row steers that row while the run is live. Enter on an empty composer steers the first queued message, and the tray's "· Enter to steer" shows only when that's true. After Stop, held messages say "· Held until your next message" with Send Now and Remove. A failed steer, remove or send says so in red and keeps the text (Q1, Q4, Q5, Q9, Q12, Q14, Q15).

- `screens/chat-screen.tsx:643-644`: steer a queued item with `inbox.edit{chat, item, delivery: "steer"}` (as iOS does, `apps/ios/src/chat/chat-actions.ts:101-108`); `inbox.deliver` only when `chat.held`. Rows show "Sending…" / "Cancelling…" until the item leaves; failures "Couldn't steer: …" / "Couldn't cancel: …" through `TrayStatus` (`shared/tray-surface.tsx:88-100`).
- `composer/composer.tsx:341`: compute `steerQueued` the legacy way (`L:chat/composer/composer.tsx:322-326`): no question, no edit, empty draft, a steerable item. Handle `steer-queued` in `key-bindings.ts`. `queued-tray.tsx:189`: the hint under the same condition.
- Read `snapshot.chat.held`: held suffix, Send Now (`inbox.deliver`) and Remove on steered items too (iOS `chat-actions.ts:94-142`). Drop the pending grey when no run is running.
- D5: Enter queues instead of steering when the model's `steer === false` (`api.gen.ts:694`).
- Edit notices: tell "already sent" (the id is among `turns`) from removed (`chat-screen.tsx:255-256`, legacy `composer-session.ts:53-57`). A failed text-only send restores the draft and says why (`chat-screen.tsx:460-465`).
- Tests: `composer/composer.test.tsx` and a chat-screen test with a fake connection: Steer calls `inbox.edit` while running and `inbox.deliver` when held; Enter on empty steers the first item; the hint's conditions; held rows and their actions.

## 8. desktop: the queued tray moves, works from the keyboard and edits whole messages (lane F, after 7)

**After:** the tray slides in and out and its height springs; rows take focus with ↑/↓, Option+↑/↓ reorders, Enter steers, Space or → edits, ⌘⌫ removes and Esc returns to the composer. Editing a message over 1 KB opens all of it, the header counts every queued message with "+N more" past ten, and saving an edit follows to the end (Q8, Q10, Q13, D4).

- Rebuild `composer/queued-tray.tsx:183-268` on the ported `chat/trays/tray.tsx:125-201` (AnimatePresence `popLayout`, height spring) with legacy's keyboard model (`L:chat/composer/composer-queue.tsx:190-268, 297-298`, roving tabindex, `aria-keyshortcuts`, the description string).
- Before editing a `clipped` item, read it with `chats.read{full_inbox: true}` (`server/chats/chats.go:235`); `packages/sdk/src/view/queued-edit.ts:117-128`.
- Count from `snapshot.waiting`, "+N more" for items past `inboxItems`.
- `screens/chat-screen.tsx:390-421`: `transcript.current?.follow()` after a saved edit.
- D4: the row's Steer button uses `arrow-up` (`L:chat/composer/composer-queue.tsx:346-366`).
- Reduced motion: no slide, no spring.
- Tests: queued-edit reads the whole text for clipped items; tray keyboard model; count with `waiting > items.length`.

## 9. server: a subagent has a short title and a line saying what it is doing (lane C)

**After:** clients can name a subagent from the start and say what it is doing now. The model is asked to link agents in replies. Nothing renders differently yet (SA3, SA5, SA7 server half).

- `server/broker/tools.go:21-26`, `server/chats/delegate.go:37`: an optional `title` on `delegate` ("A short name, a few words."), used for the child chat's title and the step input. Without it, keep today's first-line title clipped to 60 runes.
- `server/broker/broker.go:127`: the delegate description asks the model to link each agent in a reply as `[short title](agent:<id>)` (legacy `LS:158`).
- `ChatsRow.activity`: one line for a working child from its live state: its latest call's label, "Thinking", "Writing a response", or "Waiting on ⟨title⟩". Sent on `chats.watch` and `chats.list`.
- Regenerate the schema and `api.gen.ts`.
- Tests: a delegate with `title` names the child; without it the title is clipped; a working child's row carries `activity` and it changes as the child moves from a call to writing.

## 10. sdk, desktop: subagent cards follow the agent and use its name (lane C, after 9)

**After:** a running subagent's card rolls through what it is doing ("Reading transcript.tsx", "Thinking", "Writing a response") and shows its model. Its name doesn't jump when the child row arrives, follow-up lines say "Sent to Audit lint rules" instead of "Subagent", a background agent shows "Starting up" rather than flashing "Done", and a stopped agent shows Stopped (SA3–SA6, SA14, SA17).

- Port `TextRoll` (`L:components/text-roll.tsx`, hold 1200 ms, 200 ms ease-out-quint, none under reduced motion) into `apps/desktop/src/renderer/shared/`.
- `chat/tools/subagent-call.tsx:223-235, 256, 264-267, 288-308, 411-412`: activity from `row.activity`; model display name from `row.model`; follow-up lines look the child up by `step.child` / `input.chat`; "Starting up" while a `create` has no row; read grandchildren from the parent's one listing instead of one `chats.list` per card; `circle-ban` Stopped from `ChildTask.stopped`.
- `packages/sdk/src/view/work-to-messages.ts:203-208`: prefer `input.title`, else clip the task the server's way, so the card and the row agree.
- Tests: work-to-messages title rules; desktop tests for the card's activity line, the follow-up names and "Starting up".

## 11. desktop: agent links in replies draw as agents, and finished agents show unread in the tray (lane C, after 10)

**After:** `[title](agent:chat_…)` in a reply draws as an agent chip with its state and a hover card after 400 ms, and opens the agent's chat. Agents tray rows show the unread dot (SA7, SA9). What picking a tray row does is D2, open: leave it as it is.

- Port `SubagentCitation` (`L:chat/tools/subagent-call.tsx:510-612`) into `chat/tools/agent-citation.tsx`; provide it from `ChatTranscript` (legacy `L:chat/chat-scope.tsx:4-16`) and draw it from `shared/prose.tsx:163-164`.
- `chat/trays/task-list.tsx:218-222`, `packages/sdk/src/view/tasks.ts:41-58`: `unread` on `ChildTask`, passed to `TaskGlyph`.
- Tests: prose renders the chip for `agent:` links and clicking it opens the child.

## 11b. desktop: a subagent opens as a preview tab beside its parent, and can't be pinned (lane T, dirty)

**After:** opening a subagent from its card, a report line or an agent link reuses one italic preview tab right after its parent, as legacy did (`L:tabs/model.ts:327-366`, `L:chat/tools/subagent-call.tsx:144-146`), instead of leaving a permanent tab per agent. Pin is disabled with a tooltip on a subagent's tab (SA10, SA16). The Agents tray's rows keep today's behaviour (D2).

- The tab code is being rewritten in the shared checkout (`shell/tab-state.ts`, `shell/tab-ops.ts`, `shell/window-tabs.ts`, `shell/desk-store.ts`, `app.tsx`), so build on that: add a `next-to-parent` way to open a chat there and use it where a subagent is opened from the transcript.
- `shell/tab-strip.tsx`: Pin disabled when the chat has a parent.
- Tests: beside the existing tab tests (`shell/tab-ops.test.ts`, `tab-menu.test.ts`).

## 12. sdk, desktop: a subagent's question is answered from its parent, and "waiting" means someone asked (lane D)

**After:** a subagent's question or approval shows in the parent's dock with "Asked by ⟨agent⟩", and answering it there answers the child. A chat shows "Waiting for you" only when something asked; a queued message no longer turns it amber. A parent stuck on a child's question shows the waiting mark in the sidebar, not a spinner (SA11–SA13, T36).

- `packages/sdk/src/view/format.ts:76`: drop `chat.waiting > 0` (it's the inbox count, `server/chats/chats.go:121`) from `taskStateForChat`; "waiting" comes from blocked activity records only. Check `apps/ios/src/inbox/sessions.ts` and `apps/ios/src/answers/chat-asks.tsx` still behave.
- `packages/sdk/src/view/row-mark.ts:45-53`: a working run with `waiting.on === "subagent"` whose child is blocked returns `waiting` with the child's ask label.
- `screens/chat-screen.tsx:313-320, 372-375`: build the dock's asks with `openAsks(records, chatId, childIds)` (`packages/sdk/src/view/open-asks.ts:19-37`); `chat/question-card.tsx:135` and `chat/approval-card.tsx` show "Asked by ⟨title⟩" linking the child. Restore the approval card's autofocus and arrow-key focus (`L:chat/trays/approval-tray.tsx:41-128`).
- `shared/task-mark.tsx:24-43`: the waiting glyph takes the warning colour again.
- Tests: `sidebar/row-mark.test.tsx` and an sdk test for `taskStateForChat` with a queued message (not waiting) and a blocked child (waiting); a desktop test that a child's ask renders in the parent with its origin.

## 13. desktop: the composer floats over the transcript again (lane G)

**After:** the transcript runs under the composer and fades out above it, with the scrollbar track to the bottom; the scroll-to-bottom button sits 8px above the composer, not above every tray; wheel over the composer, trays or pills scrolls the transcript, and PageUp/PageDown in the composer page it (T37, T41, T42, T44; legacy rules 13–15).

- `screens/chat-screen.tsx:112-121, 592, 609`, `chat/transcript.stylex.ts:19-29, 56-70`, `composer/composer.stylex.ts`: make the dock absolute and measured, restore `--_dock-height`, the fade mask (legacy `LT:transcript.stylex.ts:24-31`, `L:chat/composer/composer.stylex.ts:51-57, 72-111`) and the dock height in the column's end padding.
- Scroll-to-bottom resets reader input and focuses the composer with `preventScroll` (`chat/scroll/use-transcript-scroll.ts:226-234`, legacy `LT:transcript.tsx:642-650`).
- Forward wheel and paging from the dock (legacy `LT:transcript-input.tsx:93-127`, `L:chat/session-conversation.tsx:189-208`).
- Tests: `chat/scroll/follow-mode.test.ts` for paging and the button; a desktop test that the column's end padding includes the dock height.

## 14. desktop: the transcript keeps its place through selection, edits and tab switches (lane G, after 13)

**After:** selecting text holds the view while a reply streams, the caret stays in view while editing an earlier message, and switching chats or tabs and back returns to the same place (T39, T40, T43, T47; legacy rules 8, 12, 20, 24). Tall prompts not sticking is in commit 5.

- `chat/scroll/viewport-input.tsx`: selection anchors Reading (legacy `LT:transcript-input.tsx:82`).
- Editor reveal: `chat/transcript-context.ts:36-46` gains reveal (legacy `LT:turn-view.tsx:314-318`, `LT:transcript.tsx:658-674`).
- Per-pane restore keyed by chat (`use-transcript-scroll.ts:89`, legacy `LT:transcript.tsx:568-628`).
- Tests: follow-mode cases for selection and restore.

## 15. server: compaction no longer rewrites the turn before it, and a quota failure says when it resets (lane I)

**After:** compacting keeps the previous reply's answer, run and timing; a live compaction is visible while it runs; a quota failure carries its reset time (T29, T30, T32).

- `server/chats/turns.go:327-329, 358-364`: a compaction entry becomes its own marker turn instead of joining the last turn and clearing its `Answer`.
- `server/chats/live.go:15-22`: a `compaction` live kind while summarizing.
- `StoreFailure` (`server/chats/turns.go:89-90`): `resets_at` for quota failures, from the provider error where it says one.
- Regenerate the schema and `api.gen.ts`.
- Tests: the turn before a compaction keeps its answer and run; a live compaction item appears and clears; a quota failure carries `resets_at`.

## 16. sdk, desktop: Files Changed counts every file, clipped replies and thoughts load whole, and compaction and Stop show (lane I, after 15)

**After:** "13 Files Changed" with "Show 3 more" instead of "10"; a reply or thought over the server's clip loads whole on open and Copy copies all of it; a thought's title comes from the whole text; "Summarizing chat context…" while compacting and a summary disclosure after; a stopped turn says so; a quota failure says when it resets (T12, T27–T29, T31, T32).

- `chat/transcript.tsx:284-289`, `packages/sdk/src/view/view-kinds.ts:9-12, 92-96`: pass `run.changes.more` through.
- `ChatsReply.clipped` (`transcript.tsx:336`) and clipped thinking (`work-to-messages.ts:372-392`): read the whole entry on open and for Copy, then compute the title.
- Compaction row from legacy `LT:turn-view.tsx:418-448`; stopped notice (`work-to-messages.ts:260-263`); reset time in the failure copy (legacy `presentation.ts@1794^:978`).
- Tests: work-to-messages titles from whole text; desktop copy for compaction, stop and quota.

## 17. desktop: opening a chat shows a skeleton and holds each turn until its steps load (lane I, after 16)

**After:** opening a chat shows the pulsing skeleton instead of "Loading conversation…"; turns don't jump when their steps arrive, because each holds a step placeholder until loaded; a load error has Try Again; a turn with more steps than one page loads its earlier steps instead of dropping them (T5, T34, T45).

- Port `LT:transcript-skeleton.tsx` and the error state (`LT:timeline.tsx:100-107`) into `chat/transcript.tsx:257-267`.
- `packages/sdk/src/react/use-transcript-feed.ts:80-153`: expose per-turn `loaded`; draw a 24px placeholder until it is.
- Use the work `earlier` cursor (`server/chats/work.go:103, 364-366`) and move the earlier-history marker into the clipped turn (`use-transcript-scroll.ts:133, 239`, `use-transcript-feed.ts:113`).
- Tests: use-transcript-feed `loaded` and `earlier`; desktop test for skeleton and Try Again.

## 18. sdk, desktop: MCP, secret and question calls get their cards back (lane H)

**After:** an MCP call reads "Ran List issues in Linear" with its brand mark and opens to Input and Output; a secret request reads "Asked for GitHub token · Dismissed" when declined, not a red Failed; a question is its own Q&A card outside step groups and no longer counts as "1 tool" (T8, T19, T20).

- Port `LC:tools/mcp-call.tsx`, `LC:tools/secret-call.tsx` and `LC:tools/question-call.tsx` from `/tmp/nyte-legacy/apps/app/src/chat/tools/` into `apps/desktop/src/renderer/chat/tools/`; route them in `chat/tools/tool-call.tsx:29-36`.
- `packages/sdk/src/view/turn-parts.ts:28-39`: `tool.kind === "ask"` leaves groups as its own part.
- Tests: turn-parts routing; tool-words for MCP titles; desktop render tests per card.

## 19. sdk, desktop: browser calls merge into one card, and every tool reads by its own title (lane H, after 18)

**After:** a run of browser calls is one "Browsed localhost:5173 · 4 steps" card with URLs, refs and text; `thread_start`, `job` and `rename_chat` read by their titles ("Started chat", …); a `list` with no path reads "Listed apps/desktop" and counts as exploring (T16, T17, T25).

- `packages/sdk/src/view/group-entries.ts:21-55`: merge consecutive browser calls (legacy `LT:step-entries.ts:65-75`); port `LC:tools/browser-call.tsx`.
- `packages/sdk/src/view/work-to-messages.ts:189-194, 222-231`: default a list's path to `.`; use `step.tool.title` for tools without their own words.
- Tests: group-entries merging; work-to-messages names and the list default.

## 20. desktop: the window takes its tint, theme and fonts from Appearance again (lane J)

**After:** the window has its colours back. Legacy applied the owner's appearance at boot (`/tmp/nyte-legacy/apps/app/src/boot/theme.ts`); the port's `theme/init-theme.ts` only sets light or dark from the OS. The token files in `packages/ui/src/styles` are byte-identical to legacy, so nothing in them changed: what's missing is everything that sets them.

- Port `L:preferences/appearance-store.ts` and the appearance preferences (`L:preferences/index.ts:78-125`: theme light/dark/system, tint hue 250 and intensity, pointer cursors off, UI and code font and size, font smoothing, reduce transparency, code block wrap, chat width) onto the new app's stored preferences.
- `theme/init-theme.ts`: apply them as `boot/theme.ts` did: `applyTint()` (the `surfaceTint` theme on `bg-base`, `bg-chrome`, `bg-muted`, `bg-elevated`), `--nyte-custom-hue`, `--nyte-custom-chroma-scale`, `applyPointerCursors`, fonts and sizes, `--nyte-conversation-measure`, `applyVscodeTheme` (port `L:theme/vscode-theme.ts`, `built-in-themes.ts`), and the theme preference to the main process. Port `withoutTransitions` and `applyPointerCursors` back into `theme/appearance.ts`; `init-theme.ts` already watches reduced transparency.
- Put back the status colours the port changed: `shared/task-mark.tsx:24-43` (spinner `contentSecondary`, unread dot `contentAccent`, waiting icon under `intent.warning`; legacy `L:components/task-mark.tsx:24-42`). Then audit the rest: for each legacy file with a ported twin, diff the `role.*`, `intent.*`, `surfaceTheme.*`, `accent` and `tinted` uses and restore what differs unless the Paper screenshots in `apps/desktop/parity/paper` show the new value. List every restored and every kept difference in the commit body.
- Tests: a boot test that the stored appearance lands on `<html>` (tint class, hue, chroma, font size, measure); task-mark colours per state.

## 21. desktop: Settings has Appearance and Themes (lane J, after 20)

**After:** the owner can change what commit 20 applies: Appearance (theme, tint, fonts, sizes, cursor, transparency, chat width) and Themes (built-in and imported VS Code themes).

- Port `L:settings/appearance.tsx`, `L:settings/themes.tsx`, `L:settings/font-family-select.tsx` and their previews into `apps/desktop/src/renderer/settings/`; add both to `settings/sections.ts` under "you".
- Tests: changing a control updates the store and `<html>`.

## 22. desktop: the sidebar footer names this Mac or the GitHub account, and its menu reaches them (lane K, dirty)

**After:** the footer no longer reads "Profile" over a menu with no profile in it. It shows the GitHub login and avatar when signed in, else this machine's name, as legacy did (`L:chat-list/account-footer.tsx:103-177`). Its menu has the update item, a GitHub group (the account, or Sign In to GitHub…) and Give Feedback. The gear stays the one way into Settings from the footer, so the duplicate "Settings" row in the sidebar's top list goes.

- `sidebar/profile-footer.tsx`: take the machine name from the shell bridge and the account from the server's GitHub state (`workbench/github.ts`); `sidebar/sidebar.tsx:171-176, 579`: pass them and drop the nav row. `app.tsx`: wire `account`, which nothing passes today.
- If the new server has no profile page to open, the GitHub item opens the sign-in panel (`account/sign-in-panels.tsx`); don't port `L:settings/profile.tsx` in this commit.
- Tests: `sidebar/sidebar.test.tsx`: label for signed in, signed out and no account; menu items.

## 23. desktop: the workbench rail is back: cost, context, branch, changes and what to open (lane L, dirty)

**After:** the titlebar's top-right toggle opens the rail legacy had beside the chat (`L:shell/workbench-rail.tsx`): this chat's cost (tooltip with the token breakdown), "42% used" of the context window, the branch with ↑↓ drift, the changes summary that opens Changes, Open Tabs, and "On ⟨folder⟩" with a row per thing to open (Editor, Terminal, Browser, Changes). Collapsed, it is the icon rail. The titlebar's Split Right and Split Down buttons come back with it (`L:shell/titlebar.tsx:210-222, 448-482`).

- Port `workbench-rail.tsx` (`WorkbenchRail`, `CompactRail`, `RailRow`, `StatusRow`) into `apps/desktop/src/renderer/workbench/`, reading usage and context from the chat's snapshot (as `composer/context-meter.tsx` does), git from `workbench/git.ts` and tabs from `workbench/store.ts`. `workbench/workbench-toggle.tsx`, `workbench-stage.tsx`: the rail is what the toggle shows when no tab is open, and `toggle-collapsed` switches it to the icon rail.
- Tests: rail model (which rows for a chat with and without a repository); the toggle shows the rail with no tabs.

---

## Rules for every lane

- Your worktree is `/Users/workgyver/Developer/nyte-lanes/<lane>` on branch `lane/<lane>`. Work only there, with absolute paths. Never edit, stage or commit in `/Users/workgyver/Developer/nyte` (the shared checkout); read it if you need to. Never `stash`, `reset --hard`, `checkout .` or `clean` anywhere.
- First: `pnpm install --frozen-lockfile` in your worktree (it has no `node_modules`).
- One commit per numbered item, message exactly as in the table, in the repo's style (`area: what the user now gets`). No "phase", no WIP commits; amend your own commit if you find a mistake in it. `git add` only the files that commit changes.
- Dirty lanes only: your branch starts with a commit named `baseline: …`. It is other chats' uncommitted work, not yours. Never amend it. `git show --name-status HEAD` at the start lists those files (`A` is a file that doesn't exist upstream yet). Changes to them can't be merged cleanly, so put your work in new files and keep each edit to a baseline file to a few lines of hookup; list those edits in your report.
- Before each commit: `pnpm exec oxlint --type-check <files>` and the tests you touched or added. Once at the end of the lane: the touched packages' whole suites (`pnpm --dir packages/sdk test`, `pnpm --dir apps/desktop test`, `pnpm --dir apps/ios test` when the sdk view or API types change, `go test ./...` in the server packages you touched) and `pnpm check`. Eleven other lanes run on this machine at the same time, so a timeout on a slow test is not your bug: rerun it alone before chasing it.
- Server: read `server/AGENTS.md`. Tests go through the real API on a real socket and never sleep; a test server gets its own home and binary. If you change the API, run `pnpm --dir packages/sdk generate` and commit `server/schema.json` and `packages/sdk/src/server/api.gen.ts` with it. Don't add a database migration unless the commit can't work without one; if you do, say so in your report (the shared checkout has uncommitted migrations whose numbers yours must not take: look in `/Users/workgyver/Developer/nyte/server/store/migrations`).
- Desktop: load the `nyte-design` and `nyte-styles` skills before touching styles; tokens only, a reduced-motion branch for every animation. Port legacy code from `/tmp/nyte-legacy/apps/app/src` (or `git show 8bfed515f1^:apps/app/src/…`) as close to verbatim as the new data allows, and credit nothing: it's this project's own code.
- Hot files several lanes touch: `screens/chat-screen.tsx`, `chat/transcript.tsx`, `composer/composer.tsx`, `packages/sdk/src/view/work-to-messages.ts`, `transcript-turns.ts`, `format.ts`, and the generated `api.gen.ts` / `schema.json`. Put new logic in new files or functions and keep the edit in a hot file to the hookup. Don't reorder, rename or reformat what you don't change.
- No defensive checks for states the code can't reach, no helper used once, no test that restates the code. A test protects a named behaviour a user would notice.
- Never start dev servers or the app. Compare against the mockup scenario by reading its source (`docs/transcript-mockups/*.js`, `notes/*.md`), not by running Nyte.
- Don't stop at a partial result. If something in the plan can't be done as written (the data isn't there, the legacy code doesn't fit), do the closest thing that gives the user the "After", and say what you changed and why.
- Finish with: the commits (hash, message), what each test proves, every file you changed that other lanes are likely to touch, and anything left undone and why.

## Integration

1. Commit 1 on `HEAD`; clean lanes branch from it.
2. In a clean worktree on branch `transcript-stack`, cherry-pick each lane's commits in table order. On a conflict in `api.gen.ts` or `schema.json`, regenerate; in a hot file, keep both hookups. A dirty lane's hunk in a file that only exists in the shared checkout's uncommitted work can't be committed: it stays uncommitted there, listed in the hand-off.
3. After the stack is whole: lint, typecheck and run all four suites on it.
4. Bring the stack into the shared checkout: three-way merge each changed file into the working tree (theirs is the stack, base is the old `HEAD`), run the suites there too, then move `big-refactor-2` to the stack's tip and set the index entries of exactly the stack's files. Other chats' uncommitted work stays uncommitted and untouched.
