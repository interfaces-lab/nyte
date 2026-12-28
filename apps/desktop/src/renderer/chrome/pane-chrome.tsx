import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { createContext, use, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import type { PaneStyle } from "../theme/appearance-store.ts";
import { paneChromeStyles as styles } from "./pane-chrome.stylex.ts";
import { paneHost } from "./pane-marker.stylex.ts";

/** The space between two panes: a card's gap, or none where compact panes share a hairline. */
export const CARD_GAP: Record<PaneStyle, number> = { comfortable: 8, compact: 0 };

const Floats = createContext(false);

export const cardSurface = [hairline.ringAfter, styles.card];

export const cardPane = [paneHost, cardSurface, styles.cardRecedes];

export const groupPane = paneHost;

export const groupDrop = styles.drop;

export const cardDrop = [styles.drop, styles.dropCard];

export function PaneHeader({
  edge = "inner",
  rule = false,
  children,
}: {
  readonly edge?: "inner" | "top" | "lead";
  readonly rule?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div
      data-pane-header=""
      {...props(
        styles.header,
        rule && hairline.blockEnd,
        edge !== "inner" && [styles.headerTop, styles.headerDrags],
        edge === "lead" && styles.headerLead,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A header that takes no room: its title and actions fade in as pills over the pane while the
 * pointer is in the header's band, a control in it has the keyboard focus or one of its menus is open.
 */
export function FloatingPaneHeader({
  edge = "inner",
  children,
}: {
  readonly edge?: "inner" | "top" | "lead";
  readonly children: ReactNode;
}): ReactElement {
  const [shown, setShown] = useState(false);
  // WARNING: a drag region gets no pointer events, so a shown band stays until the pointer moves outside it.
  const [watch] = useState(() => (header: HTMLDivElement) => {
    const pane = header.parentElement;
    const move = (event: PointerEvent) =>
      setShown(event.clientY <= header.getBoundingClientRect().bottom);
    const leave = () => setShown(false);

    pane?.addEventListener("pointermove", move);
    pane?.addEventListener("pointerleave", leave);

    return () => {
      pane?.removeEventListener("pointermove", move);
      pane?.removeEventListener("pointerleave", leave);
    };
  });

  return (
    <div
      ref={watch}
      data-pane-header="floating"
      data-shown={shown || undefined}
      {...props(
        styles.header,
        styles.headerFloats,
        edge !== "inner" && styles.headerTop,
        edge !== "inner" && shown && styles.headerDrags,
        edge === "lead" && styles.headerLead,
      )}
    >
      <Floats value>{children}</Floats>
    </div>
  );
}

export function PaneTitle({
  label,
  detail,
  className,
  style,
  ...rest
}: Omit<ComponentProps<"div">, "children"> & {
  readonly label: ReactNode;
  readonly detail?: ReactNode;
}): ReactElement {
  const floats = use(Floats);
  const sx = props(
    text.base,
    styles.title,
    floats && [floatingSurfaceStyles.popup, styles.titlePill],
  );

  return (
    <div
      role="presentation"
      {...rest}
      className={[sx.className, className].filter(Boolean).join(" ")}
      style={{ ...sx.style, ...style }}
    >
      <span {...props(truncate, styles.label)}>{label}</span>
      {detail !== undefined && <span {...props(truncate, styles.detail)}>{detail}</span>}
    </div>
  );
}

export function PaneActions({
  overTitle = false,
  children,
}: {
  /** Leaves the header to its title in a pane without the focus, and draws over it when needed. */
  readonly overTitle?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const floats = use(Floats);

  return (
    <span
      {...props(
        styles.actions,
        overTitle && styles.actionsOverTitle,
        floats && [floatingSurfaceStyles.popup, styles.actionsPill],
      )}
    >
      {children}
    </span>
  );
}

export function PaneAction({
  label,
  icon,
  shortcut,
  keys,
  disabled = false,
  onClick,
  children,
}: {
  readonly label: string;
  readonly icon?: IconName;
  readonly shortcut?: string[];
  readonly keys?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="sm"
            iconOnly
            icon={icon}
            aria-label={label}
            aria-keyshortcuts={keys}
            disabled={disabled}
            onClick={onClick}
          >
            {children}
          </Button>
        }
      />
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  );
}

export function PaneBody({
  dims = false,
  children,
  ...rest
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  readonly dims?: boolean;
}): ReactElement {
  return (
    <div {...rest} {...props(styles.body, dims && styles.bodyDims)}>
      {children}
    </div>
  );
}
