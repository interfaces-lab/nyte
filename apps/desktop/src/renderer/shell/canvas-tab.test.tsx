// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { CanvasDrawn } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { pinCanvas } from "../canvas/canvas-kind.ts";
import { loadCanvasShell } from "../canvas/canvas-shell.ts";
import { workbenchTabLabel } from "../workbench/kinds.ts";
import { workbench } from "../workbench/store.ts";
import { TabPanel } from "../workbench/tab-views.ts";
import "./canvas-tab.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const FOLDER = "/repo";

const DRAWN: CanvasDrawn = {
  canvas: "cv_1",
  version: 1,
  latest: 1,
  call: "call_1",
  title: "Sales by month",
  runtime: 1,
  code: "export default () => null",
};

afterEach(() => {
  for (const { id } of workbench.getView(FOLDER).tabs) {
    workbench.dispatch(FOLDER, { kind: "close", id });
  }
});

test("pinned canvases are named by their titles, and by version from the second on", () => {
  const pin = (canvas: string, version: number, title?: string): void =>
    pinCanvas(FOLDER, {
      chat: "chat_1",
      canvas,
      version,
      ...(title === undefined ? {} : { title }),
    });

  pin("cv_1", 1, "Sales by month");
  pin("cv_1", 2, "Sales by month");
  pin("cv_2", 1, "Errors by day");
  pin("cv_3", 1);

  expect(workbench.getView(FOLDER).tabs.map(workbenchTabLabel)).toEqual([
    "Sales by month",
    "Sales by month v2",
    "Errors by day",
    "Canvas v1",
  ]);
});

test("a file link in a pinned canvas opens the file in the folder's Editor", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "navigator",
    Object.assign(Object.create(navigator), { userActivation: { isActive: true } }),
  );
  pinCanvas(FOLDER, { chat: "chat_1", canvas: "cv_1", version: 1, title: "Sales by month" });
  const [tab] = workbench.getView(FOLDER).tabs;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the tab reads its canvas and nothing else from the connection
  const connection = { call: () => Promise.resolve(DRAWN) } as unknown as Connection;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  if (tab === undefined) throw new Error("The canvas wasn't pinned.");
  await act(async () => {
    root.render(
      <TabPanel
        tab={tab}
        viewKey={FOLDER}
        connection={connection}
        workspace={{ path: FOLDER, name: "repo" }}
        visible
        sidebarVisible={false}
        chat={undefined}
        runs={undefined}
        onToggleSidebar={() => undefined}
      />,
    );
    await loadCanvasShell();
  });
  const frame = host.querySelector("iframe");

  frame?.focus();
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { jsonrpc: "2.0", id: 1, method: "ui/open-link", params: { url: "src/sales.ts:4" } },
        source: frame?.contentWindow ?? null,
      }),
    );
  });

  expect(workbench.getView(FOLDER).tabs).toContainEqual(
    expect.objectContaining({ kind: "file", path: "/repo/src/sales.ts" }),
  );
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { jsonrpc: "2.0", id: 2, method: "ui/open-link", params: { url: "README.md:12" } },
        source: frame?.contentWindow ?? null,
      }),
    );
  });

  expect(workbench.getView(FOLDER).tabs).toContainEqual(
    expect.objectContaining({ kind: "file", path: "/repo/README.md" }),
  );
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
