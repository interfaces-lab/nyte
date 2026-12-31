# Changelog

## Unreleased

- Removed Skeleton and its `./skeleton` entry. Read content ahead, and show Loader for a read that takes longer than a second.
- Removed `above` from ToastStack. Toasts always sit in the window's bottom end corner.
- The agent skill in `skills/nds/` is now "Design like Nyte": one guide that is enough to build a Nyte interface, with the surfaces, the working passes, and the foundation values for when NDS can't load.
- Added swipeable sheets, side drawers and full-screen pages to `Dialog`. Swipes use native scroll snapping. A spring moves the panel when you open it, change its height or close it.
- Added `ControlScope` in `./control-scope`: it sets the default size of every control inside it, and with `shape="pill"` draws them as pills. Removed the `pill` prop from Button, ButtonLink, SplitButton, Toggle, SelectTrigger and InputGroup, and the `--nyte-btn-pill-padding-inline-*` tokens. In a pill scope buttons have 2px more padding at each end, and `Input`, `InputGroup` and `PasswordField` are pills too. Dialogs, menus, popovers and toasts keep corners and size `md`.
- Removed Button and SelectTrigger size `xl` and the `--nyte-btn-*-xl` tokens. Use `lg`.
- Renamed Kbd `variant="pill"` to `"filled"`.
- Added named spacing decisions to `styles/schema.stylex`: `gap.text`, `gap.icon`, `gap.toolbar`, `gap.controls`, `gap.stack` and `gap.section`, and block and inline insets for chips, rows, boxes and cards (`inset.rowBlock`, `inset.rowInline` and so on), over new `--nyte-gap-*` and `--nyte-inset-*` variables. `native-tokens` exports them as `gap` and `inset`.
- Stack, Grid and Card take `gap` steps `0.5` (2px) and `1.5` (6px).

## 0.1.0

The first published release of `@nyte-ai/ui`, NDS.

- Components, each from its own entry: Alert dialog, Autocomplete, Avatar, Badge, Banner, Breadcrumbs, Button, Card, Chart, Checkbox, Collapsible, Command, Context menu, Dialog, Divider, Empty state, File type icon, Grid, Icon, Input, Kbd, Link, Loader, Markdown, Menu, Meter, Morph, Number field, Popover, Preview card, Resizable, Row, Scroll area, Select, Skeleton, Slider, Spinner, Stack, Switch, Table, Tabs, Text, Toast, Toggle, Toggle group, Toolbar, Tooltip and Virtual list.
- Native versions of Avatar, Badge, Card, Divider, Kbd, Skeleton, Spinner, Stack and Text for React Native, under the `react-native` condition, with tokens for native code in `native-tokens` and colour values in `platform-colors` and `platform-ramps`.
- Compiled components with their styles in `ui.css`, so apps don't need the StyleX compiler.
- Tokens for colour, space, type, radius, shadow and motion, as `--nyte-*` CSS variables in `ui.css` and as StyleX variables in `styles/*.stylex`.
- Hue scopes and status intents in `surface-theme`, and light and dark display modes in `appearance`.
- An accent ramp, `--nyte-accent-*` and `--nyte-accent-focus`, blue by default. Primary buttons, switches, links and focus rings read it, so overriding it recolours them together.
- `styles/base.css` for the page reset, `styles/tailwind.css` for Tailwind CSS 4, and the Inter variable font in `fonts/`.
- Code themes and wrappers for Pierre's diffs, file trees, highlighting and words in `code-themes`, `diffs`, `trees`, `highlights` and `words`.
- Vite, Rollup and esbuild plugins in `stylex` for apps that compile the components from source.
- An agent skill in `skills/nds/` with the layout rules and a page per component.
- Icons drawn with Lucide.
