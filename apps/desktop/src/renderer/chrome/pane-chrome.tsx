import { Button } from "@nyte-ai/ui/button";
import { ControlScope } from "@nyte-ai/ui/control-scope";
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
      <ControlScope size="sm">{children}</ControlScope>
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
  const [shown, watch] = usePointerInPane<HTMLDivElement>(inBand);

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
      <ControlScope size="sm">
        <Floats value>{children}</Floats>
      </ControlScope>
    </div>
  );
}

const inBand = (event: PointerEvent, header: HTMLElement): boolean =>
  event.clientY <= header.getBoundingClientRect().bottom;

function usePointerInPane<Anchor extends HTMLElement>(
  counts: (event: PointerEvent, anchor: Anchor) => boolean,
): readonly [boolean, (anchor: Anchor) => () => void] {
  const [over, setOver] = useState(false);
  const [watch] = useState(() => (anchor: Anchor) => {
    const pane = anchor.closest<HTMLElement>("[data-nyte-pane]");
    const move = (event: PointerEvent) => setOver(counts(event, anchor));
    const resume = (event: PointerEvent) =>
      setOver(pane !== null && event.composedPath().includes(pane) && counts(event, anchor));
    const leave = ({ relatedTarget, clientX, clientY }: PointerEvent) => {
      // WARNING: Electron fires pointerleave on entering a drag region and can resume over a different pane.
      if (relatedTarget === null && pane?.contains(document.elementFromPoint(clientX, clientY))) {
        document.addEventListener("pointerover", resume, { capture: true, once: true });
        return;
      }
      setOver(false);
    };

    pane?.addEventListener("pointermove", move);
    pane?.addEventListener("pointerleave", leave);

    return () => {
      pane?.removeEventListener("pointermove", move);
      pane?.removeEventListener("pointerleave", leave);
      document.removeEventListener("pointerover", resume, true);
    };
  });

  return [over, watch];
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

/** A pane's actions, which fade in a pane without the focus until the pointer is in it. */
export function PaneActions({ children }: { readonly children: ReactNode }): ReactElement {
  const floats = use(Floats);

  return (
    <span {...props(styles.actions, floats && [floatingSurfaceStyles.popup, styles.actionsPill])}>
      {children}
    </span>
  );
}

/** A pane's actions, which stay in a pane without the focus. */
export function PaneActionsShown({ children }: { readonly children: ReactNode }): ReactElement {
  return <span {...props(styles.actions, styles.actionsShown)}>{children}</span>;
}

const offTabs = ({ target }: PointerEvent): boolean =>
  !(target instanceof Element && target.closest("[data-editor-tabs]") !== null);

/**
 * A pane's actions that leave the header to its tabs in a pane without the focus, and draw over
 * them while the pointer is in the pane and off the tabs.
 */
export function PaneActionsOverTabs({ children }: { readonly children: ReactNode }): ReactElement {
  const [over, watch] = usePointerInPane<HTMLSpanElement>(offTabs);

  return (
    <span
      ref={watch}
      {...props(
        styles.actions,
        styles.actionsOverTabs,
        over ? styles.actionsShown : styles.actionsAway,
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
