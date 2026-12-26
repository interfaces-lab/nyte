import type { Connection } from "@nyte-ai/sdk/connect";
import { describe, expect, test } from "vitest";
import {
  codeActionContextFor,
  diagnosticsAtPosition,
  mergeDiagnosticRanges,
  selectQuickFixes,
  splitHoverMarkdown,
  transformDocLink,
} from "./hover-doc.tsx";
import {
  applyWorkspaceEdit,
  fileUriToRelative,
  parseCodeActions,
  parseCompletionResult,
  parseHoverResult,
  parseLocationTargets,
  parseLspDiagnostics,
  parsePrepareRename,
  rankCompletionCandidates,
  requestCodeActions,
  toFileUri,
  workspaceEditChanges,
} from "./lsp.ts";
import { parseDocumentSymbols } from "./lsp-navigation.ts";
import { enclosingSymbolIndex } from "./symbols.ts";

function recording(result: unknown) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls code actions and apply make
  const connection = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      return Promise.resolve(method === "language.request" ? { result } : {});
    },
  } as unknown as Connection;

  return { connection, calls };
}

describe("lsp URI helpers", () => {
  test("converts workspace paths to file URIs and back", () => {
    expect(toFileUri("/Users/dev/project", "/go/src/fmt/print.go")).toBe(
      "file:///go/src/fmt/print.go",
    );
    const uri = toFileUri("/Users/dev/project", "src/my file#1.ts");

    expect(uri).toBe("file:///Users/dev/project/src/my%20file%231.ts");
    expect(fileUriToRelative(uri, "/Users/dev/project")).toBe("src/my file#1.ts");
    expect(fileUriToRelative(uri, "/Users/dev/project/")).toBe("src/my file#1.ts");
    expect(fileUriToRelative("file:///Users/other/foo.ts", "/Users/dev/project")).toBeUndefined();
    expect(fileUriToRelative("https://example.com/foo.ts", "/Users/dev/project")).toBeUndefined();
  });
});

describe("parseLspDiagnostics", () => {
  test("parses severities, codes, sources, markers, summary, and structured items", () => {
    const raw = [
      {
        range: { start: { line: 2, character: 4 }, end: { line: 2, character: 10 } },
        severity: 1,
        message: "Cannot find name 'foo'",
        source: "ts",
        code: 2304,
      },
      {
        range: { start: { line: 5, character: 0 }, end: { line: 5, character: 8 } },
        severity: 2,
        message: "Unused variable",
        source: "eslint",
        code: "no-unused-vars",
      },
      {
        range: { start: { line: 8, character: 1 }, end: { line: 8, character: 3 } },
        severity: 3,
        message: "Informational note",
      },
      {
        range: { start: { line: 9, character: 0 }, end: { line: 9, character: 2 } },
        severity: 4,
        message: "Can be simplified",
      },
      { invalid: true },
    ];

    const parsed = parseLspDiagnostics(raw, "src/app.ts");

    expect(parsed.summary).toEqual({ errors: 1, warnings: 1 });
    expect(parsed.markers).toHaveLength(4);
    expect(parsed.markers[0]?.severity).toBe("error");
    expect(parsed.markers[1]?.severity).toBe("warning");
    expect(parsed.markers[2]?.severity).toBe("info");
    expect(parsed.markers[3]?.severity).toBe("hint");
    expect(parsed.items).toEqual([
      {
        path: "src/app.ts",
        line: 3,
        column: 5,
        severity: "error",
        message: "Cannot find name 'foo'",
        source: "ts",
        code: "2304",
        range: { start: { line: 2, character: 4 }, end: { line: 2, character: 10 } },
        raw: raw[0],
      },
      {
        path: "src/app.ts",
        line: 6,
        column: 1,
        severity: "warning",
        message: "Unused variable",
        source: "eslint",
        code: "no-unused-vars",
        range: { start: { line: 5, character: 0 }, end: { line: 5, character: 8 } },
        raw: raw[1],
      },
      {
        path: "src/app.ts",
        line: 9,
        column: 2,
        severity: "information",
        message: "Informational note",
        source: null,
        code: null,
        range: { start: { line: 8, character: 1 }, end: { line: 8, character: 3 } },
        raw: raw[2],
      },
      {
        path: "src/app.ts",
        line: 10,
        column: 1,
        severity: "hint",
        message: "Can be simplified",
        source: null,
        code: null,
        range: { start: { line: 9, character: 0 }, end: { line: 9, character: 2 } },
        raw: raw[3],
      },
    ]);
  });
});

test("a diagnostic goes back to the server that sent it as it was sent", async () => {
  const sent = {
    range: { start: { line: 0, character: 17 }, end: { line: 0, character: 25 } },
    severity: 1,
    message: "Cannot find name 'greeting'.",
    source: "ts",
    code: 2304,
    data: { fix: 7 },
  };
  const { connection, calls } = recording([]);

  await requestCodeActions({
    connection,
    folder: "/repo",
    path: "b.ts",
    range: sent.range,
    diagnostics: parseLspDiagnostics([sent], "b.ts").items,
  });
  expect(calls).toMatchObject([{ params: { params: { context: { diagnostics: [sent] } } } }]);
});

describe("parseLocationTargets", () => {
  test("parses single Location, Location arrays, LocationLinks, and deduplicates", () => {
    const folder = "/workspace/repo";

    const single = parseLocationTargets(
      {
        uri: "file:///workspace/repo/main.go",
        range: { start: { line: 10, character: 5 }, end: { line: 10, character: 12 } },
      },
      folder,
    );

    expect(single).toEqual([
      {
        path: "main.go",
        line: 11,
        column: 6,
        range: { start: { line: 10, character: 5 }, end: { line: 10, character: 12 } },
      },
    ]);

    const mixed = parseLocationTargets(
      [
        {
          uri: "file:///workspace/repo/a.ts",
          range: { start: { line: 3, character: 2 }, end: { line: 3, character: 8 } },
        },
        {
          uri: "file:///workspace/repo/a.ts",
          range: { start: { line: 3, character: 2 }, end: { line: 3, character: 8 } },
        },
        {
          targetUri: "file:///workspace/repo/b.ts",
          targetRange: { start: { line: 1, character: 0 }, end: { line: 10, character: 1 } },
          targetSelectionRange: {
            start: { line: 2, character: 4 },
            end: { line: 2, character: 9 },
          },
        },
        {
          uri: "file:///outside/other.ts",
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        },
      ],
      folder,
    );

    expect(mixed).toHaveLength(3);
    expect(mixed[0]).toMatchObject({ path: "a.ts", line: 4, column: 3 });
    expect(mixed[1]).toMatchObject({ path: "b.ts", line: 3, column: 5 });
    expect(mixed[2]).toMatchObject({ path: "/outside/other.ts", line: 1, column: 1 });
  });
});

describe("parseCompletionResult and snippets", () => {
  test("parses CompletionList, kinds, textEdit, documentation, tags, and additional edits", () => {
    const raw = {
      isIncomplete: true,
      items: [
        {
          label: "formatDate",
          kind: 3,
          detail: "(d: Date) => string",
          documentation: { kind: "markdown", value: "Formats a date." },
          sortText: "001",
          filterText: "formatDate",
          insertTextFormat: 2,
          textEdit: {
            range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } },
            newText: "formatDate(${1:date})$0",
          },
          additionalTextEdits: [
            {
              range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
              newText: 'import { formatDate } from "./date";\n',
            },
          ],
        },
        {
          label: "oldHelper",
          detail: "oldHelper",
          kind: 2,
          tags: [1],
          documentation: "Deprecated helper",
        },
      ],
    };

    const parsed = parseCompletionResult(raw);

    expect(parsed.incomplete).toBe(true);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[1]?.detail).toBe("");
    expect(parsed.items[0]).toMatchObject({
      label: "formatDate",
      kind: "function",
      detail: "(d: Date) => string",
      documentation: "Formats a date.",
      insertText: "formatDate(${1:date})$0",
      snippet: true,
      deprecated: false,
    });
    expect(parsed.items[0]?.additionalTextEdits).toHaveLength(1);
    expect(parsed.items[1]).toMatchObject({
      label: "oldHelper",
      kind: "method",
      deprecated: true,
      documentation: "Deprecated helper",
      snippet: false,
    });
  });

  test("ranks completions by prefix and camelCase boundary match", () => {
    const { items } = parseCompletionResult([
      { label: "getUserProfile", kind: 3, sortText: "2" },
      { label: "getUser", kind: 3, sortText: "1" },
      { label: "unrelated", kind: 6, sortText: "0" },
    ]);

    const ranked = rankCompletionCandidates(items, "  gup", { line: 0, character: 5 }, 2);

    expect(ranked.map((entry) => entry.item.label)).toEqual(["getUserProfile"]);
    expect(ranked[0]?.matches).toEqual([0, 3, 7]);
  });
});

describe("parseHoverResult", () => {
  test("parses MarkupContent, MarkedString objects, arrays, and ignores blank hover", () => {
    expect(
      parseHoverResult({
        contents: { kind: "markdown", value: "```ts\nconst x: number\n```\nDocs" },
        range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } },
      }),
    ).toEqual({
      contents: "```ts\nconst x: number\n```\nDocs",
      range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } },
    });

    expect(
      parseHoverResult({
        contents: [{ language: "go", value: "func Greet(name string)" }, "Greets a user."],
      }),
    ).toEqual({
      contents: "```go\nfunc Greet(name string)\n```\n\n---\n\nGreets a user.",
    });

    expect(parseHoverResult({ contents: "   " })).toBeUndefined();
    expect(parseHoverResult(null)).toBeUndefined();
  });
});

describe("parseDocumentSymbols", () => {
  test("parses hierarchical DocumentSymbol trees into outline rows", () => {
    const raw = [
      {
        name: "Server",
        detail: "struct",
        kind: 23,
        range: { start: { line: 4, character: 0 }, end: { line: 20, character: 1 } },
        selectionRange: { start: { line: 4, character: 5 }, end: { line: 4, character: 11 } },
        children: [
          {
            name: "Start",
            detail: "() error",
            kind: 6,
            range: { start: { line: 8, character: 0 }, end: { line: 15, character: 1 } },
            selectionRange: { start: { line: 8, character: 15 }, end: { line: 8, character: 20 } },
          },
        ],
      },
    ];

    const symbols = parseDocumentSymbols(raw);

    expect(symbols).toEqual([
      {
        name: "Server",
        detail: "struct",
        kind: "struct",
        line: 5,
        endLine: 21,
        column: 6,
        depth: 0,
      },
      {
        name: "Start",
        detail: "() error",
        kind: "method",
        line: 9,
        endLine: 16,
        column: 16,
        depth: 1,
      },
    ]);
    expect(enclosingSymbolIndex(symbols, 10)).toBe(1);
    expect(enclosingSymbolIndex(symbols, 6)).toBe(0);
    expect(enclosingSymbolIndex(symbols, 30)).toBeUndefined();
  });

  test("lists symbols in the order of the file, each with its own under it", () => {
    const symbol = (name: string, line: number, children: readonly object[] = []) => ({
      name,
      kind: 12,
      range: { start: { line, character: 0 }, end: { line: line + 5, character: 1 } },
      selectionRange: { start: { line, character: 9 }, end: { line, character: 12 } },
      children,
    });

    expect(
      parseDocumentSymbols([
        symbol("alpha", 20),
        symbol("beta", 2, [symbol("inner", 6), symbol("outer", 3)]),
      ]).map(({ name, depth }) => [name, depth]),
    ).toEqual([
      ["beta", 0],
      ["outer", 1],
      ["inner", 1],
      ["alpha", 0],
    ]);
  });

  test("parses flat SymbolInformation arrays", () => {
    const symbols = parseDocumentSymbols([
      {
        name: "render",
        kind: 12,
        containerName: "App",
        location: {
          uri: "file:///workspace/app.ts",
          range: { start: { line: 11, character: 2 }, end: { line: 18, character: 3 } },
        },
      },
    ]);

    expect(symbols).toEqual([
      {
        name: "render",
        detail: "App",
        kind: "function",
        line: 12,
        endLine: 19,
        column: 3,
        depth: 0,
      },
    ]);
  });
});

describe("parseCodeActions, parsePrepareRename and workspaceEditChanges", () => {
  test("tells a WorkspaceEdit that changes something from an empty one", () => {
    const edit = {
      range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } },
      newText: "bar",
    };

    expect(workspaceEditChanges({ changes: { "file:///repo/a.ts": [edit] } })).toBe(true);
    expect(workspaceEditChanges({ changes: { "file:///repo/a.ts": [] } })).toBe(false);
    expect(workspaceEditChanges({ changes: {} })).toBe(false);
    expect(
      workspaceEditChanges({
        documentChanges: [
          { textDocument: { uri: "file:///repo/a.ts", version: 1 }, edits: [edit] },
        ],
      }),
    ).toBe(true);
    expect(
      workspaceEditChanges({
        documentChanges: [
          { kind: "rename", oldUri: "file:///repo/a.ts", newUri: "file:///repo/b.ts" },
        ],
      }),
    ).toBe(true);
    expect(workspaceEditChanges({ documentChanges: [] })).toBe(false);
    expect(workspaceEditChanges(null)).toBe(false);
  });

  test("parses code actions and prepareRename responses", () => {
    const actions = parseCodeActions([
      {
        title: "Add missing import",
        kind: "quickfix",
        isPreferred: true,
        edit: {
          changes: {
            "file:///repo/index.ts": [
              {
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                newText: 'import { x } from "./x";\n',
              },
            ],
          },
        },
      },
      {
        title: "Extract constant",
        kind: "refactor.extract",
        disabled: { reason: "Selection is empty" },
      },
      {
        title: "Move declaration File",
        kind: "refactor.move.moveDeclaration",
        command: { title: "Move", command: "gopls.move_declaration", arguments: [{}] },
      },
      {
        title: "Add methods to File to implement an interface...",
        kind: "refactor.rewrite.implementInterface",
        command: { title: "Implement", command: "gopls.implement_interface", arguments: [{}] },
      },
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0]?.preferred).toBe(true);
    expect(actions[0]?.edit).toEqual({
      changes: {
        "file:///repo/index.ts": [
          {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
            newText: 'import { x } from "./x";\n',
          },
        ],
      },
    });

    expect(
      parsePrepareRename({
        range: { start: { line: 2, character: 4 }, end: { line: 2, character: 9 } },
        placeholder: "count",
      }),
    ).toEqual({
      range: { start: { line: 2, character: 4 }, end: { line: 2, character: 9 } },
      placeholder: "count",
    });

    expect(
      parsePrepareRename({
        start: { line: 1, character: 0 },
        end: { line: 1, character: 3 },
      }),
    ).toEqual({
      range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } },
      placeholder: "",
    });

    expect(parsePrepareRename({ defaultBehavior: true })).toBeUndefined();
  });
});

describe("language.apply", () => {
  const RENAME = {
    documentChanges: [
      {
        textDocument: { uri: "file:///repo/a.ts", version: 4 },
        edits: [
          {
            range: { start: { line: 0, character: 4 }, end: { line: 0, character: 9 } },
            newText: "total",
          },
        ],
      },
      { kind: "rename", oldUri: "file:///repo/b.ts", newUri: "file:///repo/c.ts" },
    ],
  };

  test("hands the edit to language.apply once the editor's changes have reached the server", async () => {
    const { connection, calls } = recording(null);
    const order: string[] = [];

    await applyWorkspaceEdit({
      connection,
      folder: "/repo",
      path: "a.ts",
      edit: RENAME,
      flushed: () => {
        order.push(`flushed after ${String(calls.length)} calls`);
        return Promise.resolve();
      },
    });
    expect(order).toEqual(["flushed after 0 calls"]);
    expect(calls).toEqual([
      { method: "language.apply", params: { folder: "/repo", path: "a.ts", edit: RENAME } },
    ]);
  });
});

describe("hover markdown and diagnostics", () => {
  test("splits Go struct hover signatures from secondary fenced method blocks and links", () => {
    const markdown = [
      "```go",
      "type Store struct {",
      "\tread func(*store.Store) error",
      "}",
      "```",
      "",
      "---",
      "",
      "```go",
      "func (s *store.Store) Close() error",
      "```",
      "",
      "[`Store` on pkg.go.dev](https://pkg.go.dev/example/store#Store)",
    ].join("\r\n");

    const parts = splitHoverMarkdown(markdown);

    expect(parts.signature).toEqual({
      lang: "go",
      code: "type Store struct {\n\tread func(*store.Store) error\n}",
    });
    expect(parts.body).toContain("```go\nfunc (s *store.Store) Close() error\n```");
    expect(parts.body).toContain("[`Store` on pkg.go.dev](https://pkg.go.dev/example/store#Store)");
    expect(splitHoverMarkdown("Plain docs only.")).toEqual({
      signature: undefined,
      body: "Plain docs only.",
    });
  });

  test("styles external markdown links with target=_blank, rel=noopener noreferrer, and arrow icon", () => {
    const externalHtml =
      '<a data-markdown="a" href="https://pkg.go.dev/example/store#New"><code data-markdown="code">New</code> on pkg.go.dev</a>';
    const transformedExternal = transformDocLink(externalHtml);

    expect(transformedExternal).toContain('target="_blank" rel="noopener noreferrer"');
    expect(transformedExternal).toContain("<svg ");
    expect(transformedExternal).toContain('<code data-markdown="code">New</code> on pkg.go.dev');

    const fileHtml = '<a data-markdown="a" href="file:///repo/store.go#L12">store.go</a>';
    const transformedFile = transformDocLink(fileHtml);

    expect(transformedFile).not.toContain('target="_blank"');
    expect(transformedFile).not.toContain("<svg ");
  });

  test("matches diagnostics by severity, merges ranges, and prioritizes Quick Fixes", () => {
    const { items } = parseLspDiagnostics(
      [
        {
          range: { start: { line: 4, character: 2 }, end: { line: 4, character: 12 } },
          severity: 2,
          message: "Unused parameter",
          source: "gopls",
        },
        {
          range: { start: { line: 4, character: 6 }, end: { line: 4, character: 15 } },
          severity: 1,
          message: "Undefined identifier",
          source: "compiler",
          code: "UndeclaredName",
        },
        {
          range: { start: { line: 9, character: 0 }, end: { line: 9, character: 4 } },
          severity: 1,
          message: "Other line error",
        },
      ],
      "server/app/app.go",
    );

    const matched = diagnosticsAtPosition(
      items,
      { line: 4, character: 8 },
      { start: { line: 4, character: 6 }, end: { line: 4, character: 10 } },
    );

    expect(matched.map((item) => item.severity)).toEqual(["error", "warning"]);
    expect(
      mergeDiagnosticRanges(matched, {
        start: { line: 4, character: 8 },
        end: { line: 4, character: 8 },
      }),
    ).toEqual({
      start: { line: 4, character: 2 },
      end: { line: 4, character: 15 },
    });

    const ctx = codeActionContextFor(
      items,
      { line: 9, character: 10 },
      { start: { line: 9, character: 10 }, end: { line: 9, character: 10 } },
    );

    expect(ctx.diagnostics).toHaveLength(1);
    expect(ctx.diagnostics[0]?.message).toBe("Other line error");

    const actions = parseCodeActions([
      { title: "Extract function", kind: "refactor.extract" },
      { title: "Remove unused variable", kind: "quickfix" },
      { title: "Add missing import", kind: "quickfix.import", isPreferred: true },
      { title: "Disabled fix", kind: "quickfix", disabled: { reason: "Unavailable" } },
    ]);

    expect(selectQuickFixes(actions).map((action) => action.title)).toEqual([
      "Add missing import",
      "Remove unused variable",
    ]);
  });
});
