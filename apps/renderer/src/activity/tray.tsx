import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, KeyboardEvent, ReactElement, ReactNode, Ref, RefObject } from "react";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { tray } from "../theme/schema.stylex.ts";

const styles = create({
  surface: {
    boxSizing: "border-box",
    position: "relative",
    order: -1,
    display: "flex",
    flexDirection: "column",
    width: "100%",
    minWidth: 0,
    overflow: "clip",
    borderRadius: tray.radius,
    backgroundColor: role.bgElevated,
    boxShadow: shadow.shadowMdOutline,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  available: (height: number) => ({ maxHeight: height }),
  presence: { display: "contents" },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s3,
    minHeight: tray.headerHeight,
    paddingBlock: space.s2,
    paddingInline: tray.paddingInline,
    flexShrink: 0,
  },
  title: { flex: 1, minWidth: 0 },
  scroll: {
    flexShrink: 1,
    minWidth: 0,
    minHeight: 0,
    maxHeight: 260,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  list: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: space.px,
    minWidth: 0,
    padding: tray.rowInset,
  },
  row: {
    minHeight: tray.rowHeight,
    "--_row-padding-inline": `calc(${tray.paddingInline} - ${tray.rowInset})`,
  },
  rowActions: { marginInlineEnd: `calc(${space.s0_5} + ${tray.rowInset} - ${tray.paddingInline})` },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    minHeight: 0,
    paddingBlock: space.s3,
    paddingInline: tray.paddingInline,
  },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: space.s2 },
  end: { marginInlineStart: "auto" },
  status: {
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
    overflowWrap: "anywhere",
  },
});

function FocusSection({ within }: { readonly within: RefObject<HTMLDivElement | null> }): null {
  const focused = useRef(false);

  useMountEffect(() => {
    if (focused.current) return;
    focused.current = true;
    within.current?.closest("section")?.focus({ preventScroll: true });
  });

  return null;
}

function TrayContent({
  focusKey,
  onStranded,
  children,
}: {
  readonly focusKey: string | undefined;
  readonly onStranded: () => void;
  readonly children: ReactNode;
}): ReactElement {
  const isPresent = useIsPresent();
  const ref = useRef<HTMLDivElement>(null);

  const reappear = useEffectEvent(() => {
    if (!isPresent) onStranded();
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- runs again when a hidden Activity shows the tray; an exit that started or was due while hidden never finishes
  useLayoutEffect(() => reappear(), []);

  return (
    <div ref={ref} inert={!isPresent} {...props(styles.presence)}>
      {focusKey !== undefined && <FocusSection key={focusKey} within={ref} />}
      {children}
    </div>
  );
}

/**
 * The animated surface above the composer. With a `viewport`, the tray never grows past the
 * viewport's top; its list or card shrinks and scrolls instead.
 */
export function Tray({
  open,
  id,
  label,
  focusKey,
  viewport,
  onClose,
  xstyle,
  children,
}: {
  readonly open: boolean;
  readonly id?: string;
  readonly label?: string;
  readonly focusKey?: string;
  readonly viewport?: HTMLElement | null;
  readonly onClose?: () => void;
  readonly xstyle?: StyleXStyles;
  readonly children: ReactNode;
}): ReactElement {
  const reducedMotion = useReducedMotion();
  const [generation, setGeneration] = useState(0);
  const [section, setSection] = useState<HTMLElement | null>(null);
  const [available, setAvailable] = useState<number | null>(null);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the tray against the viewport before paint
  useLayoutEffect(() => {
    if (
      section === null ||
      viewport === null ||
      viewport === undefined ||
      typeof ResizeObserver === "undefined"
    ) {
      return undefined;
    }

    const measure = (): void => {
      setAvailable(
        Math.max(
          0,
          section.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top - 44,
        ),
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(section);
    observer.observe(viewport);

    return () => observer.disconnect();
  }, [section, viewport]);

  return (
    <AnimatePresence key={generation} initial={false} mode="popLayout" anchorY="bottom">
      {open && (
        <motion.section
          key="surface"
          ref={setSection}
          data-slot="tray"
          id={id}
          tabIndex={-1}
          aria-description={label}
          initial={reducedMotion ? false : { y: 4, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={
            reducedMotion
              ? { opacity: 1, pointerEvents: "none" }
              : { opacity: 0, y: 4, scale: 0.99, pointerEvents: "none" }
          }
          transition={reducedMotion ? { duration: 0 } : { duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          {...props(styles.surface, available !== null && styles.available(available), xstyle)}
          onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
            if (onClose === undefined || event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }}
        >
          <TrayContent focusKey={focusKey} onStranded={() => setGeneration(generation + 1)}>
            {children}
          </TrayContent>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function TrayHeader({
  role,
  children,
}: {
  readonly role?: "alert" | "status";
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div role={role} {...props(styles.header)}>
      {children}
    </div>
  );
}

function TrayTitle({
  title,
  children,
}: {
  readonly title?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <span title={title} {...props(truncate, styles.title)}>
      {children}
    </span>
  );
}

function TrayList({
  ref,
  children,
  ...rest
}: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly role?: "list";
  readonly "aria-label"?: string;
  readonly children: ReactNode;
}): ReactElement {
  const reduced = useReducedMotion() === true;
  const [height, setHeight] = useState<number | null>(null);

  const measure = (node: HTMLDivElement | null): (() => void) | undefined => {
    if (node === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver((entries) => {
      const size = entries[0]?.borderBoxSize[0];

      if (size !== undefined) setHeight(size.blockSize);
    });

    observer.observe(node);

    return () => observer.disconnect();
  };

  return (
    <motion.div
      ref={ref}
      data-nyte-scrollport
      layoutScroll
      initial={false}
      animate={{ height: height ?? "auto" }}
      transition={reduced ? { duration: 0 } : { type: "spring", duration: 0.3, bounce: 0 }}
      {...props(styles.scroll)}
    >
      <div ref={measure} {...rest} {...props(styles.list)}>
        {children}
      </div>
    </motion.div>
  );
}

function TrayRow(
  row: Omit<ComponentProps<"div">, "className" | "style"> & {
    readonly selected?: boolean;
    readonly revealActions?: boolean;
  },
): ReactElement {
  return <Row {...row} interactive xstyle={styles.row} />;
}

function TrayRowActions({ children }: { readonly children: ReactNode }): ReactElement {
  return <Row.Actions xstyle={styles.rowActions}>{children}</Row.Actions>;
}

function TrayCard({
  xstyle,
  ...rest
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  readonly xstyle?: StyleXStyles;
}): ReactElement {
  return <div {...rest} {...props(styles.card, xstyle)} />;
}

function TrayActions({
  start,
  children,
}: {
  readonly start?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.actions)}>
      {start}
      {start === undefined ? (
        children
      ) : (
        <div {...props(styles.actions, styles.end)}>{children}</div>
      )}
    </div>
  );
}

function TrayStatus({
  role,
  ...rest
}: Omit<ComponentProps<"p">, "className" | "style" | "role"> & {
  readonly role?: "alert" | "status";
}): ReactElement {
  return (
    <p
      role={role}
      {...rest}
      {...props(text.sm, role === "alert" && intent.danger, styles.status)}
    />
  );
}

Tray.Header = TrayHeader;

Tray.Title = TrayTitle;

Tray.List = TrayList;

Tray.Row = TrayRow;

Tray.RowActions = TrayRowActions;

Tray.Card = TrayCard;

Tray.Actions = TrayActions;

Tray.Status = TrayStatus;
