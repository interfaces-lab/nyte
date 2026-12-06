---
name: nyte-styles
description: >
  How Nyte styles UI: the StyleX token system in packages/ui/src/styles, the cascade layers,
  built-in dark mode, appearance inputs, type and spacing scales, and the invariants components
  follow. Load it before writing or reviewing any StyleX `create()` in packages/ui, app, canvas,
  lab, or desktop renderer; when adding or changing a token, role, theme, or base.css rule; or when
  a style "doesn't apply", looks different in dark mode, or ignores an appearance setting. Not for
  the public site's visual direction.
paths:
  - "packages/*/src/**/*.{ts,tsx}"
contains: "@stylexjs/stylex"
---

# Nyte styles

Read every visual value from a token. Add a token only for a new, reusable decision.

Follow these rules when you write a style. Cite them by number when you review one. Rule numbers are stable ids, so a removed rule leaves a gap.

## Where to read from

2. **Compose a text style first.** `text.stylex` holds whole text styles. One goes first in the call: `props(text.sm, styles.label)`.
3. **Pass a hairline beside the box's own style.** `hairline.stylex` holds 1px edges: `props(styles.bar, hairline.blockEnd)`.

## The cascade

6. **Use `!important` for two cases only:** `[hidden]` and the iOS 16px input floor. `!important` in `base` beats every other layer.
42. **Give a conditional ui custom property no default.** An unconditional custom-property value compiles outside the cascade layers. A conditional one from ui lands inside a layer. Write `{ default: null, ":not(<state>)": value }` and let the registered initial value cover the rest, as Button's `--nyte-hairline-elevation` does.

## Invariants

A rule here that names no lint or test is not enforced. Where a lint is named, it reports the fix.

50. **Glass and Classic are one switch, never two themes.** Glass is the default look and what the app ships today: `windowWash`, `sidebarMaterial`, `surfaceMaterial` and `popupMaterial` over the window's vibrancy. Classic is the same UI with `--nyte-reduce-transparency` at 1, where each material becomes its opaque base (`bgChrome`, `bgBase`, `bgElevated`). `preferences.reduceTransparency`, the system's Reduce Transparency and Increase Contrast turn Classic on. Never add a second set of surface colours, a blur of your own, or a style preference beside that one. A design, a mock or a setting that says Glass or Classic means exactly these values.
10. **Set text with the type tokens.** Text takes `text.*`, or `type.font*` with `type.leading*`. 13px text needs at least the 16px line box (`text.baseCompact`). `lineHeight: 1` or `0` is for glyph boxes only. The lint `nyte-design/no-raw-font-weight` covers weights only.
12. **Draw a separator with a hairline.** A `hairline` style draws a 1px separator or frame and takes no layout space. Never use a 1px border or compensating padding. `tableCell` goes on table cells, `controlRing` on a control's boundary, and `ringAfter` on a ring above a popup's content. Add a missing edge as a `hairline` variant.
13. **Give a box one hairline style.** A box with a hairline style takes no `boxShadow`. It takes no `borderImage` beside an edge style and no `outline*` beside `ring`, because those draw the styles' forced-colors edges. A box that draws its own focus outline takes no `ring`. StyleX merges per property and ui's layer sits below the app's. A second hairline or a caller's value silently replaces the first.
14. **Put a raised box's shadow in `--nyte-hairline-elevation`.** base.css registers that variable as not inherited. The shadow-drawn styles paint it before their edge.
15. **Leave `::after` free for the ring styles.** `ringAfter`, `controlRing`, `startsAfter`, `endsAfter`, `inlineStartAfter` and `pressedRing` draw on `::after`. The box must be positioned.
16. **Let CSS own what CSS can resolve.** Read the StyleX capability block in `packages/ui/AGENTS.md` before reaching for React state, effects, observers or `requestAnimationFrame`. The lint `nyte-code/no-direct-effect` enforces part of this.
17. **Style from a parent through an exported marker.** Use `stylex.when.*` with a marker the component exports from a `.stylex.ts` file, as `controlRoot` is. Then an outer container's hover or focus can't light up an inner control.
19. **Give every wrapper a job.** A wrapper needs semantics, behaviour or a ref, a formatting context, or spacing outside the child's border. Delete a wrapper that only moves styles onto its child.
43. **Stay on the spatial scale.** Spacing, box sizes, radii and type pairs take a step from the tokens. Never invent a value between steps.
44. **Fix a grid miss at its source,** a token or a shared component. Never fix it at one element.
45. **Read a `defineConsts` number as a string.** Numeric `defineConsts` entries become strings in production exports. Wrap them in `Number()` before JavaScript arithmetic, and add them with CSS `calc()`.
46. **Preview a dynamic style through `props()`.** StyleX rewrites a dynamic custom property's key. An imperative preview applies `props(panelWidth(pixels)).style`. It never writes to `--_workbench-width`.

## Colour stairs

22. **Pick a step by its job, never a colour by eye.** Steps run strongest first. Each contrast floor holds on every surface and its hover fill, in light, dark and every hue scope.
23. **Content steps colour text and icons.**

    | Step | Use |
    | --- | --- |
    | `contentPrimary` | Body text and values |
    | `contentSecondary` | Labels, nav and tool rows |
    | `contentTertiary` | Metadata, hints and placeholders |
    | `contentQuaternary` | Chevrons, separators and idle glyphs, never text |
    | `contentDisabled` | Disabled controls only |

24. **Fill steps are translucent over any surface.** `fillPrimary` is pressed or strong active. `fillSecondary` is selected, open, or a pressed ghost control. `fillTertiary` is hover, or a chip at rest.
25. **Stroke steps draw borders.** The opaque `strokePrimary` is a control's boundary, such as a framed input's edge (at least 3:1). The rest are translucent. `strokeSecondary` is a strong or hover border. `strokeTertiary` is the default border. `strokeQuaternary` is a hairline divider.
26. **Accents carry the hue.** `contentAccent` and `strokeAccent` carry the scope's hue. Surfaces, materials, scrims and the control and button fills are not stairs.
27. **State moves up the stairs.** Hover moves one step. Pressed or open moves two. The path runs from no fill to `fillTertiary` to `fillSecondary`.
30. **An icon takes its label's step.** Only decoration drops to `contentQuaternary`.
47. **Show an error with `intent.danger`.** Its secondary ink is `contentAccent`. `surfaceTheme.red` is decorative and keeps the tinted secondary ink.
48. **Check which role an element selects.** A danger scope doesn't recolour a `color` the element already inherits. Read the role it selects before calling its text red.
49. **Measure contrast on the composited fill.** Stack the selected fill with the hover or active layers, as a ghost Button does. Measure ink on the result, never on one fill alone.

## Adding or changing a token

Take these steps in order.

32. **Put the value in the right `defineVars` group,** with a handle in `vars` or `schema`.
33. **Give a theme only the vars it changes.** `createTheme` applies its group's defaults class. A theme therefore re-declares every var in the group and hides any value set on an ancestor. Make a group of only the vars a theme changes, as `sidebarMotion` and `settingsDensity` are. `roles` is the exception, because a hue scope re-resolves every role on purpose.
34. **Keep runtime vars out of themed groups.** Vars the app writes on `<html>` at runtime, such as the chat width, go in no themed group.
## Verify

41. **Look in light and dark.** Look at anything a user sees in both, with the verify-nyte skill.
