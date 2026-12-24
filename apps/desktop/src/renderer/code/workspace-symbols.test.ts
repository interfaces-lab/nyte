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

test("asks the open file's server workspace/symbol through language.request as the # query settles, never the code engine, and keeps only the last answer", async () => {
  const outside = { name: "Outside", kind: 12, location: { uri: "file:///elsewhere/b.ts" } };
  const { search, asked, methods } = setup((query) => (query === "Squ" ? [square, outside] : []));

  search.update("#S", "src/b.ts");
  search.update("#Sq", "src/b.ts");
  search.update("#Squ", "src/b.ts");
  expect(search.get()).toMatchObject({ needle: "Squ", loading: true });
  await vi.advanceTimersByTimeAsync(200);

  expect(asked).toEqual([{ path: "src/b.ts", query: "Squ" }]);
  expect([...methods]).toEqual(["language.request workspace/symbol"]);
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

test("says what's missing without a file to pick the server, and with a failing server", async () => {
  const { search } = setup(() => undefined);

  search.update("#Square", undefined);
  expect(search.get().error).toBe("Open a source file to search its project's symbols");

  const failing = new WorkspaceSymbolSearch(
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a server that fails every call
    { call: () => Promise.reject(new Error("no language server")) } as unknown as Connection,
    "/repo",
  );

  failing.update("#Square", "src/a.ts");
  await vi.advanceTimersByTimeAsync(200);
  expect(failing.get()).toMatchObject({ loading: false, error: "no language server" });
});
