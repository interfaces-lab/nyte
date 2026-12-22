import { expect, test } from "vitest";
import {
  messageParts,
  referenceLabel,
  referenceText,
  referenceTitle,
} from "./message-references.ts";
import type { ExcerptReference } from "./message-references.ts";

const URL = "https://a.test/";

const browser = (
  source: Partial<Extract<ExcerptReference["source"], { readonly kind: "browser" }>>,
): ExcerptReference => ({
  kind: "excerpt",
  source: { kind: "browser", url: URL, selector: "main > #go", ...source },
  text: "words",
});

const AREA = { x: 0, y: 0, width: 320, height: 200 };

test.each([
  ["an element", browser({}), "#go", `main > #go on ${URL}`],
  [
    "an area",
    browser({ region: AREA }),
    "Area 320 × 200",
    `Area 320 × 200 at main > #go on ${URL}`,
  ],
  [
    "a commented element",
    browser({ comment: "Blue" }),
    "Comment · #go",
    `Comment on main > #go on ${URL}`,
  ],
  ["the page", browser({ part: "page", region: AREA }), "Page", URL],
  ["the console", browser({ part: "console" }), "Console", `Console of ${URL}`],
])("%s of a page names itself in the chat and is read back whole", (_, reference, label, title) => {
  expect(referenceLabel(reference)).toBe(label);
  expect(referenceTitle(reference)).toBe(title);
  expect(messageParts(`See ${referenceText(reference)} now`, { complete: true })).toMatchObject([
    { kind: "text", text: "See " },
    { kind: "reference", reference },
    { kind: "text", text: " now" },
  ]);
});
