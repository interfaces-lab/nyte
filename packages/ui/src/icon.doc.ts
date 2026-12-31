import type { ComponentDoc } from "./doc.ts";

const glyphSize = {
  description: "The icon's width and height.",
  values: {
    "2xs": "10px.",
    xs: "12px.",
    sm: "14px.",
    md: "16px, the default.",
    lg: "20px.",
  },
  default: "md",
} as const;

const iconProps = {
  name: {
    description:
      'Which glyph to draw, from Nyte\'s icon set. With `variant="filled"`, only names that have a filled version.',
    type: "IconName",
    required: true,
  },
  variant: {
    description: "Whether the glyph is drawn in lines or solid.",
    values: {
      outlined: "Line strokes, for most icons.",
      filled: "Solid shapes, for a state that has to stand out among outlined icons.",
    },
    default: "outlined",
  },
  size: glyphSize,
  label: {
    description:
      "The icon's accessible name. Leave it off when text nearby already says what the icon means.",
    type: "string",
  },
  xstyle: {
    description:
      "StyleX styles for the icon's place in a layout and its colour. Inside a `Button` or `Toolbar` the icon takes the control's colour instead.",
    type: 'Restyle<"Icon">',
    webOnly: true,
  },
} as const;

export const doc: ComponentDoc<typeof import("./icon.tsx")> = {
  status: "public",
  title: "Icon",
  summary:
    "Draws a named glyph from Nyte's icon set, outlined or filled, in the colour of the text around it. Use it beside text, or in a control that has no `icon` prop of its own.",
  guidance: {
    do: [
      "Use a control's own `icon` prop when it has one, such as `Button`'s. It sizes the icon to the control and animates a change of name.",
      "Set `label` only when the icon carries meaning that no text nearby says, such as a lone warning sign.",
      "Use `IconSwap` for a glyph that changes in place to confirm an action, such as a copy icon turning into a checkmark.",
      'Use `variant="filled"` for a state that has to stand out in a row of outlined icons, such as a failed task.',
      "Use `PanelToggleIcon` on a button that shows or hides a panel, and pass whether the panel is open as `visible`.",
      "Use `FilterToggleIcon` on the button of a filter or view menu, and pass as `open` whether the menu is open or anything filters the list.",
    ],
    dont: [
      "Don't set a colour on an icon inside a `Button` or `Toolbar`. The icon takes the control's colour there and ignores its own.",
      "Don't give an icon a `label` inside a button that already has one. Screen readers would read both.",
      "Don't animate a change of glyph yourself. `IconSwap` does it, and fades plainly when reduced motion is on.",
      "Don't use `SplitPreviewIcon` outside a `Button`, `Row` or menu item. Its new pane only shows when one of those is hovered or focused.",
    ],
  },
  accessibility: [
    "Without `label`, an icon has `aria-hidden`. With `label`, it's an image with that name.",
    '`PanelToggleIcon`, `FilterToggleIcon` and `SplitPreviewIcon` are always hidden. The button around them needs an `aria-label`, such as "Hide sidebar", that changes with the panel\'s state.',
    "With reduced motion on, `IconSwap` only fades, `PanelToggleIcon` and `FilterToggleIcon` snap to their new state, and `SplitPreviewIcon` shows its pane without growing it.",
  ],
  components: {
    Icon: {
      summary: "One glyph, centred in a square of its size.",
      props: iconProps,
    },
    IconSwap: {
      summary:
        "An icon that crossfades to its new glyph when `name` or `variant` changes. The first glyph shows without animating. It takes the same props as `Icon`.",
      props: iconProps,
    },
    ControlGlyphs: {
      summary:
        "Makes every `Icon` inside take the text colour of the control around it, at full opacity. `Button` and `Toolbar` already wrap their content in it, so you only need it when building a new control.",
      props: {
        children: {
          description: "The control's content.",
          type: "ReactNode",
          required: true,
        },
      },
    },
    PanelToggleIcon: {
      summary:
        "A window with a panel on one side. The panel grows in when `visible` turns true and shrinks away when it turns false.",
      props: {
        side: {
          description: "Which edge of the window the panel is on.",
          values: {
            left: "A sidebar on the left.",
            right: "A panel on the right.",
            bottom: "A panel along the bottom.",
          },
          required: true,
        },
        visible: {
          description: "Whether the panel is open. Changing it animates the panel.",
          required: true,
        },
        size: glyphSize,
      },
    },
    FilterToggleIcon: {
      summary:
        "Three even lines in a circle. When `open` turns true they narrow, top to bottom, into a funnel; when it turns false they widen back.",
      props: {
        open: {
          description: "Whether the filter it stands for is open. Changing it animates the lines.",
          required: true,
        },
        size: glyphSize,
      },
    },
    SplitPreviewIcon: {
      summary:
        "A window with a divider. The new pane fills in when the control around it is hovered or focused, to preview the split before it happens.",
      props: {
        side: {
          description: "Where the new pane opens.",
          values: {
            right: "Beside the current one, on the right.",
            down: "Below the current one.",
          },
          required: true,
        },
        size: glyphSize,
      },
    },
  },
};
