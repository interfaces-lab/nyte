## Spacing decisions

A gap or a padding names what it separates, not how far: two places that make the same decision get the same space, and a change to the decision moves all of them. Pick the token by the decision, then the value follows.

<GapDecisions />

<InsetDecisions />

- Write an inset as its two parts, `paddingBlock: inset.rowBlock` and `paddingInline: inset.rowInline`, or as one value, `` padding: `${inset.rowBlock} ${inset.rowInline}` ``.
- Two tokens of one size are still two decisions. A title over its detail is `gap.text` and icon buttons in a cluster are `gap.toolbar`, both 2px; an icon and its label is `gap.icon` and a list is `gap.stack`, both 6px.
- A component's own measurement is also a decision: `row.gap`, `menu.padding`, `button.gapSm`. So is an app's layout token, such as `settings.pagePaddingBlock` or `shell.cardInset`: the inset of a pane belongs to that pane, not to a shared step.
- `space.*` stays for sizes and offsets, such as `width`, `top` or a `translate`, and `space.px` for a hairline nudge.
- A margin is only for optical alignment: `space.px`, `space.s0_5`, or a negative `calc()` over a space step. Space boxes apart with the parent's gap, or space content from an edge with the box's inset. Prose, such as rendered Markdown, keeps its margins.
- When no decision fits, don't take the nearest step. Name the decision: in `schema.stylex.ts` of `@nyte-ai/ui` when other apps share it, or in the app's own schema for its layout.
- `Stack`, `Grid` and `Card` take the same values as steps: `gap={0.5}` is 2px, `gap={1.5}` is 6px, `gap={2}` is 8px and `gap={4}` is 16px.

In Nyte, the `nyte-design/spacing-decision` lint rule warns in `apps/desktop/src/renderer` on a `gap*` or `padding*` written with a `space.*` step other than `space.px`, and on a margin written with a larger step or a `gap.*` or `inset.*` token.
