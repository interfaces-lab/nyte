// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { TrustedFolders } from "./trusted-folders.tsx";

test("trusted folders are listed, and Remove takes one's trust back", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const trusted = new Set(["/work/a", "/work/b"]);
  const call = (method: string, params: { readonly folder?: string }): Promise<unknown> => {
    if (method === "workspace.trust") trusted.delete(params.folder ?? "");

    return Promise.resolve({ folders: [...trusted] });
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the section makes these two calls only
  act(() => root.render(<TrustedFolders connection={{ call } as unknown as Connection} />));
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
