import type { IdChat, IdTerminal } from "@nyte-ai/sdk/server";
import {
  canPlaceIn,
  findNode,
  firstPane,
  listGroups,
  listPanes,
  normalize,
  reduceLayout,
  visibleGroups,
} from "./tree.ts";
import type {
  Layout,
  LayoutAction,
  LayoutNode,
  LayoutRules,
  PaneNode,
  PaneSize,
  Place,
} from "./tree.ts";

export interface DeskLayout<C> {
  readonly root: LayoutNode<C>;
  readonly zoom?: string;
}

export type ChatPaneContent =
  | { readonly kind: "chat"; readonly chat: IdChat }
  | { readonly kind: "draft"; readonly draft: string; readonly started_at?: number };

export type BenchSlot = string;

export interface DeskTab {
  readonly id: string;
  readonly preview: boolean;
  readonly layout: DeskLayout<ChatPaneContent>;
}

export interface BenchTab {
  readonly id: string;
  readonly kind: string;
  readonly slot?: string;
  readonly refs?: { readonly chat?: IdChat; readonly terminal?: IdTerminal };
  readonly state?: Readonly<Record<string, unknown>>;
}

export interface Bench {
  readonly folder: string;
  readonly tabs: readonly BenchTab[];
  readonly layout?: DeskLayout<BenchSlot>;
}

export interface Desk {
  readonly id: string;
  readonly label: string;
  readonly revision: number;
  readonly tabs: readonly DeskTab[];
  readonly benches: readonly Bench[];
}

export type DeskLayoutTarget = { readonly tab: string } | { readonly bench: string };

export interface BenchTabPatch {
  readonly state: Readonly<Record<string, unknown>>;
}

export type DeskOp =
  | { readonly kind: "tab.open"; readonly new_tab: DeskTab; readonly index?: number }
  | { readonly kind: "tab.close"; readonly tab: string }
  | { readonly kind: "tab.move"; readonly tab: string; readonly index: number }
  | { readonly kind: "tab.set"; readonly tab: string; readonly preview: boolean }
  | {
      readonly kind: "pane.open";
      readonly layout: DeskLayoutTarget;
      readonly new_pane: { readonly id: string; readonly content: ChatPaneContent };
      readonly place: Place;
    }
  | {
      readonly kind: "pane.move";
      readonly layout: DeskLayoutTarget;
      readonly pane: string;
      readonly place: Place;
    }
  | { readonly kind: "pane.close"; readonly layout: DeskLayoutTarget; readonly pane: string }
  | {
      readonly kind: "pane.replace";
      readonly layout: DeskLayoutTarget;
      readonly pane: string;
      readonly content: ChatPaneContent;
    }
  | {
      readonly kind: "pane.reorder";
      readonly layout: DeskLayoutTarget;
      readonly pane: string;
      readonly index: number;
    }
  | { readonly kind: "pane.activate"; readonly layout: DeskLayoutTarget; readonly pane: string }
  | {
      readonly kind: "pane.resize";
      readonly layout: DeskLayoutTarget;
      readonly split: string;
      readonly sizes: readonly PaneSize[];
    }
  | { readonly kind: "pane.zoom"; readonly layout: DeskLayoutTarget; readonly pane?: string }
  | {
      readonly kind: "pane.collapse";
      readonly layout: DeskLayoutTarget;
      readonly node: string;
      readonly collapsed: boolean;
    }
  | { readonly kind: "bench.open"; readonly bench: Bench }
  | {
      readonly kind: "bench.add";
      readonly folder: string;
      readonly bench_tab: BenchTab;
      readonly place?: Place;
      readonly pane?: string;
    }
  | { readonly kind: "bench.close"; readonly folder: string; readonly tab: string }
  | {
      readonly kind: "bench.set";
      readonly folder: string;
      readonly tab: string;
      readonly patch: BenchTabPatch;
    };

export type DeskErrorCode =
  | "not_found"
  | "id_in_use"
  | "last_pane"
  | "place_refused"
  | "invalid_sizes"
  | "already_open"
  | "invalid";

export type DeskChangeResult =
  | { readonly kind: "ok"; readonly desk: Desk }
  | { readonly kind: "error"; readonly code: DeskErrorCode; readonly op: number };

type PaneOp = Extract<DeskOp, { readonly layout: DeskLayoutTarget }>;

type ArrangeOp = Extract<
  PaneOp,
  {
    readonly kind:
      | "pane.move"
      | "pane.reorder"
      | "pane.activate"
      | "pane.resize"
      | "pane.zoom"
      | "pane.collapse";
  }
>;

interface PlaceRule {
  readonly groups: number;
  readonly into: boolean;
}

const CHAT_RULE: PlaceRule = { groups: 6, into: false };

const BENCH_RULE: PlaceRule = { groups: 4, into: true };

export function applyDeskOps(desk: Desk, ops: readonly DeskOp[]): DeskChangeResult {
  let current = desk;

  for (const [index, op] of ops.entries()) {
    const next = applyOp(current, op);

    if (typeof next === "string") return { kind: "error", code: next, op: index };
    current = next;
  }

  return { kind: "ok", desk: current };
}

export function rebase(confirmed: Desk, pending: readonly (readonly DeskOp[])[]): Desk {
  let desk = confirmed;

  for (const batch of pending) {
    const result = applyDeskOps(desk, batch);

    if (result.kind === "ok") desk = result.desk;
  }

  return desk;
}

export function benchSlot(tab: BenchTab): BenchSlot {
  return tab.slot ?? tab.id;
}

function applyOp(desk: Desk, op: DeskOp): Desk | DeskErrorCode {
  switch (op.kind) {
    case "tab.open":
      return openTab(desk, op.new_tab, op.index);
    case "tab.close": {
      if (!desk.tabs.some((tab) => tab.id === op.tab)) return "not_found";

      return { ...desk, tabs: desk.tabs.filter((tab) => tab.id !== op.tab) };
    }

    case "tab.move": {
      const tab = desk.tabs.find((candidate) => candidate.id === op.tab);

      if (tab === undefined) return "not_found";
      const rest = desk.tabs.filter((candidate) => candidate.id !== op.tab);

      return { ...desk, tabs: rest.toSpliced(clampIndex(op.index, rest.length), 0, tab) };
    }

    case "tab.set": {
      if (!desk.tabs.some((tab) => tab.id === op.tab)) return "not_found";

      return {
        ...desk,
        tabs: desk.tabs.map((tab) => (tab.id === op.tab ? { ...tab, preview: op.preview } : tab)),
      };
    }

    case "pane.open":
    case "pane.move":
    case "pane.close":
    case "pane.replace":
    case "pane.reorder":
    case "pane.activate":
    case "pane.resize":
    case "pane.zoom":
    case "pane.collapse":
      return changePanes(desk, op);
    case "bench.open":
      return openBench(desk, op.bench);
    case "bench.add":
      return addBenchTab(desk, op);
    case "bench.close":
      return closeBenchTab(desk, op.folder, op.tab);
    case "bench.set":
      return setBenchTab(desk, op.folder, op.tab, op.patch);
    default: {
      const _exhaustive: never = op;

      return _exhaustive;
    }
  }
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length, Math.round(index)));
}

function validSize(size: PaneSize): boolean {
  const length = typeof size === "number" ? size : size.px;

  return Number.isFinite(length) && length >= 0;
}

export function nodeIds<C>(node: LayoutNode<C>): readonly string[] {
  if (node.kind === "pane") return [node.id];

  if (node.kind === "stack") return [node.id, ...node.panes.map((pane) => pane.id)];

  return [node.id, ...node.children.flatMap((child) => nodeIds(child.node))];
}

export function usedIds(desk: Desk): Set<string> {
  return new Set([
    ...desk.tabs.flatMap((tab) => [tab.id, ...nodeIds(tab.layout.root)]),
    ...desk.benches.flatMap((bench) => [
      ...bench.tabs.map((tab) => tab.id),
      ...(bench.layout === undefined ? [] : nodeIds(bench.layout.root)),
    ]),
  ]);
}

function checkNewId(id: string, used: ReadonlySet<string>): DeskErrorCode | undefined {
  if (id === "") return "invalid";

  return used.has(id) ? "id_in_use" : undefined;
}

function freeId(base: string, used: ReadonlySet<string>): string {
  let free = base;

  for (let n = 2; used.has(free); n++) free = `${base}-${String(n)}`;

  return free;
}

function openChats(desk: Desk, except: string | null): ReadonlySet<IdChat> {
  return new Set(
    desk.tabs.flatMap((tab) =>
      listPanes(tab.layout.root).flatMap((pane) =>
        pane.id !== except && pane.content.kind === "chat" ? [pane.content.chat] : [],
      ),
    ),
  );
}

function chatContentValid(content: ChatPaneContent): boolean {
  return content.kind === "chat" ? content.chat !== "" : content.draft !== "";
}

function toKit<C>(layout: DeskLayout<C>, away?: string): Layout<C> {
  const head = listPanes(layout.root).find((pane) => pane.id !== away) ?? firstPane(layout.root);

  return { root: layout.root, zoom: layout.zoom ?? null, focus: [head.id] };
}

function fromKit<C>(layout: Layout<C>): DeskLayout<C> {
  return layout.zoom === null ? { root: layout.root } : { root: layout.root, zoom: layout.zoom };
}

function kitRules<C>(rule: PlaceRule, place?: Place): LayoutRules<C> {
  return {
    identify: () => undefined,
    newId: () => (place?.kind === "beside" ? place.split : place?.stack) ?? "",
    canPlace: ({ source, place: request, root }) => {
      if (request.kind === "into") return rule.into;
      const groups = listGroups(root);
      const lone = groups.some((group) => group.kind === "pane" && group.id === source.id);

      return groups.length + (lone ? 0 : 1) <= rule.groups;
    },
  };
}

function runKit<C>(
  layout: DeskLayout<C>,
  action: LayoutAction<C>,
  rules: LayoutRules<C>,
  away?: string,
): DeskLayout<C> {
  return fromKit(reduceLayout(toKit(layout, away), action, rules));
}

function hasPane<C>(layout: DeskLayout<C>, id: string): boolean {
  return listPanes(layout.root).some((pane) => pane.id === id);
}

function checkLayout<C>(
  layout: DeskLayout<C>,
  rule: PlaceRule,
  used: Set<string>,
  contentValid: (content: C) => boolean,
): DeskErrorCode | undefined {
  const walk = (node: LayoutNode<C>): DeskErrorCode | undefined => {
    const taken = checkNewId(node.id, used);

    if (taken !== undefined) return taken;
    used.add(node.id);

    if (node.kind === "pane") return contentValid(node.content) ? undefined : "invalid";

    if (node.kind === "stack") {
      if (!rule.into || !node.panes.some((pane) => pane.id === node.active)) return "invalid";

      for (const pane of node.panes) {
        const failed = walk(pane);

        if (failed !== undefined) return failed;
      }

      return undefined;
    }

    for (const child of node.children) {
      if (!validSize(child.size)) return "invalid_sizes";
      const failed = walk(child.node);

      if (failed !== undefined) return failed;
    }

    return undefined;
  };

  const failed = walk(layout.root);

  if (failed !== undefined) return failed;

  if (layout.zoom !== undefined && !hasPane(layout, layout.zoom)) return "invalid";

  return listGroups(layout.root).length > rule.groups ? "place_refused" : undefined;
}

function openTab(desk: Desk, tab: DeskTab, index: number | undefined): Desk | DeskErrorCode {
  const used = usedIds(desk);
  const taken = checkNewId(tab.id, used);

  if (taken !== undefined) return taken;
  used.add(tab.id);
  const failed = checkLayout(tab.layout, CHAT_RULE, used, chatContentValid);

  if (failed !== undefined) return failed;
  const open = new Set(openChats(desk, null));

  for (const pane of listPanes(tab.layout.root)) {
    if (pane.content.kind === "chat") {
      if (open.has(pane.content.chat)) return "already_open";
      open.add(pane.content.chat);
    }
  }

  const layout = fromKit(normalize(toKit(tab.layout)));
  const at = clampIndex(index ?? desk.tabs.length, desk.tabs.length);

  return { ...desk, tabs: desk.tabs.toSpliced(at, 0, { ...tab, layout }) };
}

function changePanes(desk: Desk, op: PaneOp): Desk | DeskErrorCode {
  const target = op.layout;

  if ("tab" in target) {
    const tab = desk.tabs.find((candidate) => candidate.id === target.tab);

    if (tab === undefined) return "not_found";
    const layout = changeChatLayout(desk, tab.layout, op);

    if (typeof layout === "string") return layout;

    return {
      ...desk,
      tabs: desk.tabs.map((candidate) =>
        candidate.id === tab.id ? { ...candidate, layout } : candidate,
      ),
    };
  }

  const bench = desk.benches.find((candidate) => candidate.folder === target.bench);

  if (bench?.layout === undefined) return "not_found";
  const layout = changeBenchLayout(desk, bench.layout, op);

  return typeof layout === "string" ? layout : replaceBench(desk, { ...bench, layout });
}

function changeChatLayout(
  desk: Desk,
  layout: DeskLayout<ChatPaneContent>,
  op: PaneOp,
): DeskLayout<ChatPaneContent> | DeskErrorCode {
  switch (op.kind) {
    case "pane.open": {
      const { id, content } = op.new_pane;
      const used = usedIds(desk);
      const taken = checkNewId(id, used);

      if (taken !== undefined) return taken;

      if (!chatContentValid(content)) return "invalid";

      if (content.kind === "chat" && openChats(desk, null).has(content.chat)) {
        return "already_open";
      }

      return placeNew(layout, CHAT_RULE, { kind: "pane", id, content }, op.place, used);
    }

    case "pane.close": {
      if (!hasPane(layout, op.pane)) return "not_found";

      if (listPanes(layout.root).length < 2) return "last_pane";

      return runKit(layout, { kind: "close", pane: op.pane }, kitRules(CHAT_RULE));
    }

    case "pane.replace": {
      if (!hasPane(layout, op.pane)) return "not_found";
      const { content } = op;

      if (!chatContentValid(content)) return "invalid";

      if (content.kind === "chat" && openChats(desk, op.pane).has(content.chat)) {
        return "already_open";
      }

      return runKit(layout, { kind: "replace", pane: op.pane, content }, kitRules(CHAT_RULE));
    }

    default:
      return arrange(desk, layout, op, CHAT_RULE);
  }
}

function changeBenchLayout(
  desk: Desk,
  layout: DeskLayout<BenchSlot>,
  op: PaneOp,
): DeskLayout<BenchSlot> | DeskErrorCode {
  switch (op.kind) {
    case "pane.open":
      return "invalid";
    case "pane.close":
    case "pane.replace":
      return hasPane(layout, op.pane) ? "invalid" : "not_found";
    default:
      return arrange(desk, layout, op, BENCH_RULE);
  }
}

function arrange<C>(
  desk: Desk,
  layout: DeskLayout<C>,
  op: ArrangeOp,
  rule: PlaceRule,
): DeskLayout<C> | DeskErrorCode {
  switch (op.kind) {
    case "pane.move":
      return movePane(desk, layout, rule, op.pane, op.place);
    case "pane.reorder": {
      if (!hasPane(layout, op.pane)) return "not_found";

      return runKit(layout, { kind: "reorder", pane: op.pane, index: op.index }, kitRules(rule));
    }

    case "pane.activate": {
      if (!hasPane(layout, op.pane)) return "not_found";

      return runKit(layout, { kind: "focus", pane: op.pane }, kitRules(rule), op.pane);
    }

    case "pane.resize": {
      const node = findNode(layout.root, op.split);

      if (node?.id !== op.split) return "not_found";

      if (node.kind !== "split") return "invalid";

      if (op.sizes.length !== node.children.length || !op.sizes.every(validSize)) {
        return "invalid_sizes";
      }

      return runKit(layout, { kind: "resize", split: op.split, sizes: op.sizes }, kitRules(rule));
    }

    case "pane.zoom": {
      const pane = op.pane === undefined || op.pane === "" ? null : op.pane;

      if (pane !== null && !hasPane(layout, pane)) return "not_found";

      return runKit(layout, { kind: "zoom", pane }, kitRules(rule), pane ?? undefined);
    }

    case "pane.collapse": {
      if (findNode(layout.root, op.node) === undefined) return "not_found";
      const folded = runKit(
        { root: layout.root },
        { kind: "collapse", node: op.node, collapsed: op.collapsed },
        kitRules(rule),
      );

      return layout.zoom === undefined ? folded : { ...folded, zoom: layout.zoom };
    }

    default: {
      const _exhaustive: never = op;

      return _exhaustive;
    }
  }
}

function checkPlace<C>(
  layout: DeskLayout<C>,
  rule: PlaceRule,
  pane: PaneNode<C>,
  place: Place,
): DeskErrorCode | undefined {
  if (findNode(layout.root, place.target) === undefined) return "not_found";

  if (place.kind === "beside" && place.size !== undefined && !validSize(place.size)) {
    return "invalid_sizes";
  }

  return canPlaceIn(toKit(layout), pane, place, kitRules(rule)) ? undefined : "place_refused";
}

function resolvePlace(
  place: Place,
  pane: string,
  used: ReadonlySet<string>,
): Place | DeskErrorCode {
  if (place.kind === "beside") {
    if (place.split !== undefined) {
      return used.has(place.split) || place.split === pane ? "id_in_use" : place;
    }

    return { ...place, split: freeId(`split-${pane}`, used) };
  }

  if (place.stack !== undefined) {
    return used.has(place.stack) || place.stack === pane ? "id_in_use" : place;
  }

  return { ...place, stack: freeId(`stack-${pane}`, used) };
}

function placeNew<C>(
  layout: DeskLayout<C>,
  rule: PlaceRule,
  pane: PaneNode<C>,
  given: Place,
  used: ReadonlySet<string>,
): DeskLayout<C> | DeskErrorCode {
  const refused = checkPlace(layout, rule, pane, given);

  if (refused !== undefined) return refused;

  if (given.kind === "into" && findNode(layout.root, given.target)?.kind === "split") {
    return "place_refused";
  }

  const place = resolvePlace(given, pane.id, used);

  if (typeof place === "string") return place;

  return runKit(
    layout,
    { kind: "open", content: pane.content, place, id: pane.id },
    kitRules(rule, place),
  );
}

function movePane<C>(
  desk: Desk,
  layout: DeskLayout<C>,
  rule: PlaceRule,
  paneId: string,
  given: Place,
): DeskLayout<C> | DeskErrorCode {
  const pane = listPanes(layout.root).find((candidate) => candidate.id === paneId);

  if (pane === undefined) return "not_found";

  if (listPanes(layout.root).length < 2) return "place_refused";
  const refused = checkPlace(layout, rule, pane, given);

  if (refused !== undefined) return refused;
  const place = resolvePlace(given, paneId, usedIds(desk));

  if (typeof place === "string") return place;
  const before = toKit(layout);
  const after = reduceLayout(before, { kind: "move", pane: paneId, place }, kitRules(rule, place));

  return after === before ? "place_refused" : fromKit(after);
}

function replaceBench(desk: Desk, bench: Bench): Desk {
  return {
    ...desk,
    benches: desk.benches.map((candidate) =>
      candidate.folder === bench.folder ? bench : candidate,
    ),
  };
}

const KIND_NAME = /^[a-z][a-z0-9-]{0,31}$/u;

function benchTabsValid(tabs: readonly BenchTab[]): boolean {
  return tabs.every(
    (tab) =>
      tab.id !== "" && KIND_NAME.test(tab.kind) && !tabs.some((other) => other.slot === tab.id),
  );
}

function openBench(desk: Desk, bench: Bench): Desk | DeskErrorCode {
  if (!bench.folder.startsWith("/")) return "invalid";
  const existing = desk.benches.find((candidate) => candidate.folder === bench.folder);

  if (existing !== undefined && existing.tabs.length > 0) return "already_open";
  const rest: Desk = {
    ...desk,
    benches: desk.benches.filter((candidate) => candidate.folder !== bench.folder),
  };
  const used = usedIds(rest);

  if (!benchTabsValid(bench.tabs)) return "invalid";

  for (const tab of bench.tabs) {
    const taken = checkNewId(tab.id, used);

    if (taken !== undefined) return taken;
    used.add(tab.id);
  }

  const { layout, tabs } = bench;

  if (layout === undefined) {
    return bench.tabs.length === 0
      ? { ...rest, benches: [...rest.benches, { folder: bench.folder, tabs }] }
      : "invalid";
  }

  if (bench.tabs.length === 0) return "invalid";
  const failed = checkLayout(layout, BENCH_RULE, used, (slot) => slot !== "");

  if (failed !== undefined) return failed;
  const slots = new Set(bench.tabs.map(benchSlot));
  const shown = listPanes(layout.root).map((pane) => pane.content);

  if (
    new Set(shown).size !== shown.length ||
    shown.length !== slots.size ||
    !shown.every((slot) => slots.has(slot))
  ) {
    return "invalid";
  }

  const stored = { folder: bench.folder, tabs, layout: fromKit(normalize(toKit(layout))) };

  return { ...rest, benches: [...rest.benches, stored] };
}

function slotKind(tabs: readonly BenchTab[], slot: BenchSlot): string | undefined {
  return tabs.find((tab) => benchSlot(tab) === slot)?.kind;
}

function addBenchTab(
  desk: Desk,
  op: Extract<DeskOp, { readonly kind: "bench.add" }>,
): Desk | DeskErrorCode {
  const { folder, bench_tab: tab, place } = op;

  if (!folder.startsWith("/") || !benchTabsValid([tab])) return "invalid";
  const used = usedIds(desk);

  if (used.has(tab.id)) return "id_in_use";
  used.add(tab.id);

  if (op.pane !== undefined && op.pane !== "" && used.has(op.pane)) return "id_in_use";
  const paneId = op.pane === undefined || op.pane === "" ? freeId(`pane-${tab.id}`, used) : op.pane;
  const existing = desk.benches.find((bench) => bench.folder === folder);
  const bench: Bench = existing ?? { folder, tabs: [] };
  const tabs = [...bench.tabs, tab];

  if (!benchTabsValid(tabs)) return "invalid";

  const withBench: Desk =
    existing === undefined
      ? { ...desk, benches: [...desk.benches, { folder, tabs }] }
      : replaceBench(desk, { folder, tabs, layout: bench.layout });

  const slot = benchSlot(tab);
  const { layout } = bench;

  if (layout !== undefined && listPanes(layout.root).some((pane) => pane.content === slot)) {
    return withBench;
  }

  const pane: PaneNode<BenchSlot> = { kind: "pane", id: paneId, content: slot };

  if (layout === undefined) {
    return replaceBench(withBench, { folder, tabs, layout: { root: pane } });
  }

  const kind = slotKind(tabs, slot);
  const groups = listGroups(layout.root);
  const kin = groups.find((group) =>
    listPanes(group).some((member) => slotKind(tabs, member.content) === kind),
  );
  const shown = visibleGroups(toKit(layout))[0] ?? groups[0];
  const target = (kin ?? shown ?? layout.root).id;
  const placed = placeNew(layout, BENCH_RULE, pane, place ?? { kind: "into", target }, used);

  return typeof placed === "string"
    ? placed
    : replaceBench(withBench, { folder, tabs, layout: placed });
}

function closeBenchTab(desk: Desk, folder: string, tabId: string): Desk | DeskErrorCode {
  const bench = desk.benches.find((candidate) => candidate.folder === folder);
  const tab = bench?.tabs.find((candidate) => candidate.id === tabId);

  if (bench === undefined || tab === undefined) return "not_found";
  const tabs = bench.tabs.filter((candidate) => candidate.id !== tabId);

  return replaceBench(desk, {
    folder,
    tabs,
    layout: remainingLayout(bench, tabs, benchSlot(tab)),
  });
}

function remainingLayout(
  bench: Bench,
  tabs: readonly BenchTab[],
  slot: BenchSlot,
): DeskLayout<BenchSlot> | undefined {
  const { layout } = bench;

  if (tabs.length === 0 || layout === undefined) return undefined;

  if (tabs.some((candidate) => benchSlot(candidate) === slot)) return layout;
  const panes = listPanes(layout.root);
  const pane = panes.find((candidate) => candidate.content === slot);

  if (pane === undefined) return layout;

  if (panes.length < 2) return undefined;

  return runKit(layout, { kind: "close", pane: pane.id }, kitRules(BENCH_RULE));
}

function setBenchTab(
  desk: Desk,
  folder: string,
  tabId: string,
  patch: BenchTabPatch,
): Desk | DeskErrorCode {
  const bench = desk.benches.find((candidate) => candidate.folder === folder);
  const tab = bench?.tabs.find((candidate) => candidate.id === tabId);

  if (bench === undefined || tab === undefined) return "not_found";
  const next = patchTab(tab, patch);

  return replaceBench(desk, {
    folder,
    tabs: bench.tabs.map((entry) => (entry.id === tabId ? next : entry)),
    layout: bench.layout,
  });
}

function patchTab({ state, ...tab }: BenchTab, patch: BenchTabPatch): BenchTab {
  const members = Object.entries({ ...state, ...patch.state }).filter(
    ([, value]) => value !== null && value !== undefined,
  );

  return members.length === 0 ? tab : { ...tab, state: Object.fromEntries(members) };
}
