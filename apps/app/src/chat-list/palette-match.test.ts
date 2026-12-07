import { expect, test } from "vitest";
import { labelRank, matchesWords } from "./palette-match.ts";

test("a label that starts with the query outranks one that only contains it", () => {
  expect(labelRank("New Chat", " new")).toBe(0);
  expect(labelRank("Toggle Terminal", "term")).toBe(1);
  expect(labelRank("Providers", "anthropic")).toBe(2);
});

test("query words match across label, keywords and group in any order", () => {
  const appearance = ["Appearance", "theme color interface", "settings"];

  expect(matchesWords(appearance, "settings appear")).toBe(true);
  expect(matchesWords(appearance, "THEME")).toBe(true);
  expect(matchesWords(appearance, "")).toBe(true);
  expect(matchesWords(appearance, "dark theme")).toBe(false);
});
