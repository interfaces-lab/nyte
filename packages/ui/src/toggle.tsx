import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { create } from "@stylexjs/stylex";
import { use } from "react";
import type { ReactElement } from "react";

import { buttonGlyphSize, buttonStyle, tooltipTitle } from "./button.tsx";
import type { ButtonAppearance, ButtonSizing } from "./button.tsx";
import { ControlGlyphs, Icon } from "./icon.tsx";
import type { StyledProps } from "./style.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { ToggleGroupContext } from "./toggle-group.tsx";

const styles = create({
  sliding: { backgroundColor: "transparent" },
});

/**
 * A button that stays pressed until pressed again. Inside a `ToggleGroup`, its `value` joins the
 * group's choice.
 */
export function Toggle<Value extends string>({
  indicator = "fill",
  size = "md",
  iconOnly = false,
  pill = false,
  icon,
  iconEnd,
  tone,
  xstyle,
  className,
  style,
  children,
  ...rest
}: Omit<StyledProps<TogglePrimitive.Props<Value>>, "xstyle" | "children" | "aria-label"> &
  ButtonSizing &
  ButtonAppearance & {
    readonly indicator?: "fill" | "glyph";
  }): ReactElement {
  const group = use(ToggleGroupContext);

  return (
    <TogglePrimitive
      title={tooltipTitle(iconOnly, rest["aria-label"])}
      {...rest}
      {...buttonStyle(
        "ghost",
        size,
        {
          iconOnly,
          iconEnd,
          pill,
          tone,
          grouped: group !== null,
          xstyle: [hairline.pressedRing, group === "single" && styles.sliding, xstyle],
          className,
          style,
        },
        indicator === "glyph",
      )}
    >
      <ControlGlyphs>
        {icon !== undefined && <Icon name={icon} size={buttonGlyphSize(size, iconOnly)} />}
        {children}
        {iconEnd !== undefined && !iconOnly && (
          <Icon name={iconEnd} size={buttonGlyphSize(size, false)} />
        )}
      </ControlGlyphs>
    </TogglePrimitive>
  );
}
