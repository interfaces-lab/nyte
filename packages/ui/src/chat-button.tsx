import { Button } from "@base-ui/react/button";
import { buttonStyle } from "./button.tsx";
import type { ButtonSize, ButtonVariant } from "./button.tsx";
import { mergeStyleProps } from "./style.ts";

const variants = {
  default: "solid",
  outline: "outline",
  secondary: "ghost",
  ghost: "ghost",
  destructive: "solid",
  link: "link",
} as const satisfies Record<string, ButtonVariant>;

const sizes = {
  default: "md",
  xs: "xs",
  sm: "sm",
  lg: "lg",
  icon: "md",
  "icon-xs": "xs",
  "icon-sm": "sm",
  "icon-lg": "lg",
} as const satisfies Record<string, ButtonSize>;

/** The props of {@linkcode ChatButton}: a Base UI button's props plus its variant and size. */
export type ChatButtonProps = Button.Props & {
  /** The look, mapped onto a `Button` variant. `destructive` is solid red. Defaults to `default`. */
  variant?: keyof typeof variants;
  /** The height. `default`, the default, is `md`. The `icon` sizes make a square icon-only button. */
  size?: keyof typeof sizes;
};

/**
 * A button for the chat transcript's own parts, styled as a `Button`. It takes shadcn-style
 * variant and size names. With `render`, it leaves the styling to the rendered element.
 */
export function ChatButton({
  variant = "default",
  size = "default",
  className,
  style,
  render,
  ...props
}: ChatButtonProps) {
  const appearance =
    render === undefined
      ? buttonStyle(variants[variant], sizes[size], {
          iconOnly: size.startsWith("icon"),
          tone: variant === "destructive" ? "danger" : "neutral",
        })
      : {};

  return (
    <Button
      data-slot="button"
      {...props}
      render={render}
      {...mergeStyleProps(appearance, className, style)}
    />
  );
}
