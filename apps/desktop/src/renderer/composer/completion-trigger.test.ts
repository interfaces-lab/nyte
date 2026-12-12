import { expect, it } from "vitest";
import { completionTrigger } from "./completion-trigger.ts";

it("finds the mention or command around the caret", () => {
  expect(completionTrigger("look at @src/ap", 15)).toEqual({
    kind: "@",
    start: 8,
    end: 15,
    query: "src/ap",
  });
  expect(completionTrigger("plain words")).toBeUndefined();
});
