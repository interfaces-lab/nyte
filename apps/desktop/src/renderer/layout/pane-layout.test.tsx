// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { create, props } from "@stylexjs/stylex";
import { act, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PaneMetrics } from "./geometry.ts";
import type { PaneActionName } from "./pane-actions.ts";
import { PaneLayout, PaneWhenFocused, usePane, usePaneActions } from "./pane-layout.tsx";
import type { PaneActions, PaneLayoutProps, PaneLook, PaneState } from "./pane-layout.tsx";
import { createLayout, reduceLayout } from "./tree.ts";
import type { Layout, LayoutAction, LayoutRules, PaneNode } from "./tree.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const METRICS: PaneMetrics = { gap: 1, min: { width: 100, height: 60 } };

const looks = create({ pane: { order: 7 }, drop: { order: 9 } });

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

const seen = new Map<string, PaneState>();

const asks = new Map<string, PaneActions["dispatch"]>();

function FocusMark(): ReactNode {
  const pane = usePane();
  const actions = usePaneActions();

  seen.set(pane.id, pane);
  asks.set(pane.id, actions.dispatch);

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

type Owner = Partial<PaneLayoutProps<string>>;

let owner: Owner = {};

function Harness({ owned = {} }: { readonly owned?: Owner }): ReactNode {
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
      {...owned}
    />
  );
}

let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  current = createLayout("a", "a");
  owner = {};
  seen.clear();
  asks.clear();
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

function field(note: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${note}"]`);

  if (input === null) throw new Error(`No input in ${note}.`);

  return input;
}

function mark(note: string): string | null | undefined {
  return field(note).closest("[data-nyte-pane]")?.querySelector("[data-mark]")?.textContent;
}

function point(type: string, target: EventTarget, init: PointerEventInit = {}): void {
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }));
  });
}

function splitFocusedOnB(): void {
  act(() => root.render(<Harness owned={owner} />));
  act(() =>
    dispatch({ kind: "open", content: "b", place: { kind: "beside", target: "a", edge: "end" } }),
  );
}

test("a press on another pane leaves the focus where it is until the pointer is let go", () => {
  splitFocusedOnB();
  const input = field("a");

  point("pointerdown", input);
  act(() => input.focus());
  expect([mark("a"), mark("b")]).toEqual(["idle", "focused"]);

  point("pointermove", window, { buttons: 1 });
  expect([mark("a"), mark("b")]).toEqual(["idle", "focused"]);

  point("pointerup", input);
  expect([mark("a"), mark("b")]).toEqual(["focused", "idle"]);
});

test.each([
  { ending: "a cancelled press", type: "pointercancel", init: {} },
  { ending: "a pointer that comes back with its button up", type: "pointermove", init: {} },
])("$ending hands the focus over as a release does", ({ type, init }) => {
  splitFocusedOnB();

  point("pointerdown", field("a"));
  point(type, window, { pointerId: 2, ...init });
  expect(mark("a")).toBe("idle");

  point(type, window, init);
  expect(mark("a")).toBe("focused");
});

test("focus that arrives with no press, as Tab brings it, moves the layout's focus at once", () => {
  splitFocusedOnB();

  act(() => field("a").focus());
  expect([mark("a"), mark("b")]).toEqual(["focused", "idle"]);

  point("pointerdown", field("a"));
  point("pointerup", field("a"));
  act(() => field("b").focus());
  expect([mark("a"), mark("b")]).toEqual(["idle", "focused"]);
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
  splitFocusedOnB();
  const separator = document.querySelector<HTMLElement>('[role="separator"]');

  expect(separator?.getAttribute("aria-valuenow")).toBe("50");
  expect(separator?.getAttribute("aria-label")).toBe("Resize notes");

  const frame = document.querySelector<HTMLElement>("[data-nyte-layout]");

  if (frame === null) throw new Error("No layout.");
  frame.getBoundingClientRect = () => new DOMRect(0, 0, 1001, 600);
  act(() => {
    separator?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  expect(separator?.getAttribute("aria-valuenow")).toBe("52");
});

test("a separator beside a pane of fixed width says where it is drawn", () => {
  const observed: ResizeObserverCallback[] = [];

  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        observed.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
  splitFocusedOnB();
  act(() => {
    if (current.root.kind !== "split") throw new Error("No split.");
    dispatch({ kind: "resize", split: current.root.id, sizes: [{ px: 300 }, 1] });
  });
  act(() => {
    for (const callback of observed.splice(0)) {
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the part of an observer's entry the layout reads
      const entry = { contentRect: new DOMRect(0, 0, 1501, 600) } as ResizeObserverEntry;

      callback([entry], new ResizeObserver(callback));
    }
  });
  vi.unstubAllGlobals();

  const separator = document.querySelector('[role="separator"]');

  expect(separator?.getAttribute("aria-valuenow")).toBe("20");
  expect(separator?.getAttribute("aria-valuetext")).toBe("20%");
});

function paneShowing(note: string): string {
  return field(note).closest<HTMLElement>("[data-nyte-pane]")?.dataset.nytePane ?? "";
}

function ask(note: string, action: PaneActionName): void {
  const dispatchTo = asks.get(paneShowing(note));

  if (dispatchTo === undefined) throw new Error(`No pane shows ${note}.`);
  act(() => dispatchTo(action));
}

test("a pane reads where it sits along the layout's top edge, and which actions would do something", () => {
  splitFocusedOnB();
  act(() =>
    dispatch({
      kind: "open",
      content: "c",
      place: { kind: "beside", target: paneShowing("b"), edge: "bottom" },
    }),
  );
  const state = (note: string): PaneState | undefined => seen.get(paneShowing(note));

  expect(["a", "b", "c"].map((note) => [state(note)?.topEdge, state(note)?.topStart])).toEqual([
    [true, true],
    [true, false],
    [false, false],
  ]);
  expect(state("a")?.actions).toEqual([
    "pane.focus",
    "pane.focus_next",
    "pane.focus_previous",
    "pane.zoom",
    "pane.close",
    "pane.collapse",
  ]);
});

test("a pane's chrome names an action and the layout resolves it: zoom toggles, collapse folds, focus steps", () => {
  splitFocusedOnB();

  ask("a", "pane.zoom");
  expect(current.zoom).toBe("a");
  expect(seen.get("a")).toMatchObject({ zoomed: true, focused: true });

  ask("a", "pane.zoom");
  expect(current.zoom).toBeNull();

  ask("a", "pane.focus_next");
  expect(current.focus[0]).toBe(paneShowing("b"));

  ask("b", "pane.collapse");
  expect(current.root.kind === "split" && current.root.children[1].collapsed).toBe(true);
  expect(current.focus[0]).toBe("a");
});

test("a split and a close go to the layout's owner; with no owner for it, a close leaves the tree and no split is on offer", () => {
  const asked: string[] = [];

  owner = {
    maxGroups: 3,
    onSplit: (pane, edge) => asked.push(`split ${pane} ${edge}`),
    onClose: (pane, group) => asked.push(`close ${pane} in ${group}`),
  };
  splitFocusedOnB();
  const b = paneShowing("b");

  expect(seen.get("a")?.actions).toContain("pane.split.down");
  ask("a", "pane.split.down");
  ask("b", "pane.split.right");
  ask("b", "pane.close");
  expect(asked).toEqual(["split a bottom", `split ${b} end`, `close ${b} in ${b}`]);
  expect(hosts()).toHaveLength(2);

  act(() => root.render(<Harness owned={{}} />));
  expect(seen.get("a")?.actions).not.toContain("pane.split.down");
  ask("a", "pane.split.down");
  ask("b", "pane.close");
  expect(asked).toHaveLength(3);
  expect(hosts()).toEqual(["a"]);
});

test("the layout places its parts and leaves their look to its owner: the hosts and the overlay take the owner's styles, and the sash takes the gap and draws no rule unless asked", () => {
  owner = {
    metrics: { gap: 12, min: METRICS.min },
    paneStyle: looks.pane,
    dropStyle: looks.drop,
    drop: { group: "a", edge: "end" },
  };
  splitFocusedOnB();
  const layoutElement = document.querySelector<HTMLElement>("[data-nyte-layout]");
  const sash = document.querySelector<HTMLElement>('[role="separator"]');
  const overlay = document.querySelector<HTMLElement>("[data-nyte-drop-preview]");

  expect(layoutElement?.dataset.nyteGap).toBe("12");
  const classed = (element: Element | null | undefined, look: PaneLook): boolean =>
    (props(look).className ?? "")
      .split(" ")
      .every((name) => name !== "" && element?.classList.contains(name) === true);

  expect(
    [...document.querySelectorAll("[data-nyte-pane]")].every((host) => classed(host, looks.pane)),
  ).toBe(true);
  expect(classed(overlay, looks.drop)).toBe(true);
  expect(classed(overlay, looks.pane)).toBe(false);
  expect(overlay?.dataset.nyteDropPreview).toBe("end");
  expect(sash?.style.inlineSize).toBe("12px");

  const bare = [...(sash?.classList ?? [])];

  act(() => root.render(<Harness owned={{ ...owner, separatorRule: "always" }} />));
  const ruled = [...(document.querySelector('[role="separator"]')?.classList ?? [])];

  expect(bare.every((name) => ruled.includes(name))).toBe(true);
  expect(ruled.length).toBeGreaterThan(bare.length);
  expect(sash?.style.insetInlineStart).toMatch(/ - 0px\)$/);
});
