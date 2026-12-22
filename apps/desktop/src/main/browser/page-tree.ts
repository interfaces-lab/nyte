/** A node of Chromium's accessibility tree, as `Accessibility.getFullAXTree` answers it. */
export interface AXNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: { readonly value?: unknown };
  readonly name?: { readonly value?: unknown };
  readonly value?: { readonly value?: unknown };
  readonly properties?: readonly {
    readonly name: string;
    readonly value: { readonly value?: unknown };
  }[];
  readonly parentId?: string;
  readonly childIds?: readonly string[];
  readonly backendDOMNodeId?: number;
}

/** One frame's accessibility tree, with the trees of the frames inside it. */
export interface FrameTree {
  readonly nodes: readonly AXNode[];
  /** The frames inside this one, by the DOM node of the `iframe` that holds each. */
  readonly frames: ReadonlyMap<number, FrameTree>;
  /** Names a DOM node of this frame for the agent. The same node keeps its name. */
  readonly ref: (node: number) => string;
}

/** A line of a snapshot: one node, indented under the container it is in. */
export interface PageLine {
  readonly ref: string | undefined;
  readonly depth: number;
  readonly text: string;
}

const SKIPPED = new Set(["InlineTextBox", "LineBreak", "ListMarker"]);

const CONTROLS = new Set([
  "button",
  "checkbox",
  "combobox",
  "ComboBoxGrouping",
  "ComboBoxMenuButton",
  "ComboBoxSelect",
  "Date",
  "DateTime",
  "ColorWell",
  "DisclosureTriangle",
  "InputTime",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);

const NAMED = new Set([...CONTROLS, "heading", "image", "img", "progressbar", "meter", "status"]);

const CONTAINERS = new Set([
  "alert",
  "alertdialog",
  "dialog",
  "form",
  "grid",
  "group",
  "list",
  "menu",
  "menubar",
  "navigation",
  "radiogroup",
  "region",
  "table",
  "tablist",
  "tabpanel",
  "toolbar",
  "tree",
]);

const ALWAYS_SHOWN = new Set(["alert", "alertdialog", "dialog", "menu", "table", "grid"]);

const CELLS = new Set(["cell", "gridcell", "columnheader", "rowheader"]);

const STATES = new Set([
  "checked",
  "pressed",
  "selected",
  "expanded",
  "disabled",
  "readonly",
  "invalid",
]);

const OPTIONS_SHOWN = 20;

function words(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).replaceAll(/\s+/gu, " ").trim()
    : "";
}

function readRole(node: AXNode): string {
  return words(node.role?.value);
}

function states(node: AXNode): string {
  const shown: string[] = [];

  for (const { name, value } of node.properties ?? []) {
    const state = words(String(value.value));

    if (name === "level" && readRole(node) === "heading") shown.push(`level=${state}`);
    if (!STATES.has(name)) continue;
    if (state === "true") shown.push(name);
    else if (name === "checked" || name === "expanded" || state === "mixed") {
      shown.push(`${name}=${state}`);
    }
  }

  return shown.length === 0 ? "" : ` ${shown.join(" ")}`;
}

/** Writes a page's accessibility trees as lines, one for each control, heading and run of text. */
export function pageLines(page: FrameTree): readonly PageLine[] {
  return frameLines(page, 0);
}

function frameLines(tree: FrameTree, base: number): PageLine[] {
  const byId = new Map(tree.nodes.map((node) => [node.nodeId, node]));
  const labelled = new Set(
    tree.nodes
      .filter((node) => CONTROLS.has(readRole(node)))
      .map((node) => words(node.name?.value)),
  );

  const children = (node: AXNode): AXNode[] =>
    (node.childIds ?? []).flatMap((id) => byId.get(id) ?? []);

  const line = (node: AXNode, depth: number, text: string): PageLine => {
    const ref = node.backendDOMNodeId === undefined ? undefined : tree.ref(node.backendDOMNodeId);

    return { ref, depth, text };
  };

  const within = (node: AXNode, depth: number, said: string, label: boolean): PageLine[] => {
    const lines: PageLine[] = [];
    let run: { readonly first: AXNode; text: string } | undefined;

    const endRun = (): void => {
      if (run === undefined) return;
      const text = words(run.text);
      const repeated = text === "" || said.includes(text) || (label && labelled.has(text));

      if (!repeated) lines.push(line(run.first, depth, `text ${JSON.stringify(text)}`));
      run = undefined;
    };

    for (const child of children(node)) {
      if (readRole(child) === "StaticText" && child.ignored !== true) {
        const text = typeof child.name?.value === "string" ? child.name.value : "";

        if (run === undefined) run = { first: child, text };
        else run.text += text;
        continue;
      }
      endRun();
      lines.push(...describe(child, depth, said, label));
    }
    endRun();

    return lines;
  };

  const describe = (node: AXNode, depth: number, said: string, label: boolean): PageLine[] => {
    const role = readRole(node);

    if (SKIPPED.has(role)) return [];
    if (node.ignored === true) return within(node, depth, said, label);
    const name = words(node.name?.value);
    const quoted = name === "" ? "" : ` ${JSON.stringify(name)}`;

    if (role === "Iframe" || role === "IframePresentational") {
      const inner =
        node.backendDOMNodeId === undefined ? undefined : tree.frames.get(node.backendDOMNodeId);
      const lines = inner === undefined ? [] : frameLines(inner, depth + 1);

      return lines.length === 0 ? [] : [line(node, depth, `iframe${quoted}`), ...lines];
    }

    if (role === "row") {
      const cells = children(node).map((cell) => within(cell, depth + 1, "", false));
      const plain = children(node).every((cell) => CELLS.has(readRole(cell)));

      if (plain && cells.flat().every(({ text }) => text.startsWith("text "))) {
        const text = children(node)
          .map((cell) => words(cell.name?.value))
          .join(" | ");

        return text.replaceAll(/[\s|]/gu, "") === ""
          ? []
          : [line(node, depth, `row ${JSON.stringify(text)}`)];
      }
    }

    if (NAMED.has(role)) {
      const popup = children(node).find((child) => readRole(child) === "MenuListPopup");
      const value = CONTROLS.has(role) ? words(node.value?.value) : "";
      const shown =
        value === "" || value === name ? "" : ` value=${JSON.stringify(words(node.value?.value))}`;
      const own = line(
        node,
        depth,
        `${role === "DisclosureTriangle" ? "summary" : role}${quoted}${shown}${states(node)}${popup === undefined ? "" : options(children(popup))}`,
      );

      if (popup !== undefined) return [own];
      if (role === "textbox" || role === "searchbox") return [own];
      const inside = within(node, depth + 1, name, false);

      return name === "" && !CONTROLS.has(role)
        ? within(node, depth, said, false)
        : [own, ...inside];
    }

    if (CONTAINERS.has(role) && (name !== "" || ALWAYS_SHOWN.has(role))) {
      const inside = within(node, depth + 1, "", false);

      return inside.length === 0
        ? []
        : [line(node, depth, `${role}${quoted}${states(node)}`), ...inside];
    }

    return within(node, depth, said, label || role === "LabelText");
  };

  const root = tree.nodes.find((node) => node.parentId === undefined) ?? tree.nodes[0];

  return root === undefined ? [] : within(root, base, "", false);
}

function options(nodes: readonly AXNode[]): string {
  const names = nodes.map((node) => words(node.name?.value)).filter((name) => name !== "");
  const more = names.length - OPTIONS_SHOWN;

  return ` options=${JSON.stringify(names.slice(0, OPTIONS_SHOWN))}${more > 0 ? ` and ${String(more)} more` : ""}`;
}

function print({ ref, depth, text }: PageLine): string {
  return `${"  ".repeat(depth)}${ref === undefined ? "" : `[${ref}] `}${text}`;
}

const MAX_CHARS = 16_000;

function fitting(lines: readonly string[]): number {
  let chars = 0;

  for (const [index, text] of lines.entries()) {
    chars += text.length + 1;
    if (chars > MAX_CHARS) return Math.max(1, index);
  }

  return lines.length;
}

/**
 * Prints a snapshot. One too long for the model stops with the ref to read on from, and `from` is
 * that ref, or a container's to read only what is in it. `undefined` when `from` isn't a line.
 */
export function printPage(lines: readonly PageLine[], from?: string): string | undefined {
  const start = from === undefined ? 0 : lines.findIndex(({ ref }) => ref === from);
  const first = lines[start];

  if (first === undefined) return from === undefined ? "(the page is empty)" : undefined;
  const after = lines.findIndex(({ depth }, index) => index > start && depth <= first.depth);
  const container = from !== undefined && after !== start + 1 && start !== lines.length - 1;
  const end = container && after !== -1 ? after : lines.length;
  const printed = lines.slice(start, end).map(print);
  const kept = fitting(printed);
  const next = lines[start + kept];
  const rest = printed.length - kept;

  return [
    ...printed.slice(0, kept),
    ...(rest > 0 && next !== undefined
      ? [`(${String(rest)} more lines: snapshot with ref ${String(next.ref)} to read on)`]
      : []),
  ].join("\n");
}

const REMOVED_SHOWN = 20;

/** Prints what changed between two snapshots, or the later one whole when most of it is new. */
export function printChanges(before: readonly PageLine[], after: readonly PageLine[]): string {
  const count = (lines: readonly PageLine[]): Map<string, number> => {
    const counts = new Map<string, number>();

    for (const each of lines) {
      const text = print(each).trim();
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }

    return counts;
  };

  const missing = (lines: readonly PageLine[], from: Map<string, number>): string[] =>
    lines.flatMap((each) => {
      const text = print(each).trim();
      const left = from.get(text) ?? 0;

      if (left === 0) return [text];
      from.set(text, left - 1);

      return [];
    });

  const added = missing(after, count(before));
  const removed = missing(before, count(after));

  if (added.length === 0 && removed.length === 0) return "Nothing the snapshot shows changed.";
  if (added.length > 5 && added.length > after.length / 2) {
    return `The page is now:\n${printPage(after) ?? ""}`;
  }
  const kept = fitting(added);
  const cut = added.length - kept;
  const gone = removed.length - REMOVED_SHOWN;

  return [
    "Changed on the page:",
    ...added.slice(0, kept).map((text) => `+ ${text}`),
    ...(cut > 0 ? [`(${String(cut)} more new lines: snapshot to read them)`] : []),
    ...removed.slice(0, REMOVED_SHOWN).map((text) => `- ${text}`),
    ...(gone > 0 ? [`(${String(gone)} more lines are gone)`] : []),
  ].join("\n");
}
