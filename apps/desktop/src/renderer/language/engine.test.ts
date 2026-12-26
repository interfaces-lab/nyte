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
  readonly language?: boolean;
  readonly answer: (method: string, params: Record<string, unknown>) => unknown;
}) {
  const calls: Call[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls the editor's code questions make, answered by the test
  const connection = {
    supports: (method: string) =>
      method === "language.uses" || method === "language.rename"
        ? input.language === true
        : input.engine || !method.startsWith("code."),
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

test("every use is asked of language.uses, and the answer says what it left unchecked", async () => {
  const { connection, calls } = server({
    engine: true,
    language: true,
    answer: () => ({
      uses: [{ path: "app/main.go", line: 10, column: 3, text: "lib.Serve()" }],
      others: ["web/built.go"],
      unchecked: ["web/built.go"],
      state: "partial",
      why: "1 files where Serve is read from a copy of its package",
    }),
  });
  const request = { folder: FOLDER, path: "lib/lib.go", line: 6, character: 15, connection };

  expect(await findEveryUse({ ...request, includeDeclaration: true })).toEqual({
    uses: [{ target: { path: "app/main.go", line: 10, column: 3 }, snippet: "lib.Serve()" }],
    note: "Partial. Not checked: 1 files where Serve is read from a copy of its package.",
    unavailable: undefined,
  });
  expect(calls).toEqual([
    {
      method: "language.uses",
      params: { folder: FOLDER, path: "lib/lib.go", line: 7, column: 16 },
    },
  ]);
});

describe("rename", () => {
  const request = { folder: FOLDER, path: "lib/lib.go", line: 6, character: 15, newName: "View" };

  test("language.rename applies a complete rename, and a partial one once the owner says so", async () => {
    const answers = [
      { applied: true, id: "3f2a", files: 2, places: 3, others: [], state: "complete" },
      {
        applied: false,
        id: "3f2a",
        files: 2,
        places: 3,
        others: [],
        state: "partial",
        why: "a_plan9.go",
      },
      {
        applied: true,
        id: "3f2a",
        files: 2,
        places: 3,
        others: [],
        state: "partial",
        why: "a_plan9.go",
      },
      { applied: false, files: 0, places: 0, others: [], state: "unavailable", why: "gopls: no" },
      { applied: false, id: "e3b0", files: 0, places: 0, others: [], state: "complete" },
    ];
    const { connection, calls } = server({
      engine: true,
      language: true,
      answer: () => answers.shift(),
    });

    expect(await renameSymbol({ ...request, connection })).toEqual({ kind: "applied" });
    expect(await renameSymbol({ ...request, connection })).toEqual({
      kind: "partial",
      id: "3f2a",
      places: 3,
      files: 2,
      unchecked: [],
      note: "Not checked: a_plan9.go.",
    });
    expect(await renameSymbol({ ...request, connection, expect: "3f2a" })).toEqual({
      kind: "applied",
    });
    expect(calls[2]).toEqual({
      method: "language.rename",
      params: {
        folder: FOLDER,
        path: "lib/lib.go",
        line: 7,
        column: 16,
        new_name: "View",
        expect: "3f2a",
      },
    });
    expect(await renameSymbol({ ...request, connection })).toEqual({
      kind: "unavailable",
      reason: "gopls: no",
    });
    expect(await renameSymbol({ ...request, connection })).toEqual({ kind: "nothing" });

    const named = "2 files where Serve may be this name, read from a copy of its package";
    const unchecked = ["web/built.ts", "web/lost.ts"];

    for (const [why, note] of [
      [named, ""],
      [`6 of the 1006 files; ${named}`, "Not checked: 6 of the 1006 files."],
    ] as const) {
      const partial = { applied: false, id: "3f2a", files: 2, places: 3, others: [] };

      Object.assign(partial, { state: "partial", why, unchecked });
      answers.push({ ...partial, state: "partial" });
      expect(await renameSymbol({ ...request, connection })).toMatchObject({ unchecked, note });
    }
  });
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
      unchecked: [],
      note: "Partial. Not checked: lib/lib_plan9.go (not loaded by gopls).",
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
