// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { useFolderListing } from "./folder-listing.ts";
import type { FolderListing } from "./folder-listing.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useFolderListing", () => {
  test("is still loading while files.watch lists a folder partly", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const rest = Promise.withResolvers<void>();
    const stub = {
      call: () => new Promise(() => undefined),
      async *watch(_method: string, _params: unknown, call: { signal: AbortSignal }) {
        yield { cursor: "1", root: "/repo", files: ["a.ts", "src/"], partial: true };
        await rest.promise;
        yield { cursor: "2", from: "1", root: "/repo", ignored: ["out/"] };
        await new Promise((resolve) => call.signal.addEventListener("abort", resolve));
      },
    };
    let seen: FolderListing | undefined;
    const Probe = (): null => {
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call and watch a listing makes
      seen = useFolderListing(stub as unknown as Connection, "/repo");

      return null;
    };
    const root = createRoot(document.createElement("div"));

    await act(async () => root.render(<Probe />));

    expect(seen).toMatchObject({ paths: ["a.ts", "src/"], loading: true });

    await act(async () => rest.resolve());

    expect(seen).toMatchObject({ paths: ["a.ts", "src/"], loading: false });
    await act(async () => root.unmount());
  });
});
