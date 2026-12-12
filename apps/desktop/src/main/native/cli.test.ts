import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  readFile,
  readlink,
  readdir,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { adoptStagedCli, installCli, stageCli } from "./cli.ts";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function temporary(prefix: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  folders.push(folder);

  return folder;
}

async function bundle(root: string, version: string): Promise<string> {
  const resources = join(root, `Resources-${version}`);
  await mkdir(resources, { recursive: true });
  await writeFile(join(resources, "nyte.version"), `${version}\n`);

  for (const name of ["nyte", "nyte-tui"]) {
    await writeFile(join(resources, name), `#!/bin/sh\necho ${version}\n`);
    await chmod(join(resources, name), 0o755);
  }

  for (const name of ["nyte-agent.cjs", "codemode-worker.cjs", "quickjs.wasm"]) {
    await writeFile(join(resources, name), name);
  }

  return resources;
}

test("the staged nyte has its terminal app and its engine, codemode's worker and wasm, beside it", async () => {
  const root = await temporary("nyte-cli-");
  const staged = await stageCli({
    resources: await bundle(root, "1.2.3"),
    stages: join(root, "stages"),
  });

  expect(staged).toBe(join(root, "stages", `1.2.3-${process.arch}`, "nyte"));
  expect((await readdir(join(root, "stages", `1.2.3-${process.arch}`))).toSorted()).toEqual([
    "codemode-worker.cjs",
    "nyte",
    "nyte-agent.cjs",
    "nyte-tui",
    "quickjs.wasm",
  ]);
});

test("installing links the Nyte home's bin/nyte, and a newer app takes over a link an older one made", async () => {
  const root = await temporary("nyte-cli-");
  const home = join(root, "home");
  const nyteHome = join(home, ".nyte");
  const stages = join(root, "stages");
  await mkdir(home, { recursive: true });
  await writeFile(join(home, ".profile"), "# profile\n");

  const older = await stageCli({ resources: await bundle(root, "1.2.3"), stages });
  const detail = await installCli(home, nyteHome, older, undefined);

  expect(await readlink(join(nyteHome, "bin", "nyte"))).toBe(older);
  expect(detail).toContain(join(nyteHome, "bin", "nyte"));
  expect(await readFile(join(home, ".profile"), "utf8")).toContain(
    `export PATH="${join(nyteHome, "bin")}:$PATH"`,
  );

  const newer = await stageCli({ resources: await bundle(root, "1.2.4"), stages });
  await adoptStagedCli(nyteHome, newer, "1.2.4");

  expect(await readlink(join(nyteHome, "bin", "nyte"))).toBe(newer);
  expect(await readdir(stages)).toEqual([`1.2.4-${process.arch}`]);
});
