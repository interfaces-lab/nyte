import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, expect, test } from "vitest";
import { adoptStagedCli, installCli, stageCli } from "./cli.ts";

const directories: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  directories.push(dir);

  return dir;
}

async function writeExecutable(path: string, content: string): Promise<void> {
  await writeFile(path, content);
  await chmod(path, 0o755);
}

async function createInstallFixture(prefix: string): Promise<{
  readonly root: string;
  readonly home: string;
  readonly staged: string;
}> {
  const root = await tempDir(prefix);
  const home = join(root, "home");
  const staged = join(root, "stage", "nyte");
  await mkdir(home, { recursive: true });
  await mkdir(join(root, "stage"), { recursive: true });
  await writeExecutable(staged, "#!/bin/sh\necho 1.0.0\n");

  return { root, home, staged };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test("installCli creates ~/.zshrc on a fresh zsh home and finds nyte on a second run", async () => {
  const { home, staged } = await createInstallFixture("nyte-cli-fresh-");

  const first = await installCli(home, staged, "/bin/zsh");
  const zshrc = join(home, ".zshrc");

  expect(await readlink(join(home, ".nyte", "bin", "nyte"))).toBe(staged);
  expect(await readFile(zshrc, "utf8")).toBe(
    `# nyte\nexport PATH="${join(home, ".nyte", "bin")}:$PATH"\n`,
  );
  expect(first).toContain(zshrc);

  const second = await installCli(home, staged, "/bin/zsh");
  expect(second).toContain("already finds it on your PATH");
});

test("installCli creates nested fish config on a fresh fish home", async () => {
  const { home, staged } = await createInstallFixture("nyte-cli-fish-");

  const detail = await installCli(home, staged, "/nonexistent/fish");
  const config = join(home, ".config", "fish", "config.fish");

  expect(await readFile(config, "utf8")).toBe(
    `# nyte\nfish_add_path ${join(home, ".nyte", "bin")}\n`,
  );
  expect(detail).toContain(config);
});

test("installCli appends cleanly to an existing .zshrc without trailing newline", async () => {
  const { home, staged } = await createInstallFixture("nyte-cli-append-");
  await writeFile(join(home, ".zshrc"), "export FOO=1");

  const detail = await installCli(home, staged, "/bin/zsh");

  expect(detail).toContain(join(home, ".zshrc"));
  expect(await readFile(join(home, ".zshrc"), "utf8")).toBe(
    `export FOO=1\n\n# nyte\nexport PATH="${join(home, ".nyte", "bin")}:$PATH"\n`,
  );
});

test("installCli reports when another nyte shadows ~/.nyte/bin/nyte", async () => {
  const { root, home, staged } = await createInstallFixture("nyte-cli-shadow-");
  const otherBin = join(root, "other-bin");
  await mkdir(otherBin, { recursive: true });
  await writeExecutable(join(otherBin, "nyte"), "#!/bin/sh\necho 0.1.0\n");
  await writeFile(join(home, ".zshrc"), `export PATH="${otherBin}:$PATH"\n`);

  const detail = await installCli(home, staged, "/bin/zsh");

  expect(detail).toContain(`runs ${join(otherBin, "nyte")} first`);
});

test("stageCli stages nyte with sibling nyte-tui and nyte-agent.cjs when bundled", async () => {
  const root = await tempDir("nyte-cli-stage-");
  const resources = join(root, "resources");
  const stages = join(root, "stages");
  await mkdir(resources, { recursive: true });
  await writeFile(join(resources, "nyte.version"), "0.4.0\n");
  await writeFile(join(resources, "nyte"), "go-binary");
  await writeFile(join(resources, "nyte-tui"), "tui-binary");
  await writeFile(join(resources, "nyte-agent.cjs"), "module.exports = {};\n");

  const staged = await stageCli({ resources, stages });
  const stageDir = join(stages, `0.4.0-${process.arch}`);

  expect(staged).toBe(join(stageDir, "nyte"));
  expect(await readFile(join(stageDir, "nyte"), "utf8")).toBe("go-binary");
  expect(await readFile(join(stageDir, "nyte-tui"), "utf8")).toBe("tui-binary");
  expect(await readFile(join(stageDir, "nyte-agent.cjs"), "utf8")).toBe("module.exports = {};\n");
  expect((await stat(join(stageDir, "nyte"))).mode & 0o111).not.toBe(0);
  expect((await stat(join(stageDir, "nyte-tui"))).mode & 0o111).not.toBe(0);
  expect((await stat(join(stageDir, "nyte-agent.cjs"))).mode & 0o111).toBe(0);
});

test("adoptStagedCli upgrades older nyte answering version or --version and prunes old stages", async () => {
  const root = await tempDir("nyte-cli-adopt-");
  const home = join(root, "home");
  const stages = join(root, "stages");
  const oldStage = join(stages, `0.1.0-${process.arch}`);
  const newStage = join(stages, `0.2.0-${process.arch}`);
  await mkdir(join(home, ".nyte", "bin"), { recursive: true });
  await mkdir(oldStage, { recursive: true });
  await mkdir(newStage, { recursive: true });

  const newBinary = join(newStage, "nyte");
  await writeExecutable(
    newBinary,
    '#!/bin/sh\nif [ "$1" = "version" ]; then echo 0.2.0; exit 0; fi\nexit 1\n',
  );

  const link = join(home, ".nyte", "bin", "nyte");
  await writeExecutable(
    link,
    '#!/bin/sh\nif [ "$1" = "version" ]; then echo 0.1.5; exit 0; fi\nexit 1\n',
  );

  await adoptStagedCli(home, newBinary, "0.2.0");

  expect(await readlink(link)).toBe(newBinary);
  expect(await readdir(stages)).toEqual([`0.2.0-${process.arch}`]);

  await rm(link);
  await writeExecutable(
    link,
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.1.9; exit 0; fi\nexit 1\n',
  );

  await adoptStagedCli(home, newBinary, "0.2.0");
  expect(await readlink(link)).toBe(newBinary);
});
