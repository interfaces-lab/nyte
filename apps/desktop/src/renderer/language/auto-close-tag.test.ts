import type { Connection } from "@nyte-ai/sdk/connect";
import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import { describe, expect, test } from "vitest";
import {
  applyAutoInsert,
  closingTagPosition,
  parseAutoInsert,
  requestAutoInsert,
  TagCloser,
} from "./auto-close-tag.ts";
import type { AutoInsertEdit } from "./auto-close-tag.ts";
import { fakeEditor } from "../editing/fake-editor.ts";

const typed = (offset: number, text: string) => ({ start: offset, end: offset, text });

const TSC_CLOSES_DIV = {
  _vs_textEditFormat: 2,
  _vs_textEdit: {
    range: { start: { line: 0, character: 15 }, end: { line: 0, character: 15 } },
    newText: "$0</div>",
  },
};

describe("closing JSX tags", () => {
  test("asks after a `>` typed in a .tsx or .jsx file, at the caret after it", () => {
    const document = new TextDocument("file:///repo/a.tsx", "const a = <div>;\n<p>\n");

    expect(closingTagPosition("src/view.tsx", [typed(14, ">")], document)).toEqual({
      line: 0,
      character: 15,
    });
    expect(closingTagPosition("src/view.JSX", [typed(19, ">")], document)).toEqual({
      line: 1,
      character: 3,
    });
    expect(closingTagPosition("src/view.ts", [typed(14, ">")], document)).toBeUndefined();
    expect(closingTagPosition("src/view.tsx", [typed(14, "x")], document)).toBeUndefined();
    expect(
      closingTagPosition("src/view.tsx", [typed(14, ">"), typed(19, ">")], document),
    ).toBeUndefined();
  });

  test("reads tsc's answer, and nothing from a null one", () => {
    expect(parseAutoInsert(TSC_CLOSES_DIV)).toEqual({
      range: { start: { line: 0, character: 15 }, end: { line: 0, character: 15 } },
      newText: "$0</div>",
      snippet: true,
    });
    expect(parseAutoInsert(null)).toBeUndefined();
    expect(parseAutoInsert({ _vs_textEdit: { newText: "</div>" } })).toBeUndefined();
  });

  test("sends textDocument/_vs_onAutoInsert with the params tsc reads", async () => {
    const calls: unknown[] = [];
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the request makes
    const connection = {
      call: (method: string, params: unknown) => {
        calls.push({ method, params });
        return Promise.resolve({ result: TSC_CLOSES_DIV });
      },
    } as unknown as Connection;

    const edit = await requestAutoInsert({
      connection,
      folder: "/repo",
      path: "src/view.tsx",
      line: 0,
      character: 15,
      typed: ">",
      tabSize: 2,
      insertSpaces: true,
    });

    expect(edit?.newText).toBe("$0</div>");
    expect(calls).toEqual([
      {
        method: "language.request",
        params: {
          folder: "/repo",
          path: "src/view.tsx",
          method: "textDocument/_vs_onAutoInsert",
          params: {
            _vs_textDocument: { uri: "file:///repo/src/view.tsx" },
            _vs_position: { line: 0, character: 15 },
            _vs_ch: ">",
            _vs_options: { tabSize: 2, insertSpaces: true },
          },
        },
      },
    ]);
  });

  test("inserts the closing tag with the caret between the tags", () => {
    const { editor, document } = fakeEditor("const a = <div>;\n");
    const edit = parseAutoInsert(TSC_CLOSES_DIV);

    if (edit === undefined) throw new Error("no edit");
    applyAutoInsert(editor, edit);
    expect(document.getText()).toBe("const a = <div></div>;\n");
    expect(editor.getViewState().selections).toEqual([
      {
        start: { line: 0, character: 15 },
        end: { line: 0, character: 15 },
        direction: 0,
      },
    ]);
  });

  test("puts the caret after plain text with no $0", () => {
    const { editor, document } = fakeEditor("<p>\n");

    applyAutoInsert(editor, {
      range: { start: { line: 0, character: 3 }, end: { line: 0, character: 3 } },
      newText: "</p>",
      snippet: false,
    });
    expect(document.getText()).toBe("<p></p>\n");
    expect(editor.getViewState().selections?.[0]?.end).toEqual({ line: 0, character: 7 });
  });
});

describe("TagCloser", () => {
  function closer(text: string, path = "src/view.tsx") {
    const fake = fakeEditor(text);
    const answer = Promise.withResolvers<AutoInsertEdit | undefined>();
    const asked: unknown[] = [];
    const tags = new TagCloser({
      path,
      editor: () => fake.editor,
      caret: () => fake.editor.getViewState().selections?.[0]?.end,
      request: (position, options) => {
        asked.push({ position, options });
        return answer.promise;
      },
      apply: (insert) => insert(),
    });
    const type = (offset: number): void => {
      fake.editor.applyEdits([
        {
          range: { start: fake.document.positionAt(offset), end: fake.document.positionAt(offset) },
          newText: ">",
        },
      ]);
      const caret = fake.document.positionAt(offset + 1);

      fake.editor.setSelections([{ start: caret, end: caret, direction: "none" }]);
      tags.edited([typed(offset, ">")]);
    };

    return { ...fake, answer, asked, tags, type };
  }

  test("inserts the closing tag tsc answers after `>`, with the caret between the tags", async () => {
    const view = closer("const a = <div;\n");

    view.type(14);
    expect(view.asked).toEqual([
      {
        position: { line: 0, character: 15 },
        options: { typed: ">", tabSize: 2, insertSpaces: true },
      },
    ]);
    view.answer.resolve(parseAutoInsert(TSC_CLOSES_DIV));
    await view.answer.promise;
    await Promise.resolve();
    expect(view.document.getText()).toBe("const a = <div></div>;\n");
    expect(view.editor.getViewState().selections?.[0]?.end).toEqual({ line: 0, character: 15 });
  });

  test("drops an answer that comes after the user typed on", async () => {
    const view = closer("const a = <div;\n");

    view.type(14);
    view.editor.applyEdits([
      {
        range: { start: { line: 0, character: 15 }, end: { line: 0, character: 15 } },
        newText: "x",
      },
    ]);
    view.tags.edited([typed(15, "x")]);
    view.answer.resolve(parseAutoInsert(TSC_CLOSES_DIV));
    await view.answer.promise;
    await Promise.resolve();
    expect(view.document.getText()).toBe("const a = <div>x;\n");
  });

  test("doesn't ask in a file that isn't JSX", () => {
    const view = closer("a<b;\n", "src/a.ts");

    view.type(3);
    expect(view.asked).toEqual([]);
  });
});
