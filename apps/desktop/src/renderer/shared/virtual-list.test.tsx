// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Button } from "@nyte-ai/ui/button";
import { VirtualList } from "@nyte-ai/ui/virtual-list";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("the focused row stays drawn when the list grows above it out of view", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(20);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const files = Array.from({ length: 200 }, (_, index) => `file-${String(index)}`);

  const draw = (items: readonly string[]): void =>
    act(() =>
      root.render(
        <VirtualList
          aria-label="Files"
          items={items}
          getItemKey={(path) => path}
          renderItem={(path) => <Button>{path}</Button>}
        />,
      ),
    );

  draw(files);
  const row = [...host.querySelectorAll("button")].find((node) => node.textContent === "file-5");
  act(() => row?.focus());
  const list = host.querySelector<HTMLElement>('[role="list"]');

  act(() => {
    if (list !== null) list.scrollTop = 2000;
    list?.dispatchEvent(new Event("scroll"));
  });
  expect(host.textContent).not.toContain("file-6");
  draw(["added", ...files]);
  expect(document.activeElement?.textContent).toBe("file-5");
  expect(row?.closest('[role="listitem"]')?.getAttribute("aria-posinset")).toBe("7");
  act(() => root.unmount());
  host.remove();
});
