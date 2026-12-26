// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { TrustedFolders } from "./trusted-folders.tsx";

const OPEN = { kind: "open" } as const;

test("the section shows once the server is there and has the call, and reads again when it is back", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let state: { readonly kind: string } = { kind: "connecting" };
  let supported = true;
  let folders = ["/work/a"];
  const listeners = new Set<() => void>();
  const connection = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    supports: () => supported,
    call: () =>
      state.kind === "open" && supported
        ? Promise.resolve({ folders })
        : Promise.reject(new Error("no answer")),
  };
  const become = async (next: { readonly kind: string }): Promise<void> => {
    act(() => {
      state = next;
      for (const listener of listeners) listener();
    });
    await settle();
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the section uses these three members only
  act(() => root.render(<TrustedFolders connection={connection as unknown as Connection} />));
  await settle();
  expect(host.textContent).toBe("");

  supported = false;
  await become(OPEN);
  expect(host.textContent).toBe("");

  await become({ kind: "connecting" });
  supported = true;
  await become(OPEN);
  expect(host.textContent).toContain("/work/a");

  await become({ kind: "connecting" });
  folders = ["/work/b"];
  await become(OPEN);
  expect(host.textContent).not.toContain("/work/a");
  expect(host.textContent).toContain("/work/b");

  act(() => root.unmount());
  expect(listeners.size).toBe(0);
  host.remove();
  vi.unstubAllGlobals();
});

test("trusted folders are listed, and Remove takes one's trust back", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const trusted = new Set(["/work/a", "/work/b"]);
  const call = (method: string, params: { readonly folder?: string }): Promise<unknown> => {
    if (method === "workspace.trust") trusted.delete(params.folder ?? "");

    return Promise.resolve({ folders: [...trusted] });
  };
  const connection = {
    call,
    supports: () => true,
    state: { get: () => OPEN, subscribe: () => () => undefined },
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the section uses these three members only
  act(() => root.render(<TrustedFolders connection={connection as unknown as Connection} />));
  await settle();
  expect(host.textContent).toContain("/work/a");

  act(() => host.querySelector<HTMLElement>('[aria-label="Remove /work/a"]')?.click());
  await settle();
  expect(host.textContent).not.toContain("/work/a");
  expect(host.textContent).toContain("/work/b");

  act(() => host.querySelector<HTMLElement>('[aria-label="Remove /work/b"]')?.click());
  await settle();
  expect(host.textContent).toContain("No trusted folders");
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
