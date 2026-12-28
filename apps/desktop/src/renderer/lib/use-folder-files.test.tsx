// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { useMentionFiles } from "./use-folder-files.ts";
import type { MentionFiles } from "./use-folder-files.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const FOLDER = "/work/app";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useMentionFiles", () => {
  test("shows the paths of a partial listing at once, and the rest when they come", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const rest = Promise.withResolvers<void>();
    const stub = {
      async *watch() {
        yield { cursor: "1", root: FOLDER, files: ["a.ts", "src/"], partial: true };
        await rest.promise;
        yield { cursor: "2", from: "1", root: FOLDER, files: ["src/b.ts"] };
      },
    };
    let seen: MentionFiles | undefined;
    const Probe = (): null => {
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one watch the mention files make
      seen = useMentionFiles(stub as unknown as Connection, FOLDER);

      return null;
    };
    const root = createRoot(document.createElement("div"));

    await act(async () => root.render(<Probe />));
    await act(async () => seen?.load());

    expect(seen?.data?.map((file) => file.label)).toEqual(["a.ts", "src/"]);

    await act(async () => rest.resolve());

    expect(seen?.data?.map((file) => file.label)).toEqual(["a.ts", "src/", "b.ts"]);
    await act(async () => root.unmount());
  });
});
