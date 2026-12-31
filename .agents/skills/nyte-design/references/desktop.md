# Desktop

## Surfaces

Inside `apps/desktop`, take spacing from the desktop tokens in `apps/desktop/src/renderer/theme/schema.stylex.ts`, then from the named `gap.*` and `inset.*` decisions in the `nds` Spacing foundation. Raw `space.*` is for sizes and offsets.

| Surface | Tokens and parts |
| --- | --- |
| Chrome | `sidebar.*`, `tab.*` |
| Transcript | `conversation.measure`, `conversation.rowGap`, `conversation.turnGap` |
| Work panes | `shell.*`, `diffView.*` |
| Popups | `menu.*`, `command.*`, `floatingSurfaceStyles`, `floatingMotion` |
| Dialogs | `Dialog` for input or information, [ConfirmDialog](../../../../packages/ui/skills/nds/components/alert-dialog.md) for destructive actions |
| Settings | `settings.*` in one `settings.contentWidth` column, titles from `settingsPatterns.pageTitle` and `settingsPatterns.sectionTitle` |
| Data views | `ShareBar` and `Empty` from `settings/usage-parts.tsx`. Use `Table` for new tables. Outside Settings, use one centered column no wider than `conversation.measure` |

- Use `row.gap` within a unit, `sidebar.listGap` and `conversation.rowGap` between list items, `settings.cardGap` between groups, `settings.sectionGap` and `conversation.turnGap` between sections.
- Prose stays within the surface's measure. `Markdown` caps its text at `type.proseMeasure` inside that. Code blocks and tables fill the surface.
- Rows inside a card are separated by `hairline.tableCell`.
- For usage views outside desktop, copy the part you need from `apps/desktop/src/renderer/settings/usage-parts.tsx`.

## Copy

- Noun-phrase settings rows are Title Case, like sections ("Preferred Hostname").
- Window titles keep the macOS `Name — App` separator.

## Review

- Look at the change in a running window started as `apps/desktop/AGENTS.md` says. Never change the user's own window or its chats.
- Check Glass and Classic (Reduce Transparency) as well as light, dark, Increase Contrast and forced colors.
