// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { EditorTabs } from "./editor-tabs.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const VIEW = "/tmp/nyte-editor-tabs-test";

let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  const host = document.createElement("div");

  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function Strip(input: { readonly onOpenInBrowser: (file: FileTab) => void }) {
  const { tabs, active } = useFileTabs(VIEW);

  return (
    <EditorTabs
      viewKey={VIEW}
      tabs={tabs}
      active={active}
      onClose={() => undefined}
      onOpenInBrowser={input.onOpenInBrowser}
      onCopyPath={() => undefined}
    />
  );
}

async function menuItems(name: string): Promise<HTMLElement[]> {
  const trigger = document.querySelector(`[aria-label="${name}"]`)?.parentElement;

  act(() => {
    trigger?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
  });
  await settle();

  return [
    ...document.querySelectorAll<HTMLElement>(`[aria-label="${name} actions"] [role="menuitem"]`),
  ];
}

test("only HTML tabs offer Open in Browser, for files outside the workspace too", async () => {
  vi.stubGlobal("nyteBrowser", {});
  const opened: string[] = [];
  const page = "/Users/someone/elsewhere/index.html";

  fileActions.open(VIEW, { path: `${VIEW}/notes.md` });
  fileActions.open(VIEW, { path: page });
  act(() => root.render(<Strip onOpenInBrowser={(file) => opened.push(file.path)} />));

  expect((await menuItems("notes.md"))[0]?.textContent).toBe("Copy Path");
  const [first] = await menuItems(page);

  expect(first?.textContent).toBe("Open in Browser");
  act(() => first?.click());
  expect(opened).toEqual([page]);
});
