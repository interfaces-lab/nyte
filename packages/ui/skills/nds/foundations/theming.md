# Theming

Token overrides, className, and xstyle.

| Layer         | Owns                                                  |
| ------------- | ----------------------------------------------------- |
| Base UI       | Interaction, focus, ARIA, state attributes            |
| `@nyte-ai/ui` | Component styling via StyleX tokens |
| App           | Layout, typography, identity, composites              |

## Color scopes

```tsx
import { create, props } from "@stylexjs/stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { role } from "@nyte-ai/ui/styles/vars.stylex";

const styles = create({
  panel: { backgroundColor: role.fillTertiary },
});

export function PreviewPanel() {
  return <section {...props(surfaceTheme.blue, styles.panel)}>Preview</section>;
}
```

## Styling a component

| Prop        | Accepts                                                |
| ----------- | ------------------------------------------------------ |
| `xstyle`    | `create()` styles within the part's `Restyle` contract |
| `className` | String or supported state function                     |
| `style`     | `CSSProperties` or supported state function            |

## Data attributes

| Component        | Attributes                                     |
| ---------------- | ---------------------------------------------- |
| `Avatar`         | `data-slot="avatar"`, `data-size`, `data-tone` |
| `AvatarImage`    | `data-slot="avatar-image"`                     |
| `AvatarFallback` | `data-slot="avatar-fallback"`                  |
| `Input`          | `data-slot="input"`                            |
| `InputGroup`     | `data-slot="input-group"`                      |
| `Textarea`       | `data-slot="textarea"`                         |

## Dark mode

```ts
import { applyDisplayMode } from "@nyte-ai/ui/appearance";

applyDisplayMode("dark");
```

`applyDisplayMode("dark")` sets `color-scheme: dark` and `data-display-mode="dark"`.

## Materials

`--nyte-reduce-transparency` switches material roles between Glass (`0`, default) and Classic (`1`, opaque surfaces).

| Role              | Glass (`--nyte-reduce-transparency: 0`) | Classic (`--nyte-reduce-transparency: 1`) |
| ----------------- | --------------------------------------- | ----------------------------------------- |
| `windowWash`      | `#ffffff29` light · `#0000006b` dark    | `bgChrome`                                |
| `sidebarMaterial` | `bgChrome` at 64%                       | `bgChrome`                                |
| `surfaceMaterial` | `bgBase` at 84%                         | `bgBase`                                  |
| `popupMaterial`   | `bgElevated` at 80%                     | `bgElevated`                              |

Pair `popupMaterial` with `appearance.popupMaterialFilter`, which blurs the page behind it by 12px, or use `floatingSurfaceStyles`. A bar that covers scrolling content inside a popup uses `bgElevated`.

## Accent

`intent.primary` reads the `--nyte-accent-*` ramp (defaulting to blue) and focus rings read `--nyte-accent-focus`. Override these variables on `:root` to recolor primary buttons, switches, links, and focus rings together. The desktop app derives them automatically from the accent color selected in Appearance settings.
