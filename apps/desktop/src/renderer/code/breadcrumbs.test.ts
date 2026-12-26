import { expect, test } from "vitest";
import { directoryEntries } from "./breadcrumbs.tsx";

test("a crumb's menu holds the file in front however many are beside it, and counts the rest", () => {
  const files = Array.from(
    { length: 450 },
    (_, index) => `src/file-${String(index).padStart(3, "0")}.ts`,
  );
  const menu = (current: string) => {
    const { entries, left } = directoryEntries(files, "src", current);

    return { first: entries[0]?.label, last: entries.at(-1)?.label, left };
  };

  expect(menu("src/file-000.ts")).toEqual({
    first: "file-000.ts",
    last: "file-199.ts",
    left: 250,
  });
  expect(menu("src/file-300.ts")).toEqual({
    first: "file-200.ts",
    last: "file-399.ts",
    left: 250,
  });
  expect(menu("src/file-449.ts")).toMatchObject({ last: "file-449.ts", left: 250 });
  expect(directoryEntries(files.slice(0, 130), "src", "src/file-120.ts").left).toBe(0);
});
