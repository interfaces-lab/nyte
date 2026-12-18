# Badge

Import from `@nyte-ai/ui/badge`.

A small label for a status or a count, such as "Passing", "Draft" or "3 new". Its tone colours it to match what the status means.

## Usage

- Keep the text to a word or two, or a number.
- Pick the tone by meaning: `"success"` for done or passing, `"warning"` for needs attention, `"danger"` for failed, `"info"` for in progress, and `"neutral"` for everything else.
- Set `dot` on a live status, such as a running job, so it reads at a glance in a list.
- Don't put a Badge on ordinary details, such as a date or an author. Write them as plain text.
- Don't rely on the colour alone. The text has to say the status too.
- Don't make a Badge clickable. Use a `Button` or a `Toggle` for something people press.

## Accessibility

- A plain `span`, read as part of the text around it. Screen readers don't announce the tone or the dot, so the text has to carry the meaning.

## `Badge`

The label. It takes a `span`'s props, and its children are the text, with an icon before it if you like.

- `tone` (`"neutral" | "info" | "success" | "warning" | "danger"`, default `"neutral"`): The colour, chosen by what the status means.
  - `"neutral"`: Grey. The default.
  - `"info"`: Blue, for something in progress or worth knowing.
  - `"success"`: Green, for done or passing.
  - `"warning"`: Amber, for something that needs attention.
  - `"danger"`: Red, for failed or blocked.
- `dot` (`boolean`, default `false`): Shows a small dot in the tone's colour before the text.
- `xstyle` (`Restyle<"Badge">`, web only): StyleX styles for the badge's place in a layout, such as a margin.
