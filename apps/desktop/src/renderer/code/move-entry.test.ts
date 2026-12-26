import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { LanguageStatus } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import { failedServers, moveEntry } from "./move-entry.ts";

function server(answers: {
  readonly servers?: readonly LanguageStatus[];
  readonly move?: () => Promise<object>;
}) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls a move makes
  const connection = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "language.status") return Promise.resolve({ servers: answers.servers ?? [] });
      if (method === "language.move") return answers.move?.() ?? Promise.resolve({});
      return Promise.resolve({});
    },
  } as unknown as Connection;

  return { connection, calls, methods: () => calls.map((call) => call.method) };
}

const gopls = (state: LanguageStatus["state"]): LanguageStatus => ({
  name: "gopls",
  root: "/repo",
  state,
});

describe("moveEntry", () => {
  test("moves a TypeScript file, JSON included, with language.move so its imports follow", async () => {
    for (const path of ["src/a.ts", "src/b.tsx", "src/c.mjs", "src/d.cts", "data/e.json"]) {
      const { connection, calls } = server({});

      expect(
        await moveEntry(connection, "/repo", { from: path, to: `lib/${path}`, entryKind: "file" }),
      ).toEqual({});
      expect(calls).toEqual([
        { method: "language.move", params: { folder: "/repo", from: path, to: `lib/${path}` } },
      ]);
    }
  });

  test("asks language.status about other files, and moves them with language.move when a server serves them", async () => {
    const served = server({ servers: [gopls("ready")] });
    const failing = server({ servers: [gopls("failed")] });

    await moveEntry(served.connection, "/repo", { from: "a.go", to: "b.go", entryKind: "file" });
    await moveEntry(failing.connection, "/repo", { from: "a.go", to: "b.go", entryKind: "file" });
    expect(served.methods()).toEqual(["language.status", "language.move"]);
    expect(failing.methods()).toEqual(["language.status", "language.move"]);
  });

  test("moves a file no installed server serves, and a folder, as they are", async () => {
    const plain = server({});
    const missing = server({ servers: [gopls("missing")] });
    const folder = server({});

    await moveEntry(plain.connection, "/repo", { from: "a.md", to: "b.md", entryKind: "file" });
    await moveEntry(missing.connection, "/repo", { from: "a.go", to: "b.go", entryKind: "file" });
    await moveEntry(folder.connection, "/repo", { from: "src", to: "lib", entryKind: "folder" });
    expect(plain.methods()).toEqual(["language.status", "files.move"]);
    expect(missing.methods()).toEqual(["language.status", "files.move"]);
    expect(folder.calls).toEqual([
      { method: "files.move", params: { folder: "/repo", from: "src", to: "lib" } },
    ]);
  });

  test("refuses, without a plain move, while the file has unsaved changes", async () => {
    const refused = new ServerError(
      "conflict",
      "src/a.ts has unsaved changes; save them or drop them before moving it",
    );
    const { connection, methods } = server({ move: () => Promise.reject(refused) });

    await expect(
      moveEntry(connection, "/repo", { from: "src/a.ts", to: "src/b.ts", entryKind: "file" }),
    ).rejects.toBe(refused);
    expect(methods()).toEqual(["language.move"]);
  });

  test("reports a move whose edits to what refers to the file failed as moved, with a warning", async () => {
    const message =
      "src/a.ts moved to src/b.ts, but what refers to it wasn't all updated: typescript: src/c.ts changed since typescript made the edit";
    const { connection } = server({
      move: () => Promise.reject(new ServerError("conflict", message)),
    });

    expect(
      await moveEntry(connection, "/repo", { from: "src/a.ts", to: "src/b.ts", entryKind: "file" }),
    ).toEqual({ warning: message });
  });
});

describe("failedServers", () => {
  const files = (...paths: readonly string[]) =>
    paths.map((from) => ({ from, to: `lib/${from}`, entryKind: "file" as const }));

  test("names a server that can't start once, with its files, and moves nothing", async () => {
    const calls: string[] = [];
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls a check makes
    const connection = {
      call: (method: string, { path }: { readonly path: string }) => {
        calls.push(`${method} ${path}`);
        if (method === "language.tokens") return Promise.reject(new Error("gopls failed: no go"));
        const state = path.endsWith(".go") ? "failed" : "ready";

        return Promise.resolve({ servers: [{ ...gopls(state), message: "no go" }] });
      },
    } as unknown as Connection;

    expect(await failedServers(connection, "/repo", files("a.go", "a.ts", "b.go"))).toEqual([
      { name: "gopls", message: "no go", paths: ["a.go", "b.go"] },
    ]);
    expect(calls.filter((call) => !call.startsWith("language.status"))).toEqual([
      "language.tokens a.go",
    ]);
  });

  test("a server that failed before and starts now is not named, nor is a folder asked about", async () => {
    const { connection, methods } = server({ servers: [gopls("failed")] });

    expect(await failedServers(connection, "/repo", files("a.go"))).toEqual([]);
    expect(methods()).toEqual(["language.status", "language.tokens"]);
    expect(
      await failedServers(connection, "/repo", [{ from: "src", to: "lib", entryKind: "folder" }]),
    ).toEqual([]);
    expect(methods()).toHaveLength(2);
  });

  test("a server that is off because the folder isn't trusted is named, and not asked to start", async () => {
    const off = { ...gopls("untrusted"), message: "the folder is not trusted" };
    const { connection, methods } = server({ servers: [off] });

    expect(await failedServers(connection, "/repo", files("a.go", "b.go"))).toEqual([
      { name: "gopls", message: "the folder is not trusted", paths: ["a.go", "b.go"] },
    ]);
    expect(methods()).toEqual(["language.status", "language.status"]);
  });
});
