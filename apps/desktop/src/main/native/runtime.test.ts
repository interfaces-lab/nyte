import { execFile } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cloneTree } from "./clone.ts";
import { stageCli } from "./cli.ts";
import { stageRuntime } from "./runtime.ts";

const execute = promisify(execFile);
const folders: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function temporary(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nyte-runtime-"));
  folders.push(folder);

  return folder;
}

const RUNS = '#!/bin/sh\n[ "$ELECTRON_RUN_AS_NODE" = 1 ] && echo 24.0.0\n';

async function fakeApp(root: string, program = RUNS): Promise<string> {
  const contents = join(root, "Nyte.app", "Contents");
  const framework = join(contents, "Frameworks", "Electron.framework");
  await mkdir(join(contents, "MacOS"), { recursive: true });
  await mkdir(join(contents, "Resources"));
  await mkdir(join(framework, "Versions", "A"), { recursive: true });
  await symlink("A", join(framework, "Versions", "Current"));
  await writeFile(join(framework, "Versions", "A", "Electron"), "the framework");
  await writeFile(join(contents, "Info.plist"), "<plist/>");
  await writeFile(join(contents, "MacOS", "Nyte"), program);
  await chmod(join(contents, "MacOS", "Nyte"), 0o755);
  await writeFile(join(contents, "Resources", "nyte.version"), "1.2.3\n");

  for (const name of [
    "nyte",
    "nyte-tui",
    "nyte-agent.cjs",
    "codemode-worker.cjs",
    "quickjs.wasm",
  ]) {
    await writeFile(join(contents, "Resources", name), name);
  }
  await mkdir(join(contents, "Resources", "ui"));
  await writeFile(join(contents, "Resources", "ui", "index.html"), "");

  return join(contents, "MacOS", "Nyte");
}

async function fakeStage(root: string, executable: string): Promise<string> {
  return stageCli({
    resources: join(dirname(dirname(executable)), "Resources"),
    stages: join(root, "stages"),
  });
}

function stagedRuntime(staged: string): string {
  return join(dirname(staged), "runtime", "Contents", "MacOS", "Nyte");
}

async function entries(folder: string): Promise<string[]> {
  return (await readdir(folder)).toSorted();
}

const STAGE = ["codemode-worker.cjs", "nyte", "nyte-agent.cjs", "nyte-tui", "quickjs.wasm", "ui"];

describe.runIf(process.platform === "darwin")("in a packaged macOS app", () => {
  test("a stage that has no runtime gains one with the parts Electron needs, links intact", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);

    await expect(stageRuntime({ executable, staged })).resolves.toBe(stagedRuntime(staged));

    const contents = dirname(dirname(stagedRuntime(staged)));
    expect(await entries(dirname(staged))).toEqual([...STAGE, "runtime"].toSorted());
    expect(await entries(contents)).toEqual(["Frameworks", "Info.plist", "MacOS"]);
    expect(
      await readlink(join(contents, "Frameworks", "Electron.framework", "Versions", "Current")),
    ).toBe("A");
  });

  test("a runtime that is there is used as it is, even once the app's bundle is gone", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);
    await stageRuntime({ executable, staged });
    const before = await stat(stagedRuntime(staged));
    await rm(join(root, "Nyte.app"), { recursive: true });

    await expect(stageRuntime({ executable, staged })).resolves.toBe(stagedRuntime(staged));
    expect((await stat(stagedRuntime(staged))).ino).toBe(before.ino);
  });

  test("what a launch cut short left behind is built again", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);
    await mkdir(join(dirname(staged), "runtime.tmp", "Contents", "Frameworks"), {
      recursive: true,
    });

    await expect(stageRuntime({ executable, staged })).resolves.toBe(stagedRuntime(staged));
    expect(await entries(dirname(staged))).toEqual([...STAGE, "runtime"].toSorted());
  });

  test("a clone that doesn't run is logged, and the engine keeps the app's Electron", async () => {
    const root = await temporary();
    const executable = await fakeApp(root, "#!/bin/sh\nexit 1\n");
    const staged = await fakeStage(root, executable);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(stageRuntime({ executable, staged })).resolves.toBe(executable);
    expect(logged).toHaveBeenCalledOnce();
  });

  test("a clone drops the quarantine of a downloaded app", async () => {
    const root = await temporary();
    const source = join(root, "source");
    await writeFile(source, "downloaded");
    await execute("/usr/bin/xattr", ["-w", "com.apple.quarantine", "0181;00000000;Test;", source]);

    await cloneTree(source, join(root, "target"));

    const { stdout } = await execute("/usr/bin/xattr", [join(root, "target")]);
    expect(stdout).not.toContain("com.apple.quarantine");
  });
});
