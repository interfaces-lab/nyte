import { execFile } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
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
import { cloneTree, removeTree } from "./clone.ts";
import { adoptStagedCli, stageCli } from "./cli.ts";
import { stageRuntime } from "./runtime.ts";

const execute = promisify(execFile);
const folders: string[] = [];
const platform = process.platform;

afterEach(async () => {
  Object.defineProperty(process, "platform", { value: platform });
  vi.restoreAllMocks();
  await Promise.all(folders.splice(0).map(removeTree));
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

const STAGE = ["codemode-worker.cjs", "nyte", "nyte-agent.cjs", "nyte-tui", "quickjs.wasm"];

const PRIVATE_SIZE = `
my $wanted = pack("SSLLLLL", 5, 0, 0, 0, 0, 0, 0x8);
my $answer = "\\0" x 64;
my $path = "$ARGV[0]\\0";
syscall(220, $path, $wanted, $answer, 64, 0x21) == 0 or die "getattrlist: $!";
print((unpack("Lq", $answer))[1]);
`;

async function privateSize(path: string): Promise<number> {
  await execute("/bin/sync");

  return Number((await execute("/usr/bin/perl", ["-e", PRIVATE_SIZE, path])).stdout);
}

describe.runIf(platform === "darwin")("in a packaged macOS app", () => {
  test("a stage that has no runtime gains one with the parts Electron needs, links intact", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);

    await expect(stageRuntime({ executable, staged })).resolves.toBe(stagedRuntime(staged));

    const contents = dirname(dirname(stagedRuntime(staged)));
    expect(await entries(dirname(staged))).toEqual([...STAGE, "runtime"]);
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

  test("two launches at once share one whole runtime and leave nothing else behind", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);

    await expect(
      Promise.all([
        stageRuntime({ executable, staged }),
        stageRuntime({ executable, staged }),
        stageRuntime({ executable, staged }),
      ]),
    ).resolves.toEqual([stagedRuntime(staged), stagedRuntime(staged), stagedRuntime(staged)]);
    expect(await entries(dirname(staged))).toEqual([...STAGE, "runtime"]);
  });

  test("what a launch cut short left behind is removed, and what a running one builds is kept", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);
    const stage = dirname(staged);
    const ended = execute("/usr/bin/true");
    const pid = String(ended.child.pid);
    await ended;
    const id = "3f0b7a52-6f0e-4c1c-9b53-2f6f2f1f3c11";
    const running = `runtime.${String(process.ppid)}.${id}.tmp`;

    for (const name of [`runtime.${pid}.${id}.tmp`, running]) {
      await mkdir(join(stage, name, "Contents", "Frameworks"), { recursive: true });
    }
    await chmod(join(stage, `runtime.${pid}.${id}.tmp`, "Contents"), 0o555);

    await expect(stageRuntime({ executable, staged })).resolves.toBe(stagedRuntime(staged));
    expect(await entries(stage)).toEqual([...STAGE, "runtime", running]);
  });

  test("a clone that doesn't run is removed and logged, and the engine keeps the app's Electron", async () => {
    const root = await temporary();
    const executable = await fakeApp(root, "#!/bin/sh\nexit 1\n");
    const staged = await fakeStage(root, executable);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(stageRuntime({ executable, staged })).resolves.toBe(executable);
    expect(await entries(dirname(staged))).toEqual(STAGE);
    expect(logged).toHaveBeenCalledOnce();
  });

  test("a bundle with a part missing leaves no runtime, and the engine keeps the app's Electron", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const staged = await fakeStage(root, executable);
    await rm(join(dirname(dirname(executable)), "Info.plist"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(stageRuntime({ executable, staged })).resolves.toBe(executable);
    expect(await entries(dirname(staged))).toEqual(STAGE);
  });

  test("an unused stage goes whole with a read-only runtime, and the running server's keeps its own", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const resources = join(dirname(dirname(executable)), "Resources");
    const stages = join(root, "stages");
    const staged: string[] = [];

    for (const version of ["1.0.0", "1.1.0", "1.2.0"]) {
      await writeFile(join(resources, "nyte.version"), version);
      const nyte = await stageCli({ resources, stages });
      await stageRuntime({ executable, staged: nyte });
      staged.push(nyte);
    }
    const [unused = "", running = "", current = ""] = staged;
    await chmod(join(dirname(unused), "runtime", "Contents", "Frameworks"), 0o555);
    await chmod(join(dirname(unused), "runtime", "Contents"), 0o555);

    await adoptStagedCli(join(root, ".nyte"), current, "1.2.0", [running]);

    expect(await entries(stages)).toEqual(
      ["1.1.0", "1.2.0"].map((version) => `${version}-${process.arch}`),
    );
    expect(await entries(dirname(running))).toEqual([...STAGE, "runtime"]);
  });

  test("the staged files and the runtime share their blocks with the bundle, and are writable", async () => {
    const root = await temporary();
    const executable = await fakeApp(root);
    const contents = dirname(dirname(executable));
    const framework = join("Frameworks", "Electron.framework", "Versions", "A", "Electron");
    const bytes = Buffer.alloc(1 << 20, 7);

    for (const path of [join("Resources", "nyte-tui"), framework]) {
      await writeFile(join(contents, path), bytes);
      await chmod(join(contents, path), 0o444);
    }
    const written = join(root, "written");
    await writeFile(written, bytes);

    const staged = await fakeStage(root, executable);
    await stageRuntime({ executable, staged });
    const app = join(dirname(staged), "nyte-tui");
    const cloned = join(dirname(staged), "runtime", "Contents", framework);

    expect(await privateSize(written)).toBeGreaterThanOrEqual(bytes.length);
    expect(await privateSize(app)).toBe(0);
    expect(await privateSize(cloned)).toBe(0);
    expect((await stat(app)).mode & 0o777).toBe(0o755);
    expect((await stat(cloned)).mode & 0o777).toBe(0o644);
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

test("where nothing can clone, a tree is copied with its links and modes", async () => {
  const root = await temporary();
  const contents = dirname(dirname(await fakeApp(root)));
  const target = join(root, "copy");
  Object.defineProperty(process, "platform", { value: "linux" });

  await cloneTree(contents, target);

  const versions = join(target, "Frameworks", "Electron.framework", "Versions");
  expect(await readlink(join(versions, "Current"))).toBe("A");
  expect(await readFile(join(versions, "Current", "Electron"), "utf8")).toBe("the framework");
  expect((await stat(join(target, "MacOS", "Nyte"))).mode & 0o777).toBe(0o755);
});

test("two launches at once stage the same whole CLI", async () => {
  const root = await temporary();
  const executable = await fakeApp(root);
  const [first, second] = await Promise.all([
    fakeStage(root, executable),
    fakeStage(root, executable),
  ]);

  expect(first).toBe(second);
  expect(await entries(dirname(first))).toEqual(STAGE);
});

test("the engine keeps the Electron it was given outside a packaged macOS app", async () => {
  const root = await temporary();
  const executable = await fakeApp(root);
  const staged = await fakeStage(root, executable);
  const development = "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron";

  for (const given of [development, "/usr/local/bin/node", "/opt/Contents/MacOS/Nyte"]) {
    await expect(stageRuntime({ executable: given, staged })).resolves.toBe(given);
  }
  Object.defineProperty(process, "platform", { value: "linux" });
  await expect(stageRuntime({ executable, staged })).resolves.toBe(executable);
  expect(await entries(dirname(staged))).toEqual(STAGE);
});
