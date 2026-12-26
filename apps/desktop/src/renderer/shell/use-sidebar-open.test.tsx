// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Button } from "@nyte-ai/ui/button";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { useSidebarOpen } from "./use-sidebar-open.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test("the sidebar folds in a narrow window and comes back with room, unless it was closed or opened by hand", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const query = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => query);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  function Sidebar(): ReactElement {
    const [open, toggle] = useSidebarOpen(true);

    return <Button onClick={toggle}>{open ? "open" : "closed"}</Button>;
  }
  const resize = (narrow: boolean): string => {
    act(() => {
      query.matches = narrow;
      query.dispatchEvent(new Event("change"));
    });

    return host.textContent;
  };
  const press = (): string => {
    act(() => host.querySelector("button")?.click());

    return host.textContent;
  };

  act(() => root.render(<Sidebar />));
  expect([host.textContent, resize(true), resize(false)]).toEqual(["open", "closed", "open"]);
  expect([resize(true), press(), resize(false)]).toEqual(["closed", "open", "open"]);
  expect([press(), resize(true), resize(false)]).toEqual(["closed", "closed", "closed"]);
  act(() => root.unmount());
});
