// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, test } from "vitest";
import { DocumentView } from "../code/document.tsx";
import { deviceSettings } from "../code/settings/device.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

const WHY = "the folder sub is not trusted, so node_modules/.bin/tsgo is not run for it";

test("a file whose folder isn't trusted says why it has no language features, and gets them once it is", async () => {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  let send: (event: Events<"language.diagnostics">) => void = () => undefined;
  const document_ = { version: 1, text: "hello", disk: "d" };
  const stub = {
    state: {
      get: () => ({ kind: "open", server: { started_at: "monday" } }),
      subscribe: () => () => undefined,
    },
    supports: () => true,
    async *watch(method: string, _params: unknown, call?: { readonly signal?: AbortSignal }) {
      if (method === "documents.open") yield document_;
      while (method === "language.diagnostics" && call?.signal?.aborted === false) {
        yield await new Promise<Events<"language.diagnostics">>((resolve) => {
          send = resolve;
        });
      }
      await new Promise(() => undefined);
    },
    call: (method: string, params: unknown) => {
      calls.push({ method, params });

      return Promise.resolve(document_);
    },
  };
  const symbols = (): number =>
    calls.filter(({ params }) => JSON.stringify(params)?.includes("textDocument/documentSymbol"))
      .length;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const bar = (): string | null | undefined => host.querySelector('[role="status"]')?.textContent;
  const tell = (event: Events<"language.diagnostics">): Promise<void> =>
    act(async () => {
      send(event);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  await act(async () => {
    root.render(
      <DocumentView
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls a document makes
        connection={stub as unknown as Connection}
        folder="/repo"
        path="sub/a.ts"
        settings={deviceSettings}
        onState={() => undefined}
        onDiagnostics={() => undefined}
        onOpened={() => undefined}
      />,
    );
  });
  expect(bar()).toBeUndefined();

  await tell({ diagnostics: [], off: { why: WHY, folder: "/repo/sub" } });
  expect(bar()).toContain(`Language features are off: ${WHY}.`);
  const trust = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Trust Folder",
  );
  expect(calls.some(({ method }) => method === "workspace.trust")).toBe(false);
  await act(async () => trust?.click());
  expect(calls).toContainEqual({
    method: "workspace.trust",
    params: { folder: "/repo/sub", trusted: true },
  });

  const before = symbols();
  await tell({ diagnostics: [] });
  expect(bar()).toBeUndefined();
  expect(symbols()).toBe(before + 1);
  act(() => root.unmount());
  host.remove();
});
