import type { Connection } from "@nyte-ai/sdk/connect";
import type { CodeAnswer, CodeSymbol } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import {
  findDefinitions,
  findReferences,
  findUsages,
  listCodeActions,
  outlineRows,
  readOutline,
  renameSymbol,
  searchSymbols,
  SYMBOLS_SHOWN,
  unavailableReason,
  uncheckedNote,
} from "./engine.ts";

const FOLDER = "/Users/dev/nyte";
const DECLARED = "packages/sdk/src/server/extensions.ts";
const COMPLETE: CodeAnswer = {
  state: "complete",
  provider: "typescript",
  checked: "10 files mention extensionHost",
};

const REFERENCES = [
  {
    path: "packages/agent/src/main.ts",
    line: 4,
    column: 10,
    text: 'import { extensionHost } from "@nyte-ai/sdk/server";',
  },
  {
    path: "packages/agent/src/main.ts",
    line: 72,
    column: 22,
    text: "const extensions = extensionHost([",
  },
  {
    path: "packages/agent/test/codemode.test.ts",
    line: 33,
    column: 16,
    text: "const host = extensionHost([codemodeExtension(namespaces)]);",
  },
  {
    path: "packages/sdk/src/server/client.ts",
    line: 17,
    column: 10,
    text: 'export { extensionHost } from "./extensions.ts";',
  },
  {
    path: DECLARED,
    line: 25,
    column: 17,
    text: "export function extensionHost(initial: readonly Extension[] = []): ExtensionHost {",
    declaration: true,
  },
  {
    path: "packages/sdk/test/server-serving.test.ts",
    line: 75,
    column: 21,
    text: "const emptyHost = extensionHost();",
  },
];

interface Call {
  readonly method: string;
  readonly params: unknown;
}

function server(input: {
  readonly engine: boolean;
  readonly answer: (method: string, params: Record<string, unknown>) => unknown;
}) {
  const calls: Call[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls the editor's code questions make, answered by the test
  const connection = {
    supports: (method: string) => input.engine || !method.startsWith("code."),
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });

      return Promise.resolve().then(() => input.answer(method, params));
    },
  } as unknown as Connection;

  return { connection, calls };
}

const span = (line: number, start: number, end: number) => ({
  start: { line, character: start },
  end: { line, character: end },
});

const uri = (path: string) => `file://${FOLDER}/${path}`;

describe("references and definitions", () => {
  test("find references from packages/sdk asks code.references and lists the uses in packages/agent too, as this repository answers for extensionHost, with the declaration marked", async () => {
    const { connection, calls } = server({
      engine: true,
      answer: () => ({ references: REFERENCES, answer: COMPLETE }),
    });
    const order: string[] = [];
    const found = await findReferences({
      connection,
      folder: FOLDER,
      path: DECLARED,
      line: 24,
      character: 20,
      flushed: () => {
        order.push(`flushed after ${String(calls.length)} calls`);

        return Promise.resolve();
      },
    });

    expect(order).toEqual(["flushed after 0 calls"]);
    expect(calls).toEqual([
      {
        method: "code.references",
        params: { folder: FOLDER, path: DECLARED, line: 25, column: 21 },
      },
    ]);
    expect(found.answer).toEqual(COMPLETE);
    expect(found.targets.map((target) => `${target.path}:${String(target.line)}`)).toEqual([
      "packages/agent/src/main.ts:4",
      "packages/agent/src/main.ts:72",
      "packages/agent/test/codemode.test.ts:33",
      "packages/sdk/src/server/client.ts:17",
      "packages/sdk/src/server/extensions.ts:25",
      "packages/sdk/test/server-serving.test.ts:75",
    ]);
    expect(found.targets[1]).toEqual({
      path: "packages/agent/src/main.ts",
      line: 72,
      column: 22,
      text: "const extensions = extensionHost([",
    });
    expect(found.targets.filter((target) => target.declaration === true)).toEqual([
      { ...REFERENCES[4], declaration: true },
    ]);
  });

  test("usages are the references without the declaration, from one call", async () => {
    const { connection, calls } = server({
      engine: true,
      answer: () => ({ references: REFERENCES, answer: COMPLETE }),
    });
    const found = await findUsages({
      connection,
      folder: FOLDER,
      path: DECLARED,
      line: 24,
      character: 16,
    });

    expect(calls.map((call) => call.method)).toEqual(["code.references"]);
    expect(found.targets).toHaveLength(5);
    expect(found.targets.some((target) => target.path === DECLARED)).toBe(false);
  });

  test("go to definition asks code.definition and keeps the line the engine read", async () => {
    const { connection, calls } = server({
      engine: true,
      answer: () => ({
        definitions: [REFERENCES[4]],
        answer: { state: "complete", provider: "typescript" },
      }),
    });
    const found = await findDefinitions({
      connection,
      folder: FOLDER,
      path: "packages/agent/src/main.ts",
      line: 71,
      character: 21,
    });

    expect(calls).toEqual([
      {
        method: "code.definition",
        params: { folder: FOLDER, path: "packages/agent/src/main.ts", line: 72, column: 22 },
      },
    ]);
    expect(found.targets).toEqual([
      { path: DECLARED, line: 25, column: 17, text: REFERENCES[4]?.text },
    ]);
  });

  test("a partial answer and an unavailable one say so in a line", async () => {
    const partial: CodeAnswer = {
      state: "partial",
      provider: "gopls",
      checked: "gopls has loaded 4 of 6 files",
      unchecked: [
        { what: "lib/lib_plan9.go", why: "not loaded by gopls" },
        { what: "2 files in ext", why: "outside server, the root of gopls" },
        { what: "a.go and 3 more", why: "over the 1000 files a call takes up with gopls" },
        { what: "b.go", why: "gopls: no package" },
      ],
    };
    const { connection } = server({
      engine: true,
      answer: () => ({
        references: [],
        answer: { state: "unavailable", provider: "pyright", reason: "pyright is not installed" },
      }),
    });
    const none = await findReferences({
      connection,
      folder: FOLDER,
      path: "tool.py",
      line: 0,
      character: 4,
    });

    expect(uncheckedNote(partial)).toBe(
      "Partial. Not checked: lib/lib_plan9.go (not loaded by gopls); 2 files in ext (outside server, the root of gopls); a.go and 3 more (over the 1000 files a call takes up with gopls); and 1 more.",
    );
    expect(uncheckedNote(COMPLETE)).toBeUndefined();
    expect(uncheckedNote(undefined)).toBeUndefined();
    expect(unavailableReason(partial)).toBeUndefined();
    expect(none.targets).toEqual([]);
    expect(unavailableReason(none.answer)).toBe("pyright is not installed");
  });

  test("a server without code.* is asked textDocument/references and textDocument/definition as before, and says nothing of what it checked", async () => {
    const { connection, calls } = server({
      engine: false,
      answer: (_method, params) => ({
        result:
          params["method"] === "textDocument/definition"
            ? { uri: uri(DECLARED), range: span(24, 16, 29) }
            : [
                { uri: uri(DECLARED), range: span(24, 16, 29) },
                { uri: uri("packages/sdk/src/server/client.ts"), range: span(16, 9, 22) },
              ],
      }),
    });
    const request = { connection, folder: FOLDER, path: DECLARED, line: 24, character: 16 };
    const references = await findReferences(request);
    const usages = await findUsages(request);
    const definitions = await findDefinitions(request);
    const position = {
      textDocument: { uri: uri(DECLARED) },
      position: { line: 24, character: 16 },
    };

    expect(calls).toEqual([
      {
        method: "language.request",
        params: {
          folder: FOLDER,
          path: DECLARED,
          method: "textDocument/references",
          params: { ...position, context: { includeDeclaration: true } },
        },
      },
      {
        method: "language.request",
        params: {
          folder: FOLDER,
          path: DECLARED,
          method: "textDocument/references",
          params: { ...position, context: { includeDeclaration: false } },
        },
      },
      {
        method: "language.request",
        params: {
          folder: FOLDER,
          path: DECLARED,
          method: "textDocument/definition",
          params: position,
        },
      },
    ]);
    expect(references).toEqual({
      targets: [
        { path: DECLARED, line: 25, column: 17, range: span(24, 16, 29) },
        {
          path: "packages/sdk/src/server/client.ts",
          line: 17,
          column: 10,
          range: span(16, 9, 22),
        },
      ],
    });
    expect(usages.answer).toBeUndefined();
    expect(definitions).toEqual({
      targets: [{ path: DECLARED, line: 25, column: 17, range: span(24, 16, 29) }],
    });
  });
});

function row(
  name: string,
  kind: string,
  at: readonly [line: number, column: number, endLine: number, endColumn: number],
  more: Partial<CodeSymbol> = {},
): CodeSymbol {
  return {
    path: "a.ts",
    line: at[0],
    column: at[1],
    text: "",
    name,
    kind,
    end_line: at[2],
    end_column: at[3],
    ...more,
  };
}

describe("outline", () => {
  test("nests the engine's flat rows by where each symbol ends", () => {
    const symbols = outlineRows([
      row("Extension", "interface", [12, 18, 17, 2]),
      row("manifest", "property", [13, 12, 13, 40], { container: "Extension" }),
      row("tool", "method", [14, 3, 14, 88], { container: "Extension" }),
      row("extensionHost", "function", [25, 17, 60, 2], { detail: "(initial) => ExtensionHost" }),
      row("serving", "variable", [26, 9, 26, 30], { container: "extensionHost" }),
      row("<function>", "function", [30, 10, 34, 4], { container: "extensionHost" }),
      row("inner", "constant", [31, 11, 31, 20], { container: "extensionHost" }),
      row("first", "enum_member", [70, 3, 70, 8]),
      row("second", "type_parameter", [70, 10, 70, 16]),
      row("odd", "symbol", [71, 1, 71, 4]),
    ]);

    expect(
      symbols.map((symbol) => [symbol.depth, symbol.name, symbol.line, symbol.endLine]),
    ).toEqual([
      [0, "Extension", 12, 17],
      [1, "manifest", 13, 13],
      [1, "tool", 14, 14],
      [0, "extensionHost", 25, 60],
      [1, "serving", 26, 26],
      [1, "<function>", 30, 34],
      [2, "inner", 31, 31],
      [0, "first", 70, 70],
      [0, "second", 70, 70],
      [0, "odd", 71, 71],
    ]);
    expect(symbols.map((symbol) => symbol.detail)).toEqual([
      undefined,
      "Extension",
      "Extension",
      "(initial) => ExtensionHost",
      "extensionHost",
      "extensionHost",
      "<function>",
      undefined,
      undefined,
      undefined,
    ]);
    expect(symbols.slice(7).map((symbol) => symbol.kind)).toEqual([
      "enumMember",
      "typeParameter",
      "variable",
    ]);
  });

  test("keeps the container in the name of a symbol written outside it, as gopls lists a method", () => {
    const symbols = outlineRows([
      row("File", "struct", [3, 6, 5, 2], { detail: "struct{...}" }),
      row("Name", "field", [4, 2, 4, 13], { container: "File", detail: "string" }),
      row("Read", "method", [7, 16, 9, 2], { container: "File", detail: "func() string" }),
    ]);

    expect(symbols.map((symbol) => [symbol.depth, symbol.name, symbol.detail])).toEqual([
      [0, "File", "struct{...}"],
      [1, "Name", "string"],
      [0, "File.Read", "func() string"],
    ]);
  });

  test("lists the rows of a server that says no end flat, each ending where it starts", () => {
    const symbols = outlineRows([
      { path: "a.ts", line: 2, column: 7, text: "", name: "Box", kind: "class" },
      {
        path: "a.ts",
        line: 3,
        column: 7,
        text: "",
        name: "open",
        kind: "method",
        container: "Box",
      },
    ]);

    expect(symbols).toEqual([
      { name: "Box", kind: "class", line: 2, endLine: 2, column: 7, depth: 0 },
      { name: "Box.open", kind: "method", line: 3, endLine: 3, column: 7, depth: 0 },
    ]);
  });

  test("reads a file's outline from code.symbols, and from textDocument/documentSymbol without it", async () => {
    const engine = server({
      engine: true,
      answer: () => ({
        symbols: [row("Box", "class", [2, 7, 4, 11])],
        answer: { state: "complete", provider: "typescript" },
      }),
    });
    const before = server({
      engine: false,
      answer: () => ({
        result: [
          {
            name: "Box",
            kind: 5,
            range: span(1, 0, 10),
            selectionRange: span(1, 6, 9),
            children: [
              { name: "open", kind: 6, range: span(2, 2, 10), selectionRange: span(2, 6, 10) },
            ],
          },
        ],
      }),
    });

    expect(
      await readOutline({ connection: engine.connection, folder: FOLDER, path: "a.ts" }),
    ).toEqual({
      symbols: [{ name: "Box", kind: "class", line: 2, endLine: 4, column: 7, depth: 0 }],
      answer: { state: "complete", provider: "typescript" },
    });
    expect(engine.calls).toEqual([
      { method: "code.symbols", params: { folder: FOLDER, path: "a.ts" } },
    ]);
    expect(
      await readOutline({ connection: before.connection, folder: FOLDER, path: "a.ts" }),
    ).toEqual({
      symbols: [
        { name: "Box", kind: "class", line: 2, endLine: 2, column: 7, depth: 0 },
        { name: "open", detail: "Box", kind: "method", line: 3, endLine: 3, column: 7, depth: 1 },
      ],
    });
    expect(before.calls.map((call) => call.method)).toEqual(["language.request"]);
  });
});

describe("symbol search", () => {
  test("asks code.symbols for the folder, puts the names that are the query first and cuts a long list", async () => {
    const many = Array.from({ length: SYMBOLS_SHOWN + 40 }, (_, index) =>
      row(`requestThing${String(index)}`, "function", [index + 1, 1, index + 1, 9], {
        path: "lib/many.ts",
      }),
    );
    const partial: CodeAnswer = {
      state: "partial",
      checked: "153 files read",
      unchecked: [{ what: "apps/web/public/twin.js", why: "over 512 KiB" }],
    };
    const { connection, calls } = server({
      engine: true,
      answer: () => ({
        symbols: [
          ...many,
          row("Request", "method", [377, 20, 380, 2], {
            path: "server/modules/language/language.go",
            container: "Language",
          }),
        ],
        answer: partial,
      }),
    });
    const found = await searchSymbols({
      connection,
      folder: FOLDER,
      path: undefined,
      query: "Language.Request",
    });

    expect(calls).toEqual([
      { method: "code.symbols", params: { folder: FOLDER, query: "Language.Request" } },
    ]);
    expect(found.items).toHaveLength(SYMBOLS_SHOWN);
    expect(found.total).toBe(SYMBOLS_SHOWN + 41);
    expect(found.items[0]).toEqual({
      name: "Request",
      kind: "method",
      container: "Language",
      path: "server/modules/language/language.go",
      line: 377,
      column: 20,
    });
    expect(found.items[1]?.name).toBe("requestThing0");
    expect(found.answer).toEqual(partial);
  });

  test("a server without code.* is asked workspace/symbol through the open file, and has none to ask without one", async () => {
    const { connection, calls } = server({
      engine: false,
      answer: () => ({
        result: [
          {
            name: "extensionHost",
            kind: 12,
            containerName: "",
            location: { uri: uri(DECLARED), range: span(24, 16, 29) },
          },
        ],
      }),
    });
    const found = await searchSymbols({ connection, folder: FOLDER, path: DECLARED, query: "ext" });

    expect(calls).toEqual([
      {
        method: "language.request",
        params: {
          folder: FOLDER,
          path: DECLARED,
          method: "workspace/symbol",
          params: { query: "ext" },
        },
      },
    ]);
    expect(found).toEqual({
      items: [
        {
          name: "extensionHost",
          kind: "function",
          container: "",
          path: DECLARED,
          line: 25,
          column: 17,
        },
      ],
      total: 1,
    });
    await expect(
      searchSymbols({ connection, folder: FOLDER, path: undefined, query: "ext" }),
    ).rejects.toThrow("Open a source file to search its project's symbols");
  });
});

describe("rename", () => {
  const request = { folder: FOLDER, path: "lib/lib.go", line: 6, character: 15, newName: "View" };
  const partial: CodeAnswer = {
    state: "partial",
    provider: "gopls",
    checked: "gopls has loaded 4 of 5 files",
    unchecked: [{ what: "lib/lib_plan9.go", why: "not loaded by gopls" }],
  };

  test("a complete rename is applied by the engine in the one call", async () => {
    const { connection, calls } = server({
      engine: true,
      answer: () => ({
        changes: [
          { path: "app/main.go", edits: 1 },
          { path: "lib/lib.go", edits: 2 },
        ],
        applied: true,
        id: "3f2a9c0d1b7e4a55",
        answer: { state: "complete", provider: "gopls" },
      }),
    });

    expect(await renameSymbol({ ...request, connection })).toEqual({ kind: "applied" });
    expect(calls).toEqual([
      {
        method: "code.rename",
        params: { folder: FOLDER, path: "lib/lib.go", line: 7, column: 16, new_name: "View" },
      },
    ]);
  });

  test("a partial rename is left unapplied with what it could not reach, and applied once the owner says so, if it is still that edit", async () => {
    const { connection, calls } = server({
      engine: true,
      answer: (_method, params) => ({
        changes: [
          { path: "app/main.go", edits: 1 },
          { path: "lib/lib.go", edits: 2 },
        ],
        applied: params["partial"] === true,
        id: "3f2a9c0d1b7e4a55",
        answer: partial,
      }),
    });
    const planned = await renameSymbol({ ...request, connection });

    expect(planned).toEqual({
      kind: "partial",
      id: "3f2a9c0d1b7e4a55",
      places: 3,
      files: 2,
      answer: partial,
    });
    expect(calls[0]?.params).not.toHaveProperty("partial");
    expect(await renameSymbol({ ...request, connection, expect: "3f2a9c0d1b7e4a55" })).toEqual({
      kind: "applied",
    });
    expect(calls[1]).toEqual({
      method: "code.rename",
      params: {
        folder: FOLDER,
        path: "lib/lib.go",
        line: 7,
        column: 16,
        new_name: "View",
        expect: "3f2a9c0d1b7e4a55",
        partial: true,
      },
    });
  });

  test("a rename the provider refuses, or one that changes nothing, is not applied", async () => {
    const refused = server({
      engine: true,
      answer: () => ({
        changes: [],
        applied: false,
        answer: { state: "unavailable", provider: "gopls", reason: "gopls: can't rename package" },
      }),
    });
    const nothing = server({
      engine: true,
      answer: () => ({
        changes: [],
        applied: false,
        id: "e3b0c44298fc1c14",
        answer: { state: "complete", provider: "gopls" },
      }),
    });

    expect(await renameSymbol({ ...request, connection: refused.connection })).toEqual({
      kind: "unavailable",
      reason: "gopls: can't rename package",
    });
    expect(await renameSymbol({ ...request, connection: nothing.connection })).toEqual({
      kind: "nothing",
    });
  });

  test("a server without code.rename is asked textDocument/rename, and language.apply carries out its edit as before", async () => {
    const edit = {
      changes: { [uri("lib/lib.go")]: [{ range: span(6, 15, 19), newText: "View" }] },
    };
    const { connection, calls } = server({
      engine: false,
      answer: (method) => (method === "language.request" ? { result: edit } : {}),
    });
    const empty = server({ engine: false, answer: () => ({ result: null }) });

    expect(await renameSymbol({ ...request, connection })).toEqual({ kind: "applied" });
    expect(calls).toEqual([
      {
        method: "language.request",
        params: {
          folder: FOLDER,
          path: "lib/lib.go",
          method: "textDocument/rename",
          params: {
            textDocument: { uri: uri("lib/lib.go") },
            position: { line: 6, character: 15 },
            newName: "View",
          },
        },
      },
      { method: "language.apply", params: { folder: FOLDER, path: "lib/lib.go", edit } },
    ]);
    expect(await renameSymbol({ ...request, connection: empty.connection })).toEqual({
      kind: "nothing",
    });
    expect(empty.calls.map((call) => call.method)).toEqual(["language.request"]);
  });
});

describe("code actions", () => {
  const range = span(6, 5, 5);
  const extract = {
    title: "Extract function",
    kind: "refactor.extract.function",
    edit: { changes: {} },
  };
  const move = {
    title: "Move declaration File",
    kind: "refactor.move.moveDeclaration",
    command: { title: "Move declaration File", command: "gopls.move_declaration", arguments: [{}] },
  };
  const addTest = {
    title: "Add test for Sum",
    kind: "source.addTest",
    command: { title: "Add test for Sum", command: "gopls.add_test", arguments: [{}] },
  };

  test("the actions are asked for as before, and one code.actions says asks a question is left out", async () => {
    const { connection, calls } = server({
      engine: true,
      answer: (method) =>
        method === "language.request"
          ? { result: [extract, move, addTest] }
          : {
              actions: [
                { kind: extract.kind, title: extract.title },
                {
                  kind: move.kind,
                  title: move.title,
                  inputs: [{ name: "to", kind: "file", required: true }],
                },
                { kind: addTest.kind, title: addTest.title },
              ],
              answer: { state: "complete", provider: "gopls", checked: "3 actions" },
            },
    });
    const actions = await listCodeActions({
      connection,
      folder: FOLDER,
      path: "lib/lib.go",
      range: span(6, 5, 9),
    });

    expect(actions.map((action) => action.title)).toEqual(["Extract function", "Add test for Sum"]);
    expect(calls.map((call) => call.method).toSorted()).toEqual([
      "code.actions",
      "language.request",
    ]);
    expect(calls.find((call) => call.method === "code.actions")?.params).toEqual({
      folder: FOLDER,
      path: "lib/lib.go",
      line: 7,
      column: 6,
      end_line: 7,
      end_column: 10,
    });
  });

  test("a server without code.actions is asked command/resolve for each action with a command, and one that answers with formFields is left out", async () => {
    const { connection, calls } = server({
      engine: false,
      answer: (_method, params) => {
        if (params["method"] === "textDocument/codeAction") {
          return { result: [extract, move, addTest] };
        }
        if (params["params"] === undefined) return {};
        const command = JSON.stringify(params["params"]);

        if (command.includes("gopls.add_test")) throw new Error("command/resolve is not supported");

        return {
          result: {
            ...move.command,
            formFields: [{ id: "file", type: { kind: "file" }, required: true }],
          },
        };
      },
    });
    const actions = await listCodeActions({
      connection,
      folder: FOLDER,
      path: "lib/lib.go",
      range,
    });

    expect(actions.map((action) => action.title)).toEqual(["Extract function", "Add test for Sum"]);
    expect(
      calls.map((call) =>
        typeof call.params === "object" && call.params !== null && "method" in call.params
          ? call.params.method
          : call.method,
      ),
    ).toEqual(["textDocument/codeAction", "command/resolve", "command/resolve"]);
  });

  test("when code.actions fails, the actions are checked as against a server without it", async () => {
    const { connection } = server({
      engine: true,
      answer: (method, params) => {
        if (method === "code.actions") throw new Error("lib/lib.go has 3 lines");
        if (params["method"] === "textDocument/codeAction") return { result: [extract, move] };

        return { result: { ...move.command, formFields: [{ id: "file" }] } };
      },
    });
    const actions = await listCodeActions({
      connection,
      folder: FOLDER,
      path: "lib/lib.go",
      range,
    });

    expect(actions.map((action) => action.title)).toEqual(["Extract function"]);
  });
});
