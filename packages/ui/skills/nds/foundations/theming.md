# Theming

Token overrides, className, and xstyle.

| Layer         | Owns                                                      |
| ------------- | --------------------------------------------------------- |
| Base UI       | Interaction, focus, ARIA, state attributes                |
| `@nyte-ai/ui` | Component styling through StyleX tokens |
| App           | Layout, typography, identity, composites                  |

## Colour scopes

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

| Prop        | Takes                                                  |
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

`applyDisplayMode("dark")` sets `color-scheme: dark`, `data-display-mode="dark"`, and updates `--nyte-popup-material-filter` from `blur(12px)` to `blur(12px) brightness(120%)`.

## Materials

`--nyte-reduce-transparency` switches material roles between Glass (`0`, default) and Classic (`1`, opaque surfaces).

| Role              | Glass (`--nyte-reduce-transparency: 0`) | Classic (`--nyte-reduce-transparency: 1`) |
| ----------------- | --------------------------------------- | ----------------------------------------- |
| `windowWash`      | `#ffffff29` light · `#0000006b` dark    | `bgChrome`                                |
| `sidebarMaterial` | `bgChrome` at 42% light · 36% dark      | `bgChrome`                                |
| `surfaceMaterial` | `bgBase` at 84% light · 72% dark        | `bgBase`                                  |
| `popupMaterial`   | `bgElevated` at 80% light · 90% dark    | `bgElevated`                              |

## Surface tint and custom hue

`applyTint()` tints neutral surfaces (`bgChrome` at 100%, `bgBase`, `bgMuted`, and `bgElevated` at 50%) toward `--nyte-custom-hue` scaled by `--nyte-custom-chroma-scale` (defaults `250` and `1`). `surfaceTheme.custom` scopes a custom OKLCH ramp from the same two variables.

```ts
import { applyTint } from "@nyte-ai/ui/appearance";

document.documentElement.style.setProperty("--nyte-custom-hue", "210");
document.documentElement.style.setProperty("--nyte-custom-chroma-scale", "0.6");
applyTint();
```
