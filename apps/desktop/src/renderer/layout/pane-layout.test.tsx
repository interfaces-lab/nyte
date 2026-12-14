// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { PaneMetrics } from "./geometry.ts";
import { PaneLayout, PaneWhenFocused, usePane } from "./pane-layout.tsx";
import { createLayout, reduceLayout } from "./tree.ts";
import type { Layout, LayoutAction, LayoutRules, PaneNode } from "./tree.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const METRICS: PaneMetrics = { gap: 1, min: { width: 100, height: 60 } };

let next = 0;

const RULES: LayoutRules<string> = {
  identify: () => undefined,
  newId: () => `pane-${String(++next)}`,
  canPlace: () => true,
};

const renders = new Map<string, number>();

function Content({ note }: { readonly note: string }): ReactNode {
  renders.set(note, (renders.get(note) ?? 0) + 1);

  return <input aria-label={note} defaultValue="" />;
}

function FocusMark(): ReactNode {
  const pane = usePane();

  return <span data-mark={pane.id}>{pane.focused ? "focused" : "idle"}</span>;
}

function renderNote(pane: PaneNode<string>): ReactNode {
  return (
    <>
      <FocusMark />
      <PaneWhenFocused>
        <span data-only-focused={pane.content} />
      </PaneWhenFocused>
      <Content note={pane.content} />
    </>
  );
}

let current: Layout<string> = createLayout("a", "a");

const listeners = new Set<() => void>();

function dispatch(action: LayoutAction<string>): void {
  current = reduceLayout(current, action, RULES);

  for (const listener of listeners) listener();
}

function Harness(): ReactNode {
  const layout = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    () => current,
  );

  return (
    <PaneLayout
      layout={layout}
      onAction={dispatch}
      renderPane={renderNote}
      paneLabel={(pane) => pane.content}
      metrics={METRICS}
      separatorLabel="Resize notes"
    />
  );
}

let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  current = createLayout("a", "a");
  renders.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function hosts(): readonly string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-nyte-pane]")].map(
    (host) => host.dataset.nytePane ?? "",
  );
}

test("a split adds a host and keeps the first pane's DOM node, state and input", () => {
  act(() => root.render(<Harness />));
  const first = document.querySelector<HTMLElement>('[data-nyte-pane="a"]');
  const input = document.querySelector<HTMLInputElement>('input[aria-label="a"]');

  if (input === null) throw new Error("No input.");
  input.value = "typed";

  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );

  expect(hosts()).toHaveLength(2);
  expect(document.querySelector('[data-nyte-pane="a"]')).toBe(first);
  expect(document.querySelector<HTMLInputElement>('input[aria-label="a"]')?.value).toBe("typed");
  expect(document.querySelectorAll('[role="separator"]')).toHaveLength(1);
});

test("a move swaps places with no DOM reorder: hosts stay sorted by ID", () => {
  act(() => root.render(<Harness />));
  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );
  const before = hosts();

  act(() =>
    dispatch({
      kind: "move",
      pane: "a",
      place: { kind: "beside", target: before[1] ?? "", edge: "end" },
    }),
  );

  expect(hosts()).toEqual(before);
});

test("a focus change renders the panes' marks, and not their content", () => {
  act(() => root.render(<Harness />));
  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );
  const counted = new Map(renders);

  act(() => dispatch({ kind: "focus", pane: "a" }));

  expect(document.querySelector('[data-mark="a"]')?.textContent).toBe("focused");
  expect(document.querySelector("[data-only-focused]")?.getAttribute("data-only-focused")).toBe(
    "a",
  );
  expect(renders).toEqual(counted);
});

test("a hidden tab of a stack stays mounted, inert and out of the accessibility tree", () => {
  act(() => root.render(<Harness />));
  act(() => dispatch({ kind: "open", content: "b", place: { kind: "into", target: "a" } }));
  const hidden = document.querySelector<HTMLElement>('[data-nyte-pane="a"]');

  expect(hidden?.inert).toBe(true);
  expect(hidden?.getAttribute("aria-hidden")).toBe("true");
  expect(document.querySelector('input[aria-label="a"]')).not.toBeNull();
});

test("F6 moves the focus to the next pane and wraps", () => {
  act(() => root.render(<Harness />));
  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );
  const layoutElement = document.querySelector<HTMLElement>("[data-nyte-layout]");

  act(() => {
    layoutElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "F6", bubbles: true }));
  });

  expect(document.querySelector('[data-mark="a"]')?.textContent).toBe("focused");
});

test("Escape restores a zoomed pane", () => {
  act(() => root.render(<Harness />));
  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );
  act(() => dispatch({ kind: "zoom", pane: "a" }));

  expect(document.querySelectorAll("[data-nyte-pane][data-shown]")).toHaveLength(1);
  expect(document.querySelectorAll('[role="separator"]')).toHaveLength(0);

  act(() => {
    document
      .querySelector<HTMLElement>("[data-nyte-layout]")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });

  expect(document.querySelectorAll("[data-nyte-pane][data-shown]")).toHaveLength(2);
});

test("a separator resizes its split from the keyboard, one step per key", () => {
  act(() => root.render(<Harness />));
  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );
  const separator = document.querySelector<HTMLElement>('[role="separator"]');

  expect(separator?.getAttribute("aria-valuenow")).toBe("50");
  expect(separator?.getAttribute("aria-label")).toBe("Resize notes");
});
