import type { EditorChange, TextEdit } from "@nyte-ai/ui/diffs/edit";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AutoInsertEdit } from "./auto-close-tag.ts";
import { fakeEditor } from "../editing/fake-editor.ts";
import { EditingAssists } from "./editing-assists.ts";
import type { DocumentHighlightItem, LinkedEditingRanges } from "./lsp-features.ts";
import type { LspPosition } from "./lsp.ts";
import { parseSnippet, SnippetSession } from "./snippet.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(
  text: string,
  path: string,
  answers: {
    readonly highlights?: readonly DocumentHighlightItem[];
    readonly linked?: LinkedEditingRanges;
    readonly autoInsert?: AutoInsertEdit;
  } = {},
) {
  const asked: { kind: string; position: LspPosition }[] = [];
  const late: { assists?: EditingAssists } = {};
  const fake = fakeEditor(text, {
    onChange: (changes) => late.assists?.edited(changes, false),
    onSelectionChange: () => late.assists?.caretMoved(),
  });
  const made = new EditingAssists({
    path,
    editor: () => fake.editor,
    highlights: (position) => {
      asked.push({ kind: "highlights", position });
      return Promise.resolve(answers.highlights ?? []);
    },
    linkedRanges: (position) => {
      asked.push({ kind: "linked", position });
      return Promise.resolve(answers.linked);
    },
    autoInsert: (position) => {
      asked.push({ kind: "autoInsert", position });
      return Promise.resolve(answers.autoInsert);
    },
  });
  late.assists = made;
  const caret = (line: number, character: number): void =>
    fake.editor.setSelections([
      { start: { line, character }, end: { line, character }, direction: "none" },
    ]);
  const typed = (edit: TextEdit, after: LspPosition): void => {
    const document = fake.document;
    const changes: EditorChange[] = document.resolveEdits([edit]).map((resolved) => ({
      ...resolved,
      range: { start: document.positionAt(resolved.start), end: document.positionAt(resolved.end) },
    }));

    document.applyEdits([edit]);
    caret(after.line, after.character);
    made.edited(changes, false);
  };

  return { ...fake, assists: made, asked, caret, typed };
}

describe("linked editing", () => {
  const tag = (start: number, end: number) => ({
    start: { line: 0, character: start },
    end: { line: 0, character: end },
  });

  test("renames the closing JSX tag as the opening one is typed", async () => {
    const view = setup("<div><span>hi</span></div>", "src/view.tsx", {
      linked: { ranges: [tag(1, 4), tag(22, 25)], wordPattern: /^[a-z]*$/u },
    });

    view.caret(0, 4);
    await vi.advanceTimersByTimeAsync(100);
    expect(view.asked).toContainEqual({ kind: "linked", position: { line: 0, character: 4 } });

    view.typed({ range: tag(4, 4), newText: "x" }, { line: 0, character: 5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.document.getText()).toBe("<divx><span>hi</span></divx>");

    view.typed({ range: tag(1, 5), newText: "" }, { line: 0, character: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.document.getText()).toBe("<><span>hi</span></>");

    view.typed({ range: tag(1, 1), newText: "p" }, { line: 0, character: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.document.getText()).toBe("<p><span>hi</span></p>");
  });

  test("stops mirroring once the tag name stops matching the word pattern", async () => {
    const view = setup("<div></div>", "src/view.tsx", {
      linked: { ranges: [tag(1, 4), tag(7, 10)], wordPattern: /^[a-z]*$/u },
    });

    view.caret(0, 4);
    await vi.advanceTimersByTimeAsync(100);
    view.typed({ range: tag(4, 4), newText: " " }, { line: 0, character: 5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.document.getText()).toBe("<div ></div>");
  });

  test("asks only in markup files with the caret in a tag name", async () => {
    const script = setup("const a = b < c;", "src/math.ts");

    script.caret(0, 13);
    await vi.advanceTimersByTimeAsync(100);
    expect(script.asked.filter((entry) => entry.kind === "linked")).toEqual([]);

    const markup = setup("<div>text</div>", "src/view.tsx");

    markup.caret(0, 8);
    await vi.advanceTimersByTimeAsync(100);
    expect(markup.asked.filter((entry) => entry.kind === "linked")).toEqual([]);
  });
});

describe("closing JSX tags", () => {
  test("closes the tag after a typed `>` as the editor's own edit, and not after one an edit made", async () => {
    const view = setup("<div\n", "src/view.tsx", {
      autoInsert: {
        range: { start: { line: 0, character: 5 }, end: { line: 0, character: 5 } },
        newText: "$0</div>",
        snippet: true,
      },
    });
    const at = { line: 0, character: 4 };
    const applying: boolean[] = [];
    const onEdit = view.assists.edited.bind(view.assists);

    view.assists.edited = (changes, programmatic) => {
      applying.push(view.assists.applying);
      onEdit(changes, programmatic);
    };
    view.typed({ range: { start: at, end: at }, newText: ">" }, { line: 0, character: 5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.document.getText()).toBe("<div></div>\n");
    expect(view.asked.filter((entry) => entry.kind === "autoInsert")).toEqual([
      { kind: "autoInsert", position: { line: 0, character: 5 } },
    ]);

    const before = view.asked.length;

    view.assists.edited([{ start: 4, end: 4, text: ">" }], true);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.asked.slice(before).filter((entry) => entry.kind === "autoInsert")).toEqual([]);
    expect(applying).toEqual([false, true, false]);
  });
});

describe("snippet sessions", () => {
  const start = (view: ReturnType<typeof setup>, source: string) => {
    const { text, stops } = parseSnippet(source);
    const top = { line: 0, character: 0 };

    view.editor.applyEdits([{ range: { start: top, end: top }, newText: text }]);
    view.assists.startSnippet(new SnippetSession(stops, text.length));
    view.assists.moveSnippet(-1);
  };

  test("ends when the user types outside the active stop or moves the caret away", () => {
    const view = setup("x;\nnext\n", "src/a.ts");

    start(view, "pick(${1:a}, ${2:b})");
    view.typed(
      { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, newText: "!" },
      { line: 1, character: 1 },
    );
    expect(view.assists.snippetActive).toBe(false);

    start(view, "f(${1:a})");
    expect(view.assists.snippetActive).toBe(true);
    view.caret(2, 0);
    expect(view.assists.snippetActive).toBe(false);
  });
});

describe("document highlights", () => {
  test("asks once the caret rests on a word, and not when it rests between words", async () => {
    const view = setup("let count = count + 1;", "src/a.ts", {
      highlights: [
        {
          range: { start: { line: 0, character: 4 }, end: { line: 0, character: 9 } },
          kind: "write",
        },
      ],
    });

    view.caret(0, 6);
    view.caret(0, 7);
    await vi.advanceTimersByTimeAsync(300);
    expect(view.asked.filter((entry) => entry.kind === "highlights")).toEqual([
      { kind: "highlights", position: { line: 0, character: 7 } },
    ]);

    view.caret(0, 11);
    await vi.advanceTimersByTimeAsync(300);
    expect(view.asked.filter((entry) => entry.kind === "highlights")).toHaveLength(1);
  });
});
