import type { Connection } from "@nyte-ai/sdk/connect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WorkspaceSymbolSearch } from "./workspace-symbols.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(answer: (query: string) => unknown) {
  const asked: { path: string; query: string }[] = [];
  const methods = new Set<string>();
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the search makes, answered by the test
  const connection = {
    call: (name: string, input: { path: string; method: string; params: { query: string } }) => {
      methods.add(`${name} ${input.method}`);
      asked.push({ path: input.path, query: input.params.query });
      return Promise.resolve({ result: answer(input.params.query) });
    },
  } as unknown as Connection;

  return { search: new WorkspaceSymbolSearch(connection, "/repo"), asked, methods };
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

test("asks the open file's server workspace/symbol through language.request as each letter is typed, never the code engine, and keeps only the last answer", async () => {
  const outside = { name: "Outside", kind: 12, location: { uri: "file:///elsewhere/b.ts" } };
  const { search, asked, methods } = setup((query) => (query === "Squ" ? [square, outside] : []));

  search.update("#S", "src/b.ts", ["src/a.ts", "src/b.ts"]);
  search.update("#Sq", "src/b.ts", ["src/a.ts", "src/b.ts"]);
  search.update("#Squ", "src/b.ts", ["src/a.ts", "src/b.ts"]);
  expect(search.get()).toMatchObject({ needle: "Squ", loading: true });
  await vi.advanceTimersByTimeAsync(200);

  expect(asked.map(({ path, query }) => `${path} ${query}`)).toEqual([
    "src/b.ts S",
    "src/b.ts Sq",
    "src/b.ts Squ",
  ]);
  expect([...methods]).toEqual(["language.request workspace/symbol"]);
  expect(search.get()).toMatchObject({
    needle: "Squ",
    loading: false,
    items: [
      { name: "Square", kind: "class", container: "shapes", path: "src/a.ts", line: 2, column: 14 },
    ],
  });

  search.update("> Format", "src/b.ts", ["src/a.ts", "src/b.ts"]);
  expect(search.get()).toMatchObject({ needle: "", items: [], loading: false });
});

test("says what's missing without a file to pick the server, and with a failing server", async () => {
  const { search } = setup(() => undefined);

  search.update("#Square", undefined, ["README.md"]);
  expect(search.get().error).toBe("No file here has symbols to search");

  const failing = new WorkspaceSymbolSearch(
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a server that fails every call
    { call: () => Promise.reject(new Error("no language server")) } as unknown as Connection,
    "/repo",
  );

  failing.update("#Square", "src/a.ts", ["src/a.ts"]);
  await vi.advanceTimersByTimeAsync(200);
  expect(failing.get()).toMatchObject({
    loading: false,
    error: "TypeScript and JavaScript wasn’t searched: no language server",
  });
});

test("asks a server for each language of the folder, whatever file is in front, and names the ones that gave no answer", async () => {
  const add = {
    name: "Add",
    kind: 12,
    location: {
      uri: "file:///repo/sum.go",
      range: { start: { line: 4, character: 5 }, end: { line: 4, character: 8 } },
    },
  };
  const asked: string[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the search makes, answered by the file's language
  const connection = {
    call: (_method: string, { path }: { path: string }) => {
      asked.push(path);
      if (path.endsWith(".md")) return Promise.reject(new Error("no server for notes.md"));
      if (path.endsWith(".py")) return Promise.reject(new Error("pyright is missing"));

      return Promise.resolve({ result: path.endsWith(".go") ? [add] : [] });
    },
  } as unknown as Connection;
  const search = new WorkspaceSymbolSearch(connection, "/repo");
  const files = ["main.ts", "notes.md", "other.ts", "sum.go", "sum_test.go", "tool.py"];

  search.update("#Add", "other.ts", files);
  await vi.advanceTimersByTimeAsync(200);
  expect(asked.splice(0)).toEqual(["other.ts", "sum.go", "tool.py"]);
  expect(search.get()).toMatchObject({
    items: [{ name: "Add", path: "sum.go", line: 5 }],
    loading: false,
    error: undefined,
    unsearched: "Python wasn’t searched: pyright is missing",
  });

  search.update("#Ad", "notes.md", files);
  await vi.advanceTimersByTimeAsync(200);
  expect(asked).toEqual(["notes.md", "main.ts", "sum.go", "tool.py"]);
  expect(search.get()).toMatchObject({ items: [{ name: "Add" }], error: undefined });
});
