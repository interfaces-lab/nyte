---
name: nyte-design
description: >
  Use for Nyte product flows, UI implementation and review, copy, interaction fixes,
  user-visible behavior, NDS components, StyleX, tokens and themes.
---

# Nyte product design

## Choose the task

| Task | What to do |
| --- | --- |
| Shape | Explain the problem with a short trace. Compare viable flows, recommend one and say how to tell it works. Leave code alone unless asked to implement. |
| Implement | Trace the action through the product, then make the smallest change that completes it. |
| Review | Report findings by user impact, with location, evidence, consequence and a concrete fix. Edit only when asked. |
| Copy | Check what the action actually does. Change the words and accessible names together. Flag any mismatch that needs a behavior change. |
| Harden | Keep the chosen flow. Fix failures such as lost input, trapped focus, clipped content or a retry that repeats an action. |

## Decide what the person needs

Trace who acts, which chat, run, folder or workspace changes, what persists and where the person returns. Check permissions, failure and recovery in the code that owns the action.

The [chat menu](../../../apps/desktop/src/renderer/sidebar/chat-menu.tsx) can restore an archived chat. Deletion permanently removes history and stops active work, so the [confirmation](../../../apps/desktop/src/renderer/sidebar/delete-chat.tsx) changes from "Delete Chat" to "Stop and Delete" while a run is active.

Before adding a control, check whether an existing action, a clearer label or a better default solves the problem.

## Read what applies

| Work | Source |
| --- | --- |
| Hierarchy, layout, data, copy or accessibility | [NDS guide](../../../packages/ui/skills/nds/SKILL.md) and its component and foundation pages |
| Desktop UI and usage views | [Desktop](references/desktop.md). For the integrated browser, also `integrated-browser`. |
| StyleX, root CSS, tokens, themes, Tailwind or compiler behavior | [StyleX](references/stylex.md) |
| iPhone screens and controls | [iOS UI](../ios-ui/SKILL.md) |
| Interactive terminal client | [TUI guidance](../../../apps/tui/AGENTS.md) |
| Commands and print mode | [CLI design](../cli-design/SKILL.md) |
| Web docs and design examples | [Web guidance](../../../apps/web/AGENTS.md) and the component's `packages/ui/src/<entry>.doc.ts` |
| Lab prototypes | `packages/lab/AGENTS.md` and the app surface being reproduced |
| New captions or hints | `clean-copy` |
| Custom transitions | `animate` |

## Verify the outcome

For UI changes and reviews, exercise the primary action, cancel and retry where available. Check draft retention after a failed save and focus after closing a dialog or removing a selected item. Try long names at normal and narrow widths.

Say which states you saw running and which you judged from source only.

Record accepted decisions with their scope, reason and example in the relevant reference. Edit shared NDS guidance in `packages/ui/scripts/skill/` or component docs and run `pnpm --dir packages/ui sync:skill`.
