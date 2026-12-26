import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ServerError } from "@nyte-ai/sdk/server";
import { afterEach, expect, test, vi } from "vitest";
import { temporaryFolder } from "../../test/temporary-folder.ts";
import type { ShellAsideText } from "../shared/bridge-contract.ts";
import { setAside, setAsideLost } from "./set-aside.ts";
import type { AsideFile } from "./set-aside.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const GONE = { path: "/w/gone/b.ts", text: "typed", why: "Its folder is gone." };

function setup() {
  const folder = join(temporaryFolder("nyte-aside-"), "set-aside");
  const answer = Promise.withResolvers<"keep" | "discard">();
  const told = Promise.withResolvers<readonly AsideFile[]>();
  const tell = vi.fn((files: readonly AsideFile[]) => {
    told.resolve(files);

    return answer.promise;
  });

  return { folder, answer, told: told.promise, tell, aside: setAside(folder, tell) };
}

test("texts with no file to go back to are told of once, and are plain files by then", async () => {
  const { folder, answer, told, tell, aside } = setup();
  const settled = vi.fn();
  const done = [aside(GONE), aside(GONE), aside({ ...GONE, path: "/w/other/b.ts" })];

  void Promise.all(done).then(settled);
  const files = await told;

  expect(files.map(({ path }) => path).toSorted()).toEqual(["/w/gone/b.ts", "/w/other/b.ts"]);
  for (const { file } of files) {
    expect(file).toMatch(/\/b-[\da-f]{8}\.ts$/u);
    expect(readFileSync(file, "utf8")).toBe("typed");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  }
  expect(settled, "the text stays where it was until the owner answers").not.toHaveBeenCalled();
  answer.resolve("keep");
  await Promise.all(done);
  expect(tell).toHaveBeenCalledOnce();
  expect(readdirSync(folder)).toHaveLength(2);
});

test("a text is set aside whatever the length of its file's name", async () => {
  const { answer, told, aside } = setup();
  const names = [
    `${"n".repeat(206)}.txt`,
    `${"n".repeat(251)}.txt`,
    `${"é".repeat(120)}.ts`,
    `a${"😀".repeat(62)}`,
    `.${"x".repeat(250)}`,
    `a.${"x".repeat(250)}`,
  ];

  answer.resolve("keep");
  await Promise.all(names.map((name) => aside({ ...GONE, path: `/w/${name}` })));
  const files = await told;

  expect(files.map(({ path }) => path.slice(3)).toSorted()).toEqual(names.toSorted());
  for (const { file } of files) {
    expect(readFileSync(file, "utf8")).toBe("typed");
    expect(file).not.toContain("\uFFFD");
  }
  expect(files.find(({ path }) => path.endsWith(".ts"))?.file).toMatch(/é-[\da-f]{8}\.ts$/u);
});

test("a file that the owner changed is not written over when its text is set aside again", async () => {
  const folder = join(temporaryFolder("nyte-aside-"), "set-aside");
  const told: string[] = [];
  const start = () =>
    setAside(folder, async (files) => {
      told.push(...files.map(({ file }) => file));

      return "keep";
    });

  await start()(GONE);
  await start()(GONE);
  expect(new Set(told).size).toBe(1);
  const [file = ""] = told;

  writeFileSync(file, "the owner's");
  await start()(GONE);
  await start()(GONE);
  expect(readFileSync(file, "utf8")).toBe("the owner's");
  expect(readdirSync(folder)).toHaveLength(2);
  expect(readFileSync(told.at(-1) ?? "", "utf8")).toBe("typed");
});

test("Discard Text removes the files", async () => {
  const { folder, answer, aside } = setup();

  answer.resolve("discard");
  await aside(GONE);
  expect(readdirSync(folder)).toEqual([]);
});

interface Held {
  text: string;
  version: number;
  dirty: boolean;
  unreadable?: string;
}

function holding(root: string, documents: Record<string, Held>, reading = (_path: string) => {}) {
  const reloaded: string[] = [];

  return {
    reloaded,
    call: async (
      method: string,
      params: { readonly folder: string; readonly path: string; readonly version?: number },
    ) => {
      if (method === "server.work") {
        return { documents: Object.keys(documents).map((path) => ({ path: join(root, path) })) };
      }
      const path = join(params.folder, params.path).slice(root.length + 1);
      const held = documents[path];

      if (held === undefined || !statSync(params.folder).isDirectory()) {
        throw new ServerError("not_found", `${params.folder} is not a folder`);
      }
      if (method === "documents.read") {
        const answer = { ...held };

        reading(path);

        return answer;
      }
      if (params.version !== held.version) throw new ServerError("conflict", "It changed.");
      reloaded.push(path);

      return { version: held.version + 1 };
    },
  };
}

test("the server lets go of a text once the owner answered, unless it changed by then", async () => {
  const root = temporaryFolder("nyte-lost-");
  const documents: Record<string, Held> = {
    "gone/deep/a.ts": { text: "a", version: 1, dirty: true },
    "there/binary.ts": { text: "b", version: 4, dirty: true, unreadable: "It is a binary file." },
    "there/fine.ts": { text: "c", version: 1, dirty: true },
    "gone/typed.ts": { text: "d", version: 1, dirty: true },
    "gone/late.ts": { text: "e", version: 1, dirty: true },
  };
  const type = (path: string): void => {
    documents[path] = { text: "more", version: 2, dirty: true };
  };
  let answered = false;

  vi.spyOn(console, "error").mockReturnValue();
  const server = holding(root, documents, (path) => {
    if (answered && path === "gone/late.ts") type(path);
  });

  mkdirSync(join(root, "there"));
  const aside = vi.fn(async ({ path }: ShellAsideText) => {
    if (path.endsWith("typed.ts")) type("gone/typed.ts");
    answered = true;
  });

  await setAsideLost(server, aside);
  expect(aside.mock.calls.map(([text]) => text)).toEqual(
    expect.arrayContaining([
      { path: join(root, "gone/deep/a.ts"), text: "a", why: "Its folder is gone." },
      { path: join(root, "there/binary.ts"), text: "b", why: "It is a binary file." },
    ]),
  );
  expect(aside).toHaveBeenCalledTimes(4);
  expect(server.reloaded.toSorted()).toEqual(["gone/deep/a.ts", "there/binary.ts"]);
});

test("a file where a folder was, and a text that can't be set aside, hold up no other", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  const root = temporaryFolder("nyte-lost-");
  const held = (text: string): Held => ({ text, version: 1, dirty: true });
  const server = holding(root, {
    "sub/a.ts": held("a"),
    "sub/deep/b.ts": held("b"),
    "gone/full.ts": held("c"),
    "gone/d.ts": held("d"),
  });

  writeFileSync(join(root, "sub"), "now a file");
  await setAsideLost(server, async ({ path }) => {
    if (path.endsWith("full.ts")) throw new Error("no space left on device");
  });
  expect(server.reloaded.toSorted()).toEqual(["gone/d.ts", "sub/a.ts", "sub/deep/b.ts"]);
});
