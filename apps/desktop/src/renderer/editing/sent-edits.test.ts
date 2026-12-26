import type { EditorChange } from "@nyte-ai/ui/diffs/edit";
import { expect, test } from "vitest";
import { createDocumentSession } from "./document-session.ts";
import { FakeDocument, fakeLink, idle } from "./fake-documents.ts";
import { fakeEditor } from "./fake-editor.ts";
import { withLineBreak } from "./line-breaks.ts";
import { replaceContents } from "./outside-edits.ts";
import { checkRandomly } from "./random-texts.ts";
import { documentEdits, editedText } from "./remote-edits.ts";

const LINES = [
  "",
  "a",
  "b",
  "a b",
  "😀",
  "é😀é",
  "-- a",
  "++ b",
  "@@ -1 +1 @@",
  String.raw`\ No newline at end of file`,
  " a",
  "\u2028",
] as const;
type Breaks = readonly [string, ...string[]];

const BREAKS: readonly [Breaks, ...Breaks[]] = [
  ["\n"],
  ["\r\n"],
  ["\r"],
  ["\n", "\r\n"],
  ["\n", "\r\n", "\r"],
];

type Random = Parameters<Parameters<typeof checkRandomly>[1]>[0];

function randomPair(random: Random): readonly [string, string] {
  const line = (): string => random.pick(LINES);
  const join = (lines: readonly string[], breaks: Breaks): string =>
    lines.map((each, at) => (at === 0 ? each : random.pick(breaks) + each)).join("");
  const breaks = random.pick(BREAKS);
  const from = random.edited([], line, 4);
  const to = random.edited(from, line);

  return [join(from, breaks), join(to, random.below(8) === 0 ? random.pick(BREAKS) : breaks)];
}

test.each([
  ["a line above and one below a file without a last line break", "one", "above\none\nbelow"],
  ["the same with Windows line breaks", "one", "above\r\none\r\nbelow"],
  ["lone CR line breaks", "a\rb\rc", "a\rB\rc"],
  ["a CR that ends the text", "a\r\nb", "a\r"],
  ["a line gone from the end", "a\nb", "a"],
  ["from an empty text", "", "a\nb\n"],
  ["to an empty text", "a\nb\n", ""],
  ["only the last line break", "a", "a\n"],
])("the server makes the text of what it is sent: %s", (_name, from, to) => {
  expect(editedText(from, documentEdits(from, to))).toBe(to);
});

test("the server makes any text of what it is sent, and the editor any text it is given", async () => {
  await checkRandomly({ seed: 1, rounds: 4000 }, (random, note) => {
    const [from, to] = randomPair(random);
    const { editor, document } = fakeEditor(withLineBreak(from, "\n"));

    note({ from, to });
    note({ edits: documentEdits(from, to) });
    expect(editedText(from, documentEdits(from, to))).toBe(to);
    replaceContents(editor, to);
    expect(document.getText()).toBe(withLineBreak(to, "\n"));
  });
});

const splitRaw = (text: string): readonly string[] =>
  text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/gu) ?? [];

async function openTyping(file: string) {
  const server = new FakeDocument(file, "monday");
  let changed: (changes: readonly EditorChange[]) => void = () => undefined;
  const { editor, document, undo } = fakeEditor(file, { onChange: (changes) => changed(changes) });
  const session = createDocumentSession({
    connection: fakeLink(server).connection,
    folder: "/repo",
    path: "a.ts",
    editor: () => editor,
    onReady: () => undefined,
    onError: () => undefined,
    onState: () => undefined,
  });
  const stop = session.start();

  await idle();
  changed = (changes) => session.edited(changes);

  return { server, editor, document, undo, session, stop };
}

test("an edit leaves the line breaks of the lines it doesn't touch as they are", async () => {
  await checkRandomly({ seed: 5, rounds: 500 }, async (random, note) => {
    const [file] = randomPair(random);
    const { server, editor, document, session, stop } = await openTyping(file);
    const [from = 0, to = 0] = [random.below(20), random.below(20)].toSorted(
      (one, two) => one - two,
    );
    const [start, end] = [document.positionAt(from), document.positionAt(to)];
    const typed = random.pick(["x", "", "\n", "p\nq"]);
    const lines = splitRaw(file);

    note({ file, start, end, typed });
    editor.applyEdits([{ range: { start, end }, newText: typed }]);
    await idle();
    note({ sent: server.text });
    const besideCr = lines[start.line - 1]?.endsWith("\r") ?? false;
    const above = lines.slice(0, start.line - (besideCr ? 1 : 0)).join("");
    const below = lines.slice(end.line + 1).join("");

    expect(server.text.startsWith(above)).toBe(true);
    expect(server.text.endsWith(below)).toBe(true);
    expect(server.text).toBe(session.text());
    expect(withLineBreak(server.text, "\n")).toBe(withLineBreak(document.getText(), "\n"));
    stop();
    await idle();
  });
});

test.each([
  ["a letter", { line: 1, character: 1 }, "x", "a\r\nbx\nc\r\nd\n"],
  ["a line break in a line with CRLF", { line: 0, character: 1 }, "\n", "a\r\n\r\nb\nc\r\nd\n"],
  ["a line break in a line with LF", { line: 1, character: 0 }, "\n", "a\r\n\nb\nc\r\nd\n"],
  ["a line at the end", { line: 4, character: 0 }, "e\n", "a\r\nb\nc\r\nd\ne\n"],
])("%s typed in a file with CRLF and LF changes its line alone", async (_name, at, typed, text) => {
  const { server, editor, stop } = await openTyping("a\r\nb\nc\r\nd\n");

  editor.applyEdits([{ range: { start: at, end: at }, newText: typed }]);
  await idle();
  expect(server.text).toBe(text);
  stop();
});

test.each([
  ["what was between them goes", "a\rb\nc", [1, 0], [1, 1], "", "a\n\nc"],
  ["a line break is typed between them", "a\rb\n\nc", [1, 0], [1, 1], "\n", "a\n\n\n\nc"],
])(
  "a lone CR and the LF after it stay two line breaks when %s",
  async (_name, file, [line, character], [endLine, endCharacter], typed, text) => {
    const { server, editor, document, stop } = await openTyping(file);

    editor.applyEdits([
      {
        range: { start: { line, character }, end: { line: endLine, character: endCharacter } },
        newText: typed,
      },
    ]);
    await idle();
    expect(withLineBreak(server.text, "\n")).toBe(withLineBreak(document.getText(), "\n"));
    expect(server.text).toBe(text);
    stop();
  },
);

test("typing in the editor gives the server the editor's text, whatever its line breaks", async () => {
  await checkRandomly({ seed: 2, rounds: 500 }, async (random, note) => {
    const [file, theirs] = randomPair(random);
    const typed: object[] = [];
    const { server, editor, document, session, stop } = await openTyping(file);

    note({ file, theirs, typed });
    expect(session.text()).toBe(file);

    for (let edit = 0; edit < 4; edit += 1) {
      if (random.below(4) === 0) {
        await idle();
        server.typedElsewhere(theirs);
        typed.push({ elsewhere: true });
        await idle();
        expect(session.text()).toBe(server.text);
        expect(withLineBreak(document.getText(), "\n")).toBe(withLineBreak(theirs, "\n"));
      }
      const ends = Array.from({ length: random.below(3) === 0 ? 4 : 2 }, () => random.below(12));
      const shown = withLineBreak(document.getText(), "\n");
      const whole = (offset: number): number =>
        ends.length > 2 && (shown.codePointAt(offset - 1) ?? 0) > 0xff_ff ? offset - 1 : offset;
      const [start = 0, end = 0, from, to] = ends.map(whole).toSorted((one, two) => one - two);
      const change = (first: number, last: number) => ({
        range: { start: document.positionAt(first), end: document.positionAt(last) },
        newText: random.pick(["x", "", "\n", "😀", "p\r\nq", "\ny\n"]),
      });

      const edits = [
        change(start, end),
        ...(from === undefined || to === undefined ? [] : [change(from, to)]),
      ];

      typed.push(...edits);
      editor.applyEdits(edits);
      if (random.below(2) === 0) await idle();
    }
    await idle();
    expect(server.text).toBe(session.text());
    expect(withLineBreak(server.text, "\n")).toBe(withLineBreak(document.getText(), "\n"));
    stop();
    await idle();
  });
});

test("one undo after a merge gives the server the text from before it, so it knows the conflict", async () => {
  await checkRandomly({ seed: 7, rounds: 300 }, async (random, note) => {
    const [file, merged] = randomPair(random);
    const { server, editor, document, undo, session, stop } = await openTyping(file);

    editor.applyEdits([
      { range: { start: document.positionAt(0), end: document.positionAt(0) }, newText: "mine" },
    ]);
    await idle();
    const before = server.text;

    note({ file, before, merged });
    server.typedElsewhere(merged);
    await idle();
    expect(session.text()).toBe(merged);
    if (withLineBreak(before, "\n") !== withLineBreak(merged, "\n")) undo();
    await idle();
    expect(withLineBreak(server.text, "\n")).toBe(withLineBreak(before, "\n"));
    stop();
    await idle();
  });
});
