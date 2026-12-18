import type { ComponentDoc } from "./doc.ts";

const itemXstyle = {
  description: "StyleX styles for the item's margin and place in the layout.",
  type: 'Restyle<"MenuItem">',
  webOnly: true,
} as const;

const layout = {
  description: "How the item arranges its icon, label and `meta`.",
  values: {
    menu: "An icon column, then the label, then `meta`. Labels line up whether or not an item has an icon.",
    plain: "No icon column. For a submenu of plain choices, such as what to copy.",
    action:
      "A compact, centred item in small text. For an inline action beside a group label, such as Reset.",
  },
  default: "menu",
} as const;

const shared = {
  icon: { description: "An icon in the item's icon column.", type: "IconName" },
  leading: {
    description: "Any element in the icon column instead of `icon`, such as a status mark.",
    type: "ReactNode",
  },
  meta: {
    description: 'Text at the end of the row, such as a shortcut like "⌘P".',
    type: "ReactNode",
  },
  layout,
  xstyle: itemXstyle,
} as const;

export const doc: ComponentDoc<typeof import("./context-menu.tsx")> = {
  status: "public",
  title: "Context menu",
  summary:
    "A menu of actions for the thing under the pointer, opened by right click or a long press. Use it for actions on a row, a pane or a file, next to a visible way to reach the same actions.",
  guidance: {
    do: [
      "Offer the same actions somewhere visible too, such as a menu button on the row. People who don't right click won't find a context menu.",
      'Put the most used actions first, and a destructive one last, after a `ContextMenuSeparator`, with `variant="danger"`.',
      'Show an action\'s keyboard shortcut in `meta`, such as "⌘R".',
      'End a label with an ellipsis when the item opens a dialog that asks for more, such as "Rename Chat…".',
      "Name the menu with `aria-label` on `ContextMenuContent`, such as the name of the thing it acts on.",
    ],
    dont: [
      "Don't put an action only in a context menu. Keyboard and touch users may never open it.",
      "Don't use it for a menu that opens from a button. Use `Menu`, which places the menu against the button.",
      "Don't write long labels. The menu is at most 320px wide and cuts a long label off with an ellipsis.",
      "Don't use radio or checkbox items to run commands. Use them only for a value that stays chosen, such as which project a chat is in.",
    ],
  },
  accessibility: [
    "The menu has the `menu` role and its items the matching item roles. Arrow keys move between items, typing jumps to a label, Enter runs an item, and Escape closes the menu.",
    "On touch screens, a press held for half a second opens it.",
    "The trigger isn't focusable on its own and has no visible control. Make sure keyboard users can reach the same actions another way.",
    "Radio and checkbox items report their checked state, and a submenu trigger reports whether its submenu is open.",
  ],
  components: {
    ContextMenu: {
      summary:
        "Holds the menu's open state and renders nothing itself. Put a `ContextMenuTrigger` and a `ContextMenuContent` inside.",
    },
    ContextMenuTrigger: {
      summary:
        "The area that opens the menu on right click or long press. Render the row or pane through it with `render`. It gets `data-popup-open` while the menu is open, so it can show as selected.",
    },
    ContextMenuContent: {
      summary:
        "The menu itself, opened at the pointer. It renders its own portal and positioner, and has Nyte's floating background, border and shadow.",
      props: {
        collisionAvoidance: {
          description:
            "What the menu does when it would run off the window. Nyte flips it to the other side of the pointer, on both axes, so it stays next to where the user clicked.",
          type: "{ side?, align?, fallbackAxisSide? }",
        },
        xstyle: {
          description:
            "StyleX styles for the menu's width, height, padding, content layout and motion.",
          type: 'Restyle<"MenuContent">',
          webOnly: true,
        },
      },
    },
    ContextMenuGroup: {
      summary: "Groups related items. Give it a `ContextMenuGroupLabel` to name the group.",
    },
    ContextMenuGroupLabel: {
      summary: "A small heading for a group of items, in tertiary text.",
      props: {
        inset: {
          description: "Indents the label to line up with item labels, past the icon column.",
          default: false,
        },
        xstyle: {
          description: "StyleX styles for the label's margin and place in the layout.",
          type: 'Restyle<"MenuGroupLabel">',
          webOnly: true,
        },
      },
    },
    ContextMenuItem: {
      summary: "An action in the menu. Run it in `onClick`.",
      props: {
        ...shared,
        variant: {
          description: "How the item's text reads.",
          values: {
            default: "Primary text.",
            danger: "Red text, for an action that deletes or can't be undone.",
            quiet:
              "Secondary text that turns primary when highlighted, for a minor action such as a link to settings.",
          },
          default: "default",
        },
      },
    },
    ContextMenuLinkItem: {
      summary: "An item that is a link. Use it when choosing the item goes to a URL.",
      props: shared,
    },
    ContextMenuRadioItem: {
      summary:
        "One choice in a `ContextMenuRadioGroup`. A checkmark shows after the label when it is chosen.",
      props: {
        ...shared,
        closeOnClick: {
          description: "Closes the menu once the item is chosen.",
          default: true,
        },
      },
    },
    ContextMenuRadioGroup: {
      summary: "Holds a set of radio items where one is chosen. Pass `value` and `onValueChange`.",
    },
    ContextMenuCheckboxItem: {
      summary:
        "An item that turns a setting on or off. A checkmark shows after the label when it is on.",
      props: shared,
    },
    ContextMenuSub: {
      summary:
        "Holds a submenu. Put a `ContextMenuSubTrigger` and a `ContextMenuSubContent` inside.",
    },
    ContextMenuSubTrigger: {
      summary: "The item that opens a submenu. A chevron shows at the end of the row.",
      props: {
        ...shared,
        meta: {
          description: "Replaces the chevron and `value` with your own content.",
          type: "ReactNode",
        },
        value: {
          description:
            "The submenu's current choice, shown before the chevron, such as the project a chat is in.",
          type: "ReactNode",
        },
      },
    },
    ContextMenuSubContent: {
      summary:
        "The submenu. It opens beside its trigger, with its first item lined up with the trigger, and a nested submenu opens on the same side its parent did.",
      props: {
        sideOffset: {
          description: "The gap between the trigger and the submenu, in pixels. Nyte sets 6.",
          type: "number | OffsetFunction",
        },
        xstyle: {
          description:
            "StyleX styles for the submenu's width, height, padding, content layout and motion.",
          type: 'Restyle<"MenuSubContent">',
          webOnly: true,
        },
      },
    },
    ContextMenuSeparator: {
      summary: "A line between groups of items. By default it runs the full width of the menu.",
      props: {
        inset: {
          description: "Keeps the line inside the menu's padding instead of running edge to edge.",
          default: false,
        },
        xstyle: {
          description: "StyleX styles for the separator's margin and place in the layout.",
          type: 'Restyle<"MenuSeparator">',
          webOnly: true,
        },
      },
    },
  },
};
