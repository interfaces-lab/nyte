import type {
  DesksBench,
  DesksBenchTab,
  DesksDesk,
  DesksLayout,
  DesksNode,
  DesksOp,
  DesksPlace,
  DesksTab,
  IdChat,
  IdTerminal,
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

interface OldBenchTab extends DesksBenchTab {
  readonly terminal?: IdTerminal;
  readonly chat?: IdChat;
  readonly owner?: string;
  readonly scope?: unknown;
  readonly path?: string;
  readonly preview?: boolean;
  readonly url?: string;
  readonly surface?: string;
  readonly canvas?: string;
  readonly version?: number;
}

function present<T extends object>(fields: T): T | undefined {
  const known = Object.entries(fields).filter(([, value]) => value !== undefined);

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the same fields, less those that are undefined
  return known.length === 0 ? undefined : (Object.fromEntries(known) as T);
}

function upgradeBenchTab(tab: DesksBenchTab): BenchTab {
  if (tab.slot !== undefined || tab.refs !== undefined || tab.state !== undefined) return tab;
  const {
    id,
    kind,
    terminal,
    chat,
    owner,
    scope,
    path,
    preview,
    url,
    surface,
    canvas,
    version,
  }: OldBenchTab = tab;
  const slot = kind === "editor" || kind === "file" ? "editor" : undefined;
  const refs = present({ terminal, chat });
  const state = present({ owner, scope, path, preview, url, surface, canvas, version });

  return {
    id,
    kind,
    ...(slot === undefined ? {} : { slot }),
    ...(refs === undefined ? {} : { refs }),
    ...(state === undefined ? {} : { state }),
  };
}

function readBench(bench: DesksBench): Bench {
  return {
    folder: bench.folder,
    tabs: bench.tabs.map(upgradeBenchTab),
    layout: bench.layout === undefined ? undefined : readLayout(bench.layout, readSlot),
  };
}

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
        bench_tab: need(op.bench_tab),
        place: op.place === undefined ? undefined : readPlace(op.place),
        pane: op.pane,
      };
    case "bench.close":
      return { kind: "bench.close", folder: need(op.folder), tab: need(op.tab) };
    case "bench.set":
      return {
        kind: "bench.set",
        folder: need(op.folder),
        tab: need(op.tab),
        patch: need(op.patch),
      };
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
