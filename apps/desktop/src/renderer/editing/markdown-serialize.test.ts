import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { expect, test } from "vitest";
import { parseMarkdown } from "./markdown-parse.ts";
import { markdownExtensions } from "./markdown-schema.ts";
import { markdownOrigin, serializeMarkdown } from "./markdown-serialize.ts";

const schema = getSchema(markdownExtensions);

const source = [
  "| Column | Value |",
  "| ------ | ----: |",
  "| alpha  |     1 |",
  "| beta   |     2 |",
  "",
].join("\n");

test.each([
  ["stays within its column", "x", "| alpha  |    1x |"],
  ["grows past its column", " and a much longer value", "| alpha  | 1 and a much longer value |"],
])("an edited aligned table cell that %s is saved", (_, typed, row) => {
  const parsed = parseMarkdown(source);
  const doc = schema.nodeFromJSON(parsed.content);
  const origin = markdownOrigin(doc, parsed.layout);
  let end = -1;

  doc.descendants((node, position) => {
    if (node.type.name === "tableCell" && node.textContent === "1") {
      end = position + node.nodeSize - 1;
    }
  });
  const edited = EditorState.create({ doc }).tr.insertText(typed, end).doc;

  const saved = serializeMarkdown(edited, origin);

  expect(saved).toEqual(source.replace("| alpha  |     1 |", row));
  const cells: string[] = [];

  schema.nodeFromJSON(parseMarkdown(saved).content).descendants((node) => {
    if (node.type.name === "tableCell") cells.push(node.textContent);
  });
  expect(cells).toEqual(["alpha", `1${typed}`, "beta", "2"]);
});

function typed(text: string, more: string): string {
  const parsed = parseMarkdown(text);
  const doc = schema.nodeFromJSON(parsed.content);
  const edited = EditorState.create({ doc }).tr.insertText(more, doc.content.size - 1).doc;

  return serializeMarkdown(edited, markdownOrigin(doc, parsed.layout));
}

test.each([
  ["\\* foo\n", "x", "\\* foox\n"],
  ["## Learn C\n", " #", "## Learn C \\#\n"],
  ["## Learn C\n", "#", "## Learn C#\n"],
])("%j with %j typed at its end reads back as it was typed", (text, more, saved) => {
  expect(typed(text, more)).toBe(saved);
  const [before, after] = [text, saved].map((source) =>
    schema.nodeFromJSON(parseMarkdown(source).content),
  );

  expect(after?.firstChild?.type).toBe(before?.firstChild?.type);
  expect(after?.textContent).toBe(`${before?.textContent ?? ""}${more}`);
});

test("a link goes to the first of two definitions of its reference", () => {
  const { content } = parseMarkdown(
    "[docs][a]\n\n[a]: https://one.example\n\n[a]: https://two.example\n",
  );
  const links: unknown[] = [];

  schema.nodeFromJSON(content).descendants((node) => {
    for (const mark of node.marks) links.push(mark.attrs["href"]);
  });
  expect(links).toEqual(["https://one.example"]);
});
