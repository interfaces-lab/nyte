import { firstPane, normalize } from "./tree.ts";
import type { Layout, LayoutNode, PaneNode, PaneSize, SplitChild } from "./tree.ts";

/**
 * Reads a saved layout from untrusted data. A pane whose content no longer parses is dropped and
 * its split closes around it; a node with a malformed shape or a reused ID drops with its subtree.
 * Undefined when no pane is left.
 */
export function parseLayout<C>(
  value: unknown,
  parseContent: (value: unknown) => C | undefined,
): Layout<C> | undefined {
  const fields = readFields(value);

  if (fields === undefined) return undefined;
  const seen = new Set<string>();
  const root = parseNode(fields.root, parseContent, seen);

  if (root === undefined) return undefined;
  const focus = Array.isArray(fields.focus)
    ? fields.focus.filter((id): id is string => typeof id === "string" && seen.has(id))
    : [];

  return normalize({
    root,
    focus: [focus[0] ?? firstPane(root).id, ...focus.slice(1)],
    zoom: null,
  });
}

function parseNode<C>(
  input: unknown,
  parseContent: (value: unknown) => C | undefined,
  seen: Set<string>,
): LayoutNode<C> | undefined {
  const value = readFields(input);

  if (value === undefined || typeof value.id !== "string" || value.id.length === 0) {
    return undefined;
  }

  if (seen.has(value.id)) return undefined;
  const id = value.id;

  if (value.kind === "pane") {
    const content = parseContent(value.content);

    if (content === undefined) return undefined;
    seen.add(id);

    return { kind: "pane", id, content };
  }

  if (value.kind === "stack") {
    seen.add(id);
    const panes = (Array.isArray(value.panes) ? value.panes : []).flatMap(
      (entry): PaneNode<C>[] => {
        const node = parseNode(entry, parseContent, seen);

        return node?.kind === "pane" ? [node] : [];
      },
    );

    const [first, second, ...rest] = panes;

    if (first === undefined) return undefined;

    if (second === undefined) return first;
    const active = panes.some((pane) => pane.id === value.active) ? String(value.active) : first.id;

    return { kind: "stack", id, panes: [first, second, ...rest], active };
  }

  if (value.kind === "split" && (value.direction === "row" || value.direction === "column")) {
    seen.add(id);
    const children = (Array.isArray(value.children) ? value.children : []).flatMap(
      (item): SplitChild<C>[] => {
        const entry = readFields(item);

        if (entry === undefined) return [];
        const size = parseSize(entry.size);
        const node = parseNode(entry.node, parseContent, seen);

        if (size === undefined || node === undefined) return [];

        return [entry.collapsed === true ? { node, size, collapsed: true } : { node, size }];
      },
    );

    const [first, second, ...rest] = children;

    if (first === undefined) return undefined;

    if (second === undefined) return first.node;

    return { kind: "split", id, direction: value.direction, children: [first, second, ...rest] };
  }

  return undefined;
}

function parseSize(value: unknown): PaneSize | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;

  const fields = readFields(value);

  if (
    fields !== undefined &&
    typeof fields.px === "number" &&
    Number.isFinite(fields.px) &&
    fields.px > 0
  ) {
    return { px: fields.px };
  }

  return undefined;
}

function readFields(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;

  return Object.fromEntries(Object.entries(value));
}
