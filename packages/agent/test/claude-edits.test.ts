import { expect, test } from "vitest";
import { readToolEdits } from "../src/harness/claude-edits.ts";

const edited = {
  new_source: "print(2)",
  cell_type: "code",
  language: "python",
  edit_mode: "replace",
  error: "",
  notebook_path: "plots.ipynb",
  original_file: "before",
  updated_file: "after",
};

test("a notebook edit is a write of the whole notebook, and a refused one is none", () => {
  expect(readToolEdits(edited, "/repo")).toEqual([
    { path: "/repo/plots.ipynb", old_text: "before", new_text: "after" },
  ]);
  expect(readToolEdits({ ...edited, error: "Cell not found" }, "/repo")).toEqual([]);
});
