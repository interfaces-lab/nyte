// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { DocumentNotice } from "./document-notice.tsx";
import type { DocumentState } from "./document-session.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const SAVED: DocumentState = { dirty: false, deleted: false, conflict: false, disk: "d" };

test("the notice says what became of the file, and offers three answers to a conflict alone", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const answered: string[] = [];
  const shown = (state: Partial<DocumentState>): readonly (string | null | undefined)[] => {
    act(() =>
      root.render(
        <DocumentNotice
          state={{ ...SAVED, ...state }}
          onKeepMine={() => answered.push("mine")}
          onMerge={() => answered.push("merge")}
          onTakeFile={() => answered.push("file")}
        />,
      ),
    );

    return [
      host.querySelector("[role='alert'] > span")?.textContent,
      ...[...host.querySelectorAll("button")].map((button) => button.textContent),
    ];
  };

  expect(shown({})).toEqual([undefined]);
  expect(shown({ deleted: true })).toEqual([undefined]);
  expect(shown({ deleted: true, dirty: true })).toEqual([
    "The file was deleted. Saving your changes makes it again.",
  ]);
  expect(shown({ unreadable: "a.ts is a binary file, not text" })).toEqual([
    "a.ts is a binary file, not text. This is the last text that could be read.",
  ]);
  expect(shown({ dirty: true, conflict: true })).toEqual([
    "The file changed on disk under your unsaved changes.",
    "Keep Mine",
    "Merge",
    "Take the File’s",
  ]);
  act(() => {
    for (const button of host.querySelectorAll("button")) button.click();
  });
  expect(answered).toEqual(["mine", "merge", "file"]);
  act(() => root.unmount());
});
