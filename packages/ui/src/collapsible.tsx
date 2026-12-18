import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import { create, defaultMarker, props, when } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { focus } from "./styles/a11y.stylex.ts";
import { media, space, target } from "./styles/schema.stylex.ts";
import { selectionWithin } from "./selection.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { appearance, motion, role } from "./styles/vars.stylex.ts";
import { Icon } from "./icon.tsx";
import type { GlyphSize } from "./icon.tsx";

const styles = create({
  trigger: {
    appearance: "none",
    margin: 0,
    padding: 0,
    borderStyle: "none",
    backgroundColor: "transparent",
    color: "inherit",
    font: "inherit",
    letterSpacing: "inherit",
    textAlign: "start",
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
  },
  disclosure: {
    display: "flex",
    alignItems: "center",
    width: "100%",
    minHeight: target.min,
    gap: space.s1,
    maxWidth: "100%",
    minWidth: 0,
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
      "[data-disabled]": role.contentDisabled,
    },
    userSelect: "none",
    transitionProperty: "color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  panel: {
    height: "var(--collapsible-panel-height)",
    overflow: "hidden",
    interpolateSize: "numeric-only",
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transitionProperty: "height, opacity",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
    "[data-starting-style]": { height: 0 },
    "[data-ending-style]": { height: 0 },
  },
  chevron: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    transform: {
      default: "rotate(0deg)",
      [when.ancestor("[data-panel-open]")]: "rotate(90deg)",
    },
    transitionProperty: "transform",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
});

const PREVIEWING = '[data-slot="collapsible-preview"]:not([data-panel-open])';

function selecting(event: {
  readonly shiftKey: boolean;
  readonly currentTarget: Element;
}): boolean {
  return event.shiftKey || selectionWithin(event.currentTarget);
}

function CollapsibleRoot({
  onOpenChange,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<CollapsiblePrimitive.Root.Props>): ReactElement {
  return (
    <CollapsiblePrimitive.Root
      {...rest}
      onOpenChange={(open, details) => {
        const { target } = details.event;

        if (!open && target instanceof Element && target.closest(PREVIEWING) !== null) {
          details.cancel();

          return;
        }

        onOpenChange?.(open, details);
      }}
      {...mergeStyleProps(props(xstyle), className, style)}
    />
  );
}

function CollapsibleTrigger({
  variant = "disclosure",
  onClick,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<CollapsiblePrimitive.Trigger.Props> & {
  readonly variant?: "disclosure" | "plain";
}): ReactElement {
  return (
    <CollapsiblePrimitive.Trigger
      {...rest}
      onClick={(event) => {
        const childControl =
          event.target instanceof Element
            ? event.target.closest("a, button, input, textarea, select, [role=button]")
            : null;

        if (
          selecting(event) ||
          (childControl !== null &&
            childControl !== event.currentTarget &&
            event.currentTarget.contains(childControl))
        ) {
          event.preventBaseUIHandler();

          return;
        }

        onClick?.(event);
      }}
      {...mergeStyleProps(
        props(
          styles.trigger,
          defaultMarker(),
          variant === "disclosure" && [styles.disclosure, focus.ring],
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}

function CollapsiblePanel({
  animated = true,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<CollapsiblePrimitive.Panel.Props> & {
  readonly animated?: boolean;
}): ReactElement {
  return (
    <CollapsiblePrimitive.Panel
      hiddenUntilFound
      {...rest}
      {...mergeStyleProps(props(animated && styles.panel, xstyle), className, style)}
    />
  );
}

function CollapsiblePreview({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ComponentProps<"div">>): ReactElement {
  return (
    <CollapsiblePrimitive.Trigger
      nativeButton={false}
      onClick={(event) => {
        if (selecting(event) || !event.currentTarget.matches(PREVIEWING)) {
          event.preventBaseUIHandler();
        }
      }}
      render={
        <div
          role={undefined}
          tabIndex={undefined}
          aria-expanded={undefined}
          aria-controls={undefined}
          {...rest}
          data-slot="collapsible-preview"
          {...mergeStyleProps(props(xstyle), className, style)}
        />
      }
    />
  );
}

function CollapsibleChevron({
  size = "2xs",
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ComponentProps<"span">, Restyle<"Collapsible.Chevron">> & {
  readonly size?: GlyphSize;
}): ReactElement {
  return (
    <span
      aria-hidden="true"
      data-slot="collapsible-chevron"
      {...rest}
      {...mergeStyleProps(props(styles.chevron, xstyle), className, style)}
    >
      <Icon name="chevron-right" size={size} />
    </span>
  );
}

/** A section that opens and closes from a trigger, for detail people only sometimes need. */
export const Collapsible = {
  /** Holds the open state. */
  Root: CollapsibleRoot,
  /**
   * The button that opens and closes the section. Clicks on controls inside it, and clicks that
   * select text, don't toggle it.
   */
  Trigger: CollapsibleTrigger,
  /** The content shown while the section is open. The browser's find in page can open it. */
  Panel: CollapsiblePanel,
  /** A chevron that turns as the section opens. Place it inside `Collapsible.Trigger`. */
  Chevron: CollapsibleChevron,
  /**
   * Shows part of the content while the section is closed, in place of `Collapsible.Panel`.
   * Clicking it opens the section.
   */
  Preview: CollapsiblePreview,
};
