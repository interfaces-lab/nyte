import { expect, test } from "vitest";
import { parseLayout } from "./stored.ts";

const codec = (value: unknown): string | undefined =>
  typeof value === "object" && value !== null && "note" in value && typeof value.note === "string"
    ? value.note
    : undefined;

test("a pane whose content no longer parses drops, and its split closes around it", () => {
  const value = {
    root: {
      kind: "split",
      id: "s",
      direction: "row",
      children: [
        { node: { kind: "pane", id: "a", content: { note: "a" } }, size: 1 },
        { node: { kind: "pane", id: "b", content: { note: 7 } }, size: 1 },
      ],
    },
    focus: ["b", "a"],
  };

  expect(parseLayout(value, codec)).toEqual({
    root: { kind: "pane", id: "a", content: "a" },
    focus: ["a"],
    zoom: null,
  });
});

test.each([
  { name: "not an object", value: "layout" },
  { name: "no root", value: { focus: [] } },
  {
    name: "a pane with no ID",
    value: { root: { kind: "pane", content: { note: "a" } }, focus: [] },
  },
  {
    name: "a pane whose content is gone",
    value: { root: { kind: "pane", id: "a", content: null }, focus: ["a"] },
  },
])("$name restores to nothing", ({ value }) => {
  expect(parseLayout(value, codec)).toBeUndefined();
});

test("a reused ID drops the second node, sizes must be positive, and an unknown focus falls back", () => {
  const value = {
    root: {
      kind: "split",
      id: "s",
      direction: "row",
      children: [
        { node: { kind: "pane", id: "a", content: { note: "a" } }, size: 1 },
        { node: { kind: "pane", id: "a", content: { note: "again" } }, size: 1 },
        { node: { kind: "pane", id: "b", content: { note: "b" } }, size: -2 },
        {
          node: { kind: "pane", id: "c", content: { note: "c" } },
          size: { px: 200 },
          collapsed: true,
        },
      ],
    },
    focus: ["gone"],
  };

  expect(parseLayout(value, codec)).toEqual({
    root: {
      kind: "split",
      id: "s",
      direction: "row",
      children: [
        { node: { kind: "pane", id: "a", content: "a" }, size: 1 },
        { node: { kind: "pane", id: "c", content: "c" }, size: { px: 200 }, collapsed: true },
      ],
    },
    focus: ["a", "c"],
    zoom: null,
  });
});
