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
import { dirname, join } from "node:path";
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

  await mkdir(join(resources, "ui", "assets"), { recursive: true });
  await writeFile(join(resources, "ui", "index.html"), `ui of ${version}`);
  await writeFile(join(resources, "ui", "assets", "app.js"), "");

  return resources;
}

test("the staged nyte has its terminal app and its engine, codemode's worker, wasm and the UI, beside it", async () => {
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
    "ui",
  ]);
  expect((await readdir(join(dirname(staged), "ui"))).toSorted()).toEqual(["assets", "index.html"]);
});

test("a stage made without the UI gains one, and a stage that has one keeps it", async () => {
  const root = await temporary("nyte-cli-");
  const resources = await bundle(root, "1.2.3");
  const stages = join(root, "stages");
  const page = join(dirname(await stageCli({ resources, stages })), "ui", "index.html");

  await rm(dirname(page), { recursive: true });
  await writeFile(join(resources, "nyte"), "another build of the same version");
  const staged = await stageCli({ resources, stages });

  expect(await readFile(page, "utf8")).toBe("ui of 1.2.3");
  expect(await readFile(staged, "utf8")).toContain("echo 1.2.3");

  await writeFile(join(resources, "ui", "index.html"), "a newer UI around the same server");
  await stageCli({ resources, stages });

  expect(await readFile(page, "utf8")).toBe("ui of 1.2.3");
  expect((await readdir(dirname(staged))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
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
  await adoptStagedCli(nyteHome, newer, "1.2.4", [newer]);

  expect(await readlink(join(nyteHome, "bin", "nyte"))).toBe(newer);
  expect(await readdir(stages)).toEqual([`1.2.4-${process.arch}`]);
});

test("an older app leaves a newer command linked, and keeps the stages the server and the command run from", async () => {
  const root = await temporary("nyte-cli-");
  const home = join(root, "home");
  const nyteHome = join(home, ".nyte");
  const stages = join(root, "stages");
  await mkdir(home, { recursive: true });

  const linked = await stageCli({ resources: await bundle(root, "1.3.0"), stages });
  await installCli(home, nyteHome, linked, undefined);
  const running = await stageCli({ resources: await bundle(root, "1.2.4"), stages });
  await stageCli({ resources: await bundle(root, "1.2.2"), stages });
  const older = await stageCli({ resources: await bundle(root, "1.2.3"), stages });

  await adoptStagedCli(nyteHome, older, "1.2.3", [running]);

  expect(await readlink(join(nyteHome, "bin", "nyte"))).toBe(linked);
  expect((await readdir(stages)).toSorted()).toEqual(
    ["1.2.3", "1.2.4", "1.3.0"].map((version) => `${version}-${process.arch}`),
  );
});

test("a command whose stage is gone is linked to this app's", async () => {
  const root = await temporary("nyte-cli-");
  const home = join(root, "home");
  const nyteHome = join(home, ".nyte");
  const stages = join(root, "stages");
  await mkdir(home, { recursive: true });

  const gone = await stageCli({ resources: await bundle(root, "2.0.0"), stages });
  await installCli(home, nyteHome, gone, undefined);
  await rm(dirname(gone), { recursive: true });
  const older = await stageCli({ resources: await bundle(root, "1.2.3"), stages });

  await adoptStagedCli(nyteHome, older, "1.2.3", [older]);

  expect(await readlink(join(nyteHome, "bin", "nyte"))).toBe(older);
});

test("a nyte the user installed elsewhere is taken over only when it is older", async () => {
  const root = await temporary("nyte-cli-");
  const nyteHome = join(root, "home", ".nyte");
  const stages = join(root, "stages");
  const link = join(nyteHome, "bin", "nyte");
  await mkdir(join(nyteHome, "bin"), { recursive: true });
  await writeFile(link, "#!/bin/sh\necho 1.3.0\n");
  await chmod(link, 0o755);
  const staged = await stageCli({ resources: await bundle(root, "1.2.3"), stages });

  await adoptStagedCli(nyteHome, staged, "1.2.3", [staged]);

  expect(await readlink(link).catch(() => "a file")).toBe("a file");

  await writeFile(link, "#!/bin/sh\necho 1.2.0\n");
  await adoptStagedCli(nyteHome, staged, "1.2.3", [staged]);

  expect(await readlink(link)).toBe(staged);
});
