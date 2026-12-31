# Spacing

One 4px unit, Tailwind's steps, and named structural measurements.

Import `gap`, `inset` and `space` from `@nyte-ai/ui/styles/schema.stylex` and `hairline` from `@nyte-ai/ui/styles/hairline.stylex`.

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

## Spacing decisions

A gap or a padding names what it separates, not how far: two places that make the same decision get the same space, and a change to the decision moves all of them. Pick the token by the decision, then the value follows.

| Token | Size | Between |
| --- | --- | --- |
| `gap.text` | 2px | A title over its detail, the lines of one label |
| `gap.icon` | 6px | An icon and its label, the parts of a chip, a title and its badge |
| `gap.toolbar` | 2px | Icon buttons in one cluster |
| `gap.controls` | 8px | Labelled controls in a row, the parts of a header row, a status line |
| `gap.stack` | 6px | Blocks in a card or form, a label and its field, the items of a list |
| `gap.section` | 16px | Sections inside a pane or dialog |

| Tokens | Block | Inline | Inside |
| --- | --- | --- | --- |
| `inset.chipBlock`, `inset.chipInline` | 2px | 6px | A chip, tab or badge |
| `inset.rowBlock`, `inset.rowInline` | 4px | 8px | A list row, a header bar or a toolbar |
| `inset.boxBlock`, `inset.boxInline` | 6px | 8px | A code or output block, a small popup |
| `inset.cardBlock`, `inset.cardInline` | 8px | 12px | A card, a notice or an empty state |

- Write an inset as its two parts, `paddingBlock: inset.rowBlock` and `paddingInline: inset.rowInline`, or as one value, `` padding: `${inset.rowBlock} ${inset.rowInline}` ``.
- Two tokens of one size are still two decisions. A title over its detail is `gap.text` and icon buttons in a cluster are `gap.toolbar`, both 2px; an icon and its label is `gap.icon` and a list is `gap.stack`, both 6px.
- A component's own measurement is also a decision: `row.gap`, `menu.padding`, `button.gapSm`. So is an app's layout token, such as `settings.pagePaddingBlock` or `shell.cardInset`: the inset of a pane belongs to that pane, not to a shared step.
- `space.*` stays for sizes and offsets, such as `width`, `top` or a `translate`, and `space.px` for a hairline nudge.
- A margin is only for optical alignment: `space.px`, `space.s0_5`, or a negative `calc()` over a space step. Space boxes apart with the parent's gap, or space content from an edge with the box's inset. Prose, such as rendered Markdown, keeps its margins.
- When no decision fits, don't take the nearest step. Name the decision: in `schema.stylex.ts` of `@nyte-ai/ui` when other apps share it, or in the app's own schema for its layout.
- `Stack`, `Grid` and `Card` take the same values as steps: `gap={0.5}` is 2px, `gap={1.5}` is 6px, `gap={2}` is 8px and `gap={4}` is 16px.

In Nyte, the `nyte-design/spacing-decision` lint rule warns in `apps/desktop/src/renderer` on a `gap*` or `padding*` written with a `space.*` step other than `space.px`, and on a margin written with a larger step or a `gap.*` or `inset.*` token.
