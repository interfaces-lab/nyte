import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import { createContext, use, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode, Ref } from "react";
import { boxStyle, edgeBox, layoutGeometry, WHOLE } from "./geometry.ts";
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

/** Styles the layout's owner lays over an element the layout places: anything `props` takes. */
export type PaneLook = StyleXArray<CompiledStyles | null | undefined | false>;

/** What a part of a pane reads about its pane. */
export interface PaneState {
  readonly id: string;
  readonly group: string;
  readonly focused: boolean;
  /** On screen: not a hidden tab of a stack, not folded away, not behind a zoomed pane. */
  readonly shown: boolean;
  readonly zoomed: boolean;
  /** How many groups show in the layout. */
  readonly groups: number;
  /** The panes of this pane's stack, by ID; just this pane outside a stack. */
  readonly tabs: readonly string[];
  readonly activeTab: string;
  /** The pane's group lies along the layout's top edge. */
  readonly topEdge: boolean;
  /** The pane's group is the first along the top edge: the layout's top start corner. */
  readonly topStart: boolean;
  /** The actions that would do something for this pane now. */
  readonly actions: readonly PaneActionName[];
}

export interface PaneLayoutApi {
  /**
   * Runs a named action on a pane. `pane.focus` also focuses the pane's content: the target it
   * registered, the element it last focused, or its first control.
   */
  readonly dispatch: (action: PaneActionName, target: string) => void;
}

/** The actions of the pane a component renders in. */
export interface PaneActions {
  readonly dispatch: (action: PaneActionName) => void;
  /** Whether the action would do anything now, for chrome to offer it or switch it off. */
  readonly can: (action: PaneActionName) => boolean;
}

export interface PaneLayoutHandle extends PaneLayoutApi {
  readonly element: () => HTMLElement | null;
}

/** A drop in progress, as a group and the edge it would land on. */
export interface DropPreview {
  readonly group: string;
  readonly edge: Edge | "center";
}

/**
 * Renders a layout: one host for each pane, in a flat list ordered by ID, so a split, a move or a
 * change of tab never moves a pane's DOM node or remounts its content. The tree only decides where
 * each host sits, through CSS boxes that follow the container with no script. The layout's owner
 * keeps it; this view shows it and reports actions.
 *
 * The layout is headless: it places the hosts, the separators and the drop overlay, and draws
 * nothing else. A separator draws a line only when `separatorRule` asks for one. What a pane looks
 * like is up to its owner: `paneStyle` and `dropStyle` dress the host and the overlay, and
 * whatever `renderPane` returns reads its pane with `usePane` and asks for changes by name through
 * `usePaneActions`.
 *
 * A pane takes the focus when something in it is pressed or focused. A press reports its focus
 * when the pointer is let go, so nothing that follows the focus moves under a held button; the
 * keyboard and commands move it at once.
 */
export interface PaneLayoutProps<C> {
  readonly layout: Layout<C>;
  readonly onAction: (action: LayoutAction<C>) => void;
  /** Keep it stable: a pane's content renders again only when its node or this function changes. */
  readonly renderPane: (pane: PaneNode<C>) => ReactNode;
  readonly paneLabel: (pane: PaneNode<C>) => string;
  readonly metrics: PaneMetrics;
  /** Names the separators, as "Resize chat panes". */
  readonly separatorLabel: string;
  /**
   * The line each separator draws. `"none"`, the default, suits a gap that already parts the
   * panes. `"always"` suits panes that share a surface, and `"hover"` shows the line on hover.
   */
  readonly separatorRule?: ResizeHandleProps["rule"];
  readonly drop?: DropPreview | null;
  /** Makes the content of a new pane beside `pane`; without it no pane offers a split. */
  readonly onSplit?: (pane: string, edge: Edge) => void;
  /** Lets go of a pane's content and closes it; without it the pane just leaves the tree. */
  readonly onClose?: (pane: string, group: string) => void;
  /** The most groups the layout holds, past which no pane offers a split. */
  readonly maxGroups?: number;
  /** The look of each pane's host, on top of its place. */
  readonly paneStyle?: PaneLook;
  /** The look of the drop overlay, on top of its place. */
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
  const limits: PaneLimits = { splits: onSplit !== undefined, maxGroups };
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

  useMountEffect(() => presses.connect((pane) => takeFocus(pane)));
  useMountEffect(() => bus.connect((action, target) => dispatch(action, target)));

  useImperativeHandle(ref, () => ({ dispatch: bus.dispatch, element: () => root.current }), [bus]);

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
  const value = { now: total === 0 ? 50 : Math.round((leading / total) * 100), min: 0, max: 100 };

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

/** The state of the pane this component renders in. */
export function usePane(): PaneState {
  const state = use(PaneContext);

  if (state === undefined) throw new Error("usePane() needs a PaneLayout around it.");

  return state;
}

/** The layout this pane renders in, to run an action on any of its panes; stable across renders. */
export function usePaneLayout(): PaneLayoutApi {
  const bus = use(BusContext);

  if (bus === undefined) throw new Error("usePaneLayout() needs a PaneLayout around it.");

  return bus;
}

/** The actions of the pane this component renders in: what its chrome's buttons call. */
export function usePaneActions(): PaneActions {
  const pane = usePane();
  const layout = usePaneLayout();

  return {
    dispatch: (action) => layout.dispatch(action, pane.id),
    can: (action) => pane.actions.includes(action),
  };
}

/** Registers what focusing this pane focuses, such as its composer, so F6 and focus commands land on it. */
export function usePaneFocusTarget(focus: () => void): void {
  const bus = use(BusContext);
  const id = use(PaneContext)?.id;
  const latest = useEffectEvent(focus);

  useMountEffect(() => {
    if (bus === undefined || id === undefined) return undefined;

    return bus.register(id, () => latest());
  });
}

/** Renders its children only while their pane has the layout's focus. */
export function PaneWhenFocused({ children }: { readonly children: ReactNode }): ReactNode {
  const pane = use(PaneContext);

  return pane === undefined || pane.focused ? children : null;
}
