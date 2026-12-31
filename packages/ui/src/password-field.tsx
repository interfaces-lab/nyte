import { PasswordFieldPreview as PasswordFieldPrimitive } from "@base-ui/react/password-field";
import { create, props } from "@stylexjs/stylex";
import { use } from "react";
import type { ComponentProps, ReactElement } from "react";

import { buttonGlyphSize, buttonStyle } from "./button.tsx";
import type { ButtonSize } from "./button.tsx";
import { ControlSizeContext } from "./control-size.tsx";
import type { ControlState } from "./control-state.ts";
import { ControlGlyphs, Icon } from "./icon.tsx";
import { Input, InputGroup } from "./input.tsx";
import type { InputSize } from "./input.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";

const styles = create({
  indicator: { display: "flex" },
});

const toggleSizes: Record<InputSize, ButtonSize> = { sm: "xs", md: "sm", lg: "md", xl: "lg" };

/** Props for the `input` go to the input, and `xstyle`, `className` and `style` go to the frame. */
export type PasswordFieldProps = StyledProps<
  Omit<PasswordFieldPrimitive.Input.Props, "size" | "render" | "className" | "style">,
  Restyle<"PasswordField">
> & {
  /** Defaults to `raised`. */
  readonly variant?: ComponentProps<typeof InputGroup>["variant"];
  /** Defaults to the size of the enclosing `ControlScope`, else `md`. */
  readonly size?: InputSize;
  readonly state?: ControlState;
  /** Defaults to `true`. */
  readonly focusRing?: boolean;
  readonly disabled?: boolean;
  readonly revealed?: boolean;
  readonly defaultRevealed?: boolean;
  readonly onRevealedChange?: PasswordFieldPrimitive.Root.Props["onRevealedChange"];
  /** Defaults to "Show password". */
  readonly toggleLabel?: string;
};

export function PasswordField({
  variant = "raised",
  size: own,
  state,
  focusRing = true,
  disabled = false,
  revealed,
  defaultRevealed,
  onRevealedChange,
  toggleLabel = "Show password",
  id,
  xstyle,
  className,
  style,
  ...rest
}: PasswordFieldProps): ReactElement {
  const size = own ?? use(ControlSizeContext);
  const toggleSize = toggleSizes[size];
  const glyph = buttonGlyphSize(toggleSize, true);

  return (
    <PasswordFieldPrimitive.Root
      id={id}
      revealed={revealed}
      defaultRevealed={defaultRevealed}
      onRevealedChange={onRevealedChange}
      disabled={disabled || state === "disabled"}
    >
      <PasswordFieldPrimitive.Group
        render={
          <InputGroup
            variant={variant}
            size={size}
            state={state}
            focusRing={focusRing}
            xstyle={xstyle}
            className={className}
            style={style}
          />
        }
      >
        <PasswordFieldPrimitive.Input {...rest} render={<Input />} />
        <PasswordFieldPrimitive.Toggle
          aria-label={toggleLabel}
          title={toggleLabel}
          {...buttonStyle("ghost", toggleSize, { iconOnly: true })}
        >
          <ControlGlyphs>
            <PasswordFieldPrimitive.ToggleIndicator match="off" {...props(styles.indicator)}>
              <Icon name="eye-slash" size={glyph} />
            </PasswordFieldPrimitive.ToggleIndicator>
            <PasswordFieldPrimitive.ToggleIndicator match="on" {...props(styles.indicator)}>
              <Icon name="eye" size={glyph} />
            </PasswordFieldPrimitive.ToggleIndicator>
          </ControlGlyphs>
        </PasswordFieldPrimitive.Toggle>
      </PasswordFieldPrimitive.Group>
    </PasswordFieldPrimitive.Root>
  );
}
