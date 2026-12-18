import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar";
import { create } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { styled } from "./styled.tsx";
import { role } from "./styles/vars.stylex.ts";
import { Button } from "./button.tsx";
import type { ButtonProps } from "./button.tsx";
import { ControlGlyphs } from "./icon.tsx";
import { glyph, space, target } from "./styles/schema.stylex.ts";

const styles = create({
  row: {
    display: "flex",
    flexDirection: { default: "row", '[data-orientation="vertical"]': "column" },
    alignItems: "center",
    gap: target.gap,
  },
  separator: {
    flexShrink: 0,
    width: { default: 1, '[data-orientation="horizontal"]': glyph.md },
    height: { default: glyph.md, '[data-orientation="horizontal"]': 1 },
    marginInline: { default: space.s1, '[data-orientation="horizontal"]': 0 },
    marginBlock: { default: 0, '[data-orientation="horizontal"]': space.s1 },
    backgroundColor: role.strokeQuaternary,
  },
});

function ToolbarButton(
  buttonProps:
    | (ButtonProps & { readonly render?: never })
    | (ToolbarPrimitive.Button.Props & {
        readonly render: NonNullable<ToolbarPrimitive.Button.Props["render"]>;
      }),
): ReactElement {
  if (buttonProps.render !== undefined) {
    return (
      <ControlGlyphs>
        <ToolbarPrimitive.Button {...buttonProps} />
      </ControlGlyphs>
    );
  }

  return (
    <ToolbarPrimitive.Button
      disabled={buttonProps.disabled}
      render={<Button focusableWhenDisabled {...buttonProps} />}
    />
  );
}

/** A row of controls that takes one tab stop, with arrow keys to move between them. */
export const Toolbar = {
  /** The toolbar. It lays its controls out in a row, or a column when vertical. */
  Root: styled("Toolbar.Root", ToolbarPrimitive.Root, styles.row),
  /** A named set of related controls inside the toolbar. */
  Group: styled("Toolbar.Group", ToolbarPrimitive.Group, styles.row),
  /** A thin line, as tall as an icon, between sets of controls. */
  Separator: styled("Toolbar.Separator", ToolbarPrimitive.Separator, styles.separator),
  /** A `Button` in the arrow-key order, or the control given in `render`, such as a `Toggle`. */
  Button: ToolbarButton,
};
