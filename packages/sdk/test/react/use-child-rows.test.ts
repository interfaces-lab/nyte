import { expect, test } from "vitest";
import type { ChatsRow } from "../../src/server/client.ts";
import { childRows } from "../../src/react/use-child-rows.ts";

test("live children lie over the listed ones, oldest first", () => {
  const row = (id: string, created: string, title = id): ChatsRow => ({
    id,
    title,
    created_at: created,
    updated_at: created,
    sequence: "1",
  });

  expect(
    childRows([row("b", "2"), row("a", "1")], [row("b", "2", "renamed"), row("c", "3")]).map(
      (entry) => entry.title,
    ),
  ).toEqual(["a", "renamed", "c"]);
});
