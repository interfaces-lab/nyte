// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { ResizeHandleProps } from "@nyte-ai/ui/resizable";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function draw(
  rule: ResizeHandleProps["rule"],
  orientation: ResizeHandleProps["orientation"],
): HTMLElement {
  act(() =>
    root.render(
      <ResizeHandle
        key={`${String(rule)} ${orientation}`}
        orientation={orientation}
        label="Resize"
        value={{ now: 50, min: 0, max: 100 }}
        rule={rule}
        onDrag={() => undefined}
        onDragEnd={() => undefined}
        onStep={() => undefined}
      />,
    ),
  );
  const sash = document.querySelector<HTMLElement>('[role="separator"]');

  if (sash === null) throw new Error("No sash.");
  sash.setPointerCapture = () => undefined;
  sash.hasPointerCapture = () => false;

  return sash;
}

function classes(sash: HTMLElement): readonly string[] {
  return [...sash.classList].toSorted();
}

function press(sash: HTMLElement): void {
  act(() => {
    sash.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
  });
}

test.each(["vertical", "horizontal"] as const)(
  "a %s sash with no rule carries none of a ruled sash's styles: at rest, while dragged, or focused from the keyboard",
  (orientation) => {
    const bare = classes(draw("none", orientation));
    const drawsRule = (sash: HTMLElement): boolean =>
      classes(sash).some((name) => !bare.includes(name));

    expect(drawsRule(draw("hover", orientation))).toBe(true);
    expect(drawsRule(draw("always", orientation))).toBe(true);
    expect(drawsRule(draw(undefined, orientation))).toBe(true);

    const sash = draw("none", orientation);

    expect(classes(sash)).toEqual(bare);

    press(sash);
    expect(sash.dataset.state).toBe("dragging");
    expect(classes(sash)).toEqual(bare);

    act(() => {
      sash.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    });
    expect(sash.dataset.state).toBeUndefined();
    act(() => sash.focus());
    expect(document.activeElement).toBe(sash);
    expect(classes(sash)).toEqual(bare);
  },
);

test("a ruled sash marks its drag in its styles, which is what a sash with no rule leaves out", () => {
  const sash = draw("hover", "vertical");
  const resting = classes(sash);

  press(sash);
  expect(classes(sash)).not.toEqual(resting);
});

test("a sash with no rule still resizes: it keeps its orientation's cursor style, and takes the drag and the keys", () => {
  const heard: string[] = [];

  expect(classes(draw("none", "vertical"))).not.toEqual(classes(draw("none", "horizontal")));
  act(() =>
    root.render(
      <ResizeHandle
        orientation="vertical"
        label="Resize"
        value={{ now: 50, min: 0, max: 100 }}
        rule="none"
        onDrag={(delta) => heard.push(`drag ${String(delta)}`)}
        onDragEnd={(commit, delta) => heard.push(`${commit ? "end" : "cancel"} ${String(delta)}`)}
        onStep={(step) => heard.push(`step ${step.kind}`)}
      />,
    ),
  );
  const sash = document.querySelector<HTMLElement>('[role="separator"]');

  if (sash === null) throw new Error("No sash.");
  sash.setPointerCapture = () => undefined;
  sash.hasPointerCapture = () => false;
  const point = (type: string, clientX: number): void =>
    act(() => {
      sash.dispatchEvent(
        new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX }),
      );
    });

  point("pointerdown", 100);
  point("pointermove", 130);
  point("pointerup", 130);
  act(() => {
    sash.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  });
  expect(heard).toEqual(["drag 30", "end 30", "step by"]);
});
