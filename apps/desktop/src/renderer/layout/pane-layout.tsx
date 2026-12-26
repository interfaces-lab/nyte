import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import {
  createContext,
  use,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode, Ref } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import { boxStyle, edgeBox, layoutGeometry, splitFits, WHOLE } from "./geometry.ts";
import type { Box, Geometry, PaneMetrics, Separator } from "./geometry.ts";
import { layoutStyles as styles } from "./layout.stylex.ts";
import { availablePaneActions, PANE_ACTIONS, resolvePaneAction } from "./pane-actions.ts";
import type { PaneActionName, PaneLimits } from "./pane-actions.ts";
import { createPressFocus } from "./press-focus.ts";
import { measureSeparator, sizesAfterMove } from "./resize.ts";
import type { Frame } from "./resize.ts";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { ResizeHandleProps, ResizeStep } from "@nyte-ai/ui/resizable";
import {
  findGroup,
  findNode,
  listPanes,
  reduceLayout,
  shownPane,
  topGroups,
  visibleGroups,
} from "./tree.ts";
import type { Edge, Layout, LayoutAction, LayoutRules, PaneNode, PaneSize } from "./tree.ts";

export type PaneLook = StyleXArray<CompiledStyles | null | undefined | false>;

export interface PaneState {
  readonly id: string;
  readonly group: string;
  readonly focused: boolean;
  readonly shown: boolean;
  readonly zoomed: boolean;
  readonly groups: number;
  readonly tabs: readonly string[];
  readonly activeTab: string;
  readonly topEdge: boolean;
  readonly topStart: boolean;
  readonly actions: readonly PaneActionName[];
}

export interface PaneLayoutApi {
  readonly dispatch: (action: PaneActionName, target: string) => void;
}

export interface PaneActions {
  readonly dispatch: (action: PaneActionName) => void;
  readonly can: (action: PaneActionName) => boolean;
}

export interface PaneLayoutHandle extends PaneLayoutApi {
  readonly element: () => HTMLElement | null;
  readonly fits?: (target: string, edge: Edge) => boolean;
}

export interface DropPreview {
  readonly group: string;
  readonly edge: Edge | "center";
}

export interface PaneLayoutProps<C> {
  readonly layout: Layout<C>;
  readonly onAction: (action: LayoutAction<C>) => void;
  readonly renderPane: (pane: PaneNode<C>) => ReactNode;
  readonly paneLabel: (pane: PaneNode<C>) => string;
  readonly metrics: PaneMetrics;
  readonly separatorLabel: string;
  readonly separatorRule?: ResizeHandleProps["rule"];
  readonly drop?: DropPreview | null;
  readonly onSplit?: (pane: string, edge: Edge) => void;
  readonly onClose?: (pane: string, group: string) => void;
  readonly maxGroups?: number;
  readonly paneStyle?: PaneLook;
  readonly dropStyle?: PaneLook;
  readonly ref?: Ref<PaneLayoutHandle>;
}

interface LayoutBus extends PaneLayoutApi {
  readonly connect: (dispatch: PaneLayoutApi["dispatch"]) => () => void;
  readonly register: (pane: string, focus: () => void) => () => void;
  readonly target: (pane: string) => (() => void) | undefined;
}

const PaneContext = createContext<PaneState | undefined>(undefined);

const BusContext = createContext<LayoutBus | undefined>(undefined);

const SASH_HIT = 8;

const LAYER_FROM = 6;

const STEP = 0.02;

const LARGE_STEP = 0.1;

const NO_ACTIONS: readonly PaneActionName[] = [];

function readActions(joined: string): readonly PaneActionName[] {
  const names = new Set(joined.split(" "));

  return PANE_ACTIONS.filter((name) => names.has(name));
}

const RESIZE_RULES: LayoutRules<unknown> = {
  identify: () => undefined,
  newId: () => "",
  canPlace: () => false,
};

const SPLIT_EDGES: readonly Edge[] = ["end", "bottom"];

type PaneFrame = ReturnType<typeof createFrame>;

function createFrame() {
  const listeners = listenerSet();
  let size: Frame | undefined;

  return {
    size: () => size,
    subscribe: listeners.subscribe,
    watch: (element: HTMLElement | null): (() => void) => {
      const observer = new ResizeObserver(([entry]) => {
        if (entry === undefined) return;
        size = { width: entry.contentRect.width, height: entry.contentRect.height };
        listeners.notify();
      });

      if (element !== null) observer.observe(element);

      return () => observer.disconnect();
    },
  };
}

const FOCUSABLE = 'textarea, input, [contenteditable="true"], button, [href], [tabindex="0"]';

function createBus(): LayoutBus {
  let dispatch: PaneLayoutApi["dispatch"] | undefined;
  const targets = new Map<string, () => void>();

  return {
    connect: (next) => {
      dispatch = next;

      return () => {
        if (dispatch === next) dispatch = undefined;
      };
    },
    dispatch: (action, target) => dispatch?.(action, target),
    register: (pane, focus) => {
      targets.set(pane, focus);

      return () => {
        if (targets.get(pane) === focus) targets.delete(pane);
      };
    },
    target: (pane) => targets.get(pane),
  };
}

export function PaneLayout<C>({
  layout,
  onAction,
  renderPane,
  paneLabel,
  metrics,
  separatorLabel,
  separatorRule = "none",
  drop = null,
  onSplit,
  onClose,
  maxGroups,
  paneStyle,
  dropStyle,
  ref,
}: PaneLayoutProps<C>): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const lastFocused = useRef(new Map<string, HTMLElement>());
  const [bus] = useState(createBus);
  const [presses] = useState(createPressFocus);
  const [frame] = useState(createFrame);
  const fits = (target: string, edge: Edge): boolean => {
    const size = frame.size();

    return (
      metrics.strict !== true ||
      size === undefined ||
      splitFits(layout, target, edge, size, metrics)
    );
  };
  const full = useSyncExternalStore(frame.subscribe, () =>
    listPanes(layout.root)
      .flatMap(({ id }) => SPLIT_EDGES.map((edge) => (fits(id, edge) ? "" : `${id}:${edge}`)))
      .filter((each) => each !== "")
      .join(" "),
  );
  const limits: PaneLimits = {
    splits: onSplit !== undefined,
    maxGroups,
    fits: (target, edge) => !full.split(" ").includes(`${target}:${edge}`),
  };
  const takeFocus = useEffectEvent((pane: string) => {
    if (layout.focus[0] !== pane) onAction({ kind: "focus", pane });
  });

  const focusContent = (id: string): void => {
    const host = root.current?.querySelector<HTMLElement>(`[data-nyte-pane="${CSS.escape(id)}"]`);

    if (host === null || host === undefined || host.inert) return;
    const target = bus.target(id);

    if (target !== undefined) {
      target();

      return;
    }

    const remembered = lastFocused.current.get(id);

    if (remembered?.isConnected === true && host.contains(remembered)) {
      remembered.focus({ preventScroll: true });

      return;
    }

    (host.querySelector<HTMLElement>(FOCUSABLE) ?? host).focus({ preventScroll: true });
  };

  const dispatch = useEffectEvent((action: PaneActionName, target: string) => {
    const outcome = resolvePaneAction(layout, action, target, limits);

    switch (outcome?.kind) {
      case undefined:
        return;
      case "focus": {
        const pane = outcome.pane;

        onAction({ kind: "focus", pane });
        requestAnimationFrame(() => focusContent(pane));

        return;
      }

      case "tree":
        for (const change of outcome.changes) onAction(change);

        return;
      case "split":
        onSplit?.(outcome.pane, outcome.edge);

        return;
      case "close":
        if (onClose === undefined) onAction({ kind: "close", pane: outcome.pane });
        else onClose(outcome.pane, outcome.group);

        return;
      default: {
        const _exhaustive: never = outcome;

        return _exhaustive;
      }
    }
  });

  useMountEffect(() => frame.watch(root.current));
  useMountEffect(() => presses.connect((pane) => takeFocus(pane)));
  useMountEffect(() => bus.connect((action, target) => dispatch(action, target)));

  useImperativeHandle(ref, () => ({
    dispatch: bus.dispatch,
    element: () => root.current,
    fits,
  }));

  const geometry = layoutGeometry(layout, metrics);
  const shownGroups = new Set(visibleGroups(layout).map((group) => group.id));
  const zoomedGroup = layout.zoom === null ? undefined : findGroup(layout.root, layout.zoom)?.id;
  const top = topGroups(layout).map((group) => group.id);
  const panes = listPanes(layout.root).toSorted((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "F6" || event.altKey || event.ctrlKey || event.metaKey) return;
    const action = event.shiftKey ? "pane.focus_previous" : "pane.focus_next";

    if (resolvePaneAction(layout, action, layout.focus[0], limits) === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    bus.dispatch(action, layout.focus[0]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented || layout.zoom === null) return;
    event.preventDefault();
    onAction({ kind: "zoom", pane: null });
  };

  const dropBox =
    drop === null
      ? undefined
      : zoomedGroup === drop.group
        ? WHOLE
        : geometry.groups.get(drop.group);

  return (
    <BusContext value={bus}>
      <div
        ref={root}
        data-nyte-layout=""
        data-nyte-gap={metrics.gap}
        {...props(styles.root)}
        onKeyDownCapture={onKeyDownCapture}
        onKeyDown={onKeyDown}
      >
        {panes.map((pane) => {
          const group = findGroup(layout.root, pane.id);

          if (group === undefined) return null;
          const zoomed = zoomedGroup === group.id;

          return (
            <PaneSlot
              key={pane.id}
              pane={pane}
              group={group.id}
              tabs={group.kind === "stack" ? group.panes.map((tab) => tab.id) : [pane.id]}
              activeTab={shownPane(group).id}
              shown={shownGroups.has(group.id) && shownPane(group).id === pane.id}
              focused={layout.focus[0] === pane.id}
              zoomed={zoomed}
              groups={shownGroups.size}
              topEdge={top.includes(group.id)}
              topStart={top[0] === group.id}
              actions={availablePaneActions(layout, pane.id, limits).join(" ")}
              look={paneStyle}
              layered={shownGroups.size >= LAYER_FROM}
              box={zoomed ? WHOLE : (geometry.groups.get(group.id) ?? WHOLE)}
              label={paneLabel(pane)}
              renderPane={renderPane}
              onPress={(pointerId) => presses.press(pointerId, pane.id)}
              onFocusWithin={(target) => {
                if (target instanceof HTMLElement) lastFocused.current.set(pane.id, target);

                presses.request(pane.id);
              }}
            />
          );
        })}
        {layout.zoom === null &&
          geometry.separators.map((separator) => (
            <LayoutSash
              key={separatorKey(separator)}
              layout={layout}
              frame={frame}
              separator={separator}
              geometry={geometry}
              root={root}
              metrics={metrics}
              label={separatorLabel}
              rule={separatorRule}
              onResize={(split, sizes) => onAction({ kind: "resize", split, sizes })}
            />
          ))}
        {drop !== null && dropBox !== undefined && (
          <div
            aria-hidden
            data-nyte-drop-preview={drop.edge}
            {...props(styles.drop, dropStyle)}
            style={boxStyle(edgeBox(dropBox, drop.edge, metrics.gap))}
          />
        )}
      </div>
    </BusContext>
  );
}

interface PaneSlotProps<C> {
  readonly pane: PaneNode<C>;
  readonly group: string;
  readonly tabs: readonly string[];
  readonly activeTab: string;
  readonly shown: boolean;
  readonly focused: boolean;
  readonly zoomed: boolean;
  readonly groups: number;
  readonly topEdge: boolean;
  readonly topStart: boolean;
  readonly actions: string;
  readonly look: PaneLook;
  readonly layered: boolean;
  readonly box: Box;
  readonly label: string;
  readonly renderPane: (pane: PaneNode<C>) => ReactNode;
  readonly onPress: (pointerId: number) => void;
  readonly onFocusWithin: (target: EventTarget) => void;
}

function PaneSlot<C>({
  pane,
  group,
  tabs,
  activeTab,
  shown,
  focused,
  zoomed,
  groups,
  topEdge,
  topStart,
  actions,
  look,
  layered,
  box,
  label,
  renderPane,
  onPress,
  onFocusWithin,
}: PaneSlotProps<C>): ReactElement {
  const body = renderPane(pane);
  const tabsKey = tabs.join("\n");
  const state: PaneState = {
    id: pane.id,
    group,
    focused,
    shown,
    zoomed,
    groups,
    tabs: tabsKey.split("\n"),
    activeTab,
    topEdge,
    topStart,
    actions: actions === "" ? NO_ACTIONS : readActions(actions),
  };

  return (
    <div
      data-nyte-pane={pane.id}
      data-nyte-group={group}
      data-focused={focused || undefined}
      data-shown={shown || undefined}
      role="region"
      aria-label={label}
      aria-hidden={shown ? undefined : true}
      inert={shown ? undefined : true}
      tabIndex={-1}
      {...props(
        styles.host,
        look,
        !shown && styles.hostHidden,
        zoomed && styles.hostZoomed,
        layered && styles.hostLayer,
      )}
      style={boxStyle(box)}
      onPointerDownCapture={(event) => onPress(event.pointerId)}
      onFocusCapture={(event) => onFocusWithin(event.target)}
    >
      <PaneContext value={state}>{body}</PaneContext>
    </div>
  );
}

interface LayoutSashProps {
  readonly layout: Layout<unknown>;
  readonly frame: PaneFrame;
  readonly separator: Separator;
  readonly geometry: Geometry;
  readonly root: { readonly current: HTMLDivElement | null };
  readonly metrics: PaneMetrics;
  readonly label: string;
  readonly rule: ResizeHandleProps["rule"];
  readonly onResize: (split: string, sizes: readonly PaneSize[]) => void;
}

function separatorKey(separator: Separator): string {
  return `${separator.split}:${String(separator.index)}`;
}

function sashStyle(separator: Separator, gap: number): CSSProperties {
  const box = boxStyle(separator.box);
  const hit = Math.max(SASH_HIT, gap);
  const pad = `${String((hit - gap) / 2)}px`;

  return separator.direction === "row"
    ? {
        insetInlineStart: `calc(${String(box.insetInlineStart)} - ${pad})`,
        insetBlockStart: box.insetBlockStart,
        inlineSize: `${String(hit)}px`,
        blockSize: box.blockSize,
      }
    : {
        insetInlineStart: box.insetInlineStart,
        insetBlockStart: `calc(${String(box.insetBlockStart)} - ${pad})`,
        inlineSize: box.inlineSize,
        blockSize: `${String(hit)}px`,
      };
}

function LayoutSash({
  layout,
  frame,
  separator,
  geometry,
  root,
  metrics,
  label,
  rule,
  onResize,
}: LayoutSashProps): ReactElement {
  const pending = useRef<readonly PaneSize[] | undefined>(undefined);
  const node = findNode(layout.root, separator.split);
  const split = node?.kind === "split" ? node : undefined;
  const weight = (size: PaneSize): number => (typeof size === "number" ? size : 1);
  const shown = (split?.children ?? []).filter((child) => child.collapsed !== true);
  const total = shown.reduce((sum, child) => sum + weight(child.size), 0);
  const leading = (split?.children ?? [])
    .slice(0, separator.index + 1)
    .filter((child) => child.collapsed !== true)
    .reduce((sum, child) => sum + weight(child.size), 0);
  const weighted = total === 0 ? 50 : Math.round((leading / total) * 100);
  const now = useSyncExternalStore(frame.subscribe, () => {
    const size = frame.size();
    const spans =
      size === undefined ? undefined : measureSeparator(layout, separator, geometry, size, metrics);

    if (spans === undefined) return weighted;
    const lengths = spans.spans.map((span) => span.length);
    const whole = lengths.reduce((sum, length) => sum + length, 0);
    const before = lengths.slice(0, spans.at + 1).reduce((sum, length) => sum + length, 0);

    return whole === 0 ? weighted : Math.round((before / whole) * 100);
  });
  const value = { now, min: 0, max: 100 };

  const measured = () => {
    const element = root.current;

    if (element === null) return undefined;
    const rect = element.getBoundingClientRect();
    const frame: Frame = { width: rect.width, height: rect.height };

    return measureSeparator(layout, separator, geometry, frame, metrics);
  };

  const paint = (sizes: readonly PaneSize[] | undefined): void => {
    const element = root.current;

    if (element === null) return;
    const next =
      sizes === undefined
        ? layout
        : reduceLayout(layout, { kind: "resize", split: separator.split, sizes }, RESIZE_RULES);
    const drawn = layoutGeometry(next, metrics);

    for (const child of element.children) {
      if (!(child instanceof HTMLElement)) continue;
      const group = child.dataset.nyteGroup;
      const box = group === undefined ? undefined : drawn.groups.get(group);

      if (box !== undefined) {
        Object.assign(child.style, boxStyle(box));
        continue;
      }

      const drawnSeparator = drawn.separators.find(
        (entry) => separatorKey(entry) === child.dataset.nyteSeparator,
      );

      if (drawnSeparator !== undefined) {
        Object.assign(child.style, sashStyle(drawnSeparator, metrics.gap));
      }
    }
  };

  const step = (input: ResizeStep): void => {
    const spans = measured();

    if (spans === undefined) return;
    const total = spans.spans.reduce((sum, span) => sum + span.length, 0);
    const room = (span: { readonly length: number; readonly min: number }): number =>
      Math.max(0, span.length - span.min);

    const delta =
      input.kind === "start"
        ? -spans.spans.slice(0, spans.at + 1).reduce((sum, span) => sum + room(span), 0)
        : input.kind === "end"
          ? spans.spans.slice(spans.at + 1).reduce((sum, span) => sum + room(span), 0)
          : input.direction * total * (input.large ? LARGE_STEP : STEP);

    onResize(separator.split, sizesAfterMove(spans, delta));
  };

  return (
    <ResizeHandle
      orientation={separator.direction === "row" ? "vertical" : "horizontal"}
      label={label}
      value={value}
      valueText={`${String(value.now)}%`}
      rule={rule}
      data-nyte-separator={separatorKey(separator)}
      style={sashStyle(separator, metrics.gap)}
      onDragStart={() => {
        pending.current = undefined;
      }}
      onDrag={(delta) => {
        const spans = measured();

        if (spans === undefined) return;
        pending.current = sizesAfterMove(spans, delta);
        paint(pending.current);
      }}
      onDragEnd={(commit) => {
        const sizes = pending.current;

        pending.current = undefined;

        if (commit && sizes !== undefined) onResize(separator.split, sizes);
        else paint(undefined);
      }}
      onStep={step}
      onReset={() => {
        if (split === undefined) return;
        onResize(
          separator.split,
          split.children.map((child) => (typeof child.size === "number" ? 1 : child.size)),
        );
      }}
    />
  );
}

export function usePane(): PaneState {
  const state = use(PaneContext);

  if (state === undefined) throw new Error("usePane() needs a PaneLayout around it.");

  return state;
}

export function usePaneLayout(): PaneLayoutApi {
  const bus = use(BusContext);

  if (bus === undefined) throw new Error("usePaneLayout() needs a PaneLayout around it.");

  return bus;
}

export function usePaneActions(): PaneActions {
  const pane = usePane();
  const layout = usePaneLayout();

  return {
    dispatch: (action) => layout.dispatch(action, pane.id),
    can: (action) => pane.actions.includes(action),
  };
}

export function usePaneFocusTarget(focus: () => void): void {
  const bus = use(BusContext);
  const id = use(PaneContext)?.id;
  const latest = useEffectEvent(focus);

  useMountEffect(() => {
    if (bus === undefined || id === undefined) return undefined;

    return bus.register(id, () => latest());
  });
}

export function PaneWhenFocused({ children }: { readonly children: ReactNode }): ReactNode {
  const pane = use(PaneContext);

  return pane === undefined || pane.focused ? children : null;
}
