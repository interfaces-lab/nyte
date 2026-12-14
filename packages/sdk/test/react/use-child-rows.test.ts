import { expect, test } from "vitest";
import type { ChatsRow } from "../../src/server/client.ts";
import { childRows, familyRows } from "../../src/react/use-child-rows.ts";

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

test("a live row joins the family when the chat that started it is in it, however deep", () => {
  const row = (id: string, parent: string, title = id): ChatsRow => ({
    id,
    parent,
    title,
    created_at: id,
    updated_at: id,
    sequence: "1",
  });
  const live = [
    row("d", "c"),
    row("c", "a"),
    row("a", "root", "working"),
    row("x", "elsewhere"),
    { ...row("root", "root"), parent: undefined },
  ];

  expect(
    familyRows([row("a", "root"), row("b", "a")], live, "root").map((entry) => entry.title),
  ).toEqual(["working", "b", "c", "d"]);
});
