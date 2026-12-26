import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { paneChromeStyles as styles } from "./pane-chrome.stylex.ts";
import { paneHost } from "./pane-marker.stylex.ts";

export const CARD_GAP = 8;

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
        edge !== "inner" && styles.headerTop,
        edge === "lead" && styles.headerLead,
      )}
    >
      {children}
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
  const sx = props(text.base, styles.title);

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
  return (
    <span {...props(styles.actions, overTitle && styles.actionsOverTitle)}>{children}</span>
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
