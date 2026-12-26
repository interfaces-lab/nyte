import { getSchema } from "@tiptap/core";
import { expect, test } from "vitest";
import { findHeading } from "./heading-anchors.ts";
import { parseMarkdown } from "./markdown-parse.ts";
import { markdownExtensions } from "./markdown-schema.ts";

test("a link to a heading finds it by its anchor, and a repeated heading by its number", () => {
  const doc = getSchema(markdownExtensions).nodeFromJSON(
    parseMarkdown("# What's new?\n\nOne\n\n## Set up\n\n## Set up\n").content,
  );
  const title = (link: string): string | undefined => {
    const at = findHeading(doc, link);

    return at === undefined ? undefined : `${String(at)} ${doc.nodeAt(at)?.textContent ?? ""}`;
  };

  expect(title("#whats-new")).toBe("0 What's new?");
  expect(title("#set-up")).toBe("18 Set up");
  expect(title("#set-up-1")).toBe("26 Set up");
  expect(title("#gone")).toBeUndefined();
});
