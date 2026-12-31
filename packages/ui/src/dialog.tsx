import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import { create, props } from "@stylexjs/stylex";
import { createContext, use, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode, RefCallback } from "react";
import { flushSync } from "react-dom";
import { DefaultControlSize } from "./control-size.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import { styled } from "./styled.tsx";
import { focus } from "./styles/a11y.stylex.ts";
import type { Restyle } from "./styles/contracts.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { layer, media, radius, space, target } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role, type } from "./styles/vars.stylex.ts";
import { surfaceTheme } from "./surface-theme.ts";
import type { Tint } from "./surface-theme.ts";

type Placement = "bottom" | "top" | "left" | "right" | "center";

type Point = Drawer.Root.SnapPoint;

interface Stops {
  readonly snapPoints?: Point[];
  readonly snapPoint?: Point;
  readonly defaultSnapPoint?: Point;
  readonly onSnapPointChange?: (point: Point) => void;
  readonly snapToSequentialPoints?: boolean;
}

type NoStops = Partial<Record<keyof Stops, never>>;

type NativeSwipe = Omit<Extract<Drawer.Root.ChangeEventDetails, { reason: "swipe" }>, "event"> & {
  event: Event;
};

type RootProps<Payload> = Omit<
  Drawer.Root.Props<Payload>,
  "swipeDirection" | "onOpenChange" | keyof Stops
> & {
  readonly onOpenChange?: (
    open: boolean,
    details: Drawer.Root.ChangeEventDetails | NativeSwipe,
  ) => void;
} & (
    | ({ readonly placement?: "center"; readonly swipeDirection?: "up" } & NoStops)
    | ({ readonly placement: "bottom"; readonly swipeDirection?: never } & Stops)
    | ({ readonly placement: "top" | "left" | "right"; readonly swipeDirection?: never } & NoStops)
  );

type PopupProps = StyledProps<Dialog.Popup.Props & Drawer.Popup.Props, Restyle<"Dialog.Popup">> & {
  readonly tint?: Tint;
  readonly variant?: "detached" | "page";
};

interface SheetState {
  readonly placement: Placement;
  readonly modal: Drawer.Root.Props["modal"];
  readonly points: Point[];
  readonly index: number;
  readonly sequential: boolean | undefined;
  readonly select: (point: Point | null) => void;
  readonly step: () => void;
  readonly dismiss: (event?: Event) => void;
}

const SheetContext = createContext<SheetState | null>(null);

const PortalContext = createContext<{
  mount: RefCallback<HTMLDivElement>;
  sheet?: SheetState;
} | null>(null);

function DialogRoot<Payload>({
  placement = "center",
  swipeDirection,
  ...input
}: RootProps<Payload>): ReactElement {
  const requested = placement === "center" && !swipeDirection ? "dialog" : placement;
  const [mounted, setMounted] = useState<typeof requested>();
  const layout = mounted ?? requested;
  const mount = useCallback(
    (node: HTMLDivElement | null) => setMounted(node ? layout : undefined),
    [layout],
  );

  if (layout !== "dialog") return <SheetRoot {...input} placement={layout} mount={mount} />;

  return (
    <PortalContext value={{ mount }}>
      <Dialog.Root {...input} />
    </PortalContext>
  );
}

const directions = {
  bottom: { swipe: "down", axis: "Y", reversed: false },
  top: { swipe: "up", axis: "Y", reversed: true },
  left: { swipe: "left", axis: "X", reversed: true },
  right: { swipe: "right", axis: "X", reversed: false },
  center: { swipe: "up", axis: "Y", reversed: true },
} as const;

function SheetRoot<Payload>({
  mount,
  placement,
  modal = true,
  onOpenChange,
  onSnapPointChange,
  ...input
}: Omit<RootProps<Payload>, "placement" | "swipeDirection"> & {
  placement: Placement;
  mount: RefCallback<HTMLDivElement>;
}): ReactElement {
  const ref = useRef<Drawer.Root.Actions>(null);
  const actions = input.actionsRef ?? ref;
  const swipe = useRef<Event>(null);
  const { snapPoints: points = [], snapPoint, defaultSnapPoint } = input;
  const [current, setCurrent] = useState(defaultSnapPoint ?? points[0]);
  const index = Math.max(0, points.indexOf(snapPoint ?? current ?? points[0]));
  const point = points[index];

  function select(next: Point | null) {
    if (next === null || point === next) return;
    if (snapPoint === undefined) setCurrent(next);
    onSnapPointChange?.(next);
  }

  function dismiss(event?: Event) {
    swipe.current = event ?? null;
    actions.current?.close();
    swipe.current = null;
  }

  function step() {
    const next = points[index + 1];
    if (next === undefined) dismiss();
    else select(next);
  }

  const sheet = {
    placement,
    modal,
    points,
    index,
    select,
    step,
    dismiss,
    sequential: input.snapToSequentialPoints,
  };
  return (
    <PortalContext value={{ mount, sheet }}>
      <Drawer.Root
        {...input}
        actionsRef={actions}
        modal={modal}
        swipeDirection={directions[placement].swipe}
        snapPoint={point ?? null}
        onSnapPointChange={select}
        onOpenChange={(open, details) => {
          if (swipe.current && details.reason === "imperative-action") {
            Object.assign(details, { reason: "swipe", event: swipe.current });
          }
          onOpenChange?.(open, details);
        }}
      />
    </PortalContext>
  );
}

const surface = [
  floatingSurfaceStyles.material,
  floatingSurfaceStyles.modalPopup,
  hairline.floatingRing,
];

function DialogPopup({
  tint,
  variant,
  xstyle,
  className,
  style,
  ...rest
}: PopupProps): ReactElement {
  const portal = use(PortalContext);
  const sheet = portal?.sheet;
  const detached = sheet && (variant === "detached" || (sheet.placement === "center" && !variant));
  const popup = props(
    sheet ? [styles.popup, edges[sheet.placement]] : [floatingMotion.scale, dialogStyles.popup],
    tint !== undefined && surfaceTheme[tint],
    surface,
    detached && styles.detached,
    variant === "page" && styles.page,
    xstyle,
    sheet && styles.movement,
    sheet && sheet.points.length > 0 && styles.snaps,
  );
  return (
    <Dialog.Portal ref={portal?.mount} {...props(sheet && styles.portal)}>
      <PortalContext value={null}>
        <DefaultControlSize>
          <SheetContext value={sheet ?? null}>
            {sheet ? (
              <SheetViewport sheet={sheet} detached={detached}>
                <Drawer.Popup
                  {...(sheet.modal === false && { initialFocus: false, finalFocus: false })}
                  {...rest}
                  data-slot="dialog-popup"
                  {...mergeStyleProps<Drawer.Popup.State>(popup, className, style)}
                />
              </SheetViewport>
            ) : (
              <>
                <Dialog.Backdrop data-slot="dialog-backdrop" {...props(dialogStyles.backdrop)} />
                <Dialog.Popup
                  {...rest}
                  data-slot="dialog-popup"
                  {...mergeStyleProps<Dialog.Popup.State>(popup, className, style)}
                />
              </>
            )}
          </SheetContext>
        </DefaultControlSize>
      </PortalContext>
    </Dialog.Portal>
  );
}

interface ViewportProps {
  readonly sheet: SheetState;
  readonly detached?: boolean;
  readonly children: ReactNode;
}

function SheetViewport({ sheet, detached, children }: ViewportProps): ReactElement {
  const press = useRef<PointerEvent>(null);

  return (
    <>
      {sheet.modal === true && (
        <Drawer.Backdrop
          data-slot="dialog-backdrop"
          {...props(styles.backdrop, sheet.points.length > 0 && styles.snapBackdrop)}
        />
      )}
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Viewport
          data-slot="dialog-viewport"
          onPointerDownCapture={({ nativeEvent: pointer, target, currentTarget }) => {
            currentTarget.toggleAttribute(
              "data-base-ui-swipe-ignore",
              pointer.pointerType === "touch",
            );
            press.current =
              target instanceof HTMLElement &&
              target.dataset["slot"] === "dialog-handle" &&
              currentTarget.contains(target)
                ? pointer
                : null;
          }}
          onPointerMove={({ clientX, clientY }) => {
            const start = press.current;
            if (start && Math.hypot(clientX - start.clientX, clientY - start.clientY) > 5) {
              press.current = null;
            }
          }}
          onPointerCancel={() => {
            press.current = null;
          }}
          onClick={(event) => {
            if (press.current && event.detail && !event.defaultPrevented) sheet.step();
            press.current = null;
          }}
          {...props(styles.viewport)}
          render={(attributes, state) => (
            <div {...attributes}>
              <SheetTrack state={state} sheet={sheet} detached={detached}>
                {attributes.children}
              </SheetTrack>
            </div>
          )}
        >
          {children}
        </Drawer.Viewport>
      </Drawer.VirtualKeyboardProvider>
    </>
  );
}

function SheetTrack({
  children,
  state,
  sheet,
  detached,
}: ViewportProps & { state: Drawer.Viewport.State }): ReactElement {
  const { placement, points, sequential } = sheet;
  const { axis, reversed } = directions[placement];
  const travel = useRef<ReturnType<typeof mountTrack>>(null);

  const mount = useCallback(
    (track: HTMLDivElement) => {
      const panel = track.querySelector<HTMLElement>('[data-slot="dialog-popup"]');
      const spacer = track.querySelector<HTMLElement>('[data-slot="dialog-spacer"]');
      if (!panel || !spacer) throw new Error("Dialog requires a panel and spacer.");
      const mounted = mountTrack(track, panel, spacer, placement);
      travel.current = mounted;
      return () => mounted.dispose();
    },
    [placement],
  );

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Commit the requested native scroll position before painting the compensating transform.
  useLayoutEffect(() => {
    travel.current?.update(sheet, state.open);
  }, [sheet, state.open]);

  return (
    <div
      ref={mount}
      data-slot="dialog-track"
      {...props(
        styles.track,
        axis === "X" ? styles.horizontal : styles.vertical,
        state.nestedDialogOpen && styles.locked,
      )}
      onPointerUpCapture={() => travel.current?.release()}
      onScroll={(event) => travel.current?.scroll(event.nativeEvent)}
      onScrollEnd={(event) => travel.current?.settle(event.nativeEvent)}
    >
      <div {...props(styles.range)}>
        <div
          aria-hidden="true"
          data-slot="dialog-spacer"
          {...props(styles.spacer, reversed && styles.after)}
        >
          {points.map((point) => (
            <div
              key={point}
              {...props(styles.marker(pointLength(point)), sequential && styles.stop)}
            />
          ))}
        </div>
        <div {...props(styles.stage, positions[placement], detached && styles.inset)}>
          {children}
        </div>
        <div
          aria-hidden="true"
          {...props(styles.end, points.length === 0 && styles.endpoint, reversed && styles.before)}
        />
      </div>
    </div>
  );
}

function pointLength(point: Point): string {
  if (point === 1) return "calc(100% + 10px)";
  const length = typeof point === "string" ? point : point < 1 ? `${point * 100}cqh` : `${point}px`;
  return `min(100%, calc(var(--_sheet-lead) + ${length}))`;
}

function mountTrack(
  track: HTMLElement,
  panel: HTMLElement,
  spacer: HTMLElement,
  placement: Placement,
) {
  const { axis, reversed } = directions[placement];
  const markers = spacer.getElementsByTagName("div");
  const scrim = track.parentElement?.parentElement?.querySelector<HTMLElement>(
    ':scope > [data-slot="dialog-backdrop"]',
  );
  const offset = axis === "X" ? "scrollLeft" : "scrollTop";
  const direction = reversed ? -1 : 1;
  const webKit = navigator.vendor.startsWith("Apple");
  const gecko = CSS.supports("-moz-appearance", "none");
  let model: SheetState;
  let open = false;
  let size = 0;
  let limit = 0;
  let destination = 0;
  let releaseOffset: number | undefined;
  let cancelSpring: (() => void) | undefined;

  function measure() {
    const length = axis === "X" ? panel.offsetWidth : panel.offsetHeight;
    const padding = Number.parseFloat(getComputedStyle(panel.parentElement ?? track).paddingTop);
    size =
      placement === "center" ? Math.round((length + track.clientHeight) / 2) : length + padding;
    const lead = webKit ? Math.round(15 + size / 10) : gecko ? 10 : Math.round(70 + size / 4);
    limit = size + lead + 10;
    track.style.setProperty("--_sheet-lead", `${lead}px`);
    track.style.setProperty("--_sheet-limit", `${-size - 1}px`);
    spacer.style[axis === "X" ? "width" : "height"] = `${size + lead}px`;
  }

  function target() {
    if (!open) return reversed ? limit : 0;
    return markers[model.index]?.offsetTop ?? (reversed ? 0 : limit);
  }

  function extent() {
    const distance = reversed ? track[offset] : limit - track[offset];
    return Math.max(-1, Math.min(size, size + 10 - distance));
  }

  function move(from?: number) {
    destination = target();
    track[offset] = destination;
    const to = open ? extent() : 0;
    scrim?.style.setProperty("--_sheet-progress", String(to / size));
    panel.style.removeProperty("--_sheet-gap");
    if (from === undefined) return;
    cancelSpring?.();
    const delta = to - from;
    if (Math.abs(delta) <= 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { curve, duration } = travelSpring(Math.abs(delta), open ? "enter" : "exit");
    const linear = !webKit && CSS.supports("animation-timing-function", "linear(0, 1)");
    const samples = linear ? [0, 1] : curve;
    const timing = { duration, easing: linear ? `linear(${curve.join(",")})` : "linear" };
    const outside = placement === "center" ? "(-50% - 50cqh - 1px)" : "var(--_sheet-limit)";
    const distance = from === -1 && !model.points.length ? outside : `${-delta}px`;
    const slide = panel.animate(
      {
        transform: samples.map(
          (p) => `translate${axis}(calc(${distance} * ${direction * (p - 1)}))`,
        ),
      },
      timing,
    );
    const fade = scrim?.animate(
      { opacity: samples.map((p) => (Math.abs(from) * (1 - p) + to * p) / size) },
      timing,
    );
    if (!open) track.style.setProperty("--_sheet-limit", `${-size}px`);
    let frames = 2;
    if (gecko && !open && model.points.length) frames = 1;
    if (!gecko && open) frames = from === -1 ? 3 : 1;
    let frame = requestAnimationFrame(begin);
    slide.pause();
    fade?.pause();
    function begin() {
      if (frames-- > 0) frame = requestAnimationFrame(begin);
      else if (slide.currentTime === 0) {
        if (!open) track.style.setProperty("--_sheet-limit", `${-size - 1}px`);
        slide.play();
        fade?.play();
      }
    }
    cancelSpring = () => {
      cancelAnimationFrame(frame);
      slide.cancel();
      fade?.cancel();
      cancelSpring = undefined;
    };
  }

  function update(next: SheetState, visible: boolean) {
    const initial = !size;
    const changed =
      initial || visible !== open || next.points[next.index] !== model.points[model.index];
    model = next;
    open = visible;
    if (!changed) return;
    if (initial) measure();
    const start = initial ? -1 : extent() - direction * (releaseOffset ?? translation());
    releaseOffset = undefined;
    move(start);
  }

  function translation() {
    const transform = new DOMMatrixReadOnly(getComputedStyle(panel).transform);
    return axis === "X" ? transform.m41 : transform.m42;
  }

  function release() {
    if (!panel.hasAttribute("data-swiping")) return;
    releaseOffset = translation();
    queueMicrotask(() => {
      if (releaseOffset === undefined) return;
      const delta = releaseOffset;
      releaseOffset = undefined;
      if (open && delta !== 0) move(extent() - direction * delta);
    });
  }

  function scroll(event: Event) {
    if (!open) return;
    const current = extent();
    scrim?.style.setProperty("--_sheet-progress", String(Math.max(0, current) / size));
    if (current < 0) return settle(event);
    const gap = track[offset] > destination ? `${size - current}px` : "";
    if (model.points.length) panel.style.setProperty("--_sheet-gap", gap);
  }

  function settle(event: Event) {
    const current = Math.round(track[offset]);
    if (!open || current === destination) return;
    if (extent() <= 0) {
      flushSync(() => model.dismiss(event));
    } else {
      const point = model.points.findLast((_, i) => markers[i]?.offsetTop === current);
      if (point !== undefined) flushSync(() => model.select(point));
    }
    if (open && destination !== current) move(extent());
  }

  const observer = new ResizeObserver(() => {
    const previous = size;
    measure();
    if (previous !== size || target() !== destination) move();
  });
  observer.observe(track);
  observer.observe(panel, { box: "border-box" });

  return {
    update,
    release,
    scroll,
    settle,
    dispose() {
      releaseOffset = undefined;
      observer.disconnect();
      cancelSpring?.();
    },
  };
}

const springs = {
  enter: { mass: 1.35, stiffness: 580, damping: 60 },
  exit: { mass: 1, stiffness: 520, damping: 44 },
};

function travelSpring(delta: number, phase: keyof typeof springs) {
  const { mass, stiffness, damping } = springs[phase];
  const samples = [0];
  let duration = 0,
    position = 0,
    speed = 0;
  do {
    if (duration && duration % 8 === 0) samples.push(position);
    speed += (stiffness * (1 - position) - damping * speed) / (1000 * mass);
    position += speed / 1000;
    duration++;
  } while (Math.abs(1 - position) * delta > 1 || Math.abs(speed) * delta > 1000 / 220);
  samples.push(1);
  return { curve: samples, duration };
}

function DialogHandle(): ReactElement | null {
  const sheet = use(SheetContext);
  if (!sheet) return null;
  const { points, index, select, step } = sheet;

  if (points.length < 2) {
    return <div aria-hidden="true" data-slot="dialog-handle" {...props(styles.handle)} />;
  }

  function onKeyDown(event: KeyboardEvent) {
    const { key } = event;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (!event.repeat) step();
      return;
    }
    const target = {
      ArrowUp: index + 1,
      ArrowRight: index + 1,
      ArrowDown: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: points.length - 1,
    }[key];
    if (target === undefined) return;
    event.preventDefault();
    select(points[target] ?? null);
  }

  return (
    <div
      data-slot="dialog-handle"
      role="slider"
      aria-label="Sheet height"
      aria-orientation="vertical"
      aria-valuemin={1}
      aria-valuemax={points.length}
      aria-valuenow={index + 1}
      aria-valuetext={`Height ${index + 1} of ${points.length}`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      {...props(styles.handle, focus.ringInset)}
    />
  );
}

function DialogScroll({ onFocus, xstyle, ...rest }: Parameters<typeof Scroll>[0]): ReactElement {
  const sheet = use(SheetContext);
  const partial = sheet && sheet.index < sheet.points.length - 1;
  return (
    <Scroll
      data-nyte-scrollport=""
      {...rest}
      xstyle={[partial && styles.partial, xstyle]}
      onFocus={(event) => {
        onFocus?.(event);
        if (partial && !event.defaultPrevented && event.target.matches(":focus-visible")) {
          sheet.select(sheet.points.at(-1) ?? null);
        }
      }}
    />
  );
}

const positions = create({
  bottom: { alignItems: "flex-end", inset: "0 auto var(--_sheet-limit)" },
  top: { alignItems: "flex-start", inset: "var(--_sheet-limit) auto 0" },
  left: { justifyContent: "left", inset: "auto 0 auto var(--_sheet-limit)" },
  right: { justifyContent: "right", inset: "auto var(--_sheet-limit) auto 0" },
  center: { alignItems: "center", inset: "var(--_sheet-limit) auto 0" },
});

const edges = create({
  bottom: { borderRadius: `${radius.surface} ${radius.surface} 0 0` },
  top: { borderRadius: `0 0 ${radius.surface} ${radius.surface}` },
  left: { width: "min(360px, 90vw)", borderRadius: `0 ${radius.surface} ${radius.surface} 0` },
  right: { width: "min(360px, 90vw)", borderRadius: `${radius.surface} 0 0 ${radius.surface}` },
  center: { borderRadius: radius.surface },
});

const styles = create({
  portal: { position: "relative", zIndex: layer.dialog },
  backdrop: {
    position: "fixed",
    inset: 0,
    backgroundColor: role.bgScrim,
    opacity: {
      default: "var(--_sheet-progress, 0)",
      "[data-swiping]": "calc(1 - var(--drawer-swipe-progress, 0) * var(--_sheet-fade, 1))",
    },
  },
  snapBackdrop: { "--_sheet-fade": "0.5" },
  viewport: {
    position: "fixed",
    inset: 0,
    bottom: "var(--drawer-keyboard-inset, 0px)",
    overflow: "clip",
    pointerEvents: "none",
  },
  track: {
    display: "flex",
    width: "100%",
    height: "100%",
    containerType: "size",
    overscrollBehavior: "none",
    overflowAnchor: "none",
    scrollbarWidth: "none",
  },
  vertical: { flexDirection: "column", overflow: "hidden auto", scrollSnapType: "y mandatory" },
  horizontal: {
    flexDirection: { default: "row", ":dir(rtl)": "row-reverse" },
    overflow: "auto hidden",
    scrollSnapType: "x mandatory",
  },
  locked: { overflow: "hidden" },
  // WARNING: Clip the spring to the whole range so a translated popup cannot grow the scroll extent during entry.
  range: { display: "flex", flexDirection: "inherit", flexShrink: 0, overflow: "clip" },
  spacer: {
    position: "relative",
    flexShrink: 0,
    "::before": {
      content: '""',
      position: "absolute",
      inset: "0 auto auto 0",
      width: 1,
      height: 1,
      scrollSnapAlign: "start",
    },
  },
  after: { order: 1, "::before": { inset: "auto 0 0 auto", scrollSnapAlign: "end" } },
  marker: (length: string) => ({
    position: "absolute",
    top: length,
    width: 1,
    height: 1,
    scrollSnapAlign: "start",
  }),
  stop: { scrollSnapStop: "always" },
  end: { flexShrink: 0, width: space.s2_5, height: space.s2_5 },
  before: { order: -1, scrollSnapAlign: "start" },
  endpoint: { scrollSnapAlign: "end" },
  stage: {
    position: "sticky",
    boxSizing: "border-box",
    display: "flex",
    flexShrink: 0,
    justifyContent: "center",
    height: "100cqh",
    width: "100cqw",
  },
  inset: { padding: space.s4 },
  popup: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    gap: space.s4,
    width: "min(100%, 640px)",
    minWidth: 0,
    maxHeight: "100%",
    paddingTop: `max(${space.s4}, env(safe-area-inset-top))`,
    paddingBottom: `max(${space.s4}, env(safe-area-inset-bottom))`,
    paddingInline: `max(${space.s4}, env(safe-area-inset-left), env(safe-area-inset-right))`,
    overflowY: "auto",
    outline: "none",
    color: role.contentPrimary,
    pointerEvents: { default: "auto", "[data-closed]": "none" },
    containerType: "inline-size",
  },
  movement: {
    transform:
      "translate3d(var(--drawer-swipe-movement-x, 0px), var(--drawer-swipe-movement-y, 0px), 0)",
    scale: {
      default: 1,
      "[data-nested-drawer-open]": "calc(1 - 0.05 * (1 - var(--drawer-swipe-progress, 0)))",
    },
    transitionProperty: "scale",
    transitionTimingFunction: motion.easeOutQuint,
    transitionDuration: {
      default: motion.durationSlow,
      "[data-nested-drawer-swiping]": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  detached: { width: "min(100%, 448px)", borderRadius: radius.surface },
  page: {
    width: "100%",
    height: "100%",
    maxHeight: "100%",
    borderRadius: 0,
    backgroundColor: role.bgBase,
    backdropFilter: "none",
  },
  snaps: {
    height: "100%",
    paddingBottom: `calc(max(${space.s4}, env(safe-area-inset-bottom)) + var(--_sheet-gap, max(0px, var(--drawer-snap-point-offset, 0px) + min(0px, var(--drawer-swipe-movement-y, 0px)))))`,
  },
  handle: {
    alignSelf: "center",
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: space.s8,
    minWidth: target.min,
    height: target.min,
    marginBlock: `calc(-1 * ${space.s3})`,
    borderRadius: radius.control,
    cursor: { default: "grab", ":active": "grabbing" },
    userSelect: "none",
    touchAction: "manipulation",
    "::before": {
      content: '""',
      width: space.s8,
      height: space.s1,
      borderRadius: radius.pill,
      backgroundColor: { default: role.strokeSecondary, [media.forcedColors]: "CanvasText" },
    },
  },
  scroll: { flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "auto" },
  partial: { overflowY: "hidden" },
});

const Scroll = styled("Dialog.Scroll", Drawer.Content, styles.scroll, "dialog-scroll");

const dialogStyles = create({
  backdrop: {
    position: "fixed",
    inset: 0,
    zIndex: layer.dialogBackdrop,
    backgroundColor: role.bgScrim,
    pointerEvents: { default: null, "[data-closed]": "none" },
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transitionProperty: "opacity",
    transitionDuration: motion.durationSlow,
    transitionTimingFunction: motion.easeStandard,
  },
  popup: {
    boxSizing: "border-box",
    position: "fixed",
    top: "50%",
    left: "50%",
    zIndex: layer.dialog,
    display: "flex",
    flexDirection: "column",
    gap: space.s4,
    width: "min(448px, calc(100vw - 48px))",
    maxHeight: "calc(100dvh - 48px)",
    padding: space.s4,
    overflowY: "auto",
    overscrollBehavior: "contain",
    containerType: "inline-size",
    borderRadius: radius.card,
    outline: "none",
    color: role.contentPrimary,
    pointerEvents: { default: null, "[data-closed]": "none" },
    // WARNING: centering with `transform` makes the entrance `scale` drift the popup off-center.
    translate: "-50% -50%",
    transformOrigin: "center",
  },
  header: { display: "flex", flexDirection: "column", gap: space.s1 },
  title: {
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  description: {
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
  footer: {
    display: "grid",
    gridAutoFlow: { default: "column", "@container (max-width: 320px)": "row" },
    gridAutoColumns: "1fr",
    justifyContent: "end",
    gap: space.s2,
  },
});

const dialogParts = {
  Root: DialogRoot,
  Trigger: styled("Dialog.Trigger", Dialog.Trigger),
  Popup: DialogPopup,
  Handle: DialogHandle,
  Scroll: DialogScroll,
  Header: styled("Dialog.Header", "div", dialogStyles.header, "dialog-header"),
  Title: styled("Dialog.Title", Dialog.Title, [text.lg, dialogStyles.title], "dialog-title"),
  Description: styled("Dialog.Description", Dialog.Description, [
    text.base,
    dialogStyles.description,
  ]),
  Footer: styled("Dialog.Footer", "div", dialogStyles.footer, "dialog-footer"),
  Close: styled("Dialog.Close", Dialog.Close),
};

/** Centered dialogs, swipeable panels and full-screen pages. */
export { dialogParts as Dialog };
