import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./control-scope.tsx")> = {
  status: "public",
  title: "Control scope",
  summary:
    "Sets the default size, and optionally the pill shape, of every control on a surface, so a single control never picks its own. Wrap a surface's root in one.",
  page: "button",
  guidance: {
    do: [
      'Use `shape="pill"` on Settings pages, the composer and controls that float over content, such as a scroll-to-bottom button.',
      "Leave out `shape` for the workbench, toolbars and other dense surfaces: they keep the corner radius, and the scope only sets the size.",
      "Set `size` to the size most controls on the surface use, and pass `size` only to the controls that differ.",
      "Expect a field to take its row's shape: in a pill scope `Input`, `InputGroup`, `PasswordField` and `SelectTrigger` are pills like the buttons beside them.",
    ],
    dont: [
      "Don't wrap a single control inside a surface to give it another shape. One surface has one shape. Only a control that floats over content, outside every surface, takes a scope of its own.",
      "Don't put a scope inside a dialog, menu or popover. Popups portal out of every scope and keep corners and `md` wherever they open from.",
    ],
  },
  accessibility: [
    "With `shape`, renders a `div` with `display: contents`, so it adds no box and changes neither layout nor the accessibility tree. Without it, renders no element.",
  ],
  components: {
    ControlScope: {
      summary:
        "Gives the buttons, toggles, selects and text fields inside it a size when their caller passes none, and with `shape` draws them as pills.",
      props: {
        shape: {
          description: "Leave it out to keep the corner radius of each size.",
          values: {
            pill: "Fully round ends, with 2px more padding at each end. A `Textarea` keeps its corners.",
          },
        },
        size: {
          description:
            "The size of a `Button`, `Toggle`, `SelectTrigger`, `Input`, `InputGroup`, `Textarea` or `PasswordField` that sets none.",
          values: { sm: "24px.", md: "28px.", lg: "32px." },
          required: true,
        },
        children: { description: "The surface.", type: "ReactNode", required: true },
      },
    },
  },
};
