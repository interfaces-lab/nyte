import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps } from "react";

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

export function MarkerIcon({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="marker-icon" aria-hidden="true" className={className} {...props} />;
}

export function MarkerContent({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="marker-content" className={className} {...props} />;
}
