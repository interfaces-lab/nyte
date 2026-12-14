# Subagents in the transcript: legacy vs current

Covers delegate cards, follow-up lines (send / read_agent / stop / await), reports, the Agents tray, opening a child, nested agents, run status, step groups and the sidebar.

Path prefixes:
- `L:` = `/tmp/nyte-legacy/apps/app/src/` (legacy renderer)
- `LP:` = `git show 1794a418d1^:packages/plugin/src/client/presentation.ts`, a copy of which is at `/tmp/legacy-presentation.ts` (line numbers are the same). The legacy renderer imports `@nyte-ai/plugin/client/presentation`, and that package lives only in this older commit.
- `LS:` = `git show 1794a418d1^:packages/plugin/src/subagents.ts` (legacy tool definitions)
- `C:` = `apps/desktop/src/renderer/`
- `SDK:` = `packages/sdk/src/`
- `SRV:` = `server/`

None of the Paper reference shots in `apps/desktop/parity/paper/` (chat-01 … chat-09) shows a subagent. That leaves legacy as the only visual reference for this area.

---

## 0. Tokens used by this area, resolved

These are the default gray theme at 1× density. Colours were computed from the ramps in `packages/ui/src/styles/theme.stylex.ts:3-30` through the stairs in `packages/ui/src/styles/roles.stylex.ts:34-39`. They are approximate (≈) because the conversion is lab → oklab → sRGB.

| Token | Value |
|---|---|
| `space.s0_5 / s1 / s1_5 / s2 / s2_5 / s3` | 2 / 4 / 6 / 8 / 10 / 12 px (`--nyte-space-unit: 4px`, packages/ui/src/styles/tokens.stylex.ts:70; schema.stylex.ts:7-12) |
| `control.heightSm` | 24px (36px with a coarse pointer) (tokens.stylex.ts:94) |
| `glyph.xs / sm / md / lg` | 12 / 14 / 16 / 20 px (tokens.stylex.ts:265-268) |
| `type.fontLg / leadingLg` (transcript column is `text.lg`, C:chat/transcript.tsx:228) | 15px / 24px, letter-spacing -0.016em (tokens.stylex.ts:48,55,62) |
| `text.sm` | 12px / 16px |
| `type.fontBase / leadingBase` (tray surface) | 13px / 18px |
| Font | `"InterVariable", "Inter Variable", system-ui` (tokens.stylex.ts:36,41) |
| `radius.indicator` | 4px (tokens.stylex.ts:294) |
| `motion.durationFast` | 100ms; `durationSlow` 200ms; `easeOut` `ease-out`; `easeOutQuint` `cubic-bezier(0.16,1,0.3,1)` (tokens.stylex.ts:81-89) |
| `role.contentPrimary` | ≈ #2c2c2b light / #f0efed dark |
| `role.contentSecondary` | ≈ #494846 / #bcbab6 |
| `role.contentTertiary` | ≈ #66635e / #a19e99 |
| `role.contentQuaternary` | ≈ #83807b / #7d7a75 |
| `role.contentAccent` (gray) | ≈ #5f5e59 / #adaaa5 |
| `intent.primary` (= blue theme + `accent`, packages/ui/src/surface-theme.ts:32-36) | `buttonFill` = blue theme-80 ≈ #3884d2; `contentSecondary` ≈ #2b4a6d / #a0c0e4; `contentAccent` ≈ #3c5f85 / #63afff |
| `intent.warning` (yellow theme + `tinted`) | `contentSecondary` ≈ #714410 / #ffb95d |
| `intent.danger` (red + `danger`, where content-secondary is the accent, roles.stylex.ts:101-104) | ≈ #a63536 / #ff535a |
| Conversation | `rowGap` 8px, `turnGap` 14px, `rowMinHeight` 22px, measure 840px, gutter 16px (C:theme/tokens.stylex.ts:55-60) |
| Tray | radius = card - hairline; `gap` 8px; `paddingInline` 12px; `headerHeight` 36px; `rowHeight` = max(28px, target-min); `rowInset` 6px (C:theme/tokens.stylex.ts:64-72) |
| Focus ring | 1px solid `appearance.focusRing`, offset 0 (`ring`) or -1 (`ringInset`) (packages/ui/src/styles/a11y.stylex.ts:5-18) |
| Shimmer (`activityStyles.shimmer`) | text colour pulses contentSecondary → contentTertiary → contentSecondary over 1.6s ease-in-out, infinite; off under reduced motion (C:chat/shimmer.stylex.ts:4-24 = L:chat/transcript/activity.stylex.ts:6-26) |
| Spinner (`@nyte-ai/ui/spinner`) | 16-frame dithered 5×5 dot disc, 1600ms loop (packages/ui/src/spinner.tsx:10-12) |
| `agent` icon | Central `IconCursorAi`, a cursor with a sparkle (packages/ui/src/glyphs/central.tsx:232) |

---

## 1. LEGACY

### 1.1 Tool definitions, and what the model could call (LS)

| Tool | Args | ToolClass | Result copy |
|---|---|---|---|
| `task` | `prompt, title?, agent?, model?, thinking?, isolation?:"worktree"` | `{kind:"delegate", role:"task", title: args.title ?? null, child:null}` (LS:120-153) | the child's last message, with the worktree described first when isolated (LS:148-151) |
| `create` | the `task` args plus `role?` | `role:"create"` (LS:155-180) | `Started subagent <id>.` (+ worktree). Its description told the model: "Link it in a reply as `[short title](agent:<id>)`" (LS:158) |
| `send` | `session, prompt` | `role:"send", child: session` | `Sent to subagent <id>; it joins the work in progress.` (LS:182-205, 20-25) |
| `await` | `session, timeout?` | `role:"await"` | the report (LS:207-264) |
| `read_agent` | `session` | `role:"read"` | transcript + `Subagent <id> is working.` (LS:266-296) |
| `stop` | `session` | `role:"stop"` | `Stopped 1 run of subagent <id> and withdrew 0 pending messages.` (LS:298-319) |

All six were offered only to top-level chats (`when: topLevel`, LS:321-329). In practice there were no grandchildren, but the UI did render nested rows (see 1.4).

**Title:** the `title` arg ("A short name.", LS:62) named both the child session and the card. A call without one read "Subagent" (`SUBAGENT_TITLE`, LP:534).

### 1.2 Where each call goes in a turn (L:chat/transcript/transcript-presentation.ts:32-108)

- `delegate` role `task` | `create` becomes an `agents` slot. **Consecutive** agents slots merge into one `agents` display part.
- Role `await` is **dropped** from the transcript. It also does not break an open agents run (the `await` case is a no-op).
- Role `send` | `read` | `stop` becomes a `step` slot, so it sits inside the step group as a `SubagentLineView`.
- A blank text message closes an open agents run. Any `part` (canvas, question…) closes everything.
- **Step groups:** delegate lines count as "tools" in the headline: "Ran 2 tools", "explored 3 files, ran 1 tool" (L:chat/transcript/step-group-presentation.ts:173). Agents cards are never inside a group; they split groups. "Worked for 19s" (L:chat/transcript/transcript-presentation.ts:116-118) is the run's duration, and it includes the time spent waiting on subagents.

### 1.3 The agents part, `SubagentGroupView` (L:chat/tools/subagent-call.tsx:318-364, rendered from L:chat/transcript/turn-view.tsx:569-570)

```
div.stack (flex column, min-width 0)                         toolCardStyles.stack
  [only when ≥2 calls]
  div.toolLine (flex, align center, gap 4px, min-h 24px, nowrap)
     span.action  MorphText "Running 3 agents…"   (color --_action = contentSecondary; + shimmer while any is going)
     span.outcome "(1 done)"                     (contentSecondary)
  SubagentCallView × N
```

**Summary copy** (LP:196-216 `agentGroupSummary`):
- some going: title `Running ${total} agents…`; detail `(${total-going} done)` when at least one has ended, otherwise none.
- all ended: title `${total} agents done`; detail `· ${failed} failed` when failed > 0.
- MorphText morphs the title in place. It uses torph with the "classic" plugin; the leave fade is 1/4 of the duration, and the arrival is delayed 1/8 and fades over 1/2 (C:shared/morph-text.tsx:62-105, same component).

### 1.4 One call, `SubagentCallView` → `SubagentRow` (L:chat/tools/subagent-call.tsx:212-316)

```
div.stack
  button[Row.Primary].row.header   (onClick → open child; focus.ring)   ← a plain div until the child id is known
    span.indicator[aria-hidden]  (flex center, 20px wide × 24px tall, padding-inline-start 2px, flex-shrink 0)
       TaskMark(state, unread)
    span.text   (flex column, flex 1 1 0, gap 2px, min-width 0)
       span.titleRow (flex, align center, gap 6px)
          span.title  truncate, contentPrimary      "Compare subagent rows"
          span.model  truncate, flex-shrink 2, contentSecondary   "Claude Sonnet 4.5"     (SubagentModel, 179-187)
       span.status (flex, contentSecondary; + intent.warning when state=waiting)
          TextRoll(text = live activity ?? words, itemStyle = shimmer when working)
  div.nested (flex column, margin-top 10px)       ← only when the child has its own children
     SubagentRow × k   (.nestedRow: padding-block 2px, padding-inline-start 12px)
```

`.row` is: flex, align-items flex-start, gap 8px, width 100%, min-height 24px, padding 0, text-align start (66-68). `.header` adds padding-block 6px (69). A single card is therefore 6 + 24 + 2 + 24 + 6 = **62px** tall.

**State.** Taken from the child's background item when there is one, otherwise from the call (230). `words` is `"Starting up"` while no child task exists yet and the call is running, otherwise `taskLabel(state)` (229).

| state | TaskMark (L:components/task-mark.tsx) | status words (LP:171-178) |
|---|---|---|
| working | Spinner 16px, `intent.primary` + contentSecondary | `Working`, or the **live activity** (below), shimmering |
| retrying | Spinner, `intent.warning` | `Retrying` |
| waiting | `bubble-question` filled 14px, `intent.warning` + contentSecondary (amber) | `Needs attention` (amber text) |
| background | `layers` 14px, contentSecondary | `Working in the background` |
| failed | `warning` filled 14px, `intent.danger` | `Failed` (text stays contentSecondary) |
| done | nothing, or an 8px pill dot in contentAccent (blue) when **unread** | `Done` |

**Live activity, i.e. following a running subagent** (L:data/sessions.ts:31-52, L:data/session-activity.ts:79-113). The parent subscribed to the working child's chat store and showed what the child was doing right now:
- running tool: `${toolVerbs.running} ${toolDetail}`, e.g. `Reading transcript.tsx`, `Running pnpm --dir apps/desktop test`, `Editing subagent-call.tsx`, `Searching web`
- streaming thinking: `Thinking`
- streaming text: `Writing a response`
- the child itself awaiting a grandchild: `Waiting on <grandchild name>`
- idle: falls back to the state words.

**TextRoll** (L:components/text-roll.tsx:8-80) animates each change. The new text slides in from below (translateY(100%+1px) → none, opacity 0 → 1) while the old one slides up and out, 200ms `cubic-bezier(0.16,1,0.3,1)`. Each text is held at least **1200ms**. A 6px top/bottom gradient mask applies while rolling. Under reduced motion it does not animate.

**Unread** comes from the window's unread set (227). It only ever shows as the dot in the done state.

**Click** opens the child with `windowTabs.openChat(child, "next-to-parent")` (144-146). That pins the parent tab, opens the child as a **preview tab right after it** and activates it (L:tabs/model.ts:327-366). The keyboard path is the same: it is a `<button>`, so Tab focuses it and Enter or Space opens.

### 1.5 Follow-up lines: send / read_agent / stop, `SubagentLineView` (L:chat/tools/subagent-call.tsx:366-440)

These are shown inside step groups (L:chat/tools/tool-call.tsx:35-36).

```
div.toolLine [+clickable when expandable or child known] [+dimmed when stopped]
  (verb) MorphText "Messaged"   (shimmer while running; it is a hidden Collapsible.Trigger with tabIndex -1 when expandable)
  span.details.detailsRow (gap 4px)
     button[Row.Primary].agentButton  (underline on hover/focus; colour transition 100ms ease-out, 0s on enter)
        span.agentIcon (1em box, vertical-align -0.0714em, margin-inline-end 0.2857em) Icon agent sm(14px)
        "Compare subagent rows"         ← task?.title from the child task lookup
  (noun when there is no verb)
  ToolOutcome "· Failed" / "· Stopped" / "· Blocked" / "· Interrupted"
  Collapsible.Trigger[aria-label "Show result"] → Chevron xs   (opacity 0, 1 on hover/focus/open)
Collapsible.Panel[role=region, aria-label "Result"]
  div[data-nyte-scrollport] max-height 280px, padding-block 2px, overflow-y auto, contentSecondary, pre-wrap
```

Verbs (LP:622-629):

| role | running | past | noun |
|---|---|---|---|
| task | Delegating | Delegated | agent |
| create | Creating | Created | agent |
| send | Messaging | Messaged | message |
| await | Waiting on | Waited on | wait |
| read | Reading transcript | Read transcript | transcript |
| stop | Stopping | Stopped | stop |

Line colours: `--_action` is contentSecondary and goes to contentPrimary on hover; `--_details` is contentTertiary and goes to contentSecondary on hover (same values as C:chat/tools/tool-line.tsx:39-96).

### 1.6 Reports arriving later, `SubagentReportLine` (L:chat/tools/subagent-call.tsx:451-508)

A background child's report came back as a user message with `source {kind:"child", session, end:"completed"|"stopped"|"failed"}`. The schema is `git show 1794a418d1^:packages/schema/src/messages.ts:101-106`. The legacy renderer drew it as **one line, not a bubble** (L:chat/transcript/transcript-row-views.ts:134-150, L:chat/transcript/turn-view.tsx:487-512):

```
div.toolLine [+clickable]
  span.action (+ intent.danger when failed) MorphText "Done" | "Failed"     (stopped → "Done")
  span.details > button.agentButton  [agent icon] "Prototype report row"   (click → open the child, next-to-parent)
  [held] span.outcome intent.warning "· Held until your next message"
```

- The report text itself is **not shown**. You read it by opening the child.
- The movement spec says reports do not stick to the top of the view: L:chat/transcript/transcript.md:44 ("Reports from agents and jobs, and late answers to questions, don't stick") and L:chat/transcript/transcript-rows.ts:215-217 (`sticksToTop` excludes reports).
- A report still queued or held (a prompt row) is wrapped in `liveTurnStyles.root` (flex column, gap 8px).
- `held`: after the owner stops the parent, reports wait and do not wake it. The line then reads `· Held until your next message`, and held reports do not make the chat read as working (L:chat/transcript/transcript-rows.ts:189-208).

### 1.7 Markdown citations `[title](agent:<id>)`, `SubagentCitation` (L:chat/tools/subagent-call.tsx:510-612, provided at L:chat/chat-scope.tsx:4-16)

- The link is in `intent.primary` with the prose link style. A leading 12px icon shows the `agent` icon when done, otherwise the TaskMark. Clicking opens the child next to its parent.
- Hover shows a PreviewCard after a **400ms delay**, placed below and aligned to the start, max width `min(280px, available)`, `text.sm`, flex column, gap 6px:
  1. the title in weight 500
  2. a grid row `16px | 1fr`, gap 8px, contentSecondary: the `git-branch` icon + worktree branch, or the `folder` icon + folder name; the full path is the `title` attribute
  3. the model icon + `"<Model> <Thinking>"`, e.g. "Claude Sonnet 4.5 High"

### 1.8 Agents tray (L:chat/trays/agents.tsx:29-87, L:chat/trays/task-list.tsx, L:chat/session-conversation.tsx:285-519)

- **Pill** above the composer: an outline pill, size sm, containing the `agent` icon, the count (tabular-nums), and a group TaskGlyph when the group mark isn't done. `aria-description` is `"Agents, 2 active, 1 done"`, and `aria-expanded` is set.
- **List** (TaskList): rows are a TaskGlyph followed by the title. Ended rows use contentSecondary.
  - Ended glyphs: done ✓ `circle-check` (tertiary) or failed `circle-x` (danger). Not ended: TaskMark.
  - The **unread dot** shows for done children (L:chat/trays/task-list.tsx:169,205).
  - Row actions: a live row gets a ghost `square` "Stop <title>" button; an ended one gets an `eraser` "Clear <title>" button.
  - Once a section has 2 or more items (BULK_MIN 2), it gets a header: "Running N" with a "Stop All" ■ button, armed on the first click as danger solid "Stop N?" and fired on the second (Escape or blur disarms). The other header is "Finished N" with "Clear All".
  - Row moves use a spring of 0.3s with bounce 0, and fades take 150ms. The armed label swaps with y ±4px and blur(2px) on a 0.25s spring.
  - Sort order: waiting first, then going, then ended; newest first within each (L:chats/tasks.ts:114-132).
- **Picking a row opens a detail view inside the tray** (L:chat/trays/agents.tsx:58-83). The tray grows to `height: 70dvh; min-height: 220px` (task-list `styles.detail`).
  - Header: ← "Back to agents" | the title | ■ "Stop <title>" while live | ⤢ `expand` "Open as full chat" (closes the tray and opens the child next to its parent) | × "Close agents".
  - Body: the child's whole conversation, `SessionConversation presentation="tray"` (L:chat/session-conversation.tsx:487-496).
  - **The composer now talks to the child**: its placeholder becomes `Message <title>` (L:chat/composer/composer.tsx:259,435) and sends to the child's session.
- Stop failure shows a `Tray.Card` reading "Couldn’t stop the agent. Try again."
- Tray motion: enters with y 4 → 0 and scale 0.99 → 1 over 150ms, ease `[0.16,1,0.3,1]`; exits the reverse. Escape closes it and focus goes back to the composer.

### 1.9 Run status, and the sidebar

- The live row shows `Waiting on <name>` only while an **`await`** call runs (`awaitedChild`, L:data/session-activity.ts:79-86; L:chat/transcript/live-turn.tsx:33-58). A waited `task` call shows no live label (the row stays an invisible placeholder), because its card already says it.
- Sidebar: subagents are not listed (`parent === null` filter, L:chat-list/session-view.ts:224,239).
  - The parent's mark: `rowMark` (LP:320-328) gives the own run first, then waiting background, then failed, then background ⇒ `layers` "Working in the background". `attentionMark` (LP:449-457) adds that **a run waiting on a subagent while a subagent waits on the owner reads "waiting"**.
  - Second line: `backgroundLabel` gives "Needs attention in the background" or "N working in the background" (LP:330-335; L:chat-list/rows.tsx:434-442).
- A subagent's question, approval or secret was answered **from the parent**: the parent's trays showed it with "Asked by [<child title>]" as a link that opens the child (L:chat/trays/asks.ts:13-41, L:chat/trays/questions.tsx:146-165, approval-tray.tsx:108, secrets.tsx:140).
- Subagent chats: Pin / Archive / Delete were disabled, with titles "Subagent chats can't be pinned" / "…archived" / "…deleted" (L:components/chat-menu.tsx:27-70). The "Back to parent chat" ← button sat in the titlebar.
- Notification setting: "Include subagent chats", described as "Chats an agent starts to delegate work" (L:settings/notifications.tsx:84-86,196-198).

---

## 2. CURRENT

### 2.1 Tools (SRV:broker/broker.go:127-131, SRV:broker/tools.go:21-288)

| Tool name | Input | Maps to ToolClass role (SDK:view/work-to-messages.ts:195-210) | Result copy |
|---|---|---|---|
| `delegate` | `task, model?, background?, isolated?` (tools.go:21-26) | `background:true` → `create`, else `task` | waited: the report; isolated adds "Applied its changes to N files here: a, b." / "It changed no files." / "Left alone, because they changed here meanwhile: …" (tools.go:59-82). Background: `Started in chat_…. Its report will arrive as a message.` / `…working in a copy of the folder at <path>. Its report will arrive as a message; its changes stay in the copy.` (tools.go:48-53). Errors: `Couldn't start the other agent: …`, `Couldn't make a copy of the folder for the other agent: …`, `task is empty; say what the other agent should do` |
| `send` | `chat, text` | `send` | `Sent to chat_…. Its report will arrive as a message, or take it with await.` (tools.go:196-201) |
| `await` | `chat, timeout?` | `await` | the report, or `chat_… is still working. Its report will arrive as a message.` (tools.go:208-217) |
| `read_agent` | `chat` | `read` | `→ name {input}` / `← name (ok): …` / `user: …` lines, last 64 KB (tools.go:228-250) |
| `stop` | `chat` | `stop` | `Stopped chat_….` / `chat_… wasn't working.` (tools.go:279-288) |

- **There is no `title` input.** The child is titled `titleFrom(task)`: the first line, cut to 60 runes + "…" (SRV:chats/delegate.go:37, SRV:chats/entries.go:321-327). Children can't be renamed by an engine (SRV:chats/title.go:31).
- The call's ToolClass `title` is the first line of `input.task`, **not clipped** (SDK:view/work-to-messages.ts:203-208).
- Children inherit `parent.Tools`, so nested subagents are possible (SRV:chats/delegate.go:42).
- A report is enqueued to the parent as a **steer item with `From: child`** (SRV:chats/delegate.go:123-144). The parent dispatches it as a user message; if the parent is idle it starts a new run, so it becomes a new **turn** with `from`.
- "A stopped subagent sends no report"; one stopped because the parent is stopping reports into the parent's held inbox (SRV:chats/delegate.go:119-132).

### 2.2 Placement in a turn

`transcriptSlot` / `displayTranscriptParts` are a verbatim port (SDK:view/turn-parts.ts:28-85). The only change is that the `QUESTION_TOOL` special case was dropped. Step-group counting is the same (SDK:view/group-headline.ts:167). `TurnPart` renders `agents` with `<SubagentGroupView messages parent={scope.chatId}>` (C:chat/transcript.tsx:136-137). `send`/`read`/`stop` lines go through `ToolCallView` → `SubagentLineView` (C:chat/tools/tool-call.tsx:27-28).

### 2.3 `SubagentGroupView` / `SubagentCallView` / `SubagentRow` (C:chat/tools/subagent-call.tsx:237-392)

The DOM, styles and summary copy are a verbatim copy of legacy (styles at 98-182 match L:57-142; `agentGroupSummary` at 76-96). Differences:

- **No model name** in the title row (264-267; `SubagentModel` is gone).
- **Status line** is a static `<span truncate + shimmer>{words}</span>` (223-235): no live activity and no TextRoll.
- State: `taskStateForChat(row, blocked)` when the child's `ChatsRow` is known, otherwise `toolTaskState(toolStatus(call))` (256; SDK:view/tasks.ts:60-71).
- Child rows come from `useChildRows(parent)`. That merges `chats.watch` rows (children only **while their run goes**) over a `chats.list{parent}` fetch, refetched whenever a going child appears, settles or is renamed (SDK:react/use-child-rows.ts:10-51). The card matches a row by `toolClass.child` = `step.child` (310-312).
- `unread` is `row.unread` (255).
- The click calls `Subagents.open(child, parent, row)` (277-284), which goes to `openChild` → `openChat(child, "permanent")` (C:app.tsx:323-326). The parent link is the titlebar ← "Back to parent chat" (C:shell/titlebar.tsx:31-46,94-97). The row gets `data-subagent-row={id}`.
- Nested rows: `SubagentNestedRows` calls `useChildRows(child)` for **every** card, which means one `chats.list{parent: child}` per card (288-308).
- TaskMark colours changed (C:shared/task-mark.tsx:24-43): the spinner is `role.buttonFill` (≈ #3884d2 under intent.primary), not contentSecondary; the waiting icon is `contentAccent` with **no intent.warning**; the unread dot is `buttonFill`. These may be Paper-driven (the Paper sidebar shows a blue unread dot). Verify before reverting.
- Copy changes (SDK:view/task-state.ts:3-21): waiting → `Waiting for you` (was "Needs attention"); background → `Running in background` (was "Working in the background").

### 2.4 `SubagentLineView` (C:chat/tools/subagent-call.tsx:394-474)

The DOM is the same as legacy. The label is `childTitle(undefined, toolClass.title)` (411-412). For send / read_agent / stop, `title` is null (their input has no `task`, and the server label is `"send chat_…"`, SRV:chats/turns.go:176-201), so **every line reads "Messaged [agent] Subagent"**. The click opens the child.

### 2.5 Reports

- **Landed report:** `ChatsTurn.from` is set, but the turn renders a normal `UserMessageView` bubble with the **full report text** (C:chat/transcript.tsx:291-305).
  - `from` only turns editing off (303) and keeps it out of prompt recall (SDK:view/prompt-history.ts:108).
  - The bubble is `userSticky` (position sticky, top 0; C:chat/user-message.stylex.ts:65-70), clamped to 3.5 lines with "Show More".
- **Pending or held report:** the inbox `StoreItem` has `delivery:"steer"` and `from`, so it renders as a pending user bubble among the `steeredRows` (C:chat/transcript.tsx:185-193; C:screens/chat-screen.tsx:246-248). `StoreItem.held` is ignored.
- `SubagentReportLine` was **not ported**.

### 2.6 Citations

`AgentCitationContext` still exists in C:shared/prose.tsx:157-164,285-295, but **nothing provides it**, so `[x](agent:chat_…)` renders as plain text. The delegate tool description no longer asks the model to link.

### 2.7 Agents tray (C:chat/trays/agents.tsx:22-63, C:chat/trays/task-list.tsx)

- `task-list.tsx` is legacy verbatim, with two exceptions: the **unread dot is removed** (218-222 pass no `unread`), and `stopped` is passed only for jobs (221), as in legacy.
- `onPick` closes the tray and opens the child in a tab (56-59). There is **no detail view** and no `Message <title>` composer. This was deliberate in 0d47299a19 (see the agents.tsx:18-21 comment).
- `stopChat` calls `chats.read`, then `runs.stop` on the going run (C:screens/chat-screen.tsx:342-346).
- The children list is `describeChildren(useSubagentRows(...))`, which leaves side chats out (SDK:view/tasks.ts:34-58).
- The pills row is flex-wrap, column gap 6px, row gap 8px (C:screens/chat-screen.tsx:126-134).

### 2.8 Run status, sidebar, asks

- The live row: `waitingLabel(run.waiting, runningTasks)` (SDK:view/transcript-turns.ts:72-111).
  - `run.waiting = {on:"subagent", chat, title}` comes from server waits. Both a waited `delegate` (SRV:chats/delegate.go:65) and an `await` (SRV:chats/subagents.go:83) set it. Only the **first** waited child is named (SRV:chats/watch.go:186-213).
  - The label is suppressed when that child's running role-`task` call already has a card. Result: `Waiting on <title>` only for `await`, which matches legacy.
- Parent row in the sidebar (C:sidebar/sidebar.tsx:498-517): `rowMark(own, backgroundByParent(...))` (SDK:view/row-mark.ts:22-53). There is no "waiting on a child that waits on you" rule, so the parent shows a spinner. `askByChatId` is keyed by the asking chat only (C:app.tsx:115-131).
- Asks: the parent's cards only use records where `record.chat === chatId` (C:screens/chat-screen.tsx:313-320,372-375). `QuestionCard` always says "Asked by this chat" (C:chat/question-card.tsx:135). `SDK:view/open-asks.ts:19-37` already merges subagent asks but is unused.
- `taskStateForChat` reads `chat.waiting > 0` as "waiting" (SDK:view/format.ts:76). The server's `waiting` is the **inbox count** (SRV:chats/chats.go:121; migrations `(SELECT count(*) FROM inbox …) AS waiting`).
- The tab menu offers "Pin Chat" for subagents too (C:shell/tab-strip.tsx:84-90). There is no notification setting UI for `notifications.subagents` (SDK:view/attention.ts:13-50).

---

## 3. REGRESSIONS

1. **Reports render as big sticky user bubbles.** The user sees the child's whole report in a prompt bubble that sticks to the top on scroll and starts what looks like a new user turn. Legacy showed one line, "Done [agent] Prototype report row".
   - Legacy: L:chat/tools/subagent-call.tsx:451-508, L:chat/transcript/turn-view.tsx:487-512, L:chat/transcript/transcript-row-views.ts:134-150, L:chat/transcript/transcript.md:44, L:chat/transcript/transcript-rows.ts:215-217.
   - Current: C:chat/transcript.tsx:291-305.
   - Cause: renderer (the report line wasn't ported), plus data (no `end`, see §4).
   - Fix: when `turn.from !== undefined`, render a non-sticky report row (`Done`/`Failed` + agent link to `from`) instead of `UserMessageView`. Take the state from the child row's status, or better, from a server-provided outcome.

2. **Pending or held reports show as pending user bubbles, with no "· Held until your next message".**
   - Legacy: L:chat/tools/subagent-call.tsx:501-505; L:chat/transcript/turn-view.tsx:513.
   - Current: C:chat/transcript.tsx:185-193 renders every steer item, including `from` items, as `UserMessageView pending`. `StoreItem.held` (SDK:server/api.gen.ts:885-893) is unused.
   - Cause: renderer.
   - Fix: map `item.from` to the report line wrapped in `liveTurnStyles.root`. When `item.held` (or `ChatHeader.held`) is set, append the amber held suffix.

3. **You can't follow a running subagent.** Its card says a static, pulsing "Working" instead of what the child is doing ("Reading transcript.tsx", "Thinking", "Writing a response", "Waiting on …"), and the text no longer rolls.
   - Legacy: L:chat/tools/subagent-call.tsx:189-210, L:data/sessions.ts:31-52, L:data/session-activity.ts:88-113, L:components/text-roll.tsx.
   - Current: C:chat/tools/subagent-call.tsx:223-235.
   - Cause: data (`ChatsRow` carries no activity) and renderer (TextRoll not ported).
   - Fix: for working child rows, subscribe to the child's `turns.watch` and use the latest turn's `work.last` ("its latest call as a line", SRV:chats/chats.go:236) plus `live.items` thinking/text. Alternatively add an `activity` string to `ChatsRow`. Then port `TextRoll` (hold 1200ms, 200ms easeOutQuint).

4. **The model name is missing beside the subagent title.**
   - Legacy: L:chat/tools/subagent-call.tsx:179-187,239.
   - Current: C:chat/tools/subagent-call.tsx:264-267.
   - Cause: renderer. `ChatsRow.model` exists (api.gen.ts:308-330).
   - Fix: render the catalog display name of `row.model` in `.model` (contentSecondary, flex-shrink 2, truncate).

5. **Subagent names are the first line of the task, and the name changes under you.**
   - Before the row arrives, the card shows the whole unclipped first line, e.g. "Context: Nyte is a desktop chat/agent app. The desktop UI was…". Then it snaps to the row's 60-char "…" version.
   - Legacy: LS:62,125,160 (a `title` arg, "A short name.").
   - Current: SDK:view/work-to-messages.ts:203-208; SRV:chats/delegate.go:37; SRV:broker/tools.go:21-26 (no title field).
   - Cause: server data shape.
   - Fix: add an optional `title` to `delegateInput` and use it for `Chat.Title` and the step input. In the sdk, clip `toolClass.title` with the same 60-char rule so the card doesn't jump.

6. **send / read_agent / stop lines all say "Subagent".**
   - Legacy: L:chat/tools/subagent-call.tsx:381-384 (`task?.title`).
   - Current: C:chat/tools/subagent-call.tsx:411-412.
   - Cause: renderer.
   - Fix: look up `useChildRows(parent)` by `toolClass.child` and use `row.title`. The child id is in `step.child` / `input.chat`.

7. **`[title](agent:chat_…)` links render as plain text, with no hover card.**
   - Legacy: L:chat/chat-scope.tsx:4-16; L:chat/tools/subagent-call.tsx:510-612.
   - Current: C:shared/prose.tsx:163-164; there is no provider anywhere under C:.
   - Cause: renderer, and the server prompt (the delegate description no longer asks for links, SRV:broker/broker.go:127).
   - Fix: port `SubagentCitation` and provide `AgentCitationContext` in `ChatTranscript`. Add "Link it in a reply as [short title](agent:<id>)" to the delegate description. The hover card needs a folder/branch and model; thinking isn't on `ChatsRow` (§4).

8. **The Agents tray's inline view is gone.** Picking an agent jumps to a new tab, and the composer can't message the agent from the parent.
   - Legacy: L:chat/trays/agents.tsx:58-83, L:chat/session-conversation.tsx:479-519, L:chat/composer/composer.tsx:259,435.
   - Current: C:chat/trays/agents.tsx:18-21,56-59 (deliberate in 0d47299a19).
   - Cause: renderer, by decision.
   - Fix: decide with the owner. Restoring it means a tray detail with Back / Stop / "Open as full chat" / Close, the child transcript at 70dvh, and the composer placeholder "Message <title>" sending to the child. `TaskTray` still supports `detail` (C:chat/trays/task-list.tsx:384-390,473-495).

9. **Tray rows lost the unread dot for finished agents.**
   - Legacy: L:chat/trays/task-list.tsx:169,205.
   - Current: C:chat/trays/task-list.tsx:218-222.
   - Cause: renderer.
   - Fix: add `unread` to `ChildTask` from `row.unread` (SDK:view/tasks.ts:41-58) and pass it to `TaskGlyph`.

10. **Opening a child makes a new permanent tab each time** instead of a preview tab right after the parent.
    - Legacy: L:chat/tools/subagent-call.tsx:144-146, L:tabs/model.ts:327-366.
    - Current: C:app.tsx:323-326 (no "next-to-parent" intent in C:shell/tab-state.ts:93).
    - Cause: renderer.
    - Fix: add a "next-to-parent" intent that keeps the parent tab and opens the child as a preview after it.

11. **A subagent with a queued message shows amber "Waiting for you" even though nobody asked anything.** The same happens to a parent with a pending report in its inbox, in the sidebar.
    - Current: SDK:view/format.ts:76 (`chat.waiting > 0`) vs SRV:chats/chats.go:121 (`waiting` = inbox count).
    - Cause: sdk view logic.
    - Fix: drop the `waiting` count from `taskStateForChat`. "waiting" should come only from blocked activity records.

12. **A subagent's question or approval isn't shown in the parent.** You have to notice the amber row and open the child. Legacy answered it from the parent with "Asked by [Child title]".
    - Legacy: L:chat/trays/asks.ts:13-41, L:chat/trays/questions.tsx:146-165, approval-tray.tsx:108, secrets.tsx:140.
    - Current: C:screens/chat-screen.tsx:313-320,372-375; C:chat/question-card.tsx:135.
    - Cause: renderer. `SDK:view/open-asks.ts:19-37` already exists.
    - Fix: build `chatActivities` with `openAsks(records, chatId, childIds)` and show the origin link.

13. **In the sidebar, a parent stuck on a subagent's question shows a spinner, not the waiting mark or the ask line.**
    - Legacy: LP:449-457 (`attentionMark`).
    - Current: SDK:view/row-mark.ts:45-53, C:sidebar/sidebar.tsx:498-517, C:app.tsx:115-131.
    - Cause: sdk view logic.
    - Fix: when the own run is working with `run.waiting.on === "subagent"` (or any child blocked) and background waiting > 0, return "waiting" and use the child's ask label.

14. **A background agent's card can flash "Done" before it shows "Working"** (likely; verify).
    - The `create` call settles OK right away, so `toolTaskState(success)` gives "done" until the child row lands from `chats.watch` or `chats.list` (C:chat/tools/subagent-call.tsx:256; SDK:view/tasks.ts:60-71).
    - Legacy read synchronous background items (L:chats/tasks.ts:91-104).
    - Cause: data timing.
    - Fix: while there is no row and the role is `create` with outcome ok, treat the state as "working" with "Starting up".

15. **Copy and colour drift in task states** (verify against Paper before changing).
    - "Needs attention" → "Waiting for you"; "Working in the background" → "Running in background"; "Needs attention in the background" → "Waiting for you in the background" (LP:171-178,330-335 vs SDK:view/task-state.ts:3-21, SDK:view/row-mark.ts:81-86).
    - The waiting icon lost its amber, and the spinner and dot moved from contentSecondary/contentAccent to buttonFill (L:components/task-mark.tsx vs C:shared/task-mark.tsx:24-43).

16. **Subagent chats can be pinned** from the tab menu, and nothing explains it.
    - Legacy: L:components/chat-menu.tsx:27-70.
    - Current: C:shell/tab-strip.tsx:84-90.
    - Cause: renderer.
    - Fix: disable the item when `chat.parent` is set, with a tooltip.

17. **Every card fetches `chats.list` for its own children** (perf, not visual): C:chat/tools/subagent-call.tsx:288-308. Fix: read grandchildren from the parent's single listing, or only fetch when `chats.watch` shows a row whose parent is that child.

Not regressions, but useful to know:
- A stopped child still reads ✓ Done, as in legacy. `ChildTask.stopped` (SDK:view/tasks.ts:25-26) could drive the ⊘ `circle-ban` "Stopped" glyph that jobs already get (C:chat/trays/task-list.tsx:105-135).
- The `background` state can't happen for children, because `jobChatIds` isn't passed in the subagent context (C:chat/tools/subagent-call.tsx:256).

---

## 4. DATA

What this UI renders from:

| Shape | Fields used | Where it comes from |
|---|---|---|
| `ChatsStep` (SDK:server/api.gen.ts:350-373; SRV:chats/work.go:32-54) | `name` (`delegate`/`send`/`await`/`read_agent`/`stop`); `label` (`"delegate: <task>"`, SRV:chats/turns.go:192-193; `"send chat_…"`); `tool {kind:"delegate", title:"Delegate"/"Send"/"Await"/"Read agent"/"Stop agent"}`; `input` (≤2 KB, so a long `task` drops out and the title falls back to `label`); `child`, set the moment the call calls `delegatedTo` (SRV:chats/calls.go:232-242, work.go:191,206); `result`, `outcome` (`ok`/`error`/`stopped`/`unknown`), `text` (2 KB of the result) | `work.watch` / `work.list` |
| `ChatsLiveItem` (api.gen.ts:237-246) | tool items with `name`, `input` and **no child** | `turns.watch` `live` |
| `ChatsRow` (api.gen.ts:308-330) | `id, title, parent, status, waiting` (inbox count!), `unread, side, retrying, model, started_at, error, failure, updated_at` | `chats.watch` (children only while their run goes, up to 50) and `chats.list{parent}` (all children, 50/page) (SRV:chats/chats.go:230-231) |
| `ChatsRunView.waiting` (api.gen.ts:330-345, 420-424) | `{on:"subagent", chat, title}`, the first child waited on | `turns.watch` runs (SRV:chats/watch.go:186-213) |
| `ChatsTurn.from` (api.gen.ts:384-396; SRV:chats/turns.go:55) | the turn opened by a child's report | `turns.watch` |
| `StoreItem` (api.gen.ts:885-893) | `delivery:"steer", from, held, text` (clipped) | `turns.watch` `inbox` |
| `ChatHeader.held` (SRV:chats/watch.go:40) | the parent is holding its inbox after a Stop | `turns.watch` `chat` |
| `ActivityRecord` with `state:"blocked", chat: <child>` | the child's asks | the activity feed |

What legacy relied on that the new server doesn't provide:

1. **The report's outcome on the message**: `MessageSource {kind:"child", session, end}` (`git show 1794a418d1^:packages/schema/src/messages.ts:101-106`). Now there is only `from`. The child row's `status` is its *latest* run, which may not be the run that wrote this report (after a `send`). **Ask:** add `report: {end: "completed"|"stopped"|"failed"}` to `ChatsTurn` and `StoreItem`.
2. **A short title**: the `title` arg (LS:62). **Ask:** add it to `delegate` (§3.5).
3. **Live activity per child**: the child's `SessionView.activity`. **Ask:** an `activity` line on `ChatsRow`, or the client watches each working child's `turns.watch` and reads `work.last`.
4. **Synchronous background items** `{kind:"child", id, title, state, startedBy: CallId}` in the parent view (`git show 1794a418d1^:packages/schema/src/runs.ts:86-92`). Now the client merges two feeds by `step.child`, and before `delegatedTo` there is no link from call to child.
5. **The child's thinking level, and whether it is isolated**: legacy had the configuration choice and `location.worktree.branch` for the citation card. `ChatsRow` has `model` and `folder` (the copy's path is under `<server dir>/worktrees/<uuid>/<repo>`, SRV:workspace/isolate.go:48-49). There is no `thinking`, no `isolated` flag and no branch.
6. **Held reports**: legacy `view.reportsHeld`. Now there is `StoreItem.held` / `ChatHeader.held`. These exist but are unused.
7. **The `agent:` link instruction in the tool description** (LS:158).

---

## 5. MOCKUP SCRIPT

Shared frame: the chat column (840px measure, 16px gutter, 15/24 Inter), parent tab "Audit transcript regressions", composer below. Render each state in light and dark. Where legacy and current differ, show both side by side.

Sample parent prompt: "Audit the transcript UI against the legacy renderer and list every regression, one agent per area."

1. **One waited delegate, starting.**
   - A step group "Explored 3 files" sits above.
   - The card has a spinner. Title: "Compare subagent rows in legacy and current" (legacy short title: "Subagent rows"). Status: "Starting up", shimmering.
   - Show the current title jump: first the unclipped line "Context: Nyte is a desktop chat/agent app. The desktop UI was recently ported onto a new Go server…", then "Context: Nyte is a desktop chat/agent app. The desktop UI was…".
2. **The same card, working, with the following text rolling** (legacy).
   - Status sequence, each held ≥1.2s: "Reading subagent-call.tsx" → "Reading tool-line.tsx" → "Thinking" → "Running rg -n delegate packages/sdk/src/view" → "Writing a response".
   - Model "Claude Sonnet 4.5" beside the title.
   - Current shows a static "Working".
3. **Three parallel agents.**
   - Summary line: "Running 3 agents…" (shimmer) → "Running 3 agents… (1 done)" → "Running 3 agents… (2 done)" → "3 agents done" → variant "3 agents done · 1 failed".
   - Rows:
     - "Step groups" — Done; unread dot after 41s
     - "Composer queue" — Working: "Editing composer-queue.tsx"
     - "Scroll anchoring" — Failed (warning icon, red)
4. **An agent waiting for you.**
   - Row "Audit lint rules", bubble-question icon, "Needs attention" / "Waiting for you" in amber.
   - Legacy: the parent's question card reads "Which lint preset should I keep? — Asked by [Audit lint rules]" with choices "Keep oxlint strict", "Relax no-direct-effect".
   - Current: no card in the parent.
   - Sidebar: the parent row shows the waiting mark + "Needs attention in the background" (legacy) vs a spinner (current).
5. **A background delegate.**
   - Step: background, isolated. Card "Prototype report row in a worktree".
   - Current: the possible "Done" flash, then Working.
   - The live row below is hidden while the parent keeps working: "Explored 2 files, ran 1 command".
6. **The report arrives later, parent idle.**
   - Legacy: one line, "Done [agent] Prototype report row in a worktree", then the parent's new response "The prototype keeps the line non-sticky…" and "Worked for 12s".
   - Current: a sticky bubble holding the report: "Built the report row in /Users/me/.nyte/worktrees/0198…/nyte/apps/desktop/src/renderer/chat/report-line.tsx. It renders Done or Failed, the agent link and the held suffix. Tests: pnpm --dir apps/desktop test report-line (3 passed)." (clamped to 3.5 lines, "Show More").
7. **The report arrives while the parent is running.**
   - Legacy: the report line inside the turn, wrapped.
   - Current: a pending steered bubble at the end, then it lands as a new turn.
8. **A held report after Stop.**
   - The owner presses Stop; the background child stops with it.
   - Legacy line: "Done [agent] Prototype report row · Held until your next message" (amber suffix).
   - Current: a pending bubble with no hint.
9. **A failed report.** "Failed [agent] Scroll anchoring" (red verb). The report text ends with "Failed: provider overloaded (529)".
10. **Follow-up lines inside step groups:**
    - "Messaged [agent] Composer queue" (current: "… Subagent")
    - "Read transcript [agent] Composer queue" ▸ expands to the transcript ("→ read {"path":"…"}", "← read (ok): …")
    - "Stopped [agent] Scroll anchoring"
    - Running: "Messaging [agent] Composer queue", shimmering
    - Error: "Messaged [agent] Subagent · Failed" with the output "Couldn't send: chat_0198… isn't a subagent of this chat; give the ID delegate answered with".
    - Group headline: "Ran 3 tools".
11. **Await.** Nothing is drawn for the call. The live row reads "Waiting on Composer queue", shimmering. A timeout result "chat_0198… is still working. Its report will arrive as a message." arrives later.
12. **Nested agents.** Card "Port step groups", with nested rows (12px indent, 10px gap): "Headline copy" (Working), "Timer rules" (Done, unread dot).
13. **A failure to start.** Card "Subagent" with the warning icon and "Failed". The result is "Couldn't make a copy of the folder for the other agent: the repository has no commit yet, and a work tree starts from one".
14. **The Agents tray.**
    - Pill: [agent] 4 + spinner glyph.
    - Open list:
      - Running 2 [Stop All]: "Composer queue" ■, "Audit lint rules" (waiting) ■
      - Finished 2 [Clear All]: ✓ "Step groups" (unread dot, legacy), ✗ "Scroll anchoring"
    - Arm Stop All → "Stop 2?" in danger.
    - Legacy detail: header ← | "Composer queue" | ■ | ⤢ | ×, the child transcript, composer placeholder "Message Composer queue".
    - Current: the tab opens instead.
    - Error card: "Couldn’t stop the agent. Try again."
15. **A citation in the reply.**
    - Text: "I split the work: [Step groups](agent:chat_…) finished, [Composer queue](agent:chat_…) is still going."
    - Legacy: links with an icon or TaskMark. Hover after 400ms shows a card with "Composer queue", "git-branch nyte-report-row" (or "folder nyte"), "Claude Sonnet 4.5 High".
    - Current: plain text.
16. **The child tab.**
    - Opened from a card: titlebar ← "Back to parent chat"; tab title "Compare subagent rows…".
    - Legacy: a preview tab right after the parent. Current: a permanent tab.
    - The chat menu has Pin, Archive and Delete disabled (legacy).

Timings to use: the card appears 0.3s after the call starts, the row arrives 0.5–1s later, activity changes every 1.2–4s, a waited child takes 20–90s, the parent says "Worked for 1m 42s", reports land 2–5 min later.
