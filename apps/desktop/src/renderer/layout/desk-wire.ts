import type {
  DesksBench,
  DesksBenchTab,
  DesksDesk,
  DesksLayout,
  DesksNode,
  DesksOp,
  DesksPlace,
  DesksScope,
  DesksTab,
} from "@nyte-ai/sdk/server";
import type {
  Bench,
  BenchSlot,
  BenchTab,
  ChatPaneContent,
  Desk,
  DeskLayout,
  DeskLayoutTarget,
  DeskOp,
  DeskScope,
  DeskTab,
} from "./desk.ts";
import type { LayoutNode, PaneNode, Place } from "./tree.ts";

function need<T>(value: T | undefined): T {
  if (value === undefined) throw new TypeError("A field its kind needs is missing");

  return value;
}

function readNode<C>(node: DesksNode, content: (value: DesksNode["content"]) => C): LayoutNode<C> {
  switch (node.kind) {
    case "pane":
      return { kind: "pane", id: node.id, content: content(node.content) };
    case "stack": {
      const [first, second, ...rest] = need(node.panes).map((pane): PaneNode<C> => ({
        kind: "pane",
        id: pane.id,
        content: content(pane.content),
      }));

      return {
        kind: "stack",
        id: node.id,
        panes: [first, second, ...rest],
        active: need(node.active),
      };
    }

    case "split": {
      const [first, second, ...rest] = need(node.children).map((entry) => {
        const child = { node: readNode(entry.node, content), size: entry.size };

        return entry.collapsed === true ? { ...child, collapsed: true as const } : child;
      });

      return {
        kind: "split",
        id: node.id,
        direction: need(node.direction),
        children: [first, second, ...rest],
      };
    }

    default: {
      const _exhaustive: never = node.kind;

      return _exhaustive;
    }
  }
}

function readLayout<C>(layout: DesksLayout, content: (value: DesksNode["content"]) => C) {
  return { root: readNode(layout.root, content), zoom: layout.zoom };
}

function readChatContent(value: DesksNode["content"]): ChatPaneContent {
  if (typeof value !== "object") throw new TypeError("A chat pane shows a chat or a draft");

  return value.kind === "chat"
    ? { kind: "chat", chat: need(value.chat) }
    : { kind: "draft", draft: need(value.draft), started_at: value.started_at };
}

function readSlot(value: DesksNode["content"]): BenchSlot {
  if (typeof value !== "string") throw new TypeError("A bench pane shows a slot");

  return value;
}

function readTab(tab: DesksTab): DeskTab {
  return { id: tab.id, preview: tab.preview, layout: readLayout(tab.layout, readChatContent) };
}

function readScope(scope: DesksScope): DeskScope {
  switch (scope.kind) {
    case "turn":
      return { kind: "turn", turn_id: need(scope.turn_id) };
    case "commit":
      return { kind: "commit", oid: need(scope.oid), base: need(scope.base) };
    default:
      return { kind: scope.kind };
  }
}

function readBenchTab(tab: DesksBenchTab): BenchTab {
  const { id } = tab;

  switch (tab.kind) {
    case "terminal":
      return { id, kind: "terminal", terminal: need(tab.terminal), owner: need(tab.owner) };
    case "changes":
      return { id, kind: "changes", scope: readScope(need(tab.scope)) };
    case "file":
      return { id, kind: "file", path: need(tab.path), preview: tab.preview };
    case "browser":
      return { id, kind: "browser", url: need(tab.url), surface: tab.surface };
    case "canvas":
      return {
        id,
        kind: "canvas",
        chat: need(tab.chat),
        canvas: need(tab.canvas),
        version: need(tab.version),
      };
    default:
      return { id, kind: tab.kind };
  }
}

function readBench(bench: DesksBench): Bench {
  return {
    folder: bench.folder,
    tabs: bench.tabs.map(readBenchTab),
    layout: bench.layout === undefined ? undefined : readLayout(bench.layout, readSlot),
  };
}

/**
 * A desk from `desks.watch`. The server has checked it against its schema, so this only narrows the
 * SDK's flat shapes, where a field one kind needs reads as optional, to the kit's unions.
 */
export function readDesk(desk: DesksDesk): Desk {
  return {
    id: desk.id,
    label: desk.label,
    revision: desk.revision,
    tabs: desk.tabs.map(readTab),
    benches: desk.benches.map(readBench),
  };
}

function readPlace(place: DesksPlace): Place {
  return place.kind === "beside"
    ? {
        kind: "beside",
        target: place.target,
        edge: need(place.edge),
        size: place.size,
        split: place.split,
      }
    : { kind: "into", target: place.target, index: place.index, stack: place.stack };
}

/** An op in its wire shape, narrowed to the union as `readDesk` does. */
export function readOp(op: DesksOp): DeskOp {
  const target = (): DeskLayoutTarget =>
    op.layout?.tab === undefined ? { bench: need(op.layout?.bench) } : { tab: op.layout.tab };

  switch (op.kind) {
    case "tab.open":
      return { kind: "tab.open", new_tab: readTab(need(op.new_tab)), index: op.index };
    case "tab.close":
      return { kind: "tab.close", tab: need(op.tab) };
    case "tab.move":
      return { kind: "tab.move", tab: need(op.tab), index: need(op.index) };
    case "tab.set":
      return { kind: "tab.set", tab: need(op.tab), preview: need(op.preview) };
    case "pane.open": {
      const pane = need(op.new_pane);

      return {
        kind: "pane.open",
        layout: target(),
        new_pane: { id: pane.id, content: readChatContent(pane.content) },
        place: readPlace(need(op.place)),
      };
    }

    case "pane.move":
      return {
        kind: "pane.move",
        layout: target(),
        pane: need(op.pane),
        place: readPlace(need(op.place)),
      };
    case "pane.close":
    case "pane.activate":
      return { kind: op.kind, layout: target(), pane: need(op.pane) };
    case "pane.replace":
      return {
        kind: "pane.replace",
        layout: target(),
        pane: need(op.pane),
        content: readChatContent(op.content),
      };
    case "pane.reorder":
      return { kind: "pane.reorder", layout: target(), pane: need(op.pane), index: need(op.index) };
    case "pane.resize":
      return {
        kind: "pane.resize",
        layout: target(),
        split: need(op.split),
        sizes: need(op.sizes),
      };
    case "pane.zoom":
      return { kind: "pane.zoom", layout: target(), pane: op.pane };
    case "pane.collapse":
      return {
        kind: "pane.collapse",
        layout: target(),
        node: need(op.node),
        collapsed: need(op.collapsed),
      };
    case "bench.open":
      return { kind: "bench.open", bench: readBench(need(op.bench)) };
    case "bench.add":
      return {
        kind: "bench.add",
        folder: need(op.folder),
        bench_tab: readBenchTab(need(op.bench_tab)),
        place: op.place === undefined ? undefined : readPlace(op.place),
        pane: op.pane,
      };
    case "bench.close":
      return { kind: "bench.close", folder: need(op.folder), tab: need(op.tab) };
    case "bench.set": {
      const patch = need(op.patch);

      return {
        kind: "bench.set",
        folder: need(op.folder),
        tab: need(op.tab),
        patch: { ...patch, scope: patch.scope === undefined ? undefined : readScope(patch.scope) },
      };
    }

    default: {
      const _exhaustive: never = op.kind;

      return _exhaustive;
    }
  }
}

function writeNode(node: LayoutNode<ChatPaneContent | BenchSlot>): DesksNode {
  switch (node.kind) {
    case "pane":
      return node;
    case "stack":
      return { ...node, panes: [...node.panes] };
    case "split":
      return {
        ...node,
        children: node.children.map((child) => ({ ...child, node: writeNode(child.node) })),
      };
    default: {
      const _exhaustive: never = node;

      return _exhaustive;
    }
  }
}

function writeLayout(layout: DeskLayout<ChatPaneContent | BenchSlot>) {
  return { ...layout, root: writeNode(layout.root) };
}

/** An op as `desks.change` takes it. */
export function writeOp(op: DeskOp) {
  switch (op.kind) {
    case "tab.open":
      return { ...op, new_tab: { ...op.new_tab, layout: writeLayout(op.new_tab.layout) } };
    case "bench.open": {
      const { layout, ...bench } = op.bench;

      return {
        ...op,
        bench: {
          ...bench,
          tabs: [...bench.tabs],
          ...(layout === undefined ? {} : { layout: writeLayout(layout) }),
        },
      };
    }
    case "pane.resize":
      return { ...op, sizes: [...op.sizes] };
    default:
      return op;
  }
}
