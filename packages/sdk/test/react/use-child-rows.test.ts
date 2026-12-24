// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Document } from "happy-dom";
import type { ChatsRow } from "../../src/server/client.ts";
import { childRows, useChildRows } from "../../src/react/use-child-rows.ts";

declare const document: Document;

const row = (id: string, created: string, extra: Partial<ChatsRow> = {}): ChatsRow => ({
  id,
  title: id,
  created_at: created,
  updated_at: created,
  sequence: "1",
  ...extra,
});

test("live children lie over the listed ones, oldest first", () => {
  expect(
    childRows(
      [row("b", "2"), row("a", "1")],
      [row("b", "2", { title: "renamed" }), row("c", "3")],
    ).map((entry) => entry.title),
  ).toEqual(["a", "renamed", "c"]);
});

test("the children are read again when one ends, not when they change places", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const parent = row("parent", "1");
  const reader = row("reader", "2", { parent: "parent", status: "running" });
  const writer = row("writer", "3", { parent: "parent", status: "running" });
  const list = vi.fn(async () => [reader, writer]);
  const root = createRoot(document.createElement("div"));
  const Family = ({ live }: { live: readonly ChatsRow[] }) => {
    useChildRows(live, "parent", list);

    return null;
  };
  const show = (...live: readonly ChatsRow[]) =>
    act(async () => root.render(createElement(Family, { live })));

  await show(parent, reader, writer);
  await show(parent, writer, reader);
  expect(list).toHaveBeenCalledTimes(1);

  await show(parent, writer);
  expect(list).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
});
