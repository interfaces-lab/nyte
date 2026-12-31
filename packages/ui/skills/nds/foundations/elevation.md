# Elevation

Five shadow steps, by what a surface floats over.

Import `shadow` from `@nyte-ai/ui/styles/vars.stylex`.

| Token | Where it sits |
| --- | --- |
| `shadow.shadowSm` | A control, a raised card, or a knob resting on the surface |
| `shadow.shadowLifted` | A lifted `Input`, a step above `shadowSm` |
| `shadow.shadowMdOutline` | A small floating box with its own ring: a tooltip, a chart readout, a floating `Card`, a tray |
| `shadow.shadowLg` | A popup: a menu, a popover, a toast, a drag preview |
| `shadow.shadowXl` | A modal popup or a floating sidebar |

## Rules

- Elevation follows what a surface floats over, not how important it is. Pick the lowest step that separates it.
- Pass a shadow on a box that has a hairline through `--nyte-hairline-elevation`, so the hairline and the shadow compose in one `boxShadow`.
- A popup takes its shadow from `floatingSurfaceStyles`, never a shadow of its own.
- There is no other shadow. Add a step only when no step reads right in light and dark, and delete a step no code reads.
