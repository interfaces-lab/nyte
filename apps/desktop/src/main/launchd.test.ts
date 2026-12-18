import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLaunchAgentPlist,
  installLaunchAgent,
  LAUNCH_AGENT_LABEL,
  launchAgentNyte,
  launchAgentPath,
} from "./launchd.ts";
import { stageCli } from "./native/cli.ts";

const tempDirs: string[] = [];

function createTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "nyte-shell-launchd-"));

  tempDirs.push(dir);

  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function agentFor(
  home: string,
  nyte = "/Applications/Nyte.app/Contents/Resources/nyte",
  version = "1.2.3",
) {
  return {
    homeDir: home,
    nyte,
    version,
    node: "/Applications/Nyte.app/Contents/MacOS/Nyte",
    nyteHome: join(home, ".nyte"),
    logPath: join(home, "Library", "Logs", `${LAUNCH_AGENT_LABEL}.log`),
  };
}

describe("launchd", () => {
  it("starts the app's server at login the way the app does, and escapes XML", () => {
    const plist = buildLaunchAgentPlist({
      nyte: `/Applications/Nyte & Friends.app/Contents/Resources/nyte`,
      node: `/Applications/Nyte & Friends.app/Contents/MacOS/Nyte`,
      nyteHome: `/Users/dev/<nyte>"home"'1`,
      logPath: `/Users/dev/Logs/nyte & server.log`,
    });

    expect(plist).toContain(`<string>${LAUNCH_AGENT_LABEL}</string>`);
    expect(plist).toContain(
      [
        "    <string>/Applications/Nyte &amp; Friends.app/Contents/Resources/nyte</string>",
        "    <string>server</string>",
        "    <string>start</string>",
        "    <string>--home</string>",
        "    <string>/Users/dev/&lt;nyte&gt;&quot;home&quot;&apos;1</string>",
        "    <string>--node</string>",
        "    <string>/Applications/Nyte &amp; Friends.app/Contents/MacOS/Nyte</string>",
      ].join("\n"),
    );
    expect(plist).toContain("<string>/Users/dev/Logs/nyte &amp; server.log</string>");
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(plist).toContain("<key>AbandonProcessGroup</key>\n  <true/>");
    expect(plist).not.toContain("KeepAlive");
  });

  it.runIf(process.platform === "darwin")("writes a plist macOS accepts", async () => {
    const home = createTempHome();

    await installLaunchAgent(agentFor(home));

    expect(
      execFileSync("plutil", ["-lint", launchAgentPath(home)], { encoding: "utf8" }),
    ).toContain("OK");
  });

  it("writes the agent once, and rewrites it when the app moves", async () => {
    const home = createTempHome();
    const expectedPath = launchAgentPath(home);

    expect(await installLaunchAgent(agentFor(home))).toBe(true);
    expect(await installLaunchAgent(agentFor(home))).toBe(false);

    expect(
      await installLaunchAgent(agentFor(home, "/Applications/Other.app/Contents/Resources/nyte")),
    ).toBe(true);
    expect(readFileSync(expectedPath, "utf8")).toContain(
      "<string>/Applications/Other.app/Contents/Resources/nyte</string>",
    );
  });

  it("runs the staged copy of the app's nyte, not the one inside the bundle", async () => {
    const home = createTempHome();
    const resources = fakeBundle(home, "1.2.3");
    const staged = await stageCli({ resources, stages: join(home, "stages") });

    await installLaunchAgent(agentFor(home, staged));

    expect(launchAgentNyte(home)).toBe(staged);
    expect(staged.startsWith(`${resources}/`)).toBe(false);
  });

  it("an older app leaves an agent that runs a newer nyte alone, and a newer app takes it", async () => {
    const home = createTempHome();
    const stages = join(home, "stages");
    const newer = await stageCli({ resources: fakeBundle(home, "1.2.4"), stages });
    const older = await stageCli({ resources: fakeBundle(home, "1.2.3"), stages });

    expect(await installLaunchAgent(agentFor(home, newer, "1.2.4"))).toBe(true);
    expect(await installLaunchAgent(agentFor(home, older, "1.2.3"))).toBe(false);
    expect(launchAgentNyte(home)).toBe(newer);

    const newest = await stageCli({ resources: fakeBundle(home, "1.3.0"), stages });

    expect(await installLaunchAgent(agentFor(home, newest, "1.3.0"))).toBe(true);
    expect(launchAgentNyte(home)).toBe(newest);
  });

  it("an agent whose nyte is gone is rewritten", async () => {
    const home = createTempHome();
    const stages = join(home, "stages");
    const gone = await stageCli({ resources: fakeBundle(home, "9.0.0"), stages });

    await installLaunchAgent(agentFor(home, gone, "9.0.0"));
    rmSync(stages, { recursive: true });
    const older = await stageCli({ resources: fakeBundle(home, "1.2.3"), stages });

    expect(await installLaunchAgent(agentFor(home, older, "1.2.3"))).toBe(true);
    expect(launchAgentNyte(home)).toBe(older);
  });

  it("reads back a nyte whose path needs escaping", async () => {
    const home = createTempHome();
    const nyte = `/Applications/Nyte & "Friends".app/nyte`;

    await installLaunchAgent(agentFor(home, nyte));

    expect(launchAgentNyte(home)).toBe(nyte);
  });
});

function fakeBundle(root: string, version: string): string {
  const resources = join(root, `Resources-${version}`);

  mkdirSync(resources, { recursive: true });
  writeFileSync(join(resources, "nyte.version"), `${version}\n`);
  for (const name of ["nyte", "nyte-tui"]) {
    writeFileSync(join(resources, name), `#!/bin/sh\necho ${version}\n`);
    chmodSync(join(resources, name), 0o755);
  }
  for (const name of ["nyte-agent.cjs", "codemode-worker.cjs", "quickjs.wasm"]) {
    writeFileSync(join(resources, name), name);
  }

  return resources;
}
