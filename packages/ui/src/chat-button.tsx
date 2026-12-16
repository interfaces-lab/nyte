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

export type ChatButtonProps = Button.Props & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
};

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
