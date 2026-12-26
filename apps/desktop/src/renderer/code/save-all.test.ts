import type { Connection } from "@nyte-ai/sdk/connect";
import { expect, test } from "vitest";
import { documentSlotKey } from "./cursors.ts";
import { saveAll } from "./save-all.ts";

test("every unsaved file is saved once, also one that no tab shows, and a deleted one stays deleted", async () => {
  const saved: unknown[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the two calls it makes
  const connection = {
    supports: () => true,
    call: (method: string, params: unknown) => {
      if (method === "documents.save") saved.push(params);

      return Promise.resolve({
        documents: ["a.ts", "closed.ts", "clean.ts", "gone.ts", "shown-gone.ts"].map((path) => ({
          path,
          disk: path.endsWith("gone.ts") ? "absent" : "1",
          dirty: path !== "clean.ts",
        })),
      });
    },
  } as unknown as Connection;
  const document = (path: string, unsaved: boolean, deleted = false) => ({
    unsaved: () => unsaved,
    deleted: () => deleted,
    ask: {
      save: () => {
        saved.push(path);

        return Promise.resolve();
      },
    },
  });

  await saveAll({
    connection,
    folder: "/repo",
    opened: new Map([
      [documentSlotKey("left", "a.ts"), document("a.ts", true)],
      [documentSlotKey("right", "a.ts"), document("a.ts", true)],
      [documentSlotKey("left", "b.ts"), document("b.ts", false)],
      [documentSlotKey("left", "shown-gone.ts"), document("shown-gone.ts", true, true)],
    ]),
  });
  expect(saved).toEqual(["a.ts", { folder: "/repo", path: "closed.ts" }]);
});
