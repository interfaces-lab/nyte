// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { useVcsChanges } from "./git.ts";

test("changes stay on screen while they are read again, and not under another comparison", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const reads: PromiseWithResolvers<unknown>[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the one read the hook makes.
  const connection = {
    call: () => {
      const read = Promise.withResolvers<unknown>();
      reads.push(read);

      return read.promise;
    },
  } as unknown as Connection;
  let shown = "";

  function Probe({ old, revision }: { readonly old: string; readonly revision: string }): null {
    const read = useVcsChanges(connection, "/r", { old, new: "worktree" }, false, revision, true);
    const files = read.data?.files.map((file) => file.path).join(" ") ?? "none";
    shown = read.isError ? `${files}, failed` : read.isLoading ? `${files}, loading` : files;

    return null;
  }

  const root = createRoot(document.createElement("div"));
  const show = (old: string, revision: string): Promise<void> =>
    act(async () => root.render(<Probe old={old} revision={revision} />));

  await show("HEAD", "1");
  await act(async () => reads[0]?.resolve({ files: [{ path: "a.ts" }] }));
  expect(shown).toBe("a.ts");

  await show("HEAD", "2");
  expect(shown).toBe("a.ts");
  await act(async () => reads[1]?.reject(new Error("git stopped")));
  expect(shown).toBe("a.ts, failed");

  await show("main...", "2");
  expect(shown).toBe("none, loading");
  await act(async () => reads[2]?.reject(new Error("no merge base")));
  expect(shown).toBe("none, failed");

  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
