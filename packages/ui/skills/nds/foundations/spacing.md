# Spacing

One 4px unit, Tailwind's steps, and named structural measurements.

Import `space` from `@nyte-ai/ui/styles/schema.stylex` and `hairline` from `@nyte-ai/ui/styles/hairline.stylex`.

| Token | Size |
| --- | --- |
| `space.px` | 1px |
| `space.s0_5` | 2px |
| `space.s1` | 4px |
| `space.s1_5` | 6px |
| `space.s2` | 8px |
| `space.s2_5` | 10px |
| `space.s3` | 12px |
| `space.s4` | 16px |
| `space.s5` | 20px |
| `space.s6` | 24px |
| `space.s8` | 32px |

## Targets

| Part | Mouse | Touch |
| --- | --- | --- |
| Least hit area | 24px | 44px |
| Least gap between controls | 2px | 8px |

## Hairlines

| Style                  | Draws                                                                       |
| ---------------------- | --------------------------------------------------------------------------- |
| `hairline.blockStart`  | Top edge                                                                    |
| `hairline.blockEnd`    | Bottom edge                                                                 |
| `hairline.inlineStart` | Inline-start edge                                                           |
| `hairline.tableCell`   | Row and cell dividers, excluding last edges. Apply to cells.                |
| `hairline.ring`        | Rounded frame                                                               |
| `hairline.ringAfter`   | Frame above content on `::after`                                            |
| `hairline.controlRing` | Control boundary. Forced-colors `::after` border uses `Highlight` on focus. |
| `hairline.startsAfter` | Block-start and inline-start edges on `::after`                             |
| `hairline.endsAfter`   | Block-end and inline-end edges on `::after`                                 |
| `hairline.pressedRing` | Forced-colors `Highlight` border on `[data-pressed]::after`                 |

```tsx
import { create, props } from "@stylexjs/stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";

const styles = create({ toolbar: { padding: space.s2 } });

export function ToolbarHeading() {
  return <div {...props(styles.toolbar, hairline.blockEnd)}>Actions</div>;
}
```
