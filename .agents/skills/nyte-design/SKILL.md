---
name: nyte-design
description: >
  Design rules for Nyte's own apps: the tokens and parts each desktop surface uses, settings and
  usage parts, and review steps. Use with the `nds` skill before building or reviewing a screen,
  panel, dialog or settings page in `apps/` or `packages/`.
paths:
  - "packages/ui/src/**/*.tsx"
  - "packages/lab/src/**/*.tsx"
  - "apps/desktop/src/renderer/**/*.tsx"
  - "apps/web/src/**/*.tsx"
---

# Nyte design

Read the `nds` skill (`packages/ui/skills/nds/SKILL.md`) first: it holds the surface, layout, hierarchy, spacing, data and copy rules. This file adds what is particular to Nyte's own apps. Read `nyte-styles` when writing StyleX.

Lint (`nyte-design/*`, `nyte-copy/*`) enforces the mechanical rules, and its messages state the fix. A new mechanical check goes into lint, not here.

## Surfaces

Inside `apps/desktop`, take spacing from the desktop tokens in `apps/desktop/src/renderer/theme/schema.stylex.ts` before raw `space.*`.

| Surface | Tokens and parts |
| --- | --- |
| Chrome | `sidebar.*`, `tab.*` |
| Transcript | `conversation.measure`, `conversation.rowGap`, `conversation.turnGap` |
| Work panes | `shell.*`, `diffView.*` |
| Popups | `menu.*`, `command.*`, `floatingSurfaceStyles`, `floatingMotion` |
| Dialogs | `Dialog` and `AlertDialog` parts |
| Settings | `settings.*` in one `settings.contentWidth` column, titles from `settingsPatterns.pageTitle` and `settingsPatterns.sectionTitle` |
| Data views | `ShareBar` and `Empty` from `settings/usage-parts.tsx`. `Table`, not the `role="table"` divs of `usage-tables.tsx`. Outside Settings, one centered column no wider than `conversation.measure` |
| Docs | `apps/web/AGENTS.md` |
| Lab prototypes | `packages/lab/AGENTS.md` |

- Gaps: `row.gap` within a unit, `sidebar.listGap` and `conversation.rowGap` between list items, `settings.cardGap` between groups, `settings.sectionGap` and `conversation.turnGap` between sections.
- Prose stays within the surface's measure. `Markdown` caps its text at `type.proseMeasure` inside that; code blocks and tables fill the surface.
- Rows inside a card are separated by `hairline.tableCell`.
- Outside desktop, copy the usage part you need rather than inventing a different one.
- The `animate` skill covers custom transitions.

## Copy

- Noun-phrase settings sections and rows are Title Case ("Paired Devices", "Preferred Hostname").
- A data view's controls are Title Case and its section headings sentence case: the tab "Chat Cost" opens the section "Chat cost".
- Window titles keep the macOS `Name — App` separator.
- Run the `clean-copy` skill over new captions and hints.

## Review

- Look at the change in a running window. Use one that is already open, or start one as `apps/desktop/AGENTS.md` says. Never change the user's own window or its chats.
- Check Glass and Classic (Reduce Transparency), light and dark, Increase Contrast, and forced colors.
