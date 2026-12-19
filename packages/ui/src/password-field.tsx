import { PasswordFieldPreview as PasswordFieldPrimitive } from "@base-ui/react/password-field";
import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { buttonGlyphSize, buttonStyle } from "./button.tsx";
import type { ButtonSize } from "./button.tsx";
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

/**
 * The props of {@linkcode PasswordField}. Props for the `input` go to the input, and `xstyle`,
 * `className` and `style` go to the frame.
 */
export type PasswordFieldProps = StyledProps<
  Omit<PasswordFieldPrimitive.Input.Props, "size" | "render" | "className" | "style">,
  Restyle<"PasswordField">
> & {
  /** How the frame is drawn, as for `InputGroup`. Defaults to `raised`. */
  readonly variant?: ComponentProps<typeof InputGroup>["variant"];
  /** The field's height. The eye button is one size smaller. Defaults to `md`. */
  readonly size?: InputSize;
  /** Shows the field as invalid or disabled. */
  readonly state?: ControlState;
  /** Shows a focus ring when the field gets keyboard focus. Defaults to `true`. */
  readonly focusRing?: boolean;
  /** Disables the field and its eye button. */
  readonly disabled?: boolean;
  /** Whether the value shows as plain text, for a field whose visibility you control. */
  readonly revealed?: boolean;
  /** Whether the value starts out showing, for a field that keeps its own state. */
  readonly defaultRevealed?: boolean;
  /** Called when the value is about to show or hide, from the button or from the form. */
  readonly onRevealedChange?: PasswordFieldPrimitive.Root.Props["onRevealedChange"];
  /** The eye button's name and tooltip. Defaults to "Show password". */
  readonly toggleLabel?: string;
};

/**
 * A field for a password or secret, with a button that shows it as plain text. It draws the
 * `InputGroup` frame around an `Input`, and submitting its form hides the value again.
 */
export function PasswordField({
  variant = "raised",
  size = "md",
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
