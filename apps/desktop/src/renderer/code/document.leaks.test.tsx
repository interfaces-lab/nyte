// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import { DocumentView } from "./document.tsx";
import type { DocumentHandle } from "./document-handle.ts";
import { deviceSettings } from "./settings/device.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function until(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal === undefined || signal.aborted) {
      resolve();

      return;
    }
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

const stub = {
  state: { get: () => ({ kind: "open", server: {} }), subscribe: () => () => undefined },
  supports: () => true,
  async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
    if (method === "documents.open") yield { version: 1, text: "hello", disk: "d" };
    await until(call?.signal);
  },
  call: (method: string) =>
    Promise.resolve(
      method === "documents.change" ? { version: 2 } : { version: 1, text: "hello", disk: "d" },
    ),
};

let balance: ResourceBalance;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
  vi.useRealTimers();
});

async function editAndClose(connection: Connection, path: string): Promise<void> {
  let handle: DocumentHandle | undefined;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  await act(async () => {
    root.render(
      <DocumentView
        connection={connection}
        folder="/repo"
        path={path}
        settings={deviceSettings}
        onState={() => undefined}
        onDiagnostics={() => undefined}
        onOpened={(opened) => {
          handle = opened;
        }}
      />,
    );
  });
  expect(handle).toBeDefined();
  handle?.edited([
    {
      start: 5,
      end: 5,
      range: { start: { line: 0, character: 5 }, end: { line: 0, character: 5 } },
      text: "!",
    },
  ]);
  await act(async () => {
    await handle?.flush();
    vi.runOnlyPendingTimers();
  });
  act(() => root.unmount());
  host.remove();
  await act(async () => {
    vi.runOnlyPendingTimers();
    await Promise.resolve();
  });
}

test("a file opened in a Code pane, edited and closed ends its watch and gives back its timers and listeners", async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls a document makes
  const connection = stub as unknown as Connection;

  await editAndClose(connection, "warm.ts");
  balance.rebase();
  await editAndClose(balance.watching(connection), "a.ts");
  await editAndClose(balance.watching(connection), "b.ts");
  balance.expectBalanced();
});
