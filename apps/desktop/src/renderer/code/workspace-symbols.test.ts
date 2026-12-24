import type { Connection } from "@nyte-ai/sdk/connect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SYMBOLS_SHOWN } from "../language/engine.ts";
import { WorkspaceSymbolSearch } from "./workspace-symbols.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(answer: (query: string) => unknown) {
  const asked: { path: string; query: string }[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the search makes, answered by the test
  const connection = {
    supports: (method: string) => !method.startsWith("code."),
    call: (_name: string, input: { path: string; params: { query: string } }) => {
      asked.push({ path: input.path, query: input.params.query });
      return Promise.resolve({ result: answer(input.params.query) });
    },
  } as unknown as Connection;

  return { search: new WorkspaceSymbolSearch(connection, "/repo"), asked };
}

const square = {
  name: "Square",
  kind: 5,
  containerName: "shapes",
  location: {
    uri: "file:///repo/src/a.ts",
    range: { start: { line: 1, character: 13 }, end: { line: 1, character: 19 } },
  },
};

test("without code.symbols, asks the open file's server as the # query settles, and keeps only the last answer", async () => {
  const outside = { name: "Outside", kind: 12, location: { uri: "file:///elsewhere/b.ts" } };
  const { search, asked } = setup((query) => (query === "Squ" ? [square, outside] : []));

  search.update("#S", "src/b.ts");
  search.update("#Sq", "src/b.ts");
  search.update("#Squ", "src/b.ts");
  expect(search.get()).toMatchObject({ needle: "Squ", loading: true });
  await vi.advanceTimersByTimeAsync(200);

  expect(asked).toEqual([{ path: "src/b.ts", query: "Squ" }]);
  expect(search.get()).toMatchObject({
    needle: "Squ",
    loading: false,
    items: [
      { name: "Square", kind: "class", container: "shapes", path: "src/a.ts", line: 2, column: 14 },
    ],
  });

  search.update("> Format", "src/b.ts");
  expect(search.get()).toMatchObject({ needle: "", items: [], loading: false });
});

test("without code.symbols, says what's missing without a file to pick the server, and with a failing server", async () => {
  const { search } = setup(() => undefined);

  search.update("#Square", undefined);
  expect(search.get().error).toBe("Open a source file to search its project's symbols");

  const failing = new WorkspaceSymbolSearch(
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a server that fails every call
    {
      supports: (method: string) => !method.startsWith("code."),
      call: () => Promise.reject(new Error("no language server")),
    } as unknown as Connection,
    "/repo",
  );

  failing.update("#Square", "src/a.ts");
  await vi.advanceTimersByTimeAsync(200);
  expect(failing.get()).toMatchObject({ loading: false, error: "no language server" });
});

function server(engine: boolean, answer: (params: Record<string, unknown>) => unknown) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call a symbol search makes, answered by the test
  const connection = {
    supports: (method: string) => engine || !method.startsWith("code."),
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });

      return Promise.resolve().then(() => answer(params));
    },
  } as unknown as Connection;

  return { connection, calls };
}

const symbol = (name: string, line: number) => ({
  path: "lib/host.ts",
  line,
  column: 5,
  text: "",
  name,
  kind: "function",
  end_line: line,
  end_column: 9,
});

test("a symbol search asks code.symbols for the whole folder with no file open, and says what a long or partial list leaves out", async () => {
  const { connection, calls } = server(true, () => ({
    symbols: Array.from({ length: SYMBOLS_SHOWN + 5 }, (_, index) => symbol("host", index + 1)),
    answer: {
      state: "partial",
      checked: "998 files read",
      unchecked: [
        { what: "a.tsx and 2006 more", why: "over the 400 files a call takes up with typescript" },
      ],
    },
  }));
  const search = new WorkspaceSymbolSearch(connection, "/repo");

  search.update("#host", undefined);
  expect(search.get()).toMatchObject({ needle: "host", loading: true });
  await vi.advanceTimersByTimeAsync(200);

  expect(calls).toEqual([{ method: "code.symbols", params: { folder: "/repo", query: "host" } }]);
  expect(search.get()).toMatchObject({
    needle: "host",
    loading: false,
    error: undefined,
    note: `First ${String(SYMBOLS_SHOWN)} of ${String(SYMBOLS_SHOWN + 5)}. Partial. Not checked: a.tsx and 2006 more (over the 400 files a call takes up with typescript).`,
  });
  expect(search.get().items).toHaveLength(SYMBOLS_SHOWN);
});

test("a search no provider can answer says why, and a complete one says nothing more", async () => {
  let answer: unknown = {
    symbols: [],
    answer: {
      state: "unavailable",
      provider: "pyright",
      reason: "pyright is not installed: install basedpyright-langserver or pyright-langserver",
    },
  };
  const { connection } = server(true, () => answer);
  const search = new WorkspaceSymbolSearch(connection, "/repo");

  search.update("#thing", "thing.py");
  await vi.advanceTimersByTimeAsync(200);
  expect(search.get()).toEqual({
    needle: "thing",
    items: [],
    loading: false,
    error: "pyright is not installed: install basedpyright-langserver or pyright-langserver",
    note: undefined,
  });

  answer = { symbols: [symbol("host", 1)], answer: { state: "complete", checked: "2 files read" } };
  search.update("#host", "thing.py");
  await vi.advanceTimersByTimeAsync(200);
  expect(search.get()).toEqual({
    needle: "host",
    items: [
      { name: "host", kind: "function", container: "", path: "lib/host.ts", line: 1, column: 5 },
    ],
    loading: false,
    error: undefined,
    note: undefined,
  });
});
