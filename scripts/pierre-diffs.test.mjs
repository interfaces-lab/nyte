import assert from "node:assert/strict";
import { test } from "node:test";

const editor = new URL("../packages/ui/node_modules/@pierre/diffs/dist/editor/", import.meta.url);

const { applyTextChangeToSelections, resolveTypedPair } = await import(
  new URL("selection.js", editor)
);

const { TextDocument } = await import(new URL("textDocument.js", editor));

const FIX = "Fix patches/@pierre__diffs@1.7.3.patch.";

function open(language, marked) {
  const at = marked.indexOf("|");
  const before = marked.slice(0, at).split("\n");
  const caret = { line: before.length - 1, character: before.at(-1).length };

  return {
    at,
    document: new TextDocument("file:///typed", marked.replace("|", ""), language),
    selections: [{ start: caret, end: caret, direction: 0 }],
  };
}

for (const [language, marked, want] of [
  ["html", '<div class="a| b">', '<div class="a\nb">'],
  ["json", '{ "a": "one| two" }', '{ "a": "one\ntwo" }'],
  ["markdown", 'He said "one| two"', 'He said "one\ntwo"'],
  ["tsx", '<a className="a| b" />', '<a className="a\nb" />'],
  ["typescript", 'const a = "one| two";', 'const a = "one" +\n  " two";'],
  ["markdown", "See https://x.y for |more", "See https://x.y for \nmore"],
  ["text", "See https://x.y for |more", "See https://x.y for \nmore"],
  ["scss", "a: url(https://x.y) |b", "a: url(https://x.y) \nb"],
  ["typescript", "a(); // one |two", "a(); // one \n// two"],
  ["typescript", 'a("http://x"); // one |two', 'a("http://x"); // one \n// two'],
]) {
  void test(`Enter in ${language}: ${marked}`, () => {
    const { at, document, selections } = open(language, marked);
    const change = { start: at, end: at, text: "\n" };

    applyTextChangeToSelections(document, selections, change, undefined, 2, false, "  ");
    assert.equal(document.getText(), want, FIX);
  });
}

for (const [language, marked, typed, want] of [
  ["markdown", "I don|", "'", undefined],
  ["text", "6|", '"', undefined],
  ["markdown", "I don't say |", "(", "pair"],
  ["markdown", "See https://x.y |", "(", "pair"],
  ["python", "f|", '"', "pair"],
  ["typescript", "a = |", "'", "pair"],
  ["typescript", "html|", "`", "pair"],
  ["typescript", "a // |", "(", undefined],
]) {
  void test(`${typed} in ${language}: ${marked}`, () => {
    const { document, selections } = open(language, marked);

    assert.equal(resolveTypedPair(document, selections, typed)?.kind, want, FIX);
  });
}
