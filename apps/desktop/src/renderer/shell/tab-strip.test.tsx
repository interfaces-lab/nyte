// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TabStrip } from "./tab-strip.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const WIDTH = 100;

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
});

interface Rendered {
  readonly moves: string[];
  readonly shown: string[];
  readonly closed: string[];
}

function mount(ids: readonly string[]): Rendered {
  const container = document.createElement("div");
  const root = createRoot(container);
  const moves: string[] = [];
  const shown: string[] = [];
  const closed: string[] = [];

  document.body.append(container);
  mounted.push(() => act(() => root.unmount()));
  act(() =>
    root.render(
      <TabStrip
        tabs={ids.map((id) => ({
          id,
          title: id,
          chatId: undefined,
          icon: "bubble",
          preview: false,
          panes: 1,
        }))}
        activeTabId="a"
        mac
        onActivate={(id) => shown.push(id)}
        onClose={(id) => closed.push(id)}
        onCloseOthers={() => undefined}
        onCloseRight={() => undefined}
        onMoveTab={(id, index) => moves.push(`${id}>${String(index)}`)}
        onKeep={() => undefined}
        onNewTab={() => undefined}
        onPinChat={() => undefined}
        onRenameChat={() => undefined}
        onForkChat={() => undefined}
      />,
    ),
  );

  for (const [index, id] of ids.entries()) {
    tab(id).getBoundingClientRect = () => new DOMRect(index * WIDTH, 0, WIDTH, 28);
  }

  return { moves, shown, closed };
}

function tab(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-strip-slot="${id}"]`);

  if (element === null) throw new Error(`No tab ${id}`);

  return element;
}

function label(id: string): HTMLElement {
  const element = tab(id).querySelector<HTMLElement>('[role="tab"]');

  if (element === null) throw new Error(`Tab ${id} has no label`);

  return element;
}

function pointer(type: string, target: Element, x: number, buttons = 1): void {
  act(() => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        button: 0,
        buttons,
        clientX: x,
        clientY: 14,
      }),
    );
  });
}

function click(target: HTMLElement): void {
  act(() => target.click());
}

function shifts(ids: readonly string[]): readonly string[] {
  return ids.map((id) => tab(id).style.transform);
}

test("a tab dragged past its neighbour slides it aside, lands there on release, and the click that ends the drag doesn't count", () => {
  const strip = mount(["a", "b", "c"]);

  pointer("pointerdown", label("a"), 50);
  pointer("pointermove", label("a"), 160);

  expect(shifts(["a", "b", "c"])).toEqual(["translateX(110px)", "translateX(-100px)", ""]);

  pointer("pointerup", label("a"), 160, 0);
  click(label("b"));

  expect(strip.moves).toEqual(["a>1"]);
  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);
  expect(strip.shown).toEqual([]);

  act(() => {
    vi.runAllTimers();
  });
  click(label("b"));

  expect(strip.shown).toEqual(["b"]);
});

test("a press let go off the tabs is over, so the tab doesn't follow the pointer afterwards", () => {
  const strip = mount(["a", "b", "c"]);

  pointer("pointerdown", label("c"), 250);
  pointer("pointerup", document.body, 251, 0);
  pointer("pointermove", label("b"), 150, 0);

  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);
  expect(strip.moves).toEqual([]);
});

test("a pointer that comes back with its button up ends the press whose release never arrived", () => {
  mount(["a", "b", "c"]);

  pointer("pointerdown", label("c"), 250);
  pointer("pointermove", label("b"), 150, 0);
  pointer("pointermove", label("b"), 140, 0);

  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);
});

test("a release that arrives before the drag has rendered still ends it, and the next click shows its tab", () => {
  const strip = mount(["a", "b", "c"]);

  pointer("pointerdown", label("c"), 250);
  act(() => {
    pointer("pointermove", label("c"), 240);
    pointer("pointerup", label("c"), 240, 0);
  });

  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);

  act(() => {
    vi.runAllTimers();
  });
  pointer("pointermove", label("b"), 150);
  click(label("b"));

  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);
  expect(strip.shown).toEqual(["b"]);
});

test("a cancelled drag lands nowhere and doesn't eat the next click", () => {
  const strip = mount(["a", "b", "c"]);

  pointer("pointerdown", label("a"), 50);
  pointer("pointermove", label("a"), 260);
  pointer("pointercancel", label("a"), 260, 0);
  click(label("b"));

  expect(strip.moves).toEqual([]);
  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);
  expect(strip.shown).toEqual(["b"]);
});

test("a press on a tab's Close button closes the tab and never drags it", () => {
  const strip = mount(["a", "b", "c"]);

  const close = tab("a").querySelector<HTMLElement>('[aria-label="Close tab"]');

  if (close === null) throw new Error("Tab a has no Close button");

  pointer("pointerdown", close, 90);
  pointer("pointermove", close, 160);

  expect(shifts(["a", "b", "c"])).toEqual(["", "", ""]);

  pointer("pointerup", close, 160, 0);
  click(close);

  expect(strip.moves).toEqual([]);
  expect(strip.closed).toEqual(["a"]);
});
