import type { ComponentDoc } from "./doc.ts";

const layout = {
  description: "How the item lays out its label.",
  values: {
    menu: "Keeps a 14px column before the label for an icon, so labels line up whether or not an item has one.",
    plain: "No icon column. For a list of bare choices, such as sizes or edit commands.",
    action:
      'A small centred button with compact text, for a secondary action such as "Reset" placed beside a group label.',
  },
  default: "menu",
} as const;

const itemXstyle = {
  description:
    "StyleX styles for the item's place in a layout, limited to margin, flex and grid placement.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

const itemBody = {
  layout,
  icon: {
    description: "An icon in the icon column. Shown only with the `menu` layout.",
    type: "IconName",
  },
  leading: {
    description:
      "Any node in the icon column instead of an `icon`, such as a status mark. Screen readers skip it, so it must not carry meaning the label lacks.",
    type: "ReactNode",
  },
  xstyle: itemXstyle,
} as const;

const meta = {
  description:
    "Secondary text at the end of the row, such as a keyboard shortcut or a count. A string or number is cut off with an ellipsis when space runs out.",
  type: "ReactNode",
} as const;

const popupXstyle = {
  description: "StyleX styles for the popup's width, height, padding, layout and motion.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

const side = {
  description: "Which side of the trigger the popup opens on. It flips when there isn't room.",
  values: {
    top: "Above the trigger.",
    bottom: "Below the trigger.",
    left: "Left of the trigger.",
    right: "Right of the trigger.",
    "inline-start": "Before the trigger in the reading direction.",
    "inline-end": "After the trigger in the reading direction.",
  },
} as const;

const align = {
  description: "How the popup lines up with the trigger along that side.",
  values: {
    start: "Lines up the popup's start edge with the trigger's.",
    center: "Centres the popup on the trigger.",
    end: "Lines up the popup's end edge with the trigger's.",
  },
} as const;

const inset = {
  description: "Lines it up with item labels instead of the popup's edges.",
  default: false,
} as const;

export const doc: ComponentDoc<typeof import("./menu.tsx")> = {
  status: "public",
  title: "Menu",
  summary:
    "A list of actions that opens from a button. Use it for commands on the thing the button belongs to, and for a few view toggles or a choice made in passing.",
  guidance: {
    do: [
      "Use a menu for actions. To pick a value for a form or setting, use `Select`, which shows the current value in its trigger.",
      "Group related items with `MenuGroup` and put a `MenuSeparator` between groups. Keep destructive items in their own group at the end.",
      "Set `closeOnClick={false}` on checkbox and switch items when people are likely to flip several in a row.",
      "Show a submenu's current choice with `value` on `MenuSubTrigger`, so people don't have to open it to find out.",
      "For a long list people will search, wrap the menu in `MenuFilterProvider` and add `MenuInput` and `MenuList`.",
    ],
    dont: [
      'Don\'t use `variant="danger"` for an item that can be undone. Save it for deleting and other losses.',
      "Don't nest submenus more than one level deep. Move deeper choices into a dialog.",
      "Don't mix the `menu` and `plain` layouts in one popup. Labels stop lining up.",
      "Don't put a form field other than `MenuInput` in a menu. Use a `Popover` for content people type into.",
    ],
  },
  accessibility: [
    "Base UI gives the popup the `menu` role and each item `menuitem`, `menuitemcheckbox` or `menuitemradio`, so screen readers announce checked state. `MenuSwitchItem` is announced as a checkbox item.",
    "Arrow keys move between items, typing jumps to a matching label, Escape closes the menu and focus returns to the trigger.",
    "The arrow key that points toward a submenu opens it, and the opposite arrow closes it.",
    "Icons and `leading` content are hidden from screen readers. The label has to make sense on its own.",
    "An icon-only trigger needs an `aria-label`. A menu with `MenuInput` needs an `aria-label` on `MenuContent` and on the input.",
  ],
  components: {
    Menu: {
      summary: "Holds the menu's open state. Put a `MenuTrigger` and a `MenuContent` inside it.",
    },
    MenuTrigger: {
      summary:
        "Opens the menu. Pass a `Button` through `render` so the trigger looks like the controls around it.",
    },
    MenuContent: {
      summary:
        "The popup that holds the items. It is at least as wide as the trigger and grows with its items up to 320px.",
      props: {
        side: { ...side, default: "bottom" },
        align: { ...align, default: "start" },
        sideOffset: {
          description: "The gap between the trigger and the popup, in pixels. Defaults to 4.",
          type: "number | OffsetFunction",
        },
        collisionAvoidance: {
          description:
            "What the popup does when it runs out of room. By default it flips to the opposite side and slides along the edge to stay on screen.",
          type: "CollisionAvoidance",
        },
        matchAnchorWidth: {
          description: "Makes the popup exactly as wide as the trigger.",
          default: false,
        },
        footer: {
          description:
            "Items pinned below the list with a separator above them. The list scrolls and the footer stays in view.",
          type: "ReactNode",
        },
        xstyle: popupXstyle,
      },
    },
    MenuItem: {
      summary: "An item that runs an action when chosen. Handle it with `onClick`.",
      props: {
        ...itemBody,
        meta,
        variant: {
          description: "How the item reads against the others.",
          values: {
            default: "Primary text.",
            danger: "Red text and highlight, for an action that deletes or can't be undone.",
            quiet:
              "Secondary text that brightens when highlighted, for a low-priority item such as a link to settings in a footer.",
          },
          default: "default",
        },
      },
    },
    MenuLinkItem: {
      summary:
        "An item that goes to another page. It renders a real link, so give it an `href` instead of an `onClick`.",
      props: { ...itemBody, meta },
    },
    MenuCheckboxItem: {
      summary:
        "An item that turns a setting on or off. A checkmark at the end of the row shows when it's on.",
      props: { ...itemBody, meta },
    },
    MenuSwitchItem: {
      summary:
        "A checkbox item drawn with a switch at the end of the row. Use it for a setting that takes effect right away, such as showing a panel.",
      props: itemBody,
    },
    MenuRadioGroup: {
      summary:
        "Holds a set of `MenuRadioItem`s where only one can be chosen. Control it with `value` and `onValueChange`.",
    },
    MenuRadioItem: {
      summary: "One choice in a `MenuRadioGroup`. A checkmark marks the chosen one.",
      props: {
        ...itemBody,
        meta,
        closeOnClick: {
          description:
            "Closes the menu once the item is chosen. Set it to `false` to keep the menu open.",
          default: true,
        },
      },
    },
    MenuGroup: {
      summary: "Groups related items. Give it a `MenuGroupLabel` when the group needs a name.",
    },
    MenuGroupLabel: {
      summary: "A small heading for a `MenuGroup`, read by screen readers as the group's name.",
      props: {
        inset: {
          ...inset,
          description:
            "Indents the label to line up with item labels in the `menu` layout, past the icon column.",
        },
        xstyle: itemXstyle,
      },
    },
    MenuSeparator: {
      summary: "A line between groups. It runs to the popup's edges.",
      props: {
        inset: {
          ...inset,
          description: "Keeps a small margin at both ends instead of running to the popup's edges.",
        },
        xstyle: itemXstyle,
      },
    },
    MenuSub: {
      summary: "Holds a submenu. Put a `MenuSubTrigger` and a `MenuSubContent` inside it.",
    },
    MenuSubTrigger: {
      summary:
        "An item that opens a submenu. It ends with a chevron, and stays highlighted while its submenu is open.",
      props: {
        ...itemBody,
        value: {
          description: "The submenu's current choice, shown in secondary text before the chevron.",
          type: "ReactNode",
        },
        meta: {
          description: "Replaces both `value` and the chevron with your own content.",
          type: "ReactNode",
        },
      },
    },
    MenuSubContent: {
      summary:
        "The popup of a submenu. It opens beside its trigger, 6px away, with its first item level with the trigger. A nested submenu keeps going the way its parent opened.",
      props: {
        side: {
          ...side,
          description:
            "Which side of the trigger the submenu opens on. Left out, it opens after the trigger in the reading direction, or on the side its parent submenu took.",
        },
        align,
        sideOffset: {
          description: "The gap between the trigger and the submenu, in pixels. Defaults to 6.",
          type: "number | OffsetFunction",
        },
        alignOffset: {
          description:
            "Shifts the submenu along the trigger, in pixels. Defaults to -4, which lines up the first item with the trigger, or 0 when `align` is `center`.",
          type: "number | OffsetFunction",
        },
        xstyle: popupXstyle,
      },
    },
    MenuFilterProvider: {
      summary:
        "Makes the menu inside it searchable. Wrap a `Menu` or `MenuSub` in it, then add a `MenuInput` and put the items in a `MenuList`. Pass `filter={null}` to filter the items yourself.",
    },
    MenuInput: {
      summary:
        "The search field of a filtered menu. Arrow keys still move through the items while focus stays in the field.",
      props: {
        xstyle: {
          description: "StyleX styles for the field's place in a layout and its width.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    MenuList: {
      summary:
        "Holds the items of a filtered menu, so the `MenuInput` can sit above them in the same popup.",
      props: { xstyle: itemXstyle },
    },
    MenuLayer: {
      summary:
        "The positioned popup that `MenuContent`, `MenuSubContent` and `ContextMenuContent` build on. Use one of those instead.",
      props: {
        submenu: {
          description: "Positions and animates the popup as a submenu.",
          default: false,
        },
        motion: {
          description: "How the popup animates in and out.",
          values: {
            side: "Slides in from the side it opens on.",
            scale: "Grows from the point it opens at, as a context menu does.",
          },
          default: "side",
        },
        xstyle: { ...popupXstyle, description: "StyleX styles for the popup." },
      },
    },
  },
};
