import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { createContext, use, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode, Ref } from "react";
import { boxStyle, edgeBox, layoutGeometry, WHOLE } from "./geometry.ts";
import type { Box, Geometry, PaneMetrics, Separator } from "./geometry.ts";
import { layoutStyles as styles } from "./layout.stylex.ts";
import { measureSeparator, sizesAfterMove } from "./resize.ts";
import type { Frame } from "./resize.ts";
import { Sash } from "./sash.tsx";
import type { SashStep } from "./sash.tsx";
import {
  findGroup,
  findNode,
  listPanes,
  reduceLayout,
  shownPane,
  stepPane,
  visibleGroups,
} from "./tree.ts";
import type { Edge, Layout, LayoutAction, LayoutRules, PaneNode, PaneSize } from "./tree.ts";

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
}

/** The commands a pane's own parts may run: every action that carries no content. */
export type PaneCommand = Exclude<LayoutAction<never>, { readonly kind: "open" | "replace" }>;

export interface PaneLayoutApi {
  readonly run: (command: PaneCommand) => void;
  /** Focuses a pane and its content: the target it registered, the element it last focused, or its first control. */
  readonly focusPane: (id: string) => void;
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
  readonly separatorRule?: "hover" | "always";
  readonly drop?: DropPreview | null;
  readonly ref?: Ref<PaneLayoutHandle>;
  readonly style?: StyleXStyles;
}

interface LayoutBus extends PaneLayoutApi {
  readonly connect: (handlers: BusHandlers) => () => void;
  readonly register: (pane: string, focus: () => void) => () => void;
  readonly target: (pane: string) => (() => void) | undefined;
}

interface BusHandlers {
  readonly run: (command: PaneCommand) => void;
  readonly focusDom: (pane: string) => void;
}

const PaneContext = createContext<PaneState | undefined>(undefined);

const BusContext = createContext<LayoutBus | undefined>(undefined);

const SASH_HIT = 8;

const LAYER_FROM = 6;

const STEP = 0.02;

const LARGE_STEP = 0.1;

const RESIZE_RULES: LayoutRules<unknown> = {
  identify: () => undefined,
  newId: () => "",
  canPlace: () => false,
};

const FOCUSABLE = 'textarea, input, [contenteditable="true"], button, [href], [tabindex="0"]';

function createBus(): LayoutBus {
  let handlers: BusHandlers | undefined;
  const targets = new Map<string, () => void>();

  return {
    connect: (next) => {
      handlers = next;

      return () => {
        if (handlers === next) handlers = undefined;
      };
    },
    run: (command) => handlers?.run(command),
    focusPane: (id) => {
      handlers?.run({ kind: "focus", pane: id });
      requestAnimationFrame(() => handlers?.focusDom(id));
    },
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
  separatorRule = "hover",
  drop = null,
  ref,
  style,
}: PaneLayoutProps<C>): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const lastFocused = useRef(new Map<string, HTMLElement>());
  const [bus] = useState(createBus);
  const run = useEffectEvent((command: PaneCommand) => onAction(command));

  useMountEffect(() =>
    bus.connect({
      run: (command) => run(command),
      focusDom: (id) => {
        const host = root.current?.querySelector<HTMLElement>(
          `[data-nyte-pane="${CSS.escape(id)}"]`,
        );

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
      },
    }),
  );

  useImperativeHandle(
    ref,
    () => ({ run: bus.run, focusPane: bus.focusPane, element: () => root.current }),
    [bus],
  );

  const geometry = layoutGeometry(layout, metrics);
  const shownGroups = new Set(visibleGroups(layout).map((group) => group.id));
  const zoomedGroup = layout.zoom === null ? undefined : findGroup(layout.root, layout.zoom)?.id;
  const panes = listPanes(layout.root).toSorted((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "F6" || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = stepPane(layout, event.shiftKey ? -1 : 1);

    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    bus.focusPane(next);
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
        {...props(styles.root, style)}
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
              layered={shownGroups.size >= LAYER_FROM}
              box={zoomed ? WHOLE : (geometry.groups.get(group.id) ?? WHOLE)}
              label={paneLabel(pane)}
              renderPane={renderPane}
              onFocusPane={(target) => {
                if (target instanceof HTMLElement) lastFocused.current.set(pane.id, target);

                if (layout.focus[0] !== pane.id) onAction({ kind: "focus", pane: pane.id });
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
            {...props(styles.drop)}
            style={boxStyle(edgeBox(dropBox, drop.edge))}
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
  readonly layered: boolean;
  readonly box: Box;
  readonly label: string;
  readonly renderPane: (pane: PaneNode<C>) => ReactNode;
  readonly onFocusPane: (target: EventTarget | null) => void;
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
  layered,
  box,
  label,
  renderPane,
  onFocusPane,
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
        !shown && styles.hostHidden,
        zoomed && styles.hostZoomed,
        layered && styles.hostLayer,
      )}
      style={boxStyle(box)}
      onPointerDownCapture={() => {
        if (!focused) onFocusPane(null);
      }}
      onFocusCapture={(event) => onFocusPane(event.target)}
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
  readonly rule: "hover" | "always";
  readonly onResize: (split: string, sizes: readonly PaneSize[]) => void;
}

function separatorKey(separator: Separator): string {
  return `${separator.split}:${String(separator.index)}`;
}

function sashStyle(separator: Separator, gap: number): CSSProperties {
  const box = boxStyle(separator.box);
  const pad = `${String((SASH_HIT - gap) / 2)}px`;

  return separator.direction === "row"
    ? {
        insetInlineStart: `calc(${String(box.insetInlineStart)} - ${pad})`,
        insetBlockStart: box.insetBlockStart,
        inlineSize: `${String(SASH_HIT)}px`,
        blockSize: box.blockSize,
      }
    : {
        insetInlineStart: box.insetInlineStart,
        insetBlockStart: `calc(${String(box.insetBlockStart)} - ${pad})`,
        inlineSize: box.inlineSize,
        blockSize: `${String(SASH_HIT)}px`,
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

  const step = (input: SashStep): void => {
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
    <Sash
      orientation={separator.direction === "row" ? "vertical" : "horizontal"}
      label={label}
      value={value}
      valueText={`${String(value.now)}%`}
      rule={rule}
      data-nyte-separator={separatorKey(separator)}
      inline={sashStyle(separator, metrics.gap)}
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

/** Commands for the layout this pane renders in; stable across renders. */
export function usePaneLayout(): PaneLayoutApi {
  const bus = use(BusContext);

  if (bus === undefined) throw new Error("usePaneLayout() needs a PaneLayout around it.");

  return bus;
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
