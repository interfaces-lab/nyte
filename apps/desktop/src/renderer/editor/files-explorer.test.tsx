// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  choose,
  drag,
  key,
  mouse,
  questions,
  relocating,
  send,
  treePaths,
  treeRow,
  typeInRow,
  UNCHECKED,
  updateImports,
} from "../../../test/file-tree.ts";
import { FOLDER, fakeConnection, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import { workbench } from "../workbench/store.ts";
import { fileActions } from "./file-store.ts";
import { FilesExplorer } from "./files-explorer.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestIdleCallback", () => 0);
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  for (const { id } of workbench.getView(FOLDER).tabs) {
    workbench.dispatch(FOLDER, { kind: "close", id });
  }
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

test("a rename and a drop move rows as Update Imports on File Move says, ask in the explorer, and the open tabs follow", async () => {
  const fake = fakeConnection({
    snapshot: snapshot(),
    streams: { "settings.watch": updateImports("always") },
    answer: relocating(["z.ts"]),
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  fileActions.open(FOLDER, { path: `${FOLDER}/src/a.ts` });
  fileActions.open(FOLDER, { path: `${FOLDER}/z.ts` });
  act(() =>
    root.render(
      <FilesExplorer
        connection={fake.connection}
        viewKey={FOLDER}
        workspace={{ path: FOLDER, name: "repo" }}
        files={{ paths: ["src/", "src/a.ts", "z.ts"], loading: false, files: [], error: null }}
        changes={[]}
        outline={{ file: undefined, document: undefined }}
        onSearch={() => undefined}
        onCopyPath={() => undefined}
      />,
    ),
  );
  await settle();
  unmounts.push(() => act(() => root.unmount()));

  await send(treeRow("src/a.ts"), mouse("click", { detail: 1 }));
  await send(treeRow("src/a.ts"), key("F2"));
  await typeInRow("c.ts");
  await drag(["z.ts"], "src/");
  expect(questions()).toEqual([
    `Move “z.ts” without checking what refers to it?Not checked: what refers to z.ts (${UNCHECKED}). Only what was checked is updated.CancelMove Anyway`,
  ]);
  await choose("Move Anyway");

  expect(fake.calls.filter(({ method }) => method === "code.relocate")).toEqual([
    { method: "code.relocate", params: { folder: FOLDER, path: "src/a.ts", to: "src/c.ts" } },
    { method: "code.relocate", params: { folder: FOLDER, path: "z.ts", to: "src/z.ts" } },
    {
      method: "code.relocate",
      params: { folder: FOLDER, path: "z.ts", to: "src/z.ts", expect: "plan-z.ts", partial: true },
    },
  ]);
  expect(treePaths()).toEqual(expect.arrayContaining(["src/c.ts", "src/z.ts"]));
  expect(workbench.getView(FOLDER).tabs).toMatchObject([
    { kind: "file", path: `${FOLDER}/src/c.ts` },
    { kind: "file", path: `${FOLDER}/src/z.ts` },
  ]);
});
