import { chmod, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { temporaryFolder } from "../../test/temporary-folder.ts";
import type { ShellKeptText } from "../shared/bridge-contract.ts";
import { keptFiles, sweepPartial } from "./kept-files.ts";
import { keepWhile, lossQuestion } from "./unsaved-files.ts";

beforeEach(() => {
  vi.spyOn(console, "error").mockReturnValue();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const TEXTS: readonly ShellKeptText[] = [
  { folder: "/work", path: "a.ts", text: "one", held: "on", store: "studio" },
  { folder: "/work", path: "lib/b.ts", text: "two" },
];

function setup(texts = TEXTS, silent = false) {
  const folder = join(temporaryFolder("nyte-unsaved-"), "unsaved-text");
  const files = keptFiles(folder);
  const mayLose = vi.fn(async (_question: string) => false);
  const stored = async (): Promise<readonly unknown[]> =>
    (await files.list()).map(({ stored: text }): unknown => JSON.parse(text));

  return {
    folder,
    files,
    mayLose,
    stored,
    keep: (act: () => Promise<boolean>) =>
      keepWhile({ windows: async () => ({ texts, silent }), files, mayLose }, act),
  };
}

test("the text of every window is on disk before what closes them, for its owner alone", async () => {
  const { folder, mayLose, stored, keep } = setup();
  let during: readonly unknown[] = [];

  await expect(
    keep(async () => {
      during = await stored();

      return true;
    }),
  ).resolves.toBe(true);
  expect(during).toHaveLength(2);
  expect(during).toEqual(expect.arrayContaining([...TEXTS]));
  expect(await stored()).toHaveLength(2);
  expect(mayLose).not.toHaveBeenCalled();
  expect((await stat(folder)).mode & 0o777).toBe(0o700);
  for (const name of await readdir(folder)) {
    expect((await stat(join(folder, name))).mode & 0o777).toBe(0o600);
  }
});

test("a stop that is called off forgets the text, which the windows still have", async () => {
  const { stored, keep } = setup();

  await expect(keep(async () => false)).resolves.toBe(false);
  expect(await stored()).toEqual([]);
});

test("a copy that couldn't be removed after a canceled quit isn't given back, and goes later", async () => {
  const { folder, files, stored, keep } = setup();

  await expect(
    keep(async () => {
      await chmod(folder, 0o500);

      return false;
    }),
  ).resolves.toBe(false);
  expect(await stored()).toEqual([]);
  expect(await readdir(folder)).toHaveLength(2);

  await chmod(folder, 0o700);
  await expect(
    keepWhile(
      { windows: async () => ({ texts: [], silent: false }), files, mayLose: async () => false },
      async () => true,
    ),
  ).resolves.toBe(true);
  expect(await readdir(folder)).toEqual([]);
});

test("text that can't be written is named, and nothing is closed unless the owner agrees", async () => {
  const { folder, mayLose, keep } = setup();
  const act = vi.fn(async () => true);

  await writeFile(folder, "");
  await expect(keep(act)).resolves.toBe(false);
  expect(mayLose).toHaveBeenCalledExactlyOnceWith(
    "Your unsaved changes in a.ts and b.ts will be lost.",
  );
  expect(act).not.toHaveBeenCalled();
  mayLose.mockResolvedValue(true);
  await expect(keep(act)).resolves.toBe(true);
});

test("a window that says nothing is asked about before it closes, with what is lost for sure", async () => {
  const { folder, mayLose, stored, keep } = setup(TEXTS, true);
  const act = vi.fn(async () => true);

  await expect(keep(act)).resolves.toBe(false);
  expect(mayLose).toHaveBeenLastCalledWith(
    "A window isn't responding. Unsaved changes that only it has will be lost.",
  );
  expect(act).not.toHaveBeenCalled();
  expect(await stored()).toEqual([]);
  mayLose.mockResolvedValue(true);
  await expect(keep(act)).resolves.toBe(true);
  expect(await stored()).toHaveLength(2);

  await rm(folder, { recursive: true });
  await writeFile(folder, "");
  await keep(act);
  expect(mayLose).toHaveBeenLastCalledWith(
    "Your unsaved changes in a.ts and b.ts will be lost. A window isn't responding. Unsaved changes that only it has will be lost.",
  );
});

test("a question names four files, and the folder of two that have one name", () => {
  expect(lossQuestion(["/w/a/index.ts", "/w/b/index.ts", "/w/c", "/w/d", "/w/e", "/w/f"])).toBe(
    "Your unsaved changes in a/index.ts, b/index.ts, c, d and 2 more will be lost.",
  );
  expect(lossQuestion([])).toBe("Your unsaved changes will be lost.");
});

test("a text on disk is dropped by its own ID alone, and one cut short is swept away", async () => {
  const { folder, files } = setup();
  const id = await files.keep({ folder: "/", path: "a", text: "x" });

  await mkdir(join(folder, "set-aside"));
  await writeFile(join(folder, `${id}.json.1.tmp`), "{");
  sweepPartial(folder);
  sweepPartial(join(folder, "none"));
  await files.drop(`../unsaved-text/${id}`);
  expect((await readdir(folder)).toSorted()).toEqual([`${id}.json`, "set-aside"].toSorted());
  await files.drop(id);
  expect(await files.list()).toEqual([]);
});
