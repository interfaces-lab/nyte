# Spinner

Import from `@nyte-ai/ui/spinner`.

A small moon that cycles through its phases while an AI agent works. For loading that isn't AI work, use `Loader`. It works on the web and in React Native.

## Usage

- Show a Spinner while an agent is thinking, running a tool or writing a reply.
- Pass a `label`, such as "Working", when the Spinner is the only sign that the agent is busy.
- Match the `size` to the icons around it. `md` is 16px, the size of a default `Icon`.
- Show as many as you need. Every Spinner on the page runs in the same phase, so several in a list move together.
- Don't use a Spinner for files, pages or the network. Use `Loader`, so the moon keeps meaning that an agent is at work.
- Don't put a Spinner in a `Button` to show a pending action. Set `loading` on the button instead.
- Don't give a Spinner a `label` when text beside it already says the agent is working. Screen readers would hear it twice.
- Don't try to colour the Spinner itself. It draws in the colour of the text around it, so set the colour on its container.

## Accessibility

- With `label`, the Spinner has the `status` role and the label as its name. Without one, it's hidden from assistive technology.
- With reduced motion on, the moon stops on one phase.
- When the work ends, replace the Spinner with the result or a message, so screen reader users learn that it's done.

## `Spinner`

The moon, in the colour of the text around it. In React Native it is always the secondary text colour.

- `size` (`"xs" | "sm" | "md" | "lg" | "xl" | "2xl"`, default `"md"`): The Spinner's width and height.
  - `"xs"`: 12px.
  - `"sm"`: 14px.
  - `"md"`: 16px, the default.
  - `"lg"`: 20px.
  - `"xl"`: 24px.
  - `"2xl"`: 32px.
- `label` (`string`): Names the work for screen readers, such as "Thinking", and makes the Spinner a status.
- `xstyle` (`Restyle<"Spinner">`, web only): StyleX styles for the Spinner's place in a layout, such as margin.
