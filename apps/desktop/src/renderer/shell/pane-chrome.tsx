import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { paneChromeStyles as styles } from "./pane-chrome.stylex.ts";
import { paneHost } from "./pane-marker.stylex.ts";

/** The space between two cards: `--nyte-shell-card-inset` as the number the layout engine lays out with. */
export const CARD_GAP = 8;

/** A card on the window: surface, corners and ring. The box it dresses must be positioned. */
export const cardSurface = [hairline.ringAfter, styles.card];

/** The `paneStyle` of a layout whose panes are cards. */
export const cardPane = [paneHost, cardSurface, styles.cardRecedes];

/** The `paneStyle` of a layout whose panes share one card, parted by hairlines. */
export const groupPane = paneHost;

/** The `dropStyle` of a layout of groups: a wash inside the group it would land in. */
export const groupDrop = styles.drop;

/** The `dropStyle` of a layout of cards: the card the drop would make. */
export const cardDrop = [styles.drop, styles.dropCard];

/**
 * A pane's first row: its title or tabs, then its actions. It is part of what panes look like,
 * for the chat panes and the workbench's groups alike: the layout engine in `layout/` only places
 * a pane's host and says what state it is in, everything drawn is in this module, and a header's
 * buttons name an action for the engine to resolve.
 *
 * `edge` says where the row sits on the window: one along the top moves the window, and the
 * `lead` one, at the top start corner, also starts past the window's own controls when they lie
 * over it. A group inside a card is ruled off from its content.
 */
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

/**
 * A pane's name and, quieter after it, a detail such as its folder. The detail gives way first as
 * the header narrows. It takes the props of a `div`, so a menu can use it as its trigger.
 */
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

/**
 * A header's buttons, at its end. The focused pane shows them; another pane shows them, quieter,
 * while the pointer or the keyboard focus is in it.
 */
export function PaneActions({ children }: { readonly children: ReactNode }): ReactElement {
  return <span {...props(styles.actions)}>{children}</span>;
}

/** One of a header's buttons: an icon with its name, and its shortcut, in a tooltip. */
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

/** What a pane holds under its header. In a card that isn't focused it dims. */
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
