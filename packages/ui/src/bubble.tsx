import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps } from "react";

/** Groups consecutive bubbles from one sender. It renders an unstyled `div`. */
export function BubbleGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="bubble-group" className={className} {...props} />;
}

/**
 * One chat message. It renders an unstyled `div` with `data-variant` and `data-align`, for the
 * transcript's own styles to target.
 */
export function Bubble({
  variant = "default",
  align = "start",
  className,
  ...props
}: ComponentProps<"div"> & {
  variant?: "default" | "secondary" | "muted" | "tinted" | "outline" | "ghost" | "destructive";
  align?: "start" | "end";
}) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      data-align={align}
      className={className}
      {...props}
    />
  );
}

/** The message body inside a {@linkcode Bubble}. Pass `render` to draw it as another element. */
export function BubbleContent({ className, render, ...props }: useRender.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">({ className }, props),
    render,
    state: { slot: "bubble-content" },
  });
}

/** Reactions pinned to a bubble's edge. `side` and `align` set where, as `data-*` attributes. */
export function BubbleReactions({
  side = "bottom",
  align = "end",
  className,
  ...props
}: ComponentProps<"div"> & { align?: "start" | "end"; side?: "top" | "bottom" }) {
  return (
    <div
      data-slot="bubble-reactions"
      data-align={align}
      data-side={side}
      className={className}
      {...props}
    />
  );
}
