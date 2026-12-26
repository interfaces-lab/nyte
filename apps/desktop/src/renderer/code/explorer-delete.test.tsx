// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { confirmations } from "../lib/confirmations.ts";
import { FOLDER, fakeConnection, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import { askToDelete, DeleteDialog } from "../editing/delete-entries.tsx";
import type { DeleteTarget } from "../editing/delete-entries.tsx";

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
  const handle = createConfirmHandle<DeleteTarget>();
  const onDeleted = vi.fn<(path: string) => void>();
  const host = document.createElement("div");
  const root = createRoot(host);

  document.body.append(host);
  act(() =>
    root.render(
      <DeleteDialog
        handle={handle}
        connection={connection}
        folder={FOLDER}
        onDeleted={onDeleted}
      />,
    ),
  );
  act(() => handle.openWithPayload({ paths: ["src/old/"] }));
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

test("deleting unsaved text asks and names the files, though questions are turned off", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { calls, connection } = fakeConnection({
    snapshot: snapshot([], []),
    answer: (method) =>
      method === "server.work"
        ? {
            documents: [`${FOLDER}/src/lib/util.ts`, `${FOLDER}/src/library.ts`].map((path) => ({
              path,
            })),
          }
        : undefined,
  });
  const handle = createConfirmHandle<DeleteTarget>();
  const host = document.createElement("div");
  const root = createRoot(host);
  const ask = (path: string): Promise<void> =>
    askToDelete(handle, { connection, folder: FOLDER }, [path], () => undefined);

  confirmations.deleteFile.set(false);
  document.body.append(host);
  act(() =>
    root.render(
      <DeleteDialog
        handle={handle}
        connection={connection}
        folder={FOLDER}
        onDeleted={() => undefined}
      />,
    ),
  );
  await act(() => ask("src/lib/"));
  await settle();
  expect(document.querySelector("[role='alertdialog']")?.textContent).toContain(
    "Move “src/lib” and its contents to the Trash? Unsaved changes in “src/lib/util.ts” will be lost.",
  );
  expect(calls.map((call) => call.method)).toEqual(["server.work"]);

  act(() => handle.close());
  await act(() => ask("src/other.ts"));
  expect(calls.map((call) => call.method)).toEqual(["server.work", "server.work", "files.remove"]);

  await act(() => ask("src/lib/"));
  await settle();
  await click("button", "Delete");
  expect(calls.slice(-2)).toEqual([
    { method: "files.remove", params: { folder: FOLDER, paths: ["src/lib"] } },
    { method: "documents.reload", params: { folder: FOLDER, path: "src/lib/util.ts" } },
  ]);
  act(() => root.unmount());
});
