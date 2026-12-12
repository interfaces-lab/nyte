import { preloadHighlighter } from "@nyte-ai/ui/diffs";
import { PIERRE_EDITOR_HIGHLIGHTER_OPTIONS } from "@nyte-ai/ui/worker-pool";
import { describe, expect, test } from "vitest";
import {
  codeActionContextFor,
  diagnosticsAtPosition,
  highlightSnippet,
  mergeDiagnosticRanges,
  selectQuickFixes,
  splitHoverMarkdown,
  transformDocCodeBlock,
  transformDocLink,
} from "./hover-doc.tsx";
import {
  applyTextEditsToString,
  expandSnippetText,
  fileUriToRelative,
  parseCodeActions,
  parseCompletionResult,
  parseDocumentSymbols,
  parseHoverResult,
  parseLocationTargets,
  parseLspDiagnostics,
  parsePrepareRename,
  parseTextEdits,
  parseWorkspaceEdit,
  rankCompletionCandidates,
  toFileUri,
} from "./lsp.ts";
import { enclosingSymbolIndex, flattenDocumentSymbols } from "./symbols.ts";

describe("lsp URI helpers", () => {
  test("converts workspace paths to file URIs and back", () => {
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
      },
    ]);
  });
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

    expect(mixed).toHaveLength(2);
    expect(mixed[0]).toMatchObject({ path: "a.ts", line: 4, column: 3 });
    expect(mixed[1]).toMatchObject({ path: "b.ts", line: 3, column: 5 });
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
          kind: 2,
          tags: [1],
          documentation: "Deprecated helper",
        },
      ],
    };

    const parsed = parseCompletionResult(raw);

    expect(parsed.incomplete).toBe(true);
    expect(parsed.items).toHaveLength(2);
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

  test("expands LSP snippet placeholders and tabstops", () => {
    expect(expandSnippetText("greet(${1:name}, ${2:age})$0")).toEqual({
      text: "greet(name, age)",
      caretStart: 6,
      caretLength: 4,
    });

    expect(expandSnippetText("println($0)")).toEqual({
      text: "println()",
      caretStart: 8,
      caretLength: 0,
    });

    expect(expandSnippetText("${1|alpha,beta|} \\$1")).toEqual({
      text: "alpha $1",
      caretStart: 0,
      caretLength: 5,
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
  test("parses hierarchical DocumentSymbol trees and flattens them", () => {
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
        children: [
          {
            name: "Start",
            detail: "() error",
            kind: "method",
            line: 9,
            endLine: 16,
            column: 16,
            children: [],
          },
        ],
      },
    ]);

    const flat = flattenDocumentSymbols(symbols);

    expect(flat.map((symbol) => [symbol.name, symbol.depth])).toEqual([
      ["Server", 0],
      ["Start", 1],
    ]);
    expect(enclosingSymbolIndex(flat, 10)).toBe(1);
    expect(enclosingSymbolIndex(flat, 6)).toBe(0);
    expect(enclosingSymbolIndex(flat, 30)).toBeUndefined();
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
        children: [],
      },
    ]);
  });
});

describe("parseCodeActions, parsePrepareRename, parseWorkspaceEdit, and applyTextEditsToString", () => {
  test("parses workspace edits from changes and documentChanges", () => {
    const folder = "/repo";

    const fromChanges = parseWorkspaceEdit(
      {
        changes: {
          "file:///repo/a.ts": [
            {
              range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } },
              newText: "bar",
            },
          ],
          "file:///outside/b.ts": [
            {
              range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
              newText: "x",
            },
          ],
        },
      },
      folder,
    );

    expect(fromChanges.files).toEqual([
      {
        path: "a.ts",
        edits: [
          {
            range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } },
            newText: "bar",
          },
        ],
      },
    ]);

    const fromDocumentChanges = parseWorkspaceEdit(
      {
        documentChanges: [
          {
            textDocument: { uri: "file:///repo/a.ts", version: 1 },
            edits: [
              {
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
                newText: "let",
              },
            ],
          },
          {
            textDocument: { uri: "file:///repo/a.ts", version: 1 },
            edits: [
              {
                range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } },
                newText: "bar",
              },
            ],
          },
        ],
      },
      folder,
    );

    expect(fromDocumentChanges.files).toHaveLength(1);
    expect(fromDocumentChanges.files[0]?.edits).toHaveLength(2);
  });

  test("parses code actions and prepareRename responses", () => {
    const actions = parseCodeActions(
      [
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
      ],
      "/repo",
    );

    expect(actions).toHaveLength(2);
    expect(actions[0]?.preferred).toBe(true);
    expect(actions[0]?.edit?.files).toHaveLength(1);
    expect(actions[1]?.disabledReason).toBe("Selection is empty");
    expect(actions[1]?.edit).toBeNull();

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

  test("applies multiple unsorted LSP text edits accurately", () => {
    const edits = parseTextEdits([
      {
        range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } },
        newText: "total",
      },
      {
        range: { start: { line: 1, character: 7 }, end: { line: 1, character: 10 } },
        newText: "total",
      },
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        newText: "export ",
      },
    ]);

    const source = "const foo = 1;\nreturn foo + 1;\n";

    expect(applyTextEditsToString(source, edits)).toBe(
      "export const total = 1;\nreturn total + 1;\n",
    );
  });
});

describe("hover highlighting, markdown transforms, and diagnostics", () => {
  test("highlights Go signatures via preloaded shiki-js with distinct field/type colors and never caches pre-load fallbacks", async () => {
    const structCode = "type App struct {\n\tname string\n}";
    const fallbackBeforeLoad = highlightSnippet(structCode, "go");
    expect(fallbackBeforeLoad).toHaveLength(3);
    expect(fallbackBeforeLoad?.[1]).toContain("--diffs-token-dark:");

    await preloadHighlighter({
      preferredHighlighter: PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.preferredHighlighter,
      themes: [
        PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.light,
        PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.dark,
      ],
      langs: ["go", "typescript"],
    });

    const shikiLines = highlightSnippet(structCode, "go");
    const fieldLine = shikiLines?.[1] ?? "";
    const tokenColor = (html: string, text: string): string | undefined =>
      new RegExp(`--diffs-token-dark:([^;"]+)(?:[^"]*)"[^>]*>\\s*${text}\\s*</span>`, "u").exec(
        html,
      )?.[1];

    const fieldColor = tokenColor(fieldLine, "name");
    const typeColor = tokenColor(fieldLine, "string");

    expect(fieldColor).toBeDefined();
    expect(typeColor).toBeDefined();
    expect(fieldColor).not.toBe(typeColor);

    const fallbackLangLines = highlightSnippet("const count: number = 42", "", "typescript");
    expect(fallbackLangLines?.[0]).toContain("--diffs-token-dark:");
    expect(highlightSnippet("plain text", "", "text")).toBeUndefined();
  });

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

  test("strips raw language headers from fenced code blocks and wraps them in a scrollable code frame", () => {
    const wordsHtml =
      '<div data-markdown="code-block" data-language="go"><div data-markdown="code-header"><span>go</span><span></span></div><pre dir="ltr"><code data-markdown="code" class="language-go"><span data-markdown="code-lines">func (s *store.Store) Close() error\n</span></code></pre></div>';

    const transformed = transformDocCodeBlock(wordsHtml);

    expect(transformed).not.toContain('data-markdown="code-header"');
    expect(transformed).not.toContain("<span>go</span>");
    expect(transformed).toContain('data-nyte-scrollport=""');
    expect(transformed).toContain('<pre data-nyte-code=""');
    expect(transformed).toContain("func (s *store.Store) Close() error</span></code></pre>");
    expect(transformDocCodeBlock("<div>plain</div>")).toBe("<div>plain</div>");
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

    const actions = parseCodeActions(
      [
        { title: "Extract function", kind: "refactor.extract" },
        { title: "Remove unused variable", kind: "quickfix" },
        { title: "Add missing import", kind: "quickfix.import", isPreferred: true },
        { title: "Disabled fix", kind: "quickfix", disabled: { reason: "Unavailable" } },
      ],
      "/repo",
    );

    expect(selectQuickFixes(actions).map((action) => action.title)).toEqual([
      "Add missing import",
      "Remove unused variable",
    ]);
  });
});
