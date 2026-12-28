import type { Connection } from "@nyte-ai/sdk/connect";
import { describe, expect, test } from "vitest";
import {
  parseCallHierarchyCalls,
  parseCallHierarchyItems,
  parseInlayHints,
  parseLinkedEditingRanges,
  parseSignatureHelp,
  requestInlayHints,
  requestSignatureHelp,
} from "./lsp-features.ts";
import { applyCompletionToEditor, parseCodeActions, parseCompletionResult } from "./lsp.ts";
import { fakeEditor } from "../editing/fake-editor.ts";

function recordingConnection(answer: unknown) {
  const calls: { method: string; params: unknown; path: string }[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the requests make, answered by the test
  const connection = {
    call: (_name: string, input: { method: string; params: unknown; path: string }) => {
      calls.push({ method: input.method, params: input.params, path: input.path });
      return Promise.resolve({ result: answer });
    },
  } as unknown as Connection;

  return { connection, calls };
}

describe("parseSignatureHelp", () => {
  test("finds each parameter in its signature's label, by string or by offsets", () => {
    const help = parseSignatureHelp({
      signatures: [
        {
          label: "pick(a: number): number",
          parameters: [{ label: "a: number" }],
          activeParameter: 0,
        },
        {
          label: "pick(a: string, b: boolean): string",
          documentation: { kind: "markdown", value: "Picks **b**." },
          parameters: [{ label: [5, 14], documentation: "The value." }, { label: [16, 26] }],
        },
      ],
      activeSignature: 1,
      activeParameter: 1,
    });

    expect(help?.activeSignature).toBe(1);
    expect(help?.signatures[0]).toMatchObject({
      parameters: [{ label: "a: number", span: [5, 14] }],
      activeParameter: 0,
    });
    expect(help?.signatures[1]).toMatchObject({
      documentation: "Picks **b**.",
      parameters: [
        { label: "a: string", span: [5, 14], documentation: "The value." },
        { label: "b: boolean", span: [16, 26] },
      ],
      activeParameter: 1,
    });
  });

  test("matches repeated parameter text left to right and drops an out-of-range active parameter", () => {
    const help = parseSignatureHelp({
      signatures: [
        {
          label: "max(a: number, a2: number)",
          parameters: [{ label: "a" }, { label: "a2" }],
          activeParameter: 4,
        },
      ],
      activeSignature: 7,
    });

    expect(help?.activeSignature).toBe(0);
    expect(help?.signatures[0]?.parameters.map((parameter) => parameter.span)).toEqual([
      [4, 5],
      [15, 17],
    ]);
    expect(help?.signatures[0]?.activeParameter).toBeUndefined();
    expect(parseSignatureHelp(null)).toBeUndefined();
    expect(parseSignatureHelp({ signatures: [] })).toBeUndefined();
  });

  test("asks again with the shown help and the overload the user picked", async () => {
    const { connection, calls } = recordingConnection(null);
    const active = parseSignatureHelp({
      signatures: [{ label: "f()" }, { label: "f(x)" }],
      activeSignature: 0,
    });

    if (active === undefined) throw new Error("expected help");
    await requestSignatureHelp({
      connection,
      folder: "/repo",
      path: "a.ts",
      line: 3,
      character: 4,
      triggerKind: 3,
      active: { ...active, selected: 1 },
    });

    expect(calls[0]).toMatchObject({
      method: "textDocument/signatureHelp",
      params: {
        textDocument: { uri: "file:///repo/a.ts" },
        position: { line: 3, character: 4 },
        context: {
          triggerKind: 3,
          isRetrigger: true,
          activeSignatureHelp: { activeSignature: 1 },
        },
      },
    });
  });
});

describe("inlay hints", () => {
  test("joins a label of parts, keeps the padding, leaves out a hint without a place or text, and asks for the range given", async () => {
    const answer = [
      { position: { line: 1, character: 19 }, label: "a:", kind: 2, paddingRight: true },
      {
        position: { line: 1, character: 11 },
        label: [{ value: ": " }, { value: "number", location: { uri: "file:///lib.d.ts" } }],
        kind: 1,
        paddingLeft: true,
      },
      { position: { line: 2 }, label: "lost" },
      { position: { line: 2, character: 0 }, label: [] },
    ];
    const { connection, calls } = recordingConnection(answer);
    const range = { start: { line: 0, character: 0 }, end: { line: 3, character: 0 } };

    expect(
      await requestInlayHints({ connection, folder: "/repo", path: "src/a.ts", range }),
    ).toEqual([
      {
        position: { line: 1, character: 19 },
        label: "a:",
        paddingLeft: false,
        paddingRight: true,
      },
      {
        position: { line: 1, character: 11 },
        label: ": number",
        paddingLeft: true,
        paddingRight: false,
      },
    ]);
    expect(calls).toEqual([
      {
        method: "textDocument/inlayHint",
        params: { textDocument: { uri: "file:///repo/src/a.ts" }, range },
        path: "src/a.ts",
      },
    ]);
    expect(parseInlayHints(null)).toEqual([]);
  });
});

describe("linked ranges and call hierarchy", () => {
  test("parses linked editing ranges and their word pattern", () => {
    const linked = parseLinkedEditingRanges({
      ranges: [
        { start: { line: 1, character: 10 }, end: { line: 1, character: 13 } },
        { start: { line: 1, character: 45 }, end: { line: 1, character: 48 } },
      ],
      wordPattern: String.raw`[a-zA-Z0-9:\-\._$]*`,
    });

    expect(linked?.ranges).toHaveLength(2);
    expect(linked?.wordPattern?.test("my-tag")).toBe(true);
    expect(linked?.wordPattern?.test("a b")).toBe(false);
    expect(parseLinkedEditingRanges({ ranges: [] })).toBeUndefined();
    expect(parseLinkedEditingRanges(null)).toBeUndefined();
  });

  test("parses call hierarchy items and incoming and outgoing calls", () => {
    const inner = {
      name: "inner",
      kind: 12,
      uri: "file:///repo/a.ts",
      range: { start: { line: 13, character: 0 }, end: { line: 13, character: 34 } },
      selectionRange: { start: { line: 13, character: 9 }, end: { line: 13, character: 14 } },
    };
    const outer = { ...inner, name: "outer" };
    const [item] = parseCallHierarchyItems([inner], "/repo");

    expect(item).toMatchObject({ name: "inner", kind: "function", path: "a.ts" });
    expect(item?.raw).toBe(inner);
    expect(
      parseCallHierarchyCalls(
        [
          {
            from: outer,
            fromRanges: [{ start: { line: 12, character: 19 }, end: { line: 12, character: 24 } }],
          },
        ],
        "/repo",
        "incoming",
      ),
    ).toMatchObject([{ item: { name: "outer" }, ranges: [{ start: { line: 12 } }] }]);
    expect(
      parseCallHierarchyCalls([{ to: outer, fromRanges: [] }], "/repo", "outgoing"),
    ).toHaveLength(1);
    expect(parseCallHierarchyCalls(null, "/repo", "outgoing")).toEqual([]);
  });
});

describe("commands from completions and code actions", () => {
  test("keeps a completion's command and a code action's command, or a bare Command", () => {
    const [item] = parseCompletionResult([
      {
        label: "pick",
        command: { title: "Hints", command: "editor.action.triggerParameterHints" },
      },
    ]).items;
    const actions = parseCodeActions([
      {
        title: "Move to a new file",
        kind: "refactor.move.newFile",
        command: {
          title: "Move",
          command: "_typescript.applyRefactoring",
          arguments: [{ a: 1 }],
        },
      },
      { title: "Organize imports", command: "_typescript.organizeImports", arguments: ["a.ts"] },
    ]);

    expect(item?.command).toEqual({
      title: "Hints",
      command: "editor.action.triggerParameterHints",
    });
    expect(actions[0]).toMatchObject({
      edit: null,
      command: { command: "_typescript.applyRefactoring", arguments: [{ a: 1 }] },
    });
    expect(actions[1]?.command).toEqual({
      title: "Organize imports",
      command: "_typescript.organizeImports",
      arguments: ["a.ts"],
    });
  });
});

describe("applyCompletionToEditor with snippets", () => {
  test("inserts an indented snippet, selects its first stop and returns the rest to walk", () => {
    const { editor, document, selected } = fakeEditor("  fo\n");
    const [item] = parseCompletionResult([
      {
        label: "for",
        insertTextFormat: 2,
        insertText: "for (const ${1:item} of ${2:list}) {\n\t$0\n}",
        additionalTextEdits: [
          {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
            newText: "// top\n",
          },
        ],
      },
    ]).items;

    if (item === undefined) throw new Error("expected an item");
    const session = applyCompletionToEditor(
      editor,
      item,
      { position: { line: 0, character: 4 }, line: "  fo" },
      { requested: { line: 0, character: 4 }, start: 2 },
    );

    expect(document.getText()).toBe("// top\n  for (const item of list) {\n  \t\n  }\n");
    expect(selected()).toEqual(["item"]);
    const next = session?.move(1);
    expect(
      next?.kind === "select"
        ? document.getTextSlice(next.ranges[0]?.start ?? 0, next.ranges[0]?.end ?? 0)
        : "",
    ).toBe("list");
    const final = session?.move(1);
    expect(final).toEqual({ kind: "finish", caret: document.getText().indexOf("\t\n") + 1 });
  });

  test("puts the caret at $0 and walks nothing when it is the only stop", () => {
    const { editor, document } = fakeEditor("class A {\n  ar\n}\n");
    const [item] = parseCompletionResult([
      { label: "area", insertTextFormat: 2, insertText: "area(): number {\n    $0\n}" },
    ]).items;

    if (item === undefined) throw new Error("expected an item");
    const session = applyCompletionToEditor(
      editor,
      item,
      { position: { line: 1, character: 4 }, line: "  ar" },
      { requested: { line: 1, character: 4 }, start: 2 },
    );

    expect(session).toBeUndefined();
    expect(document.getText()).toBe("class A {\n  area(): number {\n      \n  }\n}\n");
    expect(editor.getViewState().selections?.[0]?.start).toEqual({ line: 2, character: 6 });
  });
});
