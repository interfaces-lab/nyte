// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findGroup } from "../layout/tree.ts";
import { workbench } from "./store.ts";
import "../shell/workbench-tabs.ts";
import { updateFrame } from "./workbench-frame.ts";
import { WorkbenchStage } from "./workbench-stage.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const stub = { call: () => Promise.resolve({}), watch: () => undefined, close: () => undefined };

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The side chat panels this test opens make no calls.
const connection = stub as unknown as Connection;

let root: ReturnType<typeof createRoot> | undefined;

let folders = 0;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

function renderStage(card = false): string {
  folders += 1;
  const folder = `/work/stage-${String(folders)}`;

  for (const id of ["one", "two"]) {
    workbench.dispatch(folder, { kind: "add", tab: { id, kind: "side" }, activate: true });
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <WorkbenchStage connection={connection} folder={folder} runs={undefined} mac card={card}>
        <p>chat</p>
      </WorkbenchStage>,
    ),
  );

  return folder;
}

function chatHost(): HTMLElement {
  const host = document.querySelector<HTMLElement>("[data-nyte-stage-chat]");

  if (host === null) throw new Error("no chat host");

  return host;
}

test("one group shows its slots with no header, the hidden one mounted, and a split gives the other group a header", () => {
  const folder = renderStage();
  const hosts = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>("[data-nyte-pane]"),
  ];

  expect(hosts().map((host) => [host.dataset.nytePane, host.dataset.shown])).toEqual([
    ["one", undefined],
    ["two", "true"],
  ]);
  expect(document.querySelector('[aria-label="Close Group"]')).toBeNull();

  const layout = workbench.getView(folder).layout;
  const group = layout === null ? undefined : findGroup(layout.root, "two");

  if (group === undefined) throw new Error("no group");
  act(() =>
    workbench.dispatch(folder, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "two",
        place: { kind: "beside", target: group.id, edge: "end" },
      },
    }),
  );

  expect(hosts().every((host) => host.dataset.shown === "true")).toBe(true);
  expect(document.querySelectorAll('[aria-label="Close Group"]')).toHaveLength(1);

  const close = document.querySelector<HTMLElement>('[aria-label="Close Group"]');

  act(() => close?.click());
  expect(document.querySelector('[aria-label="Close Group"]')).toBeNull();
  expect(hosts()).toHaveLength(2);
});

test("a maximized workbench hides the chat, which stays mounted, until it is restored", () => {
  const folder = renderStage();

  expect(chatHost().inert).toBe(false);
  act(() => workbench.dispatch(folder, { kind: "toggle-maximized" }));
  expect(chatHost().inert).toBe(true);
  expect(chatHost().textContent).toBe("chat");
  act(() => workbench.dispatch(folder, { kind: "toggle-maximized" }));
  expect(chatHost().inert).toBe(false);
});

test("the open panel's first row holds its tabs, then Maximize and Close", () => {
  renderStage();
  const panel = document.querySelector<HTMLElement>("section[data-nyte-workbench]");
  const header = panel?.querySelector("[data-nyte-workbench-body]")?.previousElementSibling;
  const press = (label: string): void =>
    act(() => header?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click());
  const buttons = (): (string | null)[] =>
    [...(header?.querySelectorAll("button:not([role])") ?? [])].map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    );

  expect(header?.querySelector('[role="tablist"][aria-label="Workbench tabs"]')).not.toBeNull();
  expect(buttons().slice(-3)).toEqual([
    "New workbench tab",
    "Maximize workbench",
    "Close workbench",
  ]);

  press("Maximize workbench");
  expect(chatHost().inert).toBe(true);
  expect(buttons()[0]).toBe("Chat");
  expect(buttons().slice(-2)).toEqual(["Restore workbench", "Close workbench"]);
  press("Restore workbench");
  expect(chatHost().inert).toBe(false);
});

test("groups inside the workbench's card stay parted by a ruled separator", () => {
  const split = (folder: string): void => {
    const layout = workbench.getView(folder).layout;
    const group = layout === null ? undefined : findGroup(layout.root, "two");

    if (group === undefined) throw new Error("no group");
    act(() =>
      workbench.dispatch(folder, {
        kind: "layout",
        action: {
          kind: "move",
          pane: "two",
          place: { kind: "beside", target: group.id, edge: "bottom" },
        },
      }),
    );
  };
  const styles = (label: string): string[] => [
    ...(document.querySelector(`[role="separator"][aria-label="${label}"]`)?.classList ?? []),
  ];
  const extra = (ruled: readonly string[], bare: readonly string[]): number =>
    ruled.filter((name) => !bare.includes(name)).length;

  split(renderStage(true));
  const inCardStage = {
    panel: styles("Resize workbench"),
    groups: styles("Resize workbench groups"),
  };

  expect(extra(inCardStage.groups, inCardStage.panel)).toBeGreaterThan(1);
});

test("a click on the panel's sash leaves the width a wider window goes back to", () => {
  const folder = renderStage();

  act(() => {
    updateFrame(folder, { stage: 1600 });
    workbench.dispatch(folder, { kind: "set-width", pixels: 5000 });
  });
  const sash = document.querySelector<HTMLElement>(
    '[role="separator"][aria-label="Resize workbench"]',
  );

  if (sash === null) throw new Error("no sash");
  sash.setPointerCapture = () => undefined;
  sash.hasPointerCapture = () => false;
  const point = (type: string, clientX: number): void =>
    act(() => {
      sash.dispatchEvent(
        new PointerEvent(type, { bubbles: true, button: 0, clientX, pointerId: 1 }),
      );
    });

  point("pointerdown", 100);
  point("pointerup", 100);
  expect(workbench.getView(folder).width.pixels).toBe(5000);

  point("pointerdown", 100);
  point("pointermove", 120);
  point("pointerup", 120);
  expect(workbench.getView(folder).width.pixels).toBeLessThan(5000);
});
