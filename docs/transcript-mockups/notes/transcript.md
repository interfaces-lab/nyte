# Transcript: legacy vs ported, the reference for mockups and fixes

Area: how a chat transcript renders. That covers turns, the prompt bubble, the sticky prompt, assistant markdown, step groups, thinking, tool lines and cards, the action row, Files Changed, the unread line, failure and retry, docked asks, compaction, loading, and scroll and follow. Subagent cards and the queue and steer trays belong to other notes, except where they change turn structure.

**Path prefixes**
- `L:` = `/tmp/nyte-legacy/apps/app/src/` (identical to `git show 8bfed515f1^:apps/app/src/…`).
- `LC:` = `L:chat/`, and `LT:` = `L:chat/transcript/`.
- `C:` = `apps/desktop/src/renderer/`, and `CC:` = `C:chat/`.
- `V:` = `packages/sdk/src/view/`.
- `G:` = `packages/sdk/src/server/api.gen.ts`, the generated wire types.
- `S:` = `server/chats/`.
- `LS:` = `git show 1794a418d1^:<path>`, which holds the old schema, core and plugin presentation. The old `@nyte-ai/plugin/client/presentation` survives as `V:tool-words.ts` and is cited as `presentation.ts@1794^`.

**History that explains the port**
- `916bbddc5a` copied the old step groups, tools, scroll and diff verbatim.
- `486ea9bab9` "turns read like the old transcript, grouped and scrollable" removed density, the MCP, question, secret and browser routes, the detailed shell and edit cards, and made the group chevron always visible.
- `2ccd5c06a7` dropped what the new server doesn't provide.
- `b5812e403a` made the bubble border softer.
- `ec5d6c9341` is the Paper design pass. Its interim `work-summary.tsx` is where "Working …" comes from.
- `1fc085a8ec` added edit diffs, durations and web results.

**On the Paper screenshots** (`apps/desktop/parity/paper/*.png`): they are exports from the design tool. They are neither legacy captures nor captures of the current app (`git show ec5d6c9341`).

---

## 0. Tokens

### 0.1 Exact values to paste into the mockup

Fonts, sizes and spacing:
- Font: `InterVariable, …`. Mono: `ui-monospace, Menlo, …`.
- Base size: `--nyte-font-size-base: 13px` (`packages/ui/src/styles/tokens.stylex.ts:44`). The other sizes scale from it (`tokens.stylex.ts:44-62`; `text.*` helpers at `packages/ui/src/styles/text.stylex.ts:7-21`):

| Token | Size / line height | Letter spacing |
|---|---|---|
| `text.xs` | 11 / 14 | |
| `text.sm` | 12 / 16 | |
| `text.base` | 13 / 18 | 0 |
| `text.prose` | 13 / 20 | |
| `text.lg` | **15 / 24** | −0.016em |
| `text.code` | 12 / 18 | |

- **The whole transcript column is `text.lg`.** The column also sets `letter-spacing: conversation.letterSpacing` = −0.018em (`CC:transcript.tsx:237`, `CC:transcript.stylex.ts:30-43`; legacy `LT:transcript.tsx:741`). Tool lines, group headers, "Worked for" and prose all inherit 15/24 unless noted otherwise.
- Space: `s0_5`=2, `s1`=4, `s1_5`=6, `s2`=8, `s2_5`=10, `s3`=12, `s4`=16px.
- Radius: `indicator`=4, `control`=8, `card`=12, `pill`=9999.
- Control heights: `heightXs`=20, `heightSm`=24, `heightMd`=28px. On coarse pointers they are 32, 36 and 40.
- Glyph sizes: `2xs`=10, `xs`=12, `sm`=14, `md`=16.
- Motion:
  - `durationFast`=100ms, `durationNormal`=150ms, `durationSlow`=200ms.
  - `easeOut`=`ease-out`. `easeOutQuint`=`cubic-bezier(.16,1,.3,1)` (chevrons).
  - Every transition becomes 0s under `prefers-reduced-motion`.
- Layers: `layer.stickyContent`=10 (`packages/ui/src/styles/schema.stylex.ts:160`).

Conversation tokens:
- Legacy (`L:theme/tokens.stylex.ts:65-73`): `measure` 840px, `paragraphGap` 16, `gutter` 16, `turnGap` 14, `rowGap` 8, `rowMinHeight` 22, `edgeFade` 32.
- Current (`C:theme/tokens.stylex.ts:55-60`): the same, **without `edgeFade`**, and with `letterSpacing: -0.018em` added (`C:theme/schema.stylex.ts:25`).

### 0.2 Colour roles

Roles are defined in `packages/ui/src/styles/roles.stylex.ts:33-89` and are identical to legacy. They are CSS `light-dark()` expressions over the theme ramp, so the mockup can copy them literally.

The gray ramp is `--nyte-theme-N` (`packages/ui/src/styles/theme.stylex.ts:3-29`). Step N maps to index i in `[0,5,10,15,20,30,40,50,60,70,80,90,100,110,120,130,135,140,145,150]`:

| N | value |
|---|---|
| 0 | lab(99.9996% -0.0036 -0.0379) |
| 5 | lab(98.5955% -0.129 0.433) |
| 10 | lab(97.6335% 0.207 0.563) |
| 15 | lab(95.975% 0.564 0.709) |
| 20 | lab(94.4781% 0.081 1.063) |
| 30 | lab(90.9749% 0.081 1.063) |
| 40 | lab(84.5488% -0.183 2.089) |
| 50 | lab(75.5942% 0.182 2.284) |
| 60 | lab(69.4456% 0.663 3.606) |
| 70 | lab(65.2586% 0.428 2.988) |
| 80 | lab(58.009% 0.442 3.066) |
| 90 | lab(51.3742% 0.457 3.144) |
| 100 | lab(39.8715% -0.347 3.001) |
| 110 | lab(30.6342% 0.107 1.333) |
| 120 | lab(23.469% -0.337 1.241) |
| 130 | lab(17.9803% -0.181 0.656) |
| 135 | lab(15.1576% 0 0) |
| 140 | lab(12.246% 0 0) |
| 145 | lab(9.7636% 0 0) |
| 150 | lab(8.7544% 0 0) |

Translucent ramp `--nyte-theme-translucent-N` (`theme.stylex.ts:231-252`), shown as light / dark:

| N | light | dark |
|---|---|---|
| 10 | `lab(16.31% 13.88 24.14 / .031)` | |
| 15 | `lab(12.33% 18.82 18.85 / .051)` | |
| 20 | `lab(11.79% 4.68 17.54 / .071)` | |
| 30 | `lab(6.22% 2.38 9.30 / .11)` | |
| 120 | | `lab(99.70% -1.88 7.07 / .135)` |
| 130 | | `lab(99.75% -1.55 5.78 / .083)` |
| 135 | | `white / .057` |
| 140 | | `white / .03` |

Helper functions (`roles.stylex.ts:4-19`):
- `step(l,d)` = `light-dark(theme-l, theme-d)`.
- `glass(l,d)` uses the translucent ramp.
- `stair(l,ceil,d,floor)` = `light-dark(oklab(from theme-l min(l,ceil) a b), oklab(from theme-d max(l,floor) a b))`.

| Role | Expression | ≈ light | ≈ dark |
|---|---|---|---|
| `contentPrimary` | `stair(130,.3,20,.94)` | #2c2c2c | #efefee |
| `contentSecondary` | `stair(110,.43,50,.78)` | #484848 | #bababa |
| `contentTertiary` | `stair(90,.5,70,.69)` | #636363 | #9e9e9e |
| `contentQuaternary` | `stair(80,.6,90,.57)` | #838383 | #7a7a7a |
| `bgBase` | `step(0,145)` | #fff | #1b1b1b |
| `bgChrome` | `step(5,150)` | #fbfbfa | #191919 |
| `bgMuted` | `step(10,140)` | #f8f8f7 | #202020 |
| `bgElevated` | `step(0,140)` | #fff | #202020 |
| `bgMutedTranslucent` | `glass(10,140)` | ink / .031 | white / .03 |
| `fillTertiary` | `glass(15,135)` | ink / .051 | white / .057 |
| `fillSecondary` | `glass(20,130)` | ink / .071 | white / .083 |
| `strokeQuaternary` | `glass(20,135)` | ink / .071 | white / .057 |
| `strokeTertiary` | `glass(30,120)` | ink / .11 | white / .135 |
| `conversationUserShellBg` | `color-mix(bgChrome 60%, transparent)` | | |

More values:
- `shadowSm` (`tokens.stylex.ts:26`): light `0 1px 1px -1px #2a1c001a, 0 1px 2px #2a1c000d`; dark `0 1px 1px -1px #00000040, 0 1px 2px #00000026`.
- `contentAccent` for diffstats: green, light `oklch(47.14% .111 154.5)`; red, light `oklch(49.47% .1487 23.7)`; both around oklch L 74% in dark.
- `intent.danger` turns `contentSecondary` into red ink.
- Focus ring: 1px solid `lab(53.1% -1.5 -54.9)`, offset 0, on `:focus-visible`. `focus.ringInset` uses offset −1.
- Shimmer (`LT:activity.stylex.ts:6-26`, `CC:shimmer.stylex.ts`): `color` keyframes `contentSecondary` → `contentTertiary` (50%) → `contentSecondary`, 1.6s ease-in-out infinite. It is off under reduced motion. It is a colour pulse, not a gradient sweep.

---

## 1. LEGACY: how it looked and behaved

### 1.1 Turn and row model (`LT:transcript-rows.ts`)

- **Turns.** `conversationTurns` (`L:chats/turns.ts:11-28`) buckets messages by `TurnInfo`. The turn that holds `leadingPrompt` is marked `clipped`.
- **Groups.** `transcriptRows` (`LT:transcript-rows.ts:405-511`) opens a new group only when `turn.info.prompt !== null` (`:440-444`). A turn with no prompt (a continuation after a retry or steer) folds into the previous group.
- **Row kinds** (`:145-157`): `skeleton | error | part | step | agents | response | failure | earlier | prompt | retry | live | changes`, plus the unread divider inserted by `withDivider` (`:720-738`).

**Slotting** (`LT:transcript-presentation.ts:32-54`, grouping at `:56-108`):

| Message | Slot |
|---|---|
| tool call | `step` |
| delegate `task` / `create` | `agents` |
| delegate `await` | dropped |
| **`question` tool** | `part` (`:42`) |
| non-blank text | `response` |
| blank text | dropped; also closes an open `agents` run |
| thinking | `step` |
| anything else | `part` |

Consecutive `step` slots merge, so thinking and tools interleave inside one group until reply text or a `part` breaks the run.

Extra rows:
- An `earlier` row sits right after the first row of the clipped turn (`:262-269`).
- A `failure` row is added when `turn.info.state.end.kind==="failed"` (`:321-329`).

**Rows outside any group** (`group: null`, so they never sit under a sticky prompt), in order:
1. pending `prompt` rows (`:459-470`);
2. `retry` (`:472-474`);
3. one `live` row (`:482-491`);
4. one **summary row** keyed `changes:${owner}` (`:493-501`), where the owner is the prompt that *opened* the latest turn. A joining prompt does not move it (`opensTurn`, `:219-226`).

The test "rows outside a turn hold no prompt" in `LT:transcript-rows.test.ts` pins this.

**Spacing** (`LT:transcript.stylex.ts:39-50`). Rows are absolutely positioned virtual items:
- `paddingTop: turnGap` 14px for a row that leads a group, and for every row outside a group;
- `rowGap` 8px within a group;
- 0 for `:empty` items and for the first item;
- `paddingInline: gutter` 16px.

**Row identity.** `streamed()` (`:801-909`) keeps a row's key through streaming and commit. This is rule 19.

### 1.2 Prompt bubble (`LT:turn-view.tsx:143-345`, `LT:turn.stylex.ts`)

DOM:
```
div[data-sticky-user-message] (turnStyles.userRow)
  └ Message[data-slot=message][data-align=end] (messageStyles.end)
      └ BubbleContent = Row variant="bare" (bubbleStyles.default)
          [images row] [UserMessagePreview / ComposerReadOnly] [Row.Primary sr-only "Edit Message"]
```

- **Shell** `messageStyles.end` (`:28-36`): width 100%, radius 12, background `conversationUserShellBg`.
- **Bubble** (`:38-72`):
  - padding 8px block and 10px inline (`s2_5`), radius 12;
  - 1px solid `strokeQuaternary` border, which becomes `strokeTertiary` on `:has(:focus-visible)` or when hovered and editable;
  - **background `bgElevated`** (`:56`);
  - `box-shadow: var(--_user-prompt-shadow)`;
  - colour `var(--_user-prompt-color, contentPrimary)`;
  - `white-space: pre-wrap`, `overflow-wrap: anywhere`;
  - border-color and box-shadow transition over 100ms ease-out.
- **Sticky row** `userRow` (`:75-90`):
  - `position: sticky; top: 0; z-index: 10`; it becomes `relative` when `[data-sticky-disabled]`;
  - `paddingTop` 10, `marginBottom` 4;
  - when `[data-sticky-active=true]` (set by JS at `LT:transcript-scroll.ts:61`): background `bgBase`, and the bubble shadow becomes `shadowSm`.
- **Pending prompt** (`:91-99`):
  - text in `contentTertiary`;
  - enters from opacity 0 and `translateY(4px)`, over 200ms ease-out;
  - `title="Lands at the next response"` (`LT:turn-view.tsx:253`).
- **Collapse** (`:100-112`):
  - clamped to 3.5 lines (`calc(24px*3.5)` = 84px), with a mask fade when it overflows;
  - prompts that can't be edited get a ghost xs neutral button `Show More` / `Show Less` (`MorphText`, `aria-expanded`, `aria-controls`, margin-top 4) (`LT:turn-view.tsx:109-122`).
- **Images.** 80px `BlobImage` thumbnails in a wrapping row, gap 8, `paddingBlockEnd` 8 (`:114-119`).
- **Body.** Rendered by `ComposerReadOnly`, so `@`-references, skills and excerpts show as chips (`L:references/message-references.ts:274-299`). Text over 100k characters shows "Message is too long to display" (`LT:message-content.tsx:10-16`).
- **Editing:**
  - Start by clicking the bubble or pressing **F2** (`aria-keyshortcuts="F2"`).
  - The bubble is replaced by a `ComposerFrame` with placeholder "Edit message" and a model picker. The error line is "A message cannot be empty.", in danger tone, `fontXs`, truncated with a tooltip (`:297-311`).
  - An outside click dismisses the editor only when nothing changed (`LT:user-edit.ts:60-76`).
  - While editing, the row is pinned in the virtual range (`keep`), and typing calls `reveal` (`LT:turn-view.tsx:165-166, 314-318`).
- **Rows from other sources are not bubbles** (`LT:turn-view.tsx:468-514`, `LT:transcript-row-views.ts:134-164`):
  - A report from a child or a job uses `SubagentReportLine`, which reads "Done ⟨agent icon⟩ ⟨title⟩" or "Failed …", opens the child on click, and can add "· Output no longer available" (`LC:tools/subagent-call.tsx:451-508`).
  - An answer reads "Answered ⟨label⟩ · after the agent moved on".
  - An action shows the `return` icon and its label.
  - A held row adds "· Held until your next message" in warning tone.

### 1.3 Assistant reply (`LT:reply-view.tsx`)

- **Layout.** A column with gap 8 (`:21-32`). It holds, in order:
  1. `Worked for Xs`, in `stepGroupStyles.status`: secondary colour, inline-flex, min-height 22;
  2. `Prose`;
  3. the action row, once the turn has ended.
- **"Worked for":**
  - Copy is `` `Worked for ${formatWholeDuration(Math.ceil(ms/1000)*1000)}` `` (`LT:transcript-presentation.ts:116-118`), giving "42s", "5m", "5m 3s", "1h", "1h 12m" (`presentation.ts@1794^`, now `V:tool-words.ts:351-367`).
  - `workedMs` runs from `turn.startedAt` to `max(end of the last work before the reply, reply.at)` (`LT:transcript-rows.ts:365-403`).
  - It shows only on the final response of an ended turn that had work (`:297-310`).
- **Action row** `ReplyActions` (`:74-147`): `text.sm`, flex, gap 4.
  - Copy: ghost xs icon-only button. Icon `copy`, changing to `checkmark`. `aria-label="Copy reply"`, tooltip "Copy reply", then "Copied".
  - Fork: icon `fork`, label and tooltip "Fork chat from here". Only when the message has a commit.
  - Time: a `<time>` showing `replyAge`, with sr-only "Message sent {medium date, short time}". The tooltip shows the full date, a line break, then the "Worked for" copy (`:135-143`).
  - Visibility: the time is at opacity 0 until hover or focus-within (100ms fade), and always at opacity 1 on the latest reply (`:21-45`).
- **`replyAge`** (`LT:transcript-presentation.ts:120-136`): "Just now", "5m ago", "3h ago", "4d ago" (under 30 days), "2mo ago", "1y ago".
- **Retry continuations.** Messages with ids `:aN:` join without a paragraph break (`LT:transcript-row-views.ts:103-132`).

### 1.4 Markdown (legacy `L:markdown/prose.stylex.ts`)

- Paragraph gap 16.
- Headings: h1 24/32, h2 19/24, h3 15.
- Lists: native `listStyleType: revert` bullets, gap 8, padding-start 24.
- Inline code: 12/16, `bgMutedTranslucent`, 1px padding-block.
- Cited path: inline-code style + `intent.primary` + link style (`contentSecondary`, medium weight, `fillTertiary` on hover, radius 4) (`L:markdown/prose.tsx:90-96`).
- Tables: inside prose, 28px rows, header row on `bgMutedTranslucent` and semibold.
- Code block: 1px `strokeQuaternary` border, radius 12, `bgBase`, copy button that appears on hover.
- Blockquote: 2px `strokeTertiary` left rule, secondary text.

### 1.5 Step groups (`LT:step-group*.ts(x)`, `LT:step-entries.ts`)

**Group or single line** (`LT:transcript-row-views.ts:65-79`, used at `LT:turn-view.tsx:541-567`):
- A step part that is **not running**, has **exactly one entry**, and that entry is **not a thought** renders as a bare `ToolCallView` line.
- Everything else renders as `StepGroupFactsView`, including any running group, even one with a single tool.

**Running.** `running = isLastPart && turn working && (stepping || some inFlight)`, where `stepping = working && !retrying` (`LT:transcript-rows.ts:248, 280-289`). Group key: `step:${first.id}`.

**Entries** (`LT:step-entries.ts`):
- Calls whose id starts with `script.call:` nest under their script (`:28-36, 88-100`).
- **Consecutive `browser_*` calls merge into one `browser` entry** (`:65-75`).
- Empty thoughts are skipped (`:45`).
- Consecutive thoughts merge with `\n\n` unless the group holds only thinking (`:47-53`).

**Headline** (`LT:step-group-presentation.ts`). The header renders `{verb}` and `{detail}` as two spans with a 4px gap. There is never a joining word.

Live (`:73-94`):
- No tool calls: `Thinking`.
- Otherwise, by lead:
  - any edit → `Editing`;
  - else any read or list → `Exploring`;
  - else `Running`.
- The detail is a tally of calls that haven't failed or stopped.

Settled (`:96-152`):
- **Thoughts only.** The verb is the **last** `**bold**` or `# heading` line across the thoughts, else `Thought`. The detail is `formatWholeDuration(duration)` when it is at least 500ms (`:104-115`). Examples: "Checking pinned chat order 4s", or just "Thought".
- **All failed or stopped:** "1 call failed", "2 calls stopped", "1 call failed, 1 stopped" (`:123-130`). A rejection counts as failed.
- **Mixed outcomes:** landed phrases, then the trouble counts, all in the verb span (`:132-147`). Examples: "1 file read, 1 failed, 2 stopped" and "2 commands succeeded, 1 failed". The landed phrases are:
  - `N file(s) edited`
  - `N file(s) read`
  - `N directory/directories listed`
  - `N command(s) succeeded`
  - `N tool(s) succeeded`
- **All succeeded.** The verb is `Edited`, `Explored` or `Ran`. The detail comes from `workDetail` (`:177-214`):
  - changed files: one path gives its basename, otherwise "N files";
  - explored: "[N directories, N files]", where a single read file gives its basename. Prefixed "explored " unless the lead is explore;
  - ran: "[N commands, N tools]". Prefixed "ran " unless the lead is run.
  - Examples: `Edited` · `chat-pages.ts, explored 3 files, ran 2 commands`; `Explored` · `1 directory, 1 file`; `Ran` · `2 commands`; `Ran` · `1 tool` (a script).
- **Duration** is `last.status.endedAt − first.at` (`:46-50`).

**DOM** (`LT:step-group.tsx:107-275`):
```
Collapsible.Root div [aria-busy=running||undefined] (root)
  Collapsible.Trigger variant=plain <button aria-expanded aria-controls=panelId?> (toggle + focus.ring)
    <span verb [+shimmer if running]>  <span summary truncate>  <ChangeStats +A -R/>  <Collapsible.Chevron/>
  {preview||expanded &&
   Collapsible.Preview div#panelId [data-nyte-scrollport] [data-step-preview (preview only)] (panel [+preview])
     <div calls> [Show {n} earlier steps]  StepEntryView… </div>}
```
- **No content.** There are no entries, or the group is a lone settled thought whose body is empty once the title is removed. Then the group renders a plain `<div aria-busy>` in the `status` style with no chevron (`:206-215`).
- **Open state:**
  - `preview = open!==true && running && density==="compact"`;
  - `expanded = !preview && (open ?? (running || (density==="detailed" && !thinkingOnly)))` (`:129-131`).
  - Density is the setting "Tool call density": Compact (the default), Balanced or Detailed, described as "Compact previews the step that's running. Detailed keeps finished steps open" (`L:settings/appearance.tsx:272-280`; default at `L:preferences/index.ts:108-112`).
- **The panel mounts and unmounts with no height animation.** Only the chevron animates.
- **More than 200 entries.** A ghost sm button `Show {n} earlier steps` appears. Clicking it runs `flushSync`, then focuses the first step, or the trigger if there is none (`:242-258`).

Styles (`LT:step-group.stylex.ts`):

| key | values |
|---|---|
| `root` | flex column, `contain: layout`; **`--_group-chevron-opacity` is 0 by default, 1 on `:hover` (hover-capable pointers) and on `:focus-within`** (`:6-17`) |
| `status` | inline-flex, gap 4, `width: fit-content`, min-height 22, `contentSecondary` |
| `toggle` | inline-flex, gap 4, width 100%, min-height 24, `contentSecondary`, `user-select: none`. `--_group-chevron-color` is `contentQuaternary`, or `contentTertiary` on hover and when `[data-panel-open]`. Opacity is 1 when open |
| `chevron` | 2px inline-start margin. Transitions transform (150ms), colour (100ms) and opacity (100ms) with `easeOutQuint` |
| `calls` | flex column, gap **6**, padding-top 6 |
| `preview` | **max-height 144px**, `overflow-y: auto`, `cursor: cursorInteractive`. When `[data-overflow]`: `mask-image: linear-gradient(to bottom, rgba(0,0,0,.15) 0, black 32px)`. The fade is at the top only |
| `thinking` | `contentTertiary`, `--_prose-strong-color: currentcolor` |

**Chevron** (`packages/ui/src/collapsible.tsx:63-78, 209-228`, same as legacy): `<span aria-hidden data-slot=collapsible-chevron>` wrapping an `Icon chevron-right` at 10px, rotated 90° under `[data-panel-open]`.
- **Net legacy look:** a closed group shows no chevron until hover or focus, and then shows it in quaternary. Hovering the toggle turns it tertiary. An open group always shows a tertiary chevron pointing down.

**Keyboard and clicks:**
- The trigger is a native `<button>`, so Enter and Space toggle it.
- A click that ends a text selection is ignored.
- The preview `div` has no role and is not focusable. A click inside it opens the group.
- The transcript treats clicks on `[aria-expanded]` and on `[data-step-preview] *` as scroll holds (`LT:transcript-input.tsx:56`).

**Live preview follows its tail** (`LT:step-group.tsx:139-194`, `LT:step-group-pin.ts`):
- A ResizeObserver sets `data-overflow` and keeps `scrollTop = scrollHeight` while pinned.
- A scroll counts as the reader's own when the pointer is down, or when a wheel, touchmove or keydown happened within the last 250ms (`pin.ts:36`). Such a scroll moving up unpins (`:38-39`).
- Reaching within 4px of the end re-pins (`:35, 43`).

**Open-state persistence** (`LT:step-group-open.ts`):
- Kept in a per-session map keyed by the first message id. It holds the newest 64 entries, with a separate count for `live:` keys.
- **Persisted** to `${storageKey}:session:${id}:steps` (`L:drafts/drafts.ts:338-347, 456-467`), so it survives a restart.

**`ThinkingLine`**, a thought inside a mixed group (`LT:thinking-line.tsx`, `LT:transcript-row-views.ts:185-200`):
- Label: `Thinking` while streaming. After that, the reasoning title or `Thought`. `MorphText` (torph) morphs "Thinking" into the title.
- Forms:
  - `null`: empty and not streaming.
  - `label`: the body is empty, so only a status line shows.
  - `unfolded`: it was seen live. A static label with the prose always shown.
  - `folded`: a Collapsible, open while streaming. Its `Collapsible.Panel` animates height and opacity from 0 over **150ms ease-out**, with `hiddenUntilFound` (`collapsible.tsx:49-62`).
- Prose is tertiary, with a 6px top padding.

**Reasoning heading** (`LT:reasoning-heading.ts`):
- A heading line is `^\*\*(.+?)\*\*$` or `^#{1,6}\s+(.+)$`.
- The title is the **last** heading.
- The heading line is removed from the body only when there is exactly one heading and it is the first non-empty line.

**Live row** (`LT:live-turn.tsx:27-58`, facts at `LT:transcript-rows.ts:476-491, 768-785`):
- `<div aria-busy>` in the status style, with a `MorphText` label.
- The label is the first of:
  1. `live.thought`, the reasoning title of the latest thinking (only when thinking display is off);
  2. the await label `Waiting on <chat name>`;
  3. the planning label: nothing for the first 200ms, then `Planning next moves`, then `Taking longer than expected…` from 15s (`V:tool-words.ts:429-442`).
- While a grouped step is live, the planning label shows only after 15s.
- With no label, the row still renders "Planning next moves" at `visibility: hidden`, so its 22px height is always reserved.
- `usePlanningTime` restarts whenever `planning` or the newest message id changes (`LT:planning-time.ts`).

### 1.6 Tool rendering (`LC:tools/*`)

**Dispatch** (`LC:tools/tool-call.tsx:34-87`):

| Class / name | Renders as |
|---|---|
| delegate | `SubagentLineView` |
| shell | `ShellCallView` |
| edit | `EditCallView` |
| read, list | `ToolLineView` |
| custom `question` | `QuestionCallView` |
| custom `codemode` | `ScriptCallView` |
| custom `web_search` | `SearchCallView` |
| custom `web_fetch` | `FetchCallView` |
| custom secret | `SecretCallView` |
| custom that `readMcpCall` accepts | `McpCallView` |
| any other custom | `ToolLineView` |

Browser calls arrive merged and render as `BrowserCallsView` (`LT:step-group.tsx:48-49`).

**Status** `toolStatus` (`presentation.ts@1794^:98-132`):

| Situation | Shows |
|---|---|
| unsettled, run failed `aborted` | "Stopped" |
| unsettled, run failed otherwise | "Interrupted" |
| unsettled, run waiting on this part | **"Needs input"** (attention tone) (`:108-110`) |
| unsettled otherwise | running (shimmer) |
| settled `ok` | past tense |
| `failed` | "Failed" |
| `rejected` | **"Blocked"** |
| `stopped` | "Stopped" |
| `interrupted` | "Interrupted" |

The outcome renders as `<span>· {word}</span>`:
- failure in `intent.danger` (red);
- attention in `intent.warning` (yellow);
- stopped dims the whole line to `contentTertiary`.

**Verbs:**
- Read "Reading" → "Read". List "Listing" → "Listed". Edit "Editing" → "Edited". Shell "Running" → "Ran".
- Named tools (`:648-668`):
  - codemode: "Running script" / "Ran script"
  - tool_search: "Exploring" / "Explored" + "available tools"
  - web_search: "Searching web" / "Searched web"
  - web_fetch: "Fetching page" / "Fetched page"
  - rename_chat: "Renaming chat"
  - browser_*: "Opening page", "Clicking", "Typing", "Pressing key", "Scrolling", "Waiting", "Taking snapshot", "Checking console logs", "Executing JS", "Taking screenshot", and their past tenses.
- `customTool(label)`:
  - `server: name` → "Ran *name* in *server*";
  - a label with whitespace → the label itself in both tenses;
  - otherwise "Ran *label*".
- Legacy plugins passed phrase labels: the question's joined headers, "Renaming to X", "Rendering …".

**`ToolLineView`** (`LC:tools/tool-line.tsx:223-308`). Content: `[action (MorphText, shimmer while running)] [details: strong name | " in server" | detail] [· outcome]`, in one of three wrappers:
1. A successful read with an opener: an `<a href=file://…>` that opens the file. No chevron.
2. No output: a plain `div.line`.
3. With output: `Collapsible.Root`.
   - A hover `PreviewCard` (bottom-start, offset 8, 360px wide, max-height 280, mono 11/16) opens on hover only when the row is closed and idle.
   - The trigger button holds the content and a 12px chevron.
   - `Collapsible.Panel[data-tool-body role=region aria-label="Tool output"]` holds the output box: max-height 280, margin-block 2, padding 4/8, radius 8, `bgMutedTranslucent`, mono 11/16, pre-wrap, selectable.

Line styles (`:38-145`):
- flex, gap 4, min-height 24, no wrap, ellipsis, `user-select: none`.
- `--_action: contentSecondary`, `--_details: contentTertiary`. The chevron is at opacity 0, coloured `contentQuaternary`.
- On hover: action becomes `contentPrimary`, details `contentSecondary`, and the chevron shows in tertiary.
- On `:focus-visible` or `[data-panel-open]`, the chevron shows.
- Colour transitions take 100ms ease-out.
- Details use `tabular-nums`.

Copy (`:147-173`):
- "Reading tool-line.tsx", "Read tool-line.tsx", "Listed src" (the cwd reads as its folder name).
- A failed read: "tool-line.tsx read · Failed".

**Output truncation** (`LC:tools/tool-output.tsx:6-71`):
- Output up to 32KB shows whole.
- Longer output shows a 16KB head, an outline sm button `Show {N KB|N.N MB} more`, and a 16KB tail, each snapped to newlines.
- ANSI and OSC sequences are stripped. `\r`, `\b` and the CSI K/G/C/D sequences are replayed, and colours are dropped (`LC:tools/terminal-text.ts:86-112`).

**Shell** (`LC:tools/shell-call.tsx`):
- The compact line (`:541-589`): `Running|Ran` (MorphText) + `condensedCommand` (whitespace collapsed, leading `cd <cwd> &&` stripped) + outcome + 12px chevron.
  - When the command has a `description`, the line shows the description, capitalized, with no verb (`:453-460`).
- Row actions (`:475-487, 563-572`), ghost 2xs icon buttons:
  - `minimize` "Move to background", shown while running and live. On failure it raises the toast "Couldn't move the command to the background".
  - `console` "Open in terminal", shown when the command has a job.
- Panel (`:573-587`): `role=region aria-label="Command output"`, padding-top 4.
  - The body box has a 1px `strokeQuaternary` border, radius 8 and `bgBase`.
  - `CopyCommand` sits absolute at top 6 / right 6 (`copy` → `checkmark`, "Copy command" / "Copied").
  - `FollowScroll` has max-height 200 and pins to the bottom while running.
  - `<code>`: an unselectable `$ ` followed by the tokens, at 12/16, padding 6/10 and right padding 32.
  - `<pre>` output, padding 0 8 6.
  - The duration "4.2s" in mono 11px.
- Token colours (`:178-185, 263-268`), via `contentSecondary` of each theme:

| Token | Light | Dark |
|---|---|---|
| command (orange) | oklch(41.88% .1097 43.8) | oklch(80.22% .0887 43.8) |
| flag (teal) | oklch(40.04% .0778 180.44) | oklch(80.32% .0676 180.44) |
| string (pink) | oklch(40.27% .1313 355.57) | oklch(79.58% .0874 355.57) |

  Variables are green `contentPrimary`. Operators and plain text are `contentPrimary`.
- The detailed card (Detailed density only, `:489-538`):
  - a `console` icon that swaps to a chevron on hover;
  - actions that fade in on hover over 150ms;
  - when closed, a 5-line tail preview with a 16px top fade (`aria-label="Show full command output"`);
  - when open, max-height `min(480px, 60vh)`.

**Edit** (`LC:tools/edit-call.tsx:254-309`):
- The line: `Editing|Edited|Created`, then the basename as a link (underlined on hover, tooltip with the path), then `ChangeStats` (margin-start 8), then the outcome, then a 10px chevron in a 16×16 box.
- The panel holds a `DiffView variant="inline"` built **synchronously from `output.patch`** (`L:chats/edit-patch.ts:13-28`).
- The detailed card clips to 4 diff rows (80px) with a fade expander labelled "Expand edit diff".
- `ChangeStats`: `+N` green, `-N` red, `AnimatedNumber`, tabular numbers, gap 6, `aria-label="N added, M removed"`.

**`ToolCard`** (`LC:tools/tool-card.tsx:165-199`):
- `div[role=group]`, `bgBase`, radius 8, inset 1px `strokeQuaternary` hairline, margin-block 2.
- Header button: gap 6, min-height 28, padding 4/8, `fillTertiary` on hover. It holds the mark (14px icon, or a spinner while running), the title, a tertiary aside and an `Icon chevron-up-down` at 12px.
- A preview stays visible while collapsed. The panel sits below a top hairline.
- Brand marks: linear, github, slack, react, cloudflare.

**MCP card** (`LC:tools/mcp-call.tsx`):
- Title: "Ran **List issues** in Linear".
- Body:
  - `<h4>Input</h4>` and a `dl` grid of mono keys and JSON values;
  - `<h4>Output</h4>` (or `Error`): a mono box, max-height 160, radius 4, `bgMutedTranslucent`;
  - the duration.

**Script card** (`LC:tools/script-call.tsx`):
- Mark `script`. Title "Ran script" plus muted "{n} calls in {places}".
- The preview lists the nested calls: mark, title, muted args joined by " · ", and the outcome. A failure adds a hanging error line.
- The body holds a `<pre>` with the code.

**Web** (`LC:tools/web-call.tsx`):
- Search: `search` icon (a spinner while running), "Searched web", the muted query, then up to 4 source chips and "+N more".
  - Chips are pills: padding 2/8/2/6, `fillTertiary` (`fillSecondary` on hover), text.sm, a 12px favicon or globe, the site without `www.`.
- Fetch: `globe` icon, "Reading" / "Read", a chip with the site and the muted path.

**Browser** (`LC:tools/browser-call.tsx`):
- One step renders a row with its screenshot.
- Several steps render a `ToolCard` titled "Browser", with the first URL muted, the aside "{n} steps", and the last screenshot as the preview.
- Steps (icon, running → done):
  - open: `globe`, "Opening" → "Opened" + the URL
  - snapshot: `eye`, "Reading page" → "Read page"
  - click: `cursor-click`, "Clicking" → "Clicked", "Double-clicked" or "Right-clicked" + the ref
  - type: `keyboard`, "Typed “text”" or "Typed and submitted"
  - press: `return`, "Pressed" + the key
  - scroll: `mouse-scroll-up` or `mouse-scroll-down`, "Scrolled"
  - wait: `hourglass`, "Waited for"
  - console: `console`, "Read console"
  - capture: `camera`, "Took screenshot"
  - evaluate: `code-brackets`, "Ran JS"

**Question record** (`LC:tools/question-call.tsx:303-369`):
- `div[role=group aria-label="Questions"]`: 1px `strokeQuaternary` border, radius 8, `bgBase`, padding 12/12/10, gap 12.
- Per question, a `dl`:
  - the question in secondary, medium weight;
  - the answers joined with ", ", in primary, clamped to 3 lines;
  - or italic "Waiting for your answer", "Not answered", "Unanswered" or "Skipped".
- The footer reads "Answered after the agent moved on".

**Secret** (`LC:tools/secret-call.tsx:13-58`): a line with the `key` icon. It reads "Waiting for" / "Got" / "Asked for" ⟨label⟩, then the muted env name, then "· Dismissed" (muted).

### 1.7 Files Changed (`LT:changes-footer.tsx`, `LT:turn.stylex.ts:120-168`)

- **Summary row.** While the turn works, it reserves `clamp(0px, 100cqb − 320px, 2+16+max(18,20)+5·(2+28))` ≈ 188px. After the turn it holds the card, or nothing (`LT:transcript-row-views.ts:221-225`).
- **Card** `section[aria-label="N Files Changed"]`:
  - padding 8/12, gap 2, 1px **`strokeQuaternary`** border, radius 12, `bgElevated`, 13/18;
  - header: the title "1 File Changed" / "N Files Changed" (`L:diff/change-tree.ts:5-7`) and a ghost sm "Review" button.
- **Rows.** Each row is 28px with a 2px gap: a 16px `FileTypeIcon`, the basename, and `ChangeStats`.
  - Tooltip: the full path. `aria-label="Open {path} in Changes"`.
  - Fill on hover or focus: `fillTertiary`; pressed: `fillSecondary`.
- **More than 5 files.** Show 4 rows, then "Show N more" with the `more-horizontal` icon.

### 1.8 Unread, failure, retry, compaction, loading, error, earlier

- **Unread divider** (`LT:timeline.tsx:196-205`, `LT:transcript.stylex.ts:67-81`):
  - flex, gap 8, padding-block 4, `text.sm`;
  - a 1px `strokeQuaternary` rule on each side;
  - label "New" in medium `contentPrimary`, plus sr-only " messages below";
  - placed before the first reply written after the visit boundary (`LT:transcript-unread.ts`).
- **Failure** (`LT:turn-view.tsx:584-605`):
  - a `StatusMarker` in the destructive variant: red, `role=alert`, width 100%, min-height 22, padding-block 2 (`LT:activity.stylex.ts:28-37`);
  - notice text from `presentation.ts@1794^:967-1005`, including "Provider quota reached. Resets in …" when `resetsAt` is known;
  - a recovery button (`LT:turn-recovery.tsx`): "Compact Chat" (ghost, with loading and toasts), "Sign In Again", or the model chip.
- **Retry** (`LT:timeline.tsx:133-138`): a pulsing "Retrying…", with `title={reason}`.
- **Compaction** (`LT:turn-view.tsx:418-448`):
  - while live: a pulsing "Summarizing chat context…";
  - when settled: a `HistoryDisclosure`. The trigger is "Chat context summarized" with a chevron (fit-content, min-height 22). The panel has margin-top 4, padding-start 12, a 1px `strokeTertiary` left rule, and the summary as secondary prose.
  - "Branch summary" works the same way.
- **Skeleton** (`LT:transcript-skeleton.tsx:15-73`):
  - `role=status aria-label="Loading chat"`;
  - two fake turns, gap 14. Each is a 58px block (margin-top 10, radius 12, `bgMutedTranslucent`) followed by 12px pill lines;
  - line widths are 28/92/84/61% for the first turn and 36/88/47% for the second, with gap 10 and padding-block 6;
  - opacity pulses .55 ↔ 1 over 1.6s ease-in-out.
- **Load error** (`LT:timeline.tsx:100-107`): "Couldn’t load this chat." and a ghost "Try Again".
- **Earlier** (`LT:timeline.tsx:51-72`): a `Loader` with "Loading Earlier Steps", or a ghost "Show Earlier Steps" (disabled when it can't load). It sits inside the clipped first turn, right after its prompt.
- **Asks** (approval, question, secret) were **docked trays above the composer, not transcript rows**, in legacy too (`LC:trays/*`). The approval tray:
  - focuses itself on mount;
  - arrow keys move between buttons, and Escape denies;
  - fixed labels: "Allow once" (solid), "Allow for this session" and "Deny" (outline);
  - titles: "Run this command?", "Edit this file?", "Use {tool}?";
  - "Asked by {origin}" and "Sending your answer…" (`LC:trays/approval-tray.tsx:41-131`).

### 1.9 Scroll and follow (spec: `LT:transcript.md`; code: `LT:transcript.tsx`, `transcript-mode.ts`, `transcript-scroll.ts`, `transcript-input.tsx`)

**Virtualized.** The transcript uses `@tanstack/react-virtual` (`LT:transcript.tsx:396-450`):
- absolutely positioned rows, overscan 2, `anchorTo: "end"`;
- direct DOM updates, an estimated initial offset, and a per-session measurement cache for 16 sessions (`:68, 237, 616-625`);
- sticky rows are forced into the rendered range (`:70-75`), and so is the row being edited (`:244-260`).

**Modes: Following and Reading.**
- Follow tolerance is 1px, and 4px when entering.
- Reader input counts for 250ms.
- Every present settles the scroll position in a layout effect before paint (`:350-393, 481-512`).

**Composer.** The dock is `position: absolute; bottom: 0` over the viewport (`LC:composer/composer.stylex.ts:51-57`).
- The viewport's mask fades the transcript out 32px above the dock and leaves it transparent below (`LT:transcript.stylex.ts:24-31`):
  ```
  linear-gradient(to bottom, transparent, black var(--_top-fade 0|32px),
    black calc(100% - var(--_dock-height) - 32px), transparent calc(100% - var(--_dock-height)))
  ```
- A **top fade of 32px** shows while scrolled when no prompt is stuck (`LT:transcript-scroll.ts:64`).

**End gap.** `paddingEnd = min(114, 2·floor(0.17·(vh − dock)/2)) + dockHeight` (`LT:transcript.tsx:439-443`). The top padding is 16.

**Sticky prompts:**
- JS `stickySpans`/`stuckPrompt` choose a single active prompt, with an epsilon of 2px (`LT:transcript-rows.ts:46-108`).
- `stretchSpans` extends a span to the last row of its turn (`LT:transcript.tsx:77-93`).
- `syncSticky` sets `data-sticky-active`, and sets `data-sticky-disabled` when the prompt is at least as tall as the view (`LT:transcript-scroll.ts:33-65`).

**Scroll-to-bottom button.**
- An outline pill icon-only md button: 28×28, `arrow-down` icon at sm, `aria-label` and tooltip "Scroll to bottom".
- It fades over 100ms ease-out.
- It sits **8px above the composer, in the pills row** (`LC:composer/composer.tsx:404-429`; `LC:composer/composer.stylex.ts:72-111`).
- It shows when the view is more than 60px from the end (`LT:transcript-scroll.ts:103-113`).
- Clicking it follows the end and focuses the composer with `preventScroll` (`LC:session-conversation.tsx:444`).

**Other input:**
- Wheel over the composer scrolls the transcript (`DockInput`, `LT:transcript-input.tsx:93-127`).
- PageUp and PageDown in the composer page by 0.9 of the view (`LC:session-conversation.tsx:189-208`).
- A text selection holds its row (`LT:transcript-input.tsx:82`, `LT:transcript.tsx:682-698`).

**Per-pane restore.** On unmount the transcript saves `{anchor key, offset}` or `end`, and restores it on the next open (`LT:transcript.tsx:568-628`).

---

## 2. CURRENT: the ported code

### 2.1 Turn structure (`CC:transcript.tsx`, `V:transcript-turns.ts`, `V:turn-parts.ts`)

- **Not virtualized.** Each `ChatsTurn` renders as `<section data-turn-id>` (`CC:transcript.tsx:292`) with `transcriptStyles.turn`: flex column, **gap 8**, padding-top 14 (0 for the first) (`CC:transcript.stylex.ts:44-50`).
- **Column** (`CC:transcript.stylex.ts:30-43`):
  - width `min(840px, 100%)`, padding-inline 16, padding-top 16;
  - padding-bottom `round(down, min(114px, 17cqb), 2px)`;
  - the viewport has `containerType: size` and `overflowAnchor: none` (`:19-29`).
- **What a section holds, in order** (`CC:transcript.tsx:269-400`):
  1. the prompt row (`:293-306`), only when there is text or files;
  2. the parts, with the unread divider before the first unread part (`:308-328`);
  3. the `answer:` row: `MarkdownAnswer` for `turn.answer`, always with `streaming={false}` (`:330-353`);
  4. the failure marker, on `lastOfRun` only (`:355-373`);
  5. **the steered pending rows**, when working (`:375`);
  6. retry (`:377-381`);
  7. live (`:383-387`);
  8. the **changes slot**, on the latest turn only (`:389-397`).
  
  After the sections come the steered rows when the last turn isn't running (`:402`), then "No messages yet." (`:404-406`).
- **No continuations.** A server turn is one owner message plus its work (`S:chats.go:236`, `S:turns.go:49-61`). A steer that lands opens a new `<section>` with its own sticky prompt.
- **Parts.** `transcriptTurns` (`V:transcript-turns.ts:117-191`) calls `stepMessages` (`V:work-to-messages.ts:356-489`) and then `displayTranscriptParts` (`V:turn-parts.ts:51-103`). The slotting is the legacy one **minus the `question` route** (`V:turn-parts.ts:28-48`).
  - `TurnPart` (`CC:transcript.tsx:100-160`) renders:
    - `step` as `StepEntryView` or `StepGroupFactsView` (same single-line rule, `V:view-kinds.ts:25-39`);
    - `agents` as `SubagentGroupView`;
    - **`response` as bare `Prose`** (live narration and the streaming answer);
    - `part` as a canvas, or compaction as the bare marker "Chat context summarized".
- **Running.** `running = working && last part && (retry===undefined || live.state==="grouped")` (`CC:transcript.tsx:317-321`).
- **Live facts.** `live.state` is `idle | planning | grouped`. **`thought` is hard-coded to `undefined`** (`V:transcript-turns.ts:186`).
  - Waiting copy: "Waiting for your answer" / `Waiting on ${title ?? "subagent"}` (`:72-86`).
- **Loading** shows the plain text "Loading conversation…" (text.base, tertiary, padding-block 16) (`CC:transcript.tsx:257-261`; `CC:transcript.stylex.ts:109-112`).
- **Errors** show the raw text in a red marker (`:263-267`).
- **Earlier** shows a marker at the very top of the column, with the legacy copy (`:238-255`).

### 2.2 Prompt bubble (`CC:user-message.tsx`, `CC:user-message.stylex.ts`)

- **Same DOM as legacy**, plus `data-testid="turn-user"` (`:255`).
- The wrapper `div` has `transcriptStyles.row` and **`userSticky`**: `position: sticky; top: 0; z-index: 10; container-type: scroll-state` (`CC:user-message.stylex.ts:65-70`).
- **Stuck state** (`:71-83`): `paddingTop` 10 and `marginBottom` 4. Under `@container scroll-state(stuck: top)` it gets `bgBase` and `shadowSm`. That condition is true for **any** stuck prompt.
- **Bubble** (`:29-61`): **background `bgMuted`** (≈#f8f8f7 light). This is a deliberate Paper change; legacy used `bgElevated`. The border is `strokeQuaternary`, becoming `strokeTertiary` on focus or hover (back to legacy since `b5812e403a`).
- **Pending, collapse and images** are unchanged (`:84-112`).
  - Images go through `attachmentUrl`, with an `ImagePlaceholder` for loading, removed (404) or failed (`CC:user-message-text.tsx`). Commit `d93a857bc9` covers the removed case.
- **Editing.** The prompt is editable only when `turn.from === undefined` (`CC:transcript.tsx:303`).
  - A clipped prompt is read whole through `scope.readEntry` before editing starts (`CC:user-message.tsx:159-181`).
  - The rule 7 hold is kept (`:160`). **There is no `reveal` or `keep`.**
  - The model `modes` are gone (`V:message-edit-state.ts:72-90`).
- **The body text** is flattened to `text` plus `files`. There are no reference, skill or excerpt chips.

### 2.3 Answer (`CC:markdown-answer.tsx`, `.stylex.ts`)

- **Layout.** The same column (gap 8): "Worked for", then prose, then actions.
  - The worked line is inline-flex, min-height 22, secondary (`stylex:24-33`).
  - A `streaming` style (`marginBlockStart: 6`, `stylex:18-20`) exists but is never used.
- **"Worked for":**
  - Copy is `` `Worked for ${formatDuration(ms)}` `` (`CC:markdown-answer.tsx:117-131`).
  - `formatDuration` **rounds**, has a 1s floor, and never shows hours (`V:format.ts:31-37`).
  - It shows when `workedMs >= 1000` and `hasWork`.
  - `workedMs = run.ended_at − run.created_at` (`CC:transcript.tsx:272-280`).
- **Action row** (`CC:markdown-answer.tsx:30-102`):
  - copy, fork and `<time>` with their tooltips, copied verbatim;
  - **icons are tertiary**, through `--nyte-content-secondary: contentTertiary` (`stylex:35`), matching Paper;
  - fork shows whenever `onFork` is set and forks at `answer.id`.
- **`replyAge`** (`V:format.ts:24-28`): "just now" (lowercase), "5m ago", "3h ago", "2d ago". **After 7 days it shows a month-day date.**
- **Live text is bare `Prose`** with no wrapper and no actions (`CC:transcript.tsx:138-149`). There is no caret; `Markdown animated isAnimating` fades words in (`C:shared/prose.tsx:224-233`).

### 2.4 Markdown (`C:shared/prose.stylex.ts`), deliberate Paper changes from `4ce9eb4de5`

- **Bullets.** Custom 5px round `currentColor` dots at `insetInlineStart: calc(-(24px/2 + 5px))`, centred on `1lh` (`:73-94`). Ordered lists keep decimals.
- **Inline code.** 12 / 18, `bgMuted`, padding 2px block and 2px inline, radius 4 (`:107-121`).
- **Cited file.** Background `color-mix(buttonFill 6%)`, `fillTertiary` on hover, colour `contentAccent`, with a leading file icon (`:146-162`; `C:shared/prose.tsx:80-81, 593-611`). In Paper chat-02, `chat-pages.ts` is drawn as a chip with an icon slot.
- **Tables** render through the `markdown/table.tsx` island.
- Everything else matches legacy.

### 2.5 Step groups (`CC:steps/*`, `V:group-*.ts`, `V:thinking-heading.ts`)

- `V:group-headline.ts` is a line-for-line port of `step-group-presentation.ts`.
  - `lastAt = last.status.endedAt ?? last.at` (`:45`), so a missing end gives 0 → no duration.
- `V:thinking-heading.ts` is identical to legacy. So are `thoughtView` and `thoughtProse` (`V:view-kinds.ts:52-84`).
- `V:group-entries.ts:21-55` has **no browser merge**. Nested calls come from the server's `message.calls` (`:51`).
- `CC:steps/group.tsx` is the same as legacy except:
  - **no density**: `preview = open!==true && running`, `expanded = !preview && (open ?? running)` (`:89-91`), which equals legacy Compact;
  - no browser case.
- `CC:steps/group.stylex.ts:12`: **`"--_group-chevron-opacity": 1`**, so the chevron always shows. Legacy hid it until hover (`486ea9bab9`).
- `CC:steps/live-preview-pin.ts` is **byte-identical**. `thinking-line.tsx`, `planning-time.ts`, `MorphText` and `ChangeStats` are identical.
- `CC:steps/use-group-open.ts:11, 19-40` keeps a **module-level `Map` per chat**, so open state is **not persisted**.

### 2.6 Tools (`CC:tools/*`, `V:tool-words.ts`)

**Dispatch** (`CC:tools/tool-call.tsx:22-45`):

| Class / name | Renders as |
|---|---|
| shell | `ShellCallView` |
| edit | `EditCallView` |
| delegate | `SubagentLineView` |
| custom `label==="codemode"` | `ScriptCallView` |
| `web_search` | `SearchCallView` |
| `web_fetch` | `FetchCallView` |
| everything else | `ToolLineView` |

- `toolStatus` (`V:tool-words.ts:57-87`) is the legacy function **without "Needs input"**. "Blocked" is unreachable, because the server has no `rejected`.
- **Tool line.** Styles, copy, outcome, preview card and panel are unchanged (`CC:tools/tool-line.tsx:85-385`), with these additions:
  - a delegate case (`:206-213`);
  - the read link only when a folder supplies an opener (`CC:open-file-context.ts`, `C:screens/chat-screen.tsx:575-591`);
  - images below the line through `ToolImages`: 64×64 `BlobImage compact`, `object-fit: cover`, radius 8, gap 4, "Image removed" placeholder (`CC:tools/tool-images.tsx:7-41`, commit `a3b45c4e00`);
  - whole results fetched once on open through `entries.read` (`CC:tools/use-full-result.ts:6-25`, `V:whole-result.ts:28-35`).
- **Shell** (`CC:tools/shell-call.tsx:255-334`): the compact line and panel only. No row actions, no detailed card, and the line never uses a description (the server's shell input has none: `server/broker/tools.go:142-146`).
- **Edit** (`CC:tools/edit-call.tsx:100-208`):
  - it can expand only when `diff.kept && readBlob` (`:127`);
  - opening it loads `git.blob` for both sides (`CC:tools/edit-diff.ts:42-59`), then shows the inline `DiffView`: margin-top 4, 1px `strokeQuaternary`, radius 8, 20px rows, max-height `min(480px, 60vh)`;
  - new copy (`:195-203`): "Loading the diff…", "The diff is binary or too large to show.", "Couldn't load the diff: {message}".
- **Script** (`CC:tools/script-call.tsx:35-155`):
  - `count = calls.length + more_calls`, with a "+{n} more" row;
  - nested rows use class icons `file-text`, `folder`, `pencil`, `console`, `agent`, `bolt` (`:26-33`; commit `b84265f2c3`);
  - the code comes from `args.code`, or from `entries.read` when the input was over 2KB.
- **Web** (`CC:tools/web-call.tsx`): legacy visuals, but results are parsed from `## [title](url)` headings (`:52-63`) of the full result, **fetched on mount** (`:67`).
- **MCP, browser, question, secret, canvas `render`, job and thread tools** all fall back to `ToolLineView`, labelled by `toolClass` (`V:work-to-messages.ts:164-232`): `mcp_<x>` reads "x: {tool.title}"; anything else shows its raw name.

### 2.7 Files Changed, unread, failure, retry, live, compaction, asks

- **Files Changed slot** (`CC:files-changed-slot.tsx:20-38`): the legacy reservation formula, verbatim.
- **Files Changed card** (`CC:files-changed-card.stylex.ts:6-53`):
  - padding 8/6/12, **border `strokeTertiary`** (Paper), `bgElevated`, radius 12, 13/18;
  - header min-height 20, no gap between rows, row padding-block 6, file name letter-spacing .005em.
  - Rows open Changes when there is a folder. Otherwise they expand into an inline diff ("Loading the diff…", "No differences.", "Couldn't load the diff: …") (`:64-130`).
  - It supports `more` ("+N more files", `:177-184`) **but is never passed `more`** (`CC:transcript.tsx:284-289`).
- **Unread divider**: verbatim (`CC:transcript-unread-view.tsx`, `CC:transcript.stylex.ts:115-129`). The boundary comes from `read_through` and window focus (`V:transcript-unread.ts`).
- **Failure**: same marker. Notices come from `V:tool-words.ts:396-421`, with no reset time. **A stopped run shows no notice**, because `runFailure` needs `status==="failed"` (`V:work-to-messages.ts:260-263`).
  - Recovery (`CC:turn-recovery.tsx:11-64`): "Compact Chat" (through `chats.compact`), "Sign In Again" (`ManageProviders`), or the model chip.
- **Retry** (`CC:live-turn.tsx:63-93`): **`Retrying in {n} s · attempt {k+1}`**, falling back to `Retrying…`. It has `title={reason}`, the shimmer, and ticks once a second.
  - This is richer than legacy: `RunView.retry.until` is new. The same string is duplicated in `V:run-status.ts:154-158`.
- **Live row** (`CC:live-turn.tsx:26-57`): verbatim, except that `thought` is never set.
- **Compaction**: a static marker "Chat context summarized" (`CC:transcript.tsx:151-157`). There is no disclosure, no summary and no live state.
- **Asks** are docked `TraySurface`s above the composer (`C:screens/chat-screen.tsx:610-628`), not transcript rows, the same as legacy. Surface: `bgElevated`, `shadowMdOutline`, padding 12, gap 8.
  - **Approval** (`CC:approval-card.tsx`):
    - title is the record title, or "Authentication required", "Permission required" or "Action needed";
    - detail in a `pre` (code text, `strokeQuaternary` border, radius 8, max-height 160);
    - buttons come from `record.actions`: the first solid, the rest outline. Escape denies;
    - text fallback: "Enter response…" plus a "Send" button.
  - **Question** (`CC:question-card.tsx`, Paper chat-06):
    - "Question" or "{i} of {n} questions", and a collapse chevron;
    - the question in bold;
    - "Asked by this chat", or "This chat kept going. You can still answer.";
    - radio rows;
    - "Dismiss", "Back", "Next", and "Submit" (⌘↵);
    - status "Sending answers…" / "Answers sent.".
  - **Secret** (`CC:secret-card.tsx`, Paper chat-07):
    - `key` icon and title; a `globe` link "Open {host}";
    - "Paste it here" with an `eye` toggle;
    - "Saved to a private file only the agent's commands can read.";
    - lifetime select "Delete after 24 hours / 3 days / 7 days / 30 days / Never delete";
    - "Decline" and "Save";
    - validation "Paste the {label} first.".

### 2.8 Scroll and follow (`CC:scroll/*`)

- `CC:scroll/follow-mode.ts` is `LT:transcript-mode.ts` line for line, minus `adjustsOnResize`.
- The driver is new glue: "NEW GLUE, not a port" (`CC:scroll/use-transcript-scroll.ts:76-80`).
  - It settles **only from a ResizeObserver** on the viewport and content (`CC:scroll/viewport-input.tsx:30-33` → `use-transcript-scroll.ts:200-206`). Scroll events only sample.
  - Reading with no anchor compensates with a `topRow` drift that does O(rows) `getBoundingClientRect` calls per scroll (`:52-70, 168-175, 196`).
- **The dock is a flex sibling below the transcript** (`C:screens/chat-screen.tsx:112-121, 609`).
  - **There is no mask**: no fade above the composer and no top fade.
  - The end gap uses `17cqb` of a viewport that already excludes the dock.
- **The scroll-to-bottom button** is the same control, placed `absolute; bottom: 8px; left: 50%; translate: -50% 0` inside the transcript frame (`CC:transcript.tsx:420-446`; `CC:transcript.stylex.ts:56-70`). That puts it above the whole dock stack.
- **There is no per-pane restore.** The transcript always starts with `initialScroll({kind:"end"})` (`use-transcript-scroll.ts:89`), and `ChatScreen` is keyed by chat (`C:shell/chat-panes.tsx:219-220`).
- **No selection hold.** **No dock wheel and no composer PageUp/PageDown.**
- **Saving a queued edit returns before it follows** (`C:screens/chat-screen.tsx:424`).
- **Older pages.** `older: true` is hard-coded (`use-transcript-scroll.ts:133, 239`). Pages load turns through `turns.list` (`packages/sdk/src/react/use-transcript-feed.ts:51-67`).

---

## 3. REGRESSIONS

Each entry gives what the user sees, the legacy and current references, the cause (R = renderer, V = sdk view logic, S = server data or event), and a fix. They are ordered roughly by how visible they are.

### Turn structure and identity

1. **Several prompts stuck at once while steering.** Steered pending rows sit inside the running `<section>` and are sticky themselves. Two or more bubbles stack at `top: 0`, each with `bgBase` and `shadowSm`, and a taller one peeks out below a shorter one. There is no handover.
   - Legacy: `LT:transcript-rows.ts:46-108, 459-470`; `LT:transcript-scroll.ts:33-65`.
   - Current: `CC:transcript.tsx:190-198, 375`; `CC:user-message.stylex.ts:65-83`.
   - Cause: R.
   - Fix: pending rows must not be sticky and must sit outside the section. Drive the stuck background from one active prompt.
2. **The stuck prompt covers the live row, the retry row and the Files Changed reservation**, because they sit inside the turn's `<section>`. Legacy kept them `group: null`.
   - Current: `CC:transcript.tsx:375-397`. Legacy: `LT:transcript-rows.ts:472-501`.
   - Cause: R.
   - Fix: render steered, retry, live and changes rows after the `</section>`.
3. **The streaming reply remounts when the turn ends.** Bare `Prose` keyed `response:<liveId>` is swapped for an `answer:<entry>` row with `MarkdownAnswer`. The user sees a flash or height jump as "Worked for" and the action row appear in a new node. This breaks rule 19.
   - Current: `CC:transcript.tsx:138-149, 330-353`; `V:work-to-messages.ts:384`.
   - Legacy: `LT:transcript-rows.ts:297-311` flips `ended` on the same row.
   - Cause: V + R, and S: live item ids differ from saved keys (`S:live.go:181, 263` vs `S:work.go:176`).
   - Fix: give the reply one stable key across live and committed, and render the answer in that row.
4. **Step groups and thoughts remount when a streamed thought is saved.** The "Thinking" → title morph is lost, an open live group snaps closed, the preview's scroll pin resets, and thoughts seen live come back folded. This happens on most turns' first group.
   - Keys: live item id vs `"<entry>:<part>"` (`S:work.go:176`); `transcriptPartKey` (`V:transcript-turns.ts:89-91`); `openKey` (`V:group-headline.ts:62`); `live:` keys (`CC:steps/use-group-open.ts:57`).
   - Cause: S.
   - Fix: the server sends the future step key, or entry and part index, on `LiveItem`; or the client derives a stable key.
5. **A turn jumps when its steps arrive late.** The prompt and answer come from `turns.watch` immediately, but `parts` stay empty until `work.list`/`work.watch` resolves. Then the groups pop in above the answer and push it down. Settled turns load one at a time.
   - Current: `packages/sdk/src/react/use-transcript-feed.ts:80-153`; `V:transcript-turns.ts:172`. Legacy used one store.
   - Cause: S, because the data is split across two feeds.
   - Fix: hold the turn, or show a step placeholder, until `TurnView.loaded`.
6. **Subagent and job reports render as owner bubbles.** They are full-width, sticky and look editable; while pending they are a tertiary bubble with "Lands at the next response". Legacy showed a one-line "Done ⟨agent⟩ Title" row that opens the child, and reports never stuck.
   - Legacy: `LT:turn-view.tsx:468-514`; `LC:tools/subagent-call.tsx:451-508`; `LT:transcript-rows.ts:215-217`.
   - Current: `CC:transcript.tsx:190-198, 293-306`.
   - Cause: R (the server does send `ChatsTurn.from`, `StoreItem.from`).
   - Fix: when `from` is set, render a report line and drop `userSticky`.
7. **"Held until your next message" is never shown.**
   - Legacy: `LT:turn-view.tsx:505-509`. Current: `StoreItem.held` (`G:892`) is never read.
   - Cause: R.
8. **The question tool sits inside step groups.** It reads "Running question" / "Ran question" and counts as "1 tool" in headlines. Legacy routed it to its own `part` and showed the Q&A record card.
   - Legacy: `LT:transcript-presentation.ts:42`; `LC:tools/question-call.tsx`.
   - Current: `V:turn-parts.ts:28-39`.
   - Cause: V + R.
   - Fix: route `tool.kind==="ask"` out of groups and build the card from `args.questions[]` plus the output.

### Step groups and thinking

9. **The chevron always shows on closed groups**, and on nested thoughts too, which reuse `root`. Legacy hid it until hover or focus-within.
   - `LT:step-group.stylex.ts:12-16` vs `CC:steps/group.stylex.ts:12`.
   - Cause: R. This was a deliberate edit for Paper chat-03.
   - Fix: restore `{default:0, ":hover":{[media.hover]:1}, ":focus-within":1}`, unless the owner keeps the Paper look.
10. **Hand cursor on group headers, previews and clickable lines.** Legacy defaulted to the arrow cursor: `pointerCursors=false` → `--nyte-cursor-interactive: default` (`L:preferences/index.ts:78-82`; `L:theme/appearance.ts:5, 27`). Current has no such theme, so the token stays `pointer` (`packages/ui/src/styles/tokens.stylex.ts:9-11`).
    - Cause: R.
11. **Group open state is forgotten after a reload.**
    - `L:drafts/drafts.ts:338-347` vs `CC:steps/use-group-open.ts:11`.
    - Cause: R.
    - Fix: persist it per chat.
12. **Thought text is silently clipped once saved, and the title can be wrong.** The server keeps the first 2KB of a saved step (`S:turns.go:22, 143-153`; `S:work.go:175-176`). `stepMessages` ignores `clipped` for thinking and text (`V:work-to-messages.ts:372-392`). The title is the *last* heading, so it comes from clipped text. Live thinking is tail-clipped at 16KB and `offset` is ignored (`S:live.go:261-268`).
    - Cause: S + V.
    - Fix: read the whole entry on expand and compute the title from the whole text.
13. **Thought durations are missing.** Thoughts that didn't stream through `runs.progress` have no `started_at`/`ended_at` (`S:work.go:35-36, 178-180`), so headlines read "Thought" with no "4s".
    - `V:group-headline.ts:45-48`.
    - Cause: S.
14. **No live "thought" label on the live row.** It is hard-coded to undefined (`V:transcript-turns.ts:186` vs `LT:transcript-rows.ts:768-785`).
    - Low impact: legacy showed it only with thinking display off.
15. **The density setting is gone.** Groups behave as Compact, and there is no Detailed mode with finished groups open and the detailed shell and edit cards.
    - `LT:step-group.tsx:129-131` vs `CC:steps/group.tsx:89-91`.
    - A deliberate scope cut; it's a product decision whether to restore it.
16. **Browser calls are no longer merged.** They show as separate verb-only lines ("Opened page", "Clicked", "Typed", "Took screenshot") with no URL, ref or text, no icons, no "{n} steps" card and no screenshot. A failure reads "browser_open · Failed".
    - `LT:step-entries.ts:65-75`; `LC:tools/browser-call.tsx` vs `V:group-entries.ts:21-55`.
    - Cause: V + R. On the S side, `browser_capture` returns text only ("Saved to {path}.", `packages/agent/src/extensions/browser.ts:92-99`).
17. **A `list` with no `path` reads "Ran list"** and counts as a tool instead of "Listed {folder}" / "Explored 1 directory". `toolClass` requires `input.path` (`V:work-to-messages.ts:189-194`), but the server defaults it (`server/broker/files.go:202-205`).
    - Cause: V.
    - Fix: default the path to ".".
18. **"Worked for" measures and formats differently.**
    - It measures the whole run (`run.created_at` is admission, so queue time is included) up to the run's end. Every turn of a multi-turn run shows the same number.
    - It rounds instead of using ceil, is hidden below 1s, and has no hours ("72m" where legacy showed "1h 12m").
    - `LT:transcript-rows.ts:365-403`, `LT:transcript-presentation.ts:116-118` vs `CC:transcript.tsx:272-280`, `V:format.ts:31-37`.
    - Cause: R + V + S (there are no turn timings).
    - Fix: compute it per turn from the step times, and use `formatWholeDuration` with ceil.

### Tools

19. **MCP calls lose their card.** An annotated title reads verb-only, "linear: List issues" (no Ran or Running); otherwise "Ran list_issues in linear". There is no brand mark and no Input/Output.
    - `LC:tools/tool-call.tsx:78-85`; `LC:tools/mcp-call.tsx` vs `CC:tools/tool-call.tsx:29-36`; `V:tool-words.ts:180`.
    - Cause: R.
    - Fix: port `mcp-call.tsx`.
20. **Secret calls render as "Ran request_secret".** A decline shows a red "· Failed", where legacy showed a muted "Asked for … · Dismissed" (`LC:tools/secret-call.tsx`).
    - Cause: R.
21. **"· Needs input" never shows.** A call blocked on the owner just keeps shimmering.
    - `presentation.ts@1794^:108-110` vs `V:tool-words.ts:60-68`.
    - Cause: S. There is no per-call waiting state; only `RunView.waiting` and `waiting_ids`.
22. **"· Blocked" never shows.** Denied calls read "· Failed".
    - `ChatsOutcome` is only `ok|error|unknown|stopped` (`G:282`; `S:entries.go:44-55`).
    - Cause: S.
23. **The shell row lost "Move to background" (`minimize`) and "Open in terminal" (`console`).**
    - `LC:tools/shell-call.tsx:327-355, 475-487, 563-572` vs `CC:tools/shell-call.tsx:316-333`.
    - Cause: R + S. There is no call↔job link; the output only says "Running in the background as job {id}…".
24. **Edit rows often can't open, and the diff loads late.** Without a folder, or without kept blobs, there is no chevron. Otherwise "Loading the diff…" flashes first. Legacy rendered the patch synchronously.
    - `LC:tools/edit-call.tsx:186-188, 301-306` vs `CC:tools/edit-call.tsx:127-141, 190-204`.
    - Cause: S (blob ids instead of the patch).
    - Fix: prefetch on hover or focus, or send small patches.
25. **Other tools show their raw names**: "Ran thread_start", "Ran job", "Ran rename_chat". `toolClass` ignores `step.tool.title` ("Start chat", "List chats", "Job", "Ask", …) (`V:work-to-messages.ts:222-231`).
    - Cause: V.
26. **Clipped tool output.**
    - The hover preview and the first expand frame show only the first 2KB (`S:turns.go:22, 143-153`). The trailing "Exit code N." is cut from long outputs.
    - Web-search chips pop in and "+N more" changes once the full result arrives. Every search row fetches on mount (`CC:tools/web-call.tsx:67`).
    - Cause: S.

### Reply, Files Changed and markers

27. **Files Changed undercounts beyond 10 files.** `run.changes.more` is dropped (`CC:transcript.tsx:284-289`; `V:view-kinds.ts:9-12, 92-96`; `G:170-177`). The card shows no added, deleted or renamed status, and is computed from the latest turn's **run**.
    - Cause: R.
    - Fix: pass `more` through. Status is S.
28. **Long answers are silently cut at 16KB, and Copy copies the cut text.** `ChatsReply.clipped` is ignored (`S:turns.go:20, 348-354`; `CC:transcript.tsx:336`).
    - Cause: S + R.
    - Fix: read the whole entry when `clipped` is set.
29. **Compaction is just a static marker.** There is no "Summarizing chat context…" live state and no summary disclosure, though the step carries up to 2KB of summary.
    - `LT:turn-view.tsx:418-448` vs `CC:transcript.tsx:151-157`.
    - Cause: R, plus S for the live state (`LiveKind` has no compaction, `S:live.go:15-22`).
30. **Compaction rewrites the previous turn.** A compaction entry joins the last turn, sets `Answer=nil` and changes `turn.run` to the compaction run (`S:turns.go:327-329, 358-364`). That earlier reply loses its answer chrome (copy, fork, time, "Worked for") and reads failure, timing and changes from the wrong run.
    - Cause: S.
31. **A stopped run shows no notice.** Legacy did show it, through the turn's end state.
    - `V:work-to-messages.ts:260-263`.
    - Cause: V.
32. **The quota failure doesn't say when it resets.** `StoreFailure` is a bare class (`G:878`; `S:turns.go:89-90`) vs `presentation.ts@1794^:978`.
    - Cause: S.
33. **Copy changes:** "Just now" became "just now", and after 7 days the timestamp is an absolute date instead of "Nd/Nmo/Ny ago".
    - `LT:transcript-presentation.ts:120-136` vs `V:format.ts:24-28`.
    - Cause: V. Confirm whether this was intended.
34. **The load state is plain text "Loading conversation…" instead of the pulsing skeleton.** Load errors show raw text with no "Try Again".
    - `LT:transcript-skeleton.tsx`, `LT:timeline.tsx:100-107` vs `CC:transcript.tsx:257-267`.
    - Cause: R.
35. **Spacing drift:**
    - live, retry and changes rows get 8px instead of 14px (`turnGap`);
    - empty rows (a `part` that renders null) still take an 8px gap;
    - steered bubbles sit about 28px below the text, against about 21px in Paper.
    - `CC:transcript.stylex.ts:44-55` vs `LT:transcript.stylex.ts:39-49`.
    - Cause: R.
36. **The approval card lost behaviour:** autofocus, arrow-key focus, "Asked by {origin}", and fixed button labels.
    - `LC:trays/approval-tray.tsx:41-128` vs `CC:approval-card.tsx`.
    - Cause: R. The labels now come from `record.actions`.

### Scroll and follow (rule numbers from `LT:transcript.md`)

37. **No fade above the composer, and the composer no longer overlays the transcript (rule 13).** Content cuts off hard at the dock's top edge, and the scrollbar track stops there. There is also no 32px top fade when nothing is stuck.
    - `LT:transcript.stylex.ts:24-31`; `LC:composer/composer.stylex.ts:51-57` vs `CC:transcript.stylex.ts:19-29`; `C:screens/chat-screen.tsx:112-121, 609`.
    - Cause: R.
    - Fix: make the dock absolute and measured, restore `--_dock-height` and the mask, and add the dock height to the end padding.
38. **A prompt taller than the view still sticks (rule 18)**, for example after "Show More" or while an editor is open.
    - Missing; legacy had `LT:transcript-scroll.ts:60`.
    - Cause: R.
39. **No per-pane restore (rules 20 and 24).** Switching chats or tabs and back always lands at the bottom.
    - `LT:transcript.tsx:568-628` vs `CC:scroll/use-transcript-scroll.ts:89`.
    - Cause: R.
40. **A text selection doesn't hold the view (rule 8).** Streaming moves the text under the pointer.
    - `LT:transcript-input.tsx:82` vs missing in `CC:scroll/viewport-input.tsx`.
    - Cause: R.
41. **The composer doesn't drive the transcript.** Wheel over the composer, trays or pills doesn't scroll it, and PageUp/PageDown in the composer don't page it (rule 5).
    - `LT:transcript-input.tsx:93-127`; `LC:session-conversation.tsx:189-208`.
    - Cause: R.
42. **Saving a queued edit doesn't follow (rule 2)** (`C:screens/chat-screen.tsx:424`). **Scroll-to-bottom doesn't reset reader input**, so growth in the next 250ms isn't followed, and it focuses the composer without `preventScroll` (`CC:scroll/use-transcript-scroll.ts:226-234`; `C:screens/chat-screen.tsx:592` vs `LT:transcript.tsx:642-650`).
    - Cause: R.
43. **The inline editor isn't revealed while typing (rule 12).** The caret runs off screen.
    - `LT:turn-view.tsx:314-318`, `LT:transcript.tsx:658-674` vs `CC:transcript-context.ts:36-46` (only `hold`).
    - Cause: R.
44. **The scroll-to-bottom button sits above the whole dock** (questions, approvals, queue, pills) instead of 8px above the composer in the pills row.
    - `CC:transcript.stylex.ts:56-70` vs `LC:composer/composer.stylex.ts:72-111`.
    - Cause: R.
45. **The earlier-history marker sits above the first prompt, not inside the clipped turn**, and `older` is hard-coded true. The work `earlier` cursor is never used, so a turn with more than about 96KB of steps silently loses its oldest steps.
    - `CC:scroll/use-transcript-scroll.ts:133, 239`; `CC:transcript.tsx:238-255`; `packages/sdk/src/react/use-transcript-feed.ts:113`; `S:work.go:103, 364-366`.
    - Cause: R + V.
46. **Performance on long chats.** There is no virtualization, and `topRow` scans the rows on every scroll event.
    - `CC:scroll/use-transcript-scroll.ts:52-70, 196`.
    - Cause: R.
47. **Risk to verify: a first frame at the top.** `ViewportInput`, and with it the ResizeObserver, mounts only after the `viewport` state is set, and attaches in an effect (`CC:transcript.tsx:409`). A frame may paint at `scrollTop` 0 before the jump to the end.

### Paper deltas that are intended, not regressions

- Bubble background `bgMuted`.
- Tertiary action-row icons.
- 5px dot bullets.
- Inline code at 12/18 on `bgMuted`.
- Citation chips with an icon.
- Files Changed border `strokeTertiary`.
- The "No messages yet." empty state.
- The retry countdown, which is richer than legacy.

### Open decision

Paper chat-03 shows **"Working Checking archived chats ⌄"** (an interim `buildSummaryLine`: "Working" + `turn.work.last`; `git show ec5d6c9341:apps/desktop/src/renderer/chat/work-summary.tsx:46-56, 183-185`). Legacy never had "Working". Its live headline was "Thinking", "Exploring", "Editing" or "Running" plus detail. Current renders the legacy group, or nothing when no steps are loaded. Chat-02's order ("Ran …" line, then "Worked for 19s", then the reply) **is** legacy behaviour: a single settled tool is a bare line, and "Worked for" heads the reply.

---

## 4. DATA

### 4.1 What the current server sends

`packages/sdk/src/live` and `packages/sdk/src/wire` are empty. The wire types are generated into `G:` from the Go structs.

**Transport.** Every `*.watch` sends a whole snapshot after each store wake, minus identical repeats (`S:watch.go:68-91`; `packages/sdk/src/react/use-feed.ts:55-104`). There are no deltas. Streaming is the draft re-sent as a 16KB tail on each wake (`S:live.go:96-132, 261-268`).

**Feeds** (`C:screens/chat-screen.tsx:197-209`):

| Feed | Builder | Type | Hook |
|---|---|---|---|
| `turns.watch` | `S:watch.go:93-183` | `ChatsChange` (`G:179-190`) | `useTurnsFeed` |
| `turns.list {before}` | `S:work.go:107-126` | `ChatsTurns` (`G:397-402`) | |
| `work.watch` (latest turn) / `work.list` (others, read once) | `S:work.go:277-390` | `ChatsWorkChange` (`G:432-437`) | `useTurnWork` (`packages/sdk/src/react/use-transcript-feed.ts:82-141`) |
| `activity.watch` (asks) | `server/activity/activity.go:62-77` | `ActivityRecord` (`G:28-42`) | |

**Types:**

- **`Turn`** (`S:turns.go:49-61`, `G:384-396`): `{id = user entry id, run (the LAST entry's run, :327-329), created_at, sequence, from?, text ≤8KB, clipped, files[], branch?, work{steps, calls, failed, last, compacted}, answer?}`.
- **`Reply`** (`S:turns.go:78-84`, `G:295-301`): `{id, created_at, sequence, text ≤16KB, clipped}`. It is the last assistant message with no tool call, and it is cleared by a later tool result or compaction (`:345-364`).
- **`RunView`** (`S:turns.go:86-100`, `G:330-344`):
  - `status`: `queued|running|stopping|unresponsive|completed|failed|stopped`
  - `error` ≤512B
  - `failure`: `rate_limit|auth|quota|context_window|overloaded|network|aborted|provider|runner`
  - `created_at` (admission), `ended_at`
  - `changes: Card{files ≤10 of {path, added, removed}, more, added, removed}`
  - `usage`
  - `partial`
  - `waiting{on: owner|subagent, chat?, title?}`
  - `retry{attempt, until, reason}` (`S:live.go:46-51, 148-157`)
- **`Step`** (`S:work.go:32-54`, `G:350-372`):
  - `key` is `"<entry>:<part>"` for text and thinking, `"call:<id>"` for tools, and the entry id for compaction.
  - `kind`: `text|thinking|tool|compaction`.
  - `entry`; `created_at` and `sequence` are the entry's, which for a tool is the assistant entry holding the call.
  - `started_at`/`ended_at`: on text and thinking only from streamed spans. Tools have `ended_at` (the result time) and no start.
  - `text` (first 2KB) and `clipped`.
  - `name`, `label` (`"$ cmd"`, `"read path"`, `"name: task"`, `S:turns.go:176-206`).
  - `tool{kind: read|list|search|edit|shell|fetch|browse|render|ask|delegate|script|other, title?, extension?}` (`S:tools.go:14-33`).
  - `input` (only when ≤2KB), `result`, `outcome` (`ok|error|unknown|stopped`).
  - `edits[] ≤20 {path, status, added, removed, old, new (blob ids)}`, `more_edits`.
  - `calls[] ≤64`, `more_calls`.
  - `images[]`, `child?`.
- **`Live`** (`S:live.go:28-44`, `G:233-247`): `{run, items[{id, kind: text|thinking|tool|retry, offset?, text, name?, label?, tool?, input?}]}`.
  - **No timestamps.**
  - `turns.watch` sends it brief (no texts); `work.watch` sends it full.
  - Item ids are engine ids, not step keys.
- **`Entry`** (`S:entries.go:69-101`; `G:220-294`): read on demand with `entries.read` for whole results.
- **Inbox `StoreItem`** (`server/store/inbox.go:17-36`; `G:885-893`): `{id, delivery: steer|queue, text ≤1KB, clipped, from, files, held}`.

**Client pipeline.**
1. `transcriptTurns` (`V:transcript-turns.ts:117-191`) produces `TurnView{turn, latest, run, state, working, loaded, messages, parts, replies, retry, live, lastOfRun}`.
2. `stepMessages` (`V:work-to-messages.ts:356-489`):
   - `at = started_at ?? created_at`;
   - skips the answer's text step (`:384`);
   - maps outcomes (`:286-308`) and the status of open tools (`:310-320`);
   - appends live thinking and text with `at = lastAt` (`:454-464`), and live tools that aren't saved yet (`:466-486`).
3. `displayTranscriptParts` (`V:turn-parts.ts:51-103`).

### 4.2 What legacy relied on and the new server no longer provides

| Legacy | Source | Now | Effect |
|---|---|---|---|
| `TurnInfo.startedAt/endedAt`, per-turn `state` | `LS:packages/schema/src/views.ts:101-126` | Only `Turn.created_at`; state comes from the run | Regression 18 |
| `settled.endedAt` on **every** part, and part `at` = start | `LS:packages/schema/src/parts.ts:22-40` | Spans only for streamed parts; tools have no start; nested calls have no time | Regressions 13 and 18 |
| Stable message ids from live to settled | `LT:transcript-rows.ts:801-909` | Live item id ≠ step key | Regressions 3 and 4 |
| Whole text of thinking, text and answer | | Clipped at 2KB / 16KB; live tail with `offset` | Regressions 12, 26 and 28 |
| `ToolOutcome.rejected`, `PartStatus.waiting`, phase `calling`, progress `fraction/detail` | `LS:packages/schema/src/tools.ts:41-60`; `parts.ts:29, 71` | Missing | Regressions 21 and 22; no line while arguments stream |
| Structured `outcome.output` (search results, edit `patch`, screenshots) | `LS:tools.ts:42-47` | Text plus `images` only | Regressions 16, 24 and 26 |
| Message `source` (child report with end, job, answer, action) and `reportsHeld` | `LS:packages/schema/src/messages.ts:100-115` | Only `Turn.from` and `StoreItem.held` | Regressions 6 and 7 |
| Prompt content chips (reference, skill, excerpt) | `LS:messages.ts:54-91` | Flattened to `text` ≤8KB plus `files` | No chips |
| Session `changes[]` with status and rename | `LS:packages/schema/src/files.ts:8-27` | Per-run `Card` ≤10 plus `more`, no status | Regression 27 |
| `Failure.resetsAt/retryAfterMs` | `LS:packages/schema/src/errors.ts:37-44` | Bare class plus error | Regression 32 |
| `execution.retrying{until}` | `LS:packages/schema/src/runs.ts:75-80` | **Richer**: `RunView.retry{attempt, until, reason}` | Countdown (improvement) |
| Waits on run, job, part or timer, with a deadline | `LS:runs.ts:47-57` | `waiting{owner|subagent}` for the going run only | No timer or job waits |
| Live compaction state | `LT:turn-view.tsx:421-435` | `LiveKind` has no compaction | Regression 29 |
| Inline question and secret records linked by call id | `LC:tools/question-call.tsx:55-71` | `ActivityRecord` has no call id and leaves once answered | Regressions 8 and 20 |
| `activity.kind==="thinking"` for the live thought | `L:data/session-activity.ts:13-28` | Missing | Regression 14 |
| `seenThrough` as a time | `LS:views.ts:150` | `read_through` as a sequence vs step or answer `sequence` | Works. A tool's sequence is its call entry's |
| Shell `description`, job↔call link | | Missing | Regression 23 |

---

## 5. MOCKUP SCRIPT

**Frame.**
- A 1280×820 window: sidebar 256px, main card from x=256.
- Conversation column 840px max with 16px gutters, so text runs from x≈360 to x≈1168, as in Paper.
- Base font InterVariable at 15/24, letter-spacing −0.018em.
- Light and dark themes.
- Give the mockup a **Legacy / Current toggle** so each regression can be shown side by side.
- The composer dock is `position: absolute` over the transcript (legacy), with the mask fade. In Current mode it is a flex sibling with no fade.

**Sample content** (from `apps/desktop/parity/fixtures.ts`; NOW = 2026-12-11 17:00Z):
- Chat "Keep pinned chats visible", folder `~/Developer/nyte`, branch `big-refactor-2`, model "Claude Sonnet 4.5 High".

### States and flows to cover

1. **Empty and new chat** (Paper chat-01). No transcript. Centred composer with "Ask Nyte, or type / for skills and @ for context". In Current, an opened empty chat shows "No messages yet." (tertiary, centred, 32px padding).

2. **Loading.**
   - Legacy: skeleton of two turns, pulsing .55↔1 over 1.6s, then land at the end.
   - Current: "Loading conversation…", then turns whose step groups pop in one by one above the answers (regression 5).

3. **Completed turn** (Paper chat-02):
   - Prompt bubble at y 66-108 (42px), "Keep pinned chats visible when I load older conversations."
   - Bare line "Ran pnpm --dir apps/renderer test". Its chevron appears on hover; clicking opens the shell panel:
     ```
     $ pnpm --dir apps/renderer test
      ✓ src/feeds/chat-pages.test.ts (12 tests) 41ms
      Test Files  1 passed (1)
           Tests  12 passed (12)
     ```
     plus "3.8s" and a copy button.
   - "Worked for 19s".
   - Reply: "I updated `displayChats` in [chat-pages.ts]. It now combines recent, pinned and older conversations by chat ID." Then the bullets "An older copy can’t overwrite a newer title or unread state." and "Each chat appears once." Then "The regression tests cover both overlapping pages and an empty first page."
   - Action row: copy, fork, "3h ago". Hover the time for "Friday, Dec 11, 2026 at 2:00 PM / Worked for 19s" (in UTC).
   - Files Changed card: "2 Files Changed" with a Review button; rows "chat-pages.ts +12 -4" and "chat-pages.test.ts +16 -3".

4. **Multi-step settled turn**, prompt "The login test fails about 1 in 5 runs. Find out why and fix it.":
   - Closed group "Edited · session.ts, explored 3 files, ran 2 commands  +3 -1". Legacy hides the chevron until hover; Current always shows it.
   - Opened, the entries are, 6px apart:
     - ThinkingLine "Reading the test ›" (folded)
     - "Read login.test.ts"
     - "Ran pnpm vitest run src/auth --repeat 10 · Failed" (red), whose output ends "AssertionError: expected undefined to be 'tok_123'\nExit code 1."
     - "Edited session.ts +3 -1", which expands to an inline diff `-  refreshSession();` / `+  await refreshSession();`
     - "Ran pnpm vitest run src/auth --repeat 10"
   - "Worked for 51s". Answer: "The test raced the session refresh. I now await `refreshSession()` before asserting…"

5. **Thought-only group.**
   - "Checking pinned chat order 4s ›". Opening it shows tertiary prose without the heading.
   - Variants: "Thought 12s"; "Thought" with no time (Current, when the thought didn't stream); a static "Only a heading 3s" with no chevron.

6. **Trouble headlines.** "2 commands succeeded, 1 failed"; "1 file read, 1 failed, 2 stopped"; "2 calls stopped"; "1 call failed".

7. **Live turn** (Paper chat-03 / chat-05). Prompt "Check the archive and search results too."
   - At t=0 the live row is hidden (22px reserved).
   - At 200ms: "Planning next moves" with the shimmer.
   - Then a live group "Thinking" (shimmer). The chevron is hidden in legacy and shows on hover. A 144px preview tails the prose "**Tracing the archive path**\n\nArchived chats come from `listArchived()`…", with the 32px top fade once it overflows.
   - The headline becomes "Exploring · 2 files", then "Editing · chat-search.ts, explored 2 files  +6 -2". Inside: "Read chat-search.ts", "Read archive.ts", "Edited chat-search.ts +6 -2", and a shimmering "Running pnpm vitest run src/feeds".
   - Narration streams as Prose below: "I’ll check how search results and archived chats handle duplicate IDs."
   - Scroll up inside the preview: the tail pauses. Scroll back to its end: it resumes.
   - At the end, show the commit. In Legacy mode the reply row stays in place and gains "Worked for 34s" and the actions. In Current mode, flash the swap (regressions 3 and 4) and the group collapsing back.
   - After 15s with nothing new: "Taking longer than expected…".
   - Paper alternative to show as an option: "Working Checking archived chats ⌄".

8. **Steering** (chat-05). Steer "Skip pinned chats, those already dedupe." appears as a pending bubble: tertiary text, 200ms rise from 4px, tooltip "Lands at the next response". Then scroll so the turn's prompt sticks:
   - Legacy: one stuck prompt with `bgBase` + `shadowSm`; the joining prompt pushes it off.
   - Current: both bubbles stuck at top:0 and stacked (regression 1); the stuck prompt overlaps the live row and the Files Changed reservation (regression 2).

9. **Waiting.**
   - Live row "Waiting for your answer" with the Question tray docked (chat-06: "Which material should be the default sidebar finish on macOS?", options "Glass vibrancy" and "Classic solid", Dismiss, Submit).
   - "Waiting on Audit the auth module" (a subagent).
   - A Secret tray (chat-07): "Linear API key", "Used to fetch issue details for the release checklist.", "Open linear.app", Decline and Save.
   - An approval tray: "Run this command?" with a `pre` holding `rm -rf node_modules && pnpm install`, then "Allow once", "Allow for this session" and "Deny".

10. **Retry.**
    - Current: shimmering "Retrying in 12 s · attempt 3", ticking down to "Retrying…", with the title "529 overloaded_error: Overloaded".
    - Legacy: "Retrying…".

11. **Failure.**
    - Red, after the last turn of the run: "This chat no longer fits the model's context window. [Compact Chat]".
    - Variants: "The provider rejected the sign-in. [Sign In Again]"; the overloaded notice "The model is temporarily unavailable. Try again shortly."; legacy quota "Provider quota reached. Resets in 2h 14m.".
    - Stopped run: lines end "· Stopped" in tertiary and no notice appears (Current); the shell output ends "Stopped before it finished.".

12. **Unread.** Open a chat where the reply landed while away: a `──── New ────` divider (12px, rules in `strokeQuaternary`) above "I’ll check how search results…".

13. **Compaction.**
    - Legacy: live "Summarizing chat context…" (shimmer), then "Chat context summarized ›", which expands to an indented summary with a 1px left rule: "The owner is fixing duplicate chats in the sidebar. Done: dedupe by id in chat-pages.ts…".
    - Current: the static marker, and the previous reply losing its action row (regression 30).

14. **Tool gallery** (one turn, group opened):
    - "Listed renderer" (Current bug: "Ran list").
    - "Read tool-line.tsx" (a link).
    - "Read screenshot.png" with a 64px thumbnail.
    - "missing.ts read · Failed".
    - Script card: [script] "Ran script  3 calls in Linear, GitHub", with rows "[linear] List issues "ENG" · "open"", "[github] Get pull request 4821 · Failed" plus a hanging error, and "+2 more".
    - MCP legacy card: "[linear] Ran **List issues** in Linear", whose Input is `team "ENG"`, `state "open"` and whose Output is "ENG-412 Pinned chats vanish after paging…", taking "1.2s". Current shows "linear: List issues".
    - Web: "[search] Searched web  stylex light-dark tokens" with chips stylexjs.com, github.com, developer.mozilla.org, web.dev and "+3 more"; "[globe] Read [developer.mozilla.org /en-US/docs/Web/CSS/color_value/light-dark]".
    - Browser legacy card: "Browser · localhost:5173/chat · 4 steps" with a screenshot, steps "Opened localhost:5173/chat", "Clicked e14", "Typed “hello” e22", "Took screenshot". Current shows four bare verb-only lines.
    - Secret legacy: "[key] Got OpenAI API key OPENAI_API_KEY" and "Asked for OpenAI API key · Dismissed". Current: "Ran request_secret".
    - Question legacy record card: "Which material…? — Glass vibrancy", "Ship it this release? — *Skipped*", "Answered after the agent moved on". Current: "Ran question".
    - Long output: the head, then "Show 48 KB more", then the tail.
    - Hover preview card on a closed line: 360px, scales from .95 over 200ms.

15. **Subagent report.**
    - Legacy: "Done ⟨agent⟩ Review renderer scope", plus "· Held until your next message" in warning tone.
    - Current: a sticky bubble with the report text.

16. **Long prompt.** Clamped to 84px with a fade and "Show More". After expanding, a prompt taller than the view must not stick (rule 18; regression 38).

17. **Edit an earlier message.** Click the bubble or press F2, and it becomes the composer with "Edit message". The row holds its place. Typing many lines keeps the caret in view (legacy), while in Current it runs off screen. An empty save shows "A message cannot be empty."

18. **Files Changed with 7 files.**
    - Legacy: 4 rows, then "⋯ Show 3 more".
    - Current, for 13 files: the server sends 10 plus `more: 3`, and the title says "10 Files Changed" (regression 27).
    - While working, the empty ~188px reservation sits under the live row, clamped to `100cqb − 320px`.

19. **Scroll behaviours.** Show a Following/Reading badge and the anchor key.
    - Streaming while Following stays within 1px of the end.
    - Wheel up enters Reading; streaming no longer moves the view. Past 60px from the end the scroll-to-bottom button fades in over 100ms, 8px above the composer (legacy) or above the whole dock (Current).
    - Clicking the button follows and focuses the composer.
    - Expanding a group while Reading keeps its header at the same y.
    - "Show More" on a row above the view doesn't move the visible text.
    - Wheel over the composer scrolls the transcript, and PageUp in the composer pages up 0.9 of the view (legacy only).
    - Selecting text while streaming holds the row (legacy only).
    - Resizing the pane with a height slider shows the end gap `min(114, 17% of the room)` and the reservation clamp.
    - Near the top, "Loading Earlier Steps" appears, prepends without moving the view, and after 3 empty pages becomes "Show Earlier Steps".
    - Switch chats and come back: legacy restores the same row at the same offset; Current jumps to the end.
