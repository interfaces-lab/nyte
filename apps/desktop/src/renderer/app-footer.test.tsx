// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { App } from "./app.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const OPEN: ConnectionState = {
  kind: "open",
  server: { id: "server", name: "Studio.local", version: "1", build: "1", schema: "s" },
  sameSchema: true,
};

let unmount = (): void => undefined;

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
});

test("the window's footer names the server's machine, then the GitHub account one of its repositories reports", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const folder = { name: "", exists: true, trusted: true, chats: 0 };
  const forever = new Promise<never>(() => undefined);

  const stub = {
    state: { get: () => OPEN, subscribe: () => () => undefined },
    async *watch(method: string) {
      if (method === "workspaces.watch") {
        yield {
          workspaces: [
            { ...folder, id: "workspace_notes", path: "/notes", git: false },
            { ...folder, id: "workspace_nyte", path: "/code/nyte", git: true },
          ],
        };
      }

      await forever;
    },
    call: (method: string, params: { readonly folder?: string }) =>
      method === "github.status" && params.folder === "/code/nyte"
        ? Promise.resolve({ gh: "ready", login: "octocat" })
        : forever,
  };

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state, watches and calls the window makes.
  act(() => root.render(<App connection={stub as unknown as Connection} />));

  const footer = (): string | undefined =>
    document
      .querySelector('[aria-label="Settings"]')
      ?.parentElement?.querySelector('[aria-haspopup="menu"]')?.textContent;

  expect(footer()).toBe("Studio");

  await act(async () => {
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  });
  expect(footer()).toBe("octocat");
});
