// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { confirmations } from "../lib/confirmations.ts";
import { FOLDER, fakeConnection, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import { ExplorerDeleteDialog } from "./explorer-actions.tsx";
import type { ExplorerDeleteTarget } from "./explorer-actions.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

afterEach(() => {
  confirmations.deleteFile.set(true);
  document.body.innerHTML = "";
});

async function click(selector: string, text: string): Promise<void> {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find(
    (candidate) => candidate.textContent.trim() === text,
  );

  if (found === undefined) throw new Error(`No ${selector} reading ${text}`);
  act(() => found.click());
  await settle();
}

test("Don't ask again is kept once the file is deleted", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { calls, connection } = fakeConnection({ snapshot: snapshot([], []) });
  const handle = createConfirmHandle<ExplorerDeleteTarget>();
  const onDeleted = vi.fn<(path: string) => void>();
  const host = document.createElement("div");
  const root = createRoot(host);

  document.body.append(host);
  act(() =>
    root.render(
      <ExplorerDeleteDialog
        handle={handle}
        connection={connection}
        folder={FOLDER}
        onDeleted={onDeleted}
      />,
    ),
  );
  act(() => handle.openWithPayload({ path: "src/old/", entryKind: "folder" }));
  await settle();
  await click("label", "Don't ask again");
  expect(confirmations.deleteFile.get()).toBe(true);

  await click("button", "Delete");
  expect(calls).toEqual([
    { method: "files.remove", params: { folder: FOLDER, paths: ["src/old"] } },
  ]);
  expect(onDeleted).toHaveBeenCalledWith("src/old");
  expect(confirmations.deleteFile.get()).toBe(false);
  act(() => root.unmount());
});
