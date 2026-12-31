// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { FloatingPaneHeader, PaneActions, PaneTitle } from "./pane-chrome.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const BAND_BOTTOM = 34;

const mounted: (() => void)[] = [];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  vi.restoreAllMocks();
});

function mount(): { readonly pane: HTMLElement; readonly header: HTMLElement } {
  const pane = document.body.appendChild(document.createElement("div"));
  const view = createRoot(pane);

  pane.setAttribute("data-nyte-pane", "");

  act(() =>
    view.render(
      <FloatingPaneHeader edge="top">
        <PaneTitle label="Fix resize handle" />
        <PaneActions>Close</PaneActions>
      </FloatingPaneHeader>,
    ),
  );
  mounted.push(() => {
    act(() => view.unmount());
    pane.remove();
  });
  const header = pane.querySelector<HTMLElement>('[data-pane-header="floating"]');

  if (header === null) throw new Error("no floating header");
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, BAND_BOTTOM));

  return { pane, header };
}

function point(target: HTMLElement, type: string, clientY: number): void {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: type !== "pointerleave", clientY }));
  });
}

describe("FloatingPaneHeader", () => {
  test("it is hidden until the pointer is in its band, and hides when the pointer moves below", () => {
    const { pane, header } = mount();

    expect(header.hasAttribute("data-shown")).toBe(false);

    point(pane, "pointermove", 12);

    expect(header.hasAttribute("data-shown")).toBe(true);

    point(pane, "pointermove", BAND_BOTTOM + 40);

    expect(header.hasAttribute("data-shown")).toBe(false);
  });

  test("it hides when the pointer leaves the pane from the band", () => {
    const { pane, header } = mount();

    point(pane, "pointermove", 12);
    point(pane, "pointerleave", 12);

    expect(header.hasAttribute("data-shown")).toBe(false);
  });
});
