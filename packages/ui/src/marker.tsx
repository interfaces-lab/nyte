import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps } from "react";

/**
 * A row in the chat transcript that marks a status, such as a retry, or separates turns. It has no
 * styles of its own, so the app styles it through `className` and the `data-variant` attribute that
 * `variant` sets.
 */
export function Marker({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"div"> & { variant?: "default" | "separator" | "border" }) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">({ className }, props),
    render,
    state: { slot: "marker", variant },
  });
}

/** The icon at the start of a `Marker`, hidden from screen readers. */
export function MarkerIcon({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="marker-icon" aria-hidden="true" className={className} {...props} />;
}

/** The text of a `Marker`. */
export function MarkerContent({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="marker-content" className={className} {...props} />;
}
