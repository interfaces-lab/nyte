// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { codeLanguage } from "../editing/code-languages.ts";
import { chooseFileLanguage } from "../editing/file-languages.ts";
import { WorkspaceFileEditor } from "./file-editor.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const VIEW = "/repo";
const FILE = "/repo/server.conf";

function until(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal === undefined || signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

let unmount = (): void => undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmount();
  chooseFileLanguage(FILE, undefined);
  document.body.innerHTML = "";
});

test("the main window's editor tells the server the language chosen for the file it shows", async () => {
  const asked: { method: string; params: unknown }[] = [];
  const stub = {
    state: { get: () => ({ kind: "open", server: {} }), subscribe: () => () => undefined },
    supports: () => true,
    async *watch(method: string, params: unknown, call?: { signal?: AbortSignal }) {
      asked.push({ method, params });
      if (method === "documents.open") yield { version: 1, text: '{ "a": 1 }\n', disk: "d" };
      await until(call?.signal);
    },
    call: (method: string, params: unknown) => {
      asked.push({ method, params });

      return method === "language.request"
        ? Promise.resolve({ result: [] })
        : new Promise(() => undefined);
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls an editor makes
  const connection = stub as unknown as Connection;
  const Shown = (): ReactElement | null => {
    const file = useFileTabs(VIEW).tabs[0];

    return file === undefined ? null : (
      <WorkspaceFileEditor
        connection={connection}
        viewKey={VIEW}
        file={file}
        active
        visible
        onGoToLine={() => undefined}
      />
    );
  };
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  chooseFileLanguage(FILE, codeLanguage("json"));
  fileActions.open(VIEW, { path: FILE });
  await act(async () => {
    root.render(<Shown />);
  });
  unmount = () => act(() => root.unmount());
  await vi.waitFor(() => expect(asked.map(({ method }) => method)).toContain("documents.open"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  expect(asked.filter(({ method }) => method === "language.assign")).toEqual([
    { method: "language.assign", params: { folder: VIEW, path: "server.conf", language: "json" } },
  ]);
});
