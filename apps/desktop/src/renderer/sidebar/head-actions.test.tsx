// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sidebarHeadActions } from "./head-actions.tsx";
import { preferences } from "./sidebar-view.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  preferences.byStatus.set(false);
});

function render(node: ReactNode): void {
  act(() => root.render(<TooltipProvider>{node}</TooltipProvider>));
}

const labels = (): readonly (string | null)[] =>
  [...host.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));

const dots = (): number => host.querySelectorAll('span[aria-hidden="true"]:empty').length;

describe("sidebarHeadActions", () => {
  test("expands to the status toggle and the switch, and only the toggle without Nyte Code", () => {
    const withCode = sidebarHeadActions({ needing: 0, mac: true, onSwitchToCode: vi.fn() });
    const alone = sidebarHeadActions({ needing: 0, mac: true, onSwitchToCode: undefined });

    render(withCode.expanded);
    expect(labels()).toEqual(["Show by status", "Switch to Nyte Code"]);

    render(alone.expanded);
    expect(labels()).toEqual(["Show by status"]);
  });

  test("marks the status toggle while chats need you, and drops the mark once it shows status", () => {
    const actions = sidebarHeadActions({ needing: 2, mac: true, onSwitchToCode: undefined });

    render(actions.expanded);
    expect(labels()).toEqual(["Show by status, 2 chats need you"]);
    expect(dots()).toBe(1);

    act(() => preferences.byStatus.set(true));
    expect(labels()).toEqual(["Show by status"]);
    expect(dots()).toBe(0);
  });

  test("folds into one menu that carries the mark, holds Status and switches to Nyte Code", async () => {
    const onSwitchToCode = vi.fn();
    const actions = sidebarHeadActions({ needing: 1, mac: true, onSwitchToCode });

    render(actions.compact);
    expect(labels()).toEqual(["Sidebar view options, 1 chat needs you"]);
    expect(dots()).toBe(1);

    await act(async () => {
      host.querySelector("button")?.click();
      await Promise.resolve();
    });
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')];

    expect(items.map((item) => item.textContent)).toEqual(["Status", "Switch to Nyte Code"]);

    act(() => items[1]?.click());
    expect(onSwitchToCode).toHaveBeenCalledOnce();
  });
});
