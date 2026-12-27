---
name: nyte-design
description: >
  App-specific design rules for Nyte: surface taxonomy and spacing rhythm, desktop settings and
  usage components, UI copy conventions, and visual review steps. Pair with the NDS skill
  (`packages/ui/skills/nds/SKILL.md`) before building or reviewing any screen, panel, dialog,
  settings page, dashboard, chart, or empty state in `apps/` or `packages/`. See `nyte-styles` for
  tokens and StyleX mechanics.
paths:
  - "packages/ui/src/**/*.tsx"
  - "packages/lab/src/**/*.tsx"
  - "apps/desktop/src/renderer/**/*.tsx"
  - "apps/web/src/**/*.tsx"
---

# Nyte design

Lint (`nyte-design/*` and `nyte-copy/*`) enforces spacing/size scales, color roles, font weights, hover media guards, disabled ink usage, container insets, all-caps restrictions, custom blur bans, `@nyte-ai/ui` restyling contracts, clickable non-controls, enter handlers on popups, and copy rules (Title Case labels, specific confirm labels, disabled captions, no em dashes or exclamation marks). TypeScript enforces `aria-label` on icon-only `Button` and `Toggle` instances. Promote any future mechanical check into a lint rule rather than keeping it here.

Read `packages/ui/skills/nds/SKILL.md` first for general NDS layout, hierarchy, spacing, data visualization, and accessibility rules. This file specifies rules unique to Nyte's first-party apps. Pair with `nyte-styles` when writing StyleX.

## Surface taxonomy

Nyte uses a single visual language; surfaces vary density and chrome, not vocabulary. Identify the target surface before designing layout. Inside `apps/desktop`, prefer semantic desktop spacing tokens from `apps/desktop/src/renderer/theme/schema.stylex.ts` over raw `space.*` values. Outside desktop, select `space.*` steps by relationship per the NDS spacing table.

| Surface | Usage | Primary focus | Rhythm and framing |
| --- | --- | --- | --- |
| Chrome (titlebar, tab strip, sidebar) | Scanned at a glance | Current location and next navigation target | `sidebar.*`, `tab.*`, `text.base` rows, no headings, `sidebarMaterial` |
| Transcript | Read sequentially, including live streams | Latest response and pending user prompts | `conversation.measure`, `conversation.rowGap`, `turnGap`, `text.prose` |
| Workbench panes (editor, browser, diff, terminal) | Sustained focus | Content first; minimal chrome | `shell.*`, `diffView.*`, minimal toolbars |
| Popups (menu, select, tooltip, preview card, command) | Transient single choice | Options ordered by frequency | `menu.*`, `command.*`, `floatingSurfaceStyles`, `popupMaterial` |
| Dialogs | Blocking single decision | Prompt and explicit confirm action | `Dialog` / `AlertDialog` parts, one primary action |
| Settings | Quick lookup and toggle | Setting label and control | `settings.*`, single `settings.contentWidth` column, section titles, row cards |
| Data views (usage, limits, dashboards) | Quantitative breakdown | Summary metric and supporting breakdown | `BarChart`, `Meter`, `Table`; reuse `settings/usage-*` (`Empty`, `Bone`), use `Table` (not `role="table"` divs from `usage-tables.tsx`). Outside Settings, single centered column <= `conversation.measure` |
| Docs (`apps/web`) | Reference reading | Documented API with live `<Preview>` | See `apps/web/AGENTS.md` |
| Lab prototypes | Isolated interaction test | Behavior under evaluation | See `packages/lab/AGENTS.md` |

Do not mix surface conventions across contexts. Settings pages are not dashboards, popups are not miniature pages, transcripts are not card feeds, and in-app data views stay on the 13px base with standard app materials (no marketing heroes).

## Rhythm and typography

- Use desktop rhythm tokens: `row.gap` (within a unit), `sidebar.listGap` and `conversation.rowGap` (list items), `settings.cardGap` (groups), and `settings.sectionGap` / `conversation.turnGap` (sections).
- Titles leading by font size use `type.weightMedium` (`settingsPatterns.pageTitle`). Body-size section headings and primary lead metrics (`amount` in `settings/usage-spend.tsx`) use `type.weightSemibold` (`settingsPatterns.sectionTitle`).
- Constrain prose to the surface measure (`conversation.measure` or `settings.contentWidth`). `Markdown` caps its text at `type.proseMeasure` inside that; code blocks and tables fill the surface.
- Separate rows inside a card with `hairline.tableCell`.

## Settings and usage components

- Reuse `ShareBar`, `Bone`, and usage `Empty` from `apps/desktop/src/renderer/settings/usage-parts.tsx` inside `apps/desktop`. Outside desktop, copy the required primitive rather than inventing a divergent component.
- Preserve final layout geometry during loading using `Bone` and `SpendBone`.

## Copy conventions

- Follow macOS Title Case for buttons, menu items, tabs, and noun-phrase settings sections/rows ("Paired Devices", "Preferred Hostname").
- Controls in data views use Title Case while section headings use sentence case (for example, tab "Chat Cost" opens section "Chat cost" in `settings/usage-tables.tsx`).
- Window titles keep the macOS `Name — App` separator.
- Apply the `clean-copy` skill to remove redundant captions and defensive hints.

## Motion

Popups use `floatingMotion`. Follow the `animate` skill for custom transitions.

## Review checklist

- Look at the change in a running window. Use one that is already open, or start one as `apps/desktop/AGENTS.md` says. Never change the user's own window or its chats.
- Verify Glass and Classic (Reduce Transparency), light and dark modes, Increase Contrast, and forced colors.
