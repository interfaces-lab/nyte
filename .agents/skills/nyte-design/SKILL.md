---
name: nyte-design
description: >
  The design rules that apply only inside Nyte's apps: which surface a screen sits on and its
  rhythm, the desktop's settings and usage parts, and Nyte's words and review habits. Load it with
  the NDS skill (`packages/ui/skills/nds/SKILL.md`), which has the general rules, before
  designing, building or reviewing a screen, panel, dialog, settings page, dashboard, chart or
  empty state in `apps/` or `packages/`. Token values and StyleX mechanics are in `nyte-styles`.
paths:
  - "packages/ui/src/**/*.tsx"
  - "packages/lab/src/**/*.tsx"
  - "apps/desktop/src/renderer/**/*.tsx"
  - "apps/web/src/**/*.tsx"
---

# Nyte design

Lint checks values: the space and size scales, colour roles, weights, hover guards, faded and disabled ink, container insets, all-caps, custom blur, restyled `@nyte-ai/ui` parts, clickable non-controls, and copy (Title Case labels, specific confirm labels, captions on disabled controls, em dashes and exclamation marks). Types make an icon-only `Button` or `Toggle` take an `aria-label`. When a rule here can be checked, it becomes a `nyte-design/*` or `nyte-copy/*` rule and leaves this file.

Read the NDS skill first, at `packages/ui/skills/nds/SKILL.md`. It has the general rules: what wins when rules compete, hierarchy, spacing, when a frame, border, colour or icon is earned, numbers and charts, words, motion, what to refuse and the review pass. This file adds what only holds inside Nyte's apps. Pair it with `nyte-styles` for how to write the styles.

## Name the surface first

Nyte has one visual language. Surfaces change density and chrome, never the language. Decide which one you're on before you lay anything out. Inside `apps/desktop`, use the surface's named rhythm from `apps/desktop/src/renderer/theme/schema.stylex.ts` before raw `space.*` steps. Everywhere else those names don't exist; pick `space.*` steps by relationship, as the NDS skill's spacing table says.

| Surface | How it's used | What leads | Rhythm and frame |
| --- | --- | --- | --- |
| Chrome: titlebar, tab strip, sidebar | Glanced at while working; scanned, never read | The current place and the next click | `sidebar.*`, `tab.*`, `text.base` rows, no headings, `sidebarMaterial` |
| Transcript | Read top to bottom, often while it streams | The latest answer and anything that needs the user | `conversation.measure`, `conversation.rowGap`, `turnGap`, `text.prose` |
| Workbench panes: editor, browser, diff, terminal | Worked in for minutes | The content itself; chrome stays out of the way | `shell.*`, `diffView.*`, minimal bars |
| Popups: menu, select, tooltip, preview card, command | Opened for one choice, then gone | The options, in the order they're used | `menu.*`, `command.*`, `floatingSurfaceStyles`, `popupMaterial` |
| Dialogs | Interrupts for one decision | The question and the specific confirm label | `Dialog` / `AlertDialog` parts, one primary action |
| Settings | Visited to change one thing, then left | The setting's name and its control | `settings.*`: one `settings.contentWidth` column, section title, card of rows |
| Data views: usage, limits, dashboards | Checked to answer "how much, and where did it go" | The answer and the breakdown that proves it | `BarChart`, `Meter`, `Table`; `settings/usage-*` for figures, `Empty` and `Bone`, but `Table` for tabular data, not the `role="table"` divs in `usage-tables.tsx`. Outside Settings, one centred column no wider than `conversation.measure` |
| Docs (`apps/web`) | Read alone to learn or look something up | The thing being documented, with a live `<Preview>` | See `apps/web/AGENTS.md` |
| Lab prototypes | One question, tested in a card | The behaviour under test | See `packages/lab/AGENTS.md` |

Don't carry one surface's habits to another. A settings page is not a dashboard, a popup is not a small page, and the transcript isn't a card feed. A dashboard inside the app is still the app: same materials, same 13px base, no marketing hero.

## Nyte's rhythm and type

- The spacing levels have desktop names: `row.gap` inside one unit, `sidebar.listGap` and `conversation.rowGap` between items, `settings.cardGap` between groups, and `settings.sectionGap` and `conversation.turnGap` between sections.
- A title that leads by size takes `type.weightMedium` (`settingsPatterns.pageTitle`). A section heading at body size takes `type.weightSemibold` (`settingsPatterns.sectionTitle`), as does the one large lead figure (`amount` in `settings/usage-spend.tsx`).
- Prose stays inside its surface's measure, `conversation.measure` or `settings.contentWidth`.
- Inside a card, divide rows with `hairline.tableCell`.

## Settings and usage parts

- `ShareBar`, `Bone` and the data view's `Empty` live in `apps/desktop/src/renderer/settings/usage-parts.tsx`. Use `ShareBar` for a share of a whole inside `apps/desktop`. Outside the app, copy the one you need whole rather than designing another.
- An empty view in the usage pages uses that `Empty`, and loading keeps the final layout with `Bone` and `SpendBone`.

## Words in Nyte

- Title Case follows macOS, for settings sections and rows that name a thing ("Paired Devices", "Preferred Hostname") as well as buttons, menus and tabs.
- A control keeps Title Case inside a data view: the usage view's tab "Chat Cost" opens the section "Chat cost" (`MODEL_DETAILS` in `settings/usage-tables.tsx`).
- A window title keeps the macOS `Name — App` separator.
- The `clean-copy` skill has the full list of copy to cut.

## Motion in Nyte

Popups take `floatingMotion`. For craft, load `animate`.

## Review in Nyte

- Never start a dev server. Capture the running app or lab window read-only, or ask the user for a capture.
- Check Glass and Classic (Reduce Transparency) as well as light and dark, Increase Contrast and forced colours.
