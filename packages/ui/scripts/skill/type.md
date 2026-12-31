## Presets only

Apps set type only with a `text.*` preset or `<Text size>`, and weight with `type.weight*`. Outside `packages/ui`, never write `fontSize`, `lineHeight` or `letterSpacing`: a preset holds size, line height and letter spacing as one decision. In Nyte, the `nyte-design/text-preset` lint rule rejects them.

- Pass the preset before the component's own styles, which add colour, weight or font family: `props(text.sm, styles.label)`, or `xstyle={[text.sm, styles.label]}` on an NDS component.
- Use `text.code` for code: it sets the code font with the code size.
- Three presets pair one step's size with another step's line height: `text.baseCompact` (base size, sm line height), `text.xsRelaxed` (xs size, sm line height) and `text.smRelaxed` (sm size, base line height).
- When no preset fits, use the closest one. Add a preset to `text.stylex.ts` only when three or more places need the same pair.
