// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findGroup } from "../layout/tree.ts";
import { workbench } from "./store.ts";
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

function renderStage(): string {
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
      <WorkbenchStage connection={connection} folder={folder} runs={undefined} mac>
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
  expect(document.querySelector('[aria-label="Close group"]')).toBeNull();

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
  expect(document.querySelectorAll('[aria-label="Close group"]')).toHaveLength(1);

  const close = document.querySelector<HTMLElement>('[aria-label="Close group"]');

  act(() => close?.click());
  expect(document.querySelector('[aria-label="Close group"]')).toBeNull();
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
