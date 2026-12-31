import type { Connection } from "@nyte-ai/sdk/connect";
import type { CodeAnswer } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import { findEveryUse, renameSymbol, unavailableReason, uncheckedNote } from "./engine.ts";

const FOLDER = "/Users/dev/nyte";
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

test("a partial answer and an unavailable one say so in a line", () => {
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

  expect(uncheckedNote(partial)).toBe(
    "Partial. Not checked: lib/lib_plan9.go (not loaded by gopls); 2 files in ext (outside server, the root of gopls); a.go and 3 more (over the 1000 files a call takes up with gopls); and 1 more.",
  );
  expect(uncheckedNote({ state: "complete" })).toBeUndefined();
  expect(unavailableReason(partial)).toBeUndefined();
  expect(
    unavailableReason({ state: "unavailable", reason: "typescript has no diagnosticProvider" }),
  ).toBe("typescript can’t list problems when asked");
  expect(unavailableReason({ state: "unavailable", reason: "pyright is not installed" })).toBe(
    "pyright is not installed",
  );
});

test("every use is asked of code.references, with the declaration only when it is asked for, and the answer says what it left unchecked", async () => {
  const { connection, calls } = server({
    engine: true,
    answer: () => ({
      references: [
        { path: "app/main.go", line: 10, column: 3, text: "lib.Serve()" },
        { path: "lib/lib.go", line: 7, column: 6, text: "func Serve() {", declaration: true },
      ],
      answer: {
        state: "partial",
        provider: "gopls",
        unchecked: [{ what: "web/built.go", why: "gopls: no package" }],
      },
    }),
  });
  const request = { folder: FOLDER, path: "lib/lib.go", line: 6, character: 15, connection };
  const use = { target: { path: "app/main.go", line: 10, column: 3 }, snippet: "lib.Serve()" };
  const declaration = {
    target: { path: "lib/lib.go", line: 7, column: 6 },
    snippet: "func Serve() {",
  };

  expect(await findEveryUse({ ...request, includeDeclaration: true })).toEqual({
    uses: [use, declaration],
    note: "Partial. Not checked: web/built.go (gopls: no package).",
    unavailable: undefined,
  });
  expect((await findEveryUse({ ...request, includeDeclaration: false })).uses).toEqual([use]);
  expect(calls[0]).toEqual({
    method: "code.references",
    params: { folder: FOLDER, path: "lib/lib.go", line: 7, column: 16 },
  });
});

describe("rename", () => {
  const request = { folder: FOLDER, path: "lib/lib.go", line: 6, character: 15, newName: "View" };

  const partial: CodeAnswer = {
    state: "partial",
    provider: "gopls",
    checked: "gopls has loaded 4 of 5 files",
    unchecked: [
      { what: "lib/lib_plan9.go", why: "not loaded by gopls", files: ["lib/lib_plan9.go"] },
      { what: "my lib/a.go", why: "View is taken", files: ["my lib/a.go", "lib/lib_plan9.go"] },
    ],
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
      doubtful: ["lib/lib_plan9.go", "my lib/a.go"],
      note: "Check first: lib/lib_plan9.go (not loaded by gopls); my lib/a.go (View is taken).",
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
