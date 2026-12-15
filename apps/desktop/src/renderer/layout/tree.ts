/**
 * The pane tree: panes, stacks of panes that show one at a time, and splits that lay their children
 * in a row or a column. Pure data and pure functions, with no React and no DOM, so the tab state, the
 * workbench and a test hold and change a layout the same way. The shape follows `@pierre/layouts`:
 * an n-ary tree, where no split holds a split of its own direction, and one rule decides every place.
 */

export type Edge = "start" | "end" | "top" | "bottom";

export type Direction = "row" | "column";

/** A weight shared with the split's other weighted children, or a fixed length in pixels. */
export type PaneSize = number | { readonly px: number };

export interface PaneNode<C> {
  readonly kind: "pane";
  readonly id: string;
  readonly content: C;
}

export interface StackNode<C> {
  readonly kind: "stack";
  readonly id: string;
  readonly panes: readonly [PaneNode<C>, PaneNode<C>, ...PaneNode<C>[]];
  /** The pane that shows. */
  readonly active: string;
}

/** What gets one box: a pane, or a stack whose panes share its box. */
export type GroupNode<C> = PaneNode<C> | StackNode<C>;

export interface SplitChild<C> {
  readonly node: LayoutNode<C>;
  readonly size: PaneSize;
  /** Folded to nothing along the split; its content stays mounted and keeps its size for later. */
  readonly collapsed?: true;
}

export interface SplitNode<C> {
  readonly kind: "split";
  readonly id: string;
  readonly direction: Direction;
  readonly children: readonly [SplitChild<C>, SplitChild<C>, ...SplitChild<C>[]];
}

export type LayoutNode<C> = GroupNode<C> | SplitNode<C>;

export interface Layout<C> {
  readonly root: LayoutNode<C>;
  /** Pane IDs, most recently focused first; the head has the focus. */
  readonly focus: readonly [string, ...string[]];
  /** The pane whose group fills the layout, or null. */
  readonly zoom: string | null;
}

/**
 * Where a pane goes: beside a node (a pane of a stack means its stack; the root means an edge of the
 * layout), or into the stack of a pane at an index.
 */
export type Place =
  | {
      readonly kind: "beside";
      readonly target: string;
      readonly edge: Edge;
      /** The new child's size; by default it takes half of the target's. */
      readonly size?: PaneSize;
      /** The ID of the split this place makes when it wraps the target; by default a new one. */
      readonly split?: string;
    }
  | {
      readonly kind: "into";
      readonly target: string;
      readonly index?: number;
      /** The ID of the stack this place makes when the target is a lone pane; by default a new one. */
      readonly stack?: string;
    };

export interface PlaceRequest<C> {
  readonly source: PaneNode<C>;
  readonly place: Place;
  readonly root: LayoutNode<C>;
}

export interface LayoutRules<C> {
  /** Content that may show only once; opening it again focuses the pane that has it. */
  readonly identify: (content: C) => string | undefined;
  readonly newId: () => string;
  /** The one rule for places, asked by every command, drop and menu. It sees only the tree. */
  readonly canPlace: (request: PlaceRequest<C>) => boolean;
}

export type LayoutAction<C> =
  | {
      readonly kind: "open";
      readonly content: C;
      readonly place: Place | null;
      /** The new pane's ID; by default a new one. */
      readonly id?: string;
    }
  | { readonly kind: "move"; readonly pane: string; readonly place: Place }
  | { readonly kind: "close"; readonly pane: string }
  | { readonly kind: "replace"; readonly pane: string; readonly content: C }
  | { readonly kind: "focus"; readonly pane: string }
  | { readonly kind: "reorder"; readonly pane: string; readonly index: number }
  | { readonly kind: "resize"; readonly split: string; readonly sizes: readonly PaneSize[] }
  | { readonly kind: "zoom"; readonly pane: string | null }
  | { readonly kind: "collapse"; readonly node: string; readonly collapsed: boolean };

export function createLayout<C>(content: C, id: string): Layout<C> {
  return { root: { kind: "pane", id, content }, focus: [id], zoom: null };
}

function edgeAxis(edge: Edge): Direction {
  return edge === "start" || edge === "end" ? "row" : "column";
}

function before(edge: Edge): boolean {
  return edge === "start" || edge === "top";
}

export function sizeWeight(size: PaneSize): number {
  return typeof size === "number" ? size : 0;
}

/** Every pane, the hidden tabs of stacks included, in tree order. */
export function listPanes<C>(node: LayoutNode<C>): readonly PaneNode<C>[] {
  if (node.kind === "pane") return [node];

  if (node.kind === "stack") return node.panes;

  return node.children.flatMap((child) => listPanes(child.node));
}

/** Every group in tree order: a row from start to end, a column from top to bottom. */
export function listGroups<C>(node: LayoutNode<C>): readonly GroupNode<C>[] {
  return node.kind === "split" ? node.children.flatMap((child) => listGroups(child.node)) : [node];
}

export function shownPane<C>(group: GroupNode<C>): PaneNode<C> {
  if (group.kind === "pane") return group;

  return group.panes.find((pane) => pane.id === group.active) ?? group.panes[0];
}

export function findPane<C>(layout: Layout<C>, id: string): PaneNode<C> | undefined {
  return listPanes(layout.root).find((pane) => pane.id === id);
}

export function findGroup<C>(root: LayoutNode<C>, paneId: string): GroupNode<C> | undefined {
  return listGroups(root).find((group) =>
    group.kind === "pane" ? group.id === paneId : group.panes.some((pane) => pane.id === paneId),
  );
}

export function firstPane<C>(node: LayoutNode<C>): PaneNode<C> {
  if (node.kind === "pane") return node;

  return node.kind === "stack" ? node.panes[0] : firstPane(node.children[0].node);
}

export function focusedPane<C>(layout: Layout<C>): PaneNode<C> {
  return findPane(layout, layout.focus[0]) ?? firstPane(layout.root);
}

/** The groups that show, in visual order: not folded away, and only the zoomed one while zoomed. */
export function visibleGroups<C>(layout: Layout<C>): readonly GroupNode<C>[] {
  if (layout.zoom !== null) {
    const zoomed = findGroup(layout.root, layout.zoom);

    if (zoomed !== undefined) return [zoomed];
  }

  const walk = (node: LayoutNode<C>): readonly GroupNode<C>[] =>
    node.kind === "split"
      ? node.children.flatMap((child) => (child.collapsed === true ? [] : walk(child.node)))
      : [node];

  return walk(layout.root);
}

/** The groups along the layout's top edge, from the start: the zoomed one alone while zoomed. */
export function topGroups<C>(layout: Layout<C>): readonly GroupNode<C>[] {
  if (layout.zoom !== null) {
    const zoomed = findGroup(layout.root, layout.zoom);

    if (zoomed !== undefined) return [zoomed];
  }

  const walk = (node: LayoutNode<C>): readonly GroupNode<C>[] => {
    if (node.kind !== "split") return [node];
    const shown = node.children.filter((child) => child.collapsed !== true);
    const across = shown.length === 0 ? node.children : shown;

    return node.direction === "row"
      ? across.flatMap((child) => walk(child.node))
      : walk(across[0].node);
  };

  return walk(layout.root);
}

/**
 * The shown pane `step` groups away from a pane in visual order, wrapping around. It steps from
 * the focused pane unless `from` names another.
 */
export function stepPane<C>(
  layout: Layout<C>,
  step: 1 | -1,
  from: string = layout.focus[0],
): string | undefined {
  const order = visibleGroups(layout).map((group) => shownPane(group).id);

  if (order.length < 2) return undefined;
  const start = findGroup(layout.root, from);
  const at = order.indexOf(start === undefined ? "" : shownPane(start).id);

  return order[(at + step + order.length) % order.length];
}

function canClose<C>(layout: Layout<C>): boolean {
  return listPanes(layout.root).length > 1;
}

export function reduceLayout<C>(
  layout: Layout<C>,
  action: LayoutAction<C>,
  rules: LayoutRules<C>,
): Layout<C> {
  switch (action.kind) {
    case "open":
      return open(layout, action, rules);
    case "move":
      return move(layout, action.pane, action.place, rules);
    case "close": {
      if (!canClose(layout) || findPane(layout, action.pane) === undefined) return layout;
      const root = removePane(layout.root, action.pane);

      return root === undefined ? layout : normalize({ ...layout, root });
    }

    case "replace": {
      const pane = findPane(layout, action.pane);

      if (pane === undefined || pane.content === action.content) return layout;

      return { ...layout, root: mapGroup(layout.root, action.pane, action.content) };
    }

    case "focus":
      return focus(layout, action.pane);
    case "reorder":
      return reorder(layout, action.pane, action.index);
    case "resize":
      return resize(layout, action.split, action.sizes);
    case "zoom": {
      const zoom =
        action.pane === null || findPane(layout, action.pane) === undefined ? null : action.pane;

      if (zoom === layout.zoom) return layout;

      return zoom === null ? { ...layout, zoom } : focus({ ...layout, zoom }, zoom);
    }

    case "collapse":
      return collapse(layout, action.node, action.collapsed);
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

/** Whether `place` takes the pane, by the rules and by the tree: a target that exists and isn't the pane itself. */
export function canPlaceIn<C>(
  layout: Layout<C>,
  source: PaneNode<C>,
  place: Place,
  rules: LayoutRules<C>,
): boolean {
  const target = findNode(layout.root, place.target);

  if (target === undefined) return false;
  const moving = findPane(layout, source.id) !== undefined;

  if (moving) {
    if (place.kind === "beside") {
      const own = findGroup(layout.root, source.id);

      if (own?.kind === "pane" && target.id === own.id) return false;
    } else if (findGroup(layout.root, source.id) === findGroup(layout.root, place.target)) {
      return false;
    }
  }

  return rules.canPlace({ source, place, root: layout.root });
}

function open<C>(
  layout: Layout<C>,
  { content, place, id }: Extract<LayoutAction<C>, { readonly kind: "open" }>,
  rules: LayoutRules<C>,
): Layout<C> {
  const identity = rules.identify(content);

  const existing =
    identity === undefined
      ? undefined
      : listPanes(layout.root).find((pane) => rules.identify(pane.content) === identity);

  if (existing !== undefined) return focus(layout, existing.id);

  if (place === null) {
    const pane = focusedPane(layout);

    return focus({ ...layout, root: mapGroup(layout.root, pane.id, content) }, pane.id);
  }

  const pane: PaneNode<C> = { kind: "pane", id: id ?? rules.newId(), content };

  if (!canPlaceIn(layout, pane, place, rules)) return layout;
  const root = insert(layout.root, pane, place, rules);

  return root === layout.root ? layout : focus(normalize({ ...layout, root }), pane.id);
}

function move<C>(
  layout: Layout<C>,
  paneId: string,
  place: Place,
  rules: LayoutRules<C>,
): Layout<C> {
  const pane = findPane(layout, paneId);

  if (pane === undefined || !canClose(layout) || !canPlaceIn(layout, pane, place, rules)) {
    return layout;
  }

  const target = findNode(layout.root, place.target);

  if (target === undefined) return layout;
  const anchor = listPanes(target).find((candidate) => candidate.id !== paneId);
  const removed = removePane(layout.root, paneId);

  if (removed === undefined || anchor === undefined) return layout;
  const flat = normalizeRoot(removed);
  const survivor = findNode(flat, target.id) === undefined ? anchor.id : target.id;

  const retargeted: Place =
    place.kind === "beside" ? { ...place, target: survivor } : { ...place, target: anchor.id };

  const root = insert(flat, pane, retargeted, rules);

  return focus(normalize({ ...layout, root, zoom: null }), paneId);
}

function focus<C>(layout: Layout<C>, paneId: string): Layout<C> {
  if (findPane(layout, paneId) === undefined) return layout;
  const group = findGroup(layout.root, paneId);

  const root =
    group?.kind === "stack" && group.active !== paneId
      ? mapNode(layout.root, group.id, (node) =>
          node.kind === "stack" ? { ...node, active: paneId } : node,
        )
      : layout.root;

  const expanded = group === undefined ? root : expandAround(root, group.id);

  if (expanded === layout.root && layout.focus[0] === paneId) return layout;

  return {
    ...layout,
    root: expanded,
    focus: [paneId, ...layout.focus.filter((id) => id !== paneId)],
    zoom:
      layout.zoom === null || findGroup(layout.root, layout.zoom) === group ? layout.zoom : null,
  };
}

function expandAround<C>(root: LayoutNode<C>, id: string): LayoutNode<C> {
  if (root.kind !== "split") return root;
  let changed = false;

  const children = root.children.map((child) => {
    if (findNode(child.node, id) === undefined) return child;
    const node = expandAround(child.node, id);

    if (node === child.node && child.collapsed !== true) return child;
    changed = true;

    return { node, size: child.size };
  });

  return changed ? { ...root, children: atLeastTwo(children) } : root;
}

function reorder<C>(layout: Layout<C>, paneId: string, index: number): Layout<C> {
  const group = findGroup(layout.root, paneId);

  if (group?.kind !== "stack") return layout;
  const from = group.panes.findIndex((pane) => pane.id === paneId);
  const to = Math.max(0, Math.min(group.panes.length - 1, Math.round(index)));

  if (from === to || from < 0) return layout;
  const panes = group.panes.toSpliced(from, 1).toSpliced(to, 0, group.panes[from]);

  return {
    ...layout,
    root: mapNode(layout.root, group.id, () => ({ ...group, panes: atLeastTwo(panes) })),
  };
}

function resize<C>(layout: Layout<C>, splitId: string, sizes: readonly PaneSize[]): Layout<C> {
  const root = mapNode(layout.root, splitId, (node) => {
    if (node.kind !== "split" || sizes.length !== node.children.length) return node;

    const children = node.children.map((child, index) => {
      const size = sizes[index] ?? child.size;

      return sameSize(size, child.size) ? child : { ...child, size };
    });

    if (children.every((child, index) => child === node.children[index])) return node;

    return { ...node, children: atLeastTwo(children) };
  });

  return root === layout.root ? layout : { ...layout, root };
}

function collapse<C>(layout: Layout<C>, nodeId: string, collapsed: boolean): Layout<C> {
  const fold = (node: LayoutNode<C>): LayoutNode<C> => {
    if (node.kind !== "split") return node;
    let changed = false;

    const children = node.children.map((child) => {
      if (child.node.id === nodeId || listPanes(child.node).some((pane) => pane.id === nodeId)) {
        if (child.node.id !== nodeId && child.node.kind === "split") {
          const inner = fold(child.node);

          if (inner === child.node) return child;
          changed = true;

          return { ...child, node: inner };
        }

        if ((child.collapsed === true) === collapsed) return child;
        changed = true;

        return collapsed
          ? { ...child, collapsed: true as const }
          : { node: child.node, size: child.size };
      }

      return child;
    });

    return changed ? { ...node, children: atLeastTwo(children) } : node;
  };

  const root = fold(layout.root);

  if (root === layout.root) return layout;
  const next = { ...layout, root };
  const shown = visibleGroups(next);

  if (shown.some((group) => findGroup(root, layout.focus[0]) === group)) return next;
  const first = shown[0];

  return first === undefined ? next : focus(next, shownPane(first).id);
}

function insert<C>(
  root: LayoutNode<C>,
  pane: PaneNode<C>,
  place: Place,
  rules: LayoutRules<C>,
): LayoutNode<C> {
  const target = findNode(root, place.target);

  if (target === undefined) return root;

  if (place.kind === "into") {
    if (target.kind === "split") return root;

    if (target.kind === "pane") {
      const panes = place.index === 0 ? ([pane, target] as const) : ([target, pane] as const);

      return mapNode(root, target.id, () => ({
        kind: "stack",
        id: place.stack ?? rules.newId(),
        panes,
        active: pane.id,
      }));
    }

    const at = Math.max(0, Math.min(target.panes.length, place.index ?? target.panes.length));

    return mapNode(root, target.id, () => ({
      ...target,
      panes: atLeastTwo(target.panes.toSpliced(at, 0, pane)),
      active: pane.id,
    }));
  }

  return besideNode(root, target.id, pane, place, rules);
}

function besideNode<C>(
  node: LayoutNode<C>,
  targetId: string,
  pane: PaneNode<C>,
  place: Extract<Place, { readonly kind: "beside" }>,
  rules: LayoutRules<C>,
): LayoutNode<C> {
  const { edge, size } = place;
  const direction = edgeAxis(edge);

  if (node.id === targetId) {
    if (node.kind === "split" && node.direction === direction) {
      const added: SplitChild<C> = { node: pane, size: size ?? meanWeight(node.children) };
      const children = before(edge) ? [added, ...node.children] : [...node.children, added];

      return { ...node, children: atLeastTwo(children) };
    }

    return wrap(node, pane, place, rules);
  }

  if (node.kind !== "split") return node;
  const index = node.children.findIndex((child) => child.node.id === targetId);
  const sibling = node.children[index];

  if (sibling !== undefined) {
    if (node.direction === direction) {
      const shares = splitSize(sibling.size, size, node.children);
      const added: SplitChild<C> = { node: pane, size: shares.added };
      const kept: SplitChild<C> = { ...sibling, size: shares.kept };
      const pair = before(edge) ? [added, kept] : [kept, added];

      return {
        ...node,
        children: atLeastTwo([
          ...node.children.slice(0, index),
          ...pair,
          ...node.children.slice(index + 1),
        ]),
      };
    }

    const wrapped = wrap(sibling.node, pane, place, rules);

    return {
      ...node,
      children: atLeastTwo(node.children.toSpliced(index, 1, { ...sibling, node: wrapped })),
    };
  }

  return replaceChildren(node, (child) => besideNode(child, targetId, pane, place, rules));
}

function wrap<C>(
  node: LayoutNode<C>,
  pane: PaneNode<C>,
  { edge, size, split }: Extract<Place, { readonly kind: "beside" }>,
  rules: LayoutRules<C>,
): SplitNode<C> {
  const added: SplitChild<C> = { node: pane, size: size ?? 1 };
  const kept: SplitChild<C> = { node, size: 1 };

  return {
    kind: "split",
    id: split ?? rules.newId(),
    direction: edgeAxis(edge),
    children: before(edge) ? [added, kept] : [kept, added],
  };
}

function splitSize<C>(
  target: PaneSize,
  requested: PaneSize | undefined,
  siblings: readonly SplitChild<C>[],
): { readonly kept: PaneSize; readonly added: PaneSize } {
  if (requested !== undefined) {
    if (typeof target === "number" && typeof requested === "number") {
      return { kept: Math.max(0, target - requested), added: requested };
    }

    return { kept: target, added: requested };
  }

  if (typeof target === "number") return { kept: target / 2, added: target / 2 };

  return { kept: target, added: meanWeight(siblings) };
}

function meanWeight<C>(children: readonly SplitChild<C>[]): number {
  const weights = children.flatMap((child) => (typeof child.size === "number" ? [child.size] : []));

  return weights.length === 0 ? 1 : weights.reduce((sum, value) => sum + value, 0) / weights.length;
}

/** The node with this ID; a pane of a stack finds its stack. */
export function findNode<C>(node: LayoutNode<C>, id: string): LayoutNode<C> | undefined {
  if (node.id === id) return node;

  if (node.kind === "stack") return node.panes.some((pane) => pane.id === id) ? node : undefined;

  if (node.kind === "pane") return undefined;

  for (const child of node.children) {
    const found = findNode(child.node, id);

    if (found !== undefined) return found;
  }

  return undefined;
}

function removePane<C>(node: LayoutNode<C>, paneId: string): LayoutNode<C> | undefined {
  if (node.kind === "pane") return node.id === paneId ? undefined : node;

  if (node.kind === "stack") {
    const index = node.panes.findIndex((pane) => pane.id === paneId);

    if (index < 0) return node;
    const panes = node.panes.toSpliced(index, 1);
    const [first, second, ...rest] = panes;

    if (first === undefined) return undefined;

    if (second === undefined) return first;
    const active =
      node.active === paneId ? (panes[index]?.id ?? panes[index - 1]?.id ?? first.id) : node.active;

    return { ...node, panes: [first, second, ...rest], active };
  }

  const at = node.children.findIndex((child) => listPanes(child.node).some((p) => p.id === paneId));
  const child = node.children[at];

  if (child === undefined) return node;
  const next = removePane(child.node, paneId);

  if (next !== undefined) {
    return {
      ...node,
      children: atLeastTwo(node.children.toSpliced(at, 1, { ...child, node: next })),
    };
  }

  const heir = at > 0 ? at - 1 : 1;

  const kept = node.children.flatMap((entry, index): SplitChild<C>[] => {
    if (index === at) return [];

    if (index !== heir || typeof entry.size !== "number" || typeof child.size !== "number") {
      return [entry];
    }

    return [{ ...entry, size: entry.size + child.size }];
  });

  const only = kept[0];

  if (kept.length === 1 && only !== undefined) return only.node;

  return { ...node, children: atLeastTwo(kept) };
}

function normalizeRoot<C>(node: LayoutNode<C>): LayoutNode<C> {
  if (node.kind === "pane") return node;

  if (node.kind === "stack") {
    const [first, second] = node.panes;

    if (second === undefined) return first;

    return node.panes.some((pane) => pane.id === node.active)
      ? node
      : { ...node, active: first.id };
  }

  let changed = false;

  const children = node.children.flatMap((child): SplitChild<C>[] => {
    const inner = normalizeRoot(child.node);

    if (inner !== child.node) changed = true;

    if (inner.kind !== "split" || inner.direction !== node.direction || child.collapsed === true) {
      return [inner === child.node ? child : { ...child, node: inner }];
    }

    changed = true;
    const total = inner.children.reduce((sum, entry) => sum + sizeWeight(entry.size), 0);
    const outer = child.size;

    return inner.children.map((entry) =>
      typeof entry.size === "number" && typeof outer === "number" && total > 0
        ? { ...entry, size: (entry.size / total) * outer }
        : entry,
    );
  });

  const only = children[0];

  if (children.length === 1 && only !== undefined) return only.node;

  if (!changed) return node;

  return { ...node, children: atLeastTwo(children) };
}

export function normalize<C>(layout: Layout<C>): Layout<C> {
  const root = normalizeRoot(layout.root);
  const ids = listPanes(root).map((pane) => pane.id);
  const known = layout.focus.filter((id) => ids.includes(id));
  const ordered = [...known, ...ids.filter((id) => !known.includes(id))];
  const head = ordered[0] ?? firstPane(root).id;
  const focusList: readonly [string, ...string[]] = [head, ...ordered.filter((id) => id !== head)];
  const zoom = layout.zoom !== null && ids.includes(layout.zoom) ? layout.zoom : null;

  if (
    root === layout.root &&
    zoom === layout.zoom &&
    focusList.length === layout.focus.length &&
    focusList.every((id, index) => id === layout.focus[index])
  ) {
    return layout;
  }

  return { root, focus: focusList, zoom };
}

function mapNode<C>(
  node: LayoutNode<C>,
  id: string,
  update: (node: LayoutNode<C>) => LayoutNode<C>,
): LayoutNode<C> {
  if (node.id === id) return update(node);

  if (node.kind !== "split") return node;

  return replaceChildren(node, (child) => mapNode(child, id, update));
}

function mapGroup<C>(root: LayoutNode<C>, paneId: string, content: C): LayoutNode<C> {
  const group = findGroup(root, paneId);

  if (group === undefined) return root;
  const swap = (pane: PaneNode<C>): PaneNode<C> =>
    pane.id === paneId ? { ...pane, content } : pane;

  if (group.kind === "pane") return mapNode(root, group.id, () => swap(group));

  return mapNode(root, group.id, () => ({ ...group, panes: atLeastTwo(group.panes.map(swap)) }));
}

function replaceChildren<C>(
  node: SplitNode<C>,
  update: (child: LayoutNode<C>) => LayoutNode<C>,
): SplitNode<C> {
  const children = node.children.map((child) => {
    const next = update(child.node);

    return next === child.node ? child : { ...child, node: next };
  });

  if (children.every((child, index) => child === node.children[index])) return node;

  return { ...node, children: atLeastTwo(children) };
}

function sameSize(left: PaneSize, right: PaneSize): boolean {
  if (typeof left === "number" || typeof right === "number") return left === right;

  return left.px === right.px;
}

function atLeastTwo<T>(items: readonly T[]): readonly [T, T, ...T[]] {
  const [first, second, ...rest] = items;

  return [first, second, ...rest];
}
