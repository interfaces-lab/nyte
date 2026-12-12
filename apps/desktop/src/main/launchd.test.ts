import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLaunchAgentPlist,
  getLaunchAgentStatus,
  installLaunchAgent,
  LAUNCH_AGENT_LABEL,
  launchAgentPath,
  uninstallLaunchAgent,
} from "./launchd.ts";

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

function agentFor(home: string, nyte = "/Applications/Nyte.app/Contents/Resources/nyte") {
  return {
    homeDir: home,
    nyte,
    node: "/Applications/Nyte.app/Contents/MacOS/Nyte",
    nyteHome: join(home, ".nyte"),
    logPath: join(home, "Library", "Logs", `${LAUNCH_AGENT_LABEL}.log`),
  };
}

describe("launchd", () => {
  it("computes the LaunchAgent plist path under Library/LaunchAgents", () => {
    const home = createTempHome();

    expect(launchAgentPath(home)).toBe(
      join(home, "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
    );
  });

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

  it.runIf(process.platform === "darwin")("writes a plist macOS accepts", () => {
    const home = createTempHome();

    installLaunchAgent(agentFor(home));

    expect(
      execFileSync("plutil", ["-lint", launchAgentPath(home)], { encoding: "utf8" }),
    ).toContain("OK");
  });

  it("writes the agent once, rewrites it when the app moves, and removes it", () => {
    const home = createTempHome();
    const expectedPath = launchAgentPath(home);

    expect(getLaunchAgentStatus(home)).toEqual({ installed: false, path: expectedPath });
    expect(installLaunchAgent(agentFor(home))).toBe(true);
    expect(installLaunchAgent(agentFor(home))).toBe(false);
    expect(getLaunchAgentStatus(home)).toEqual({ installed: true, path: expectedPath });

    expect(
      installLaunchAgent(agentFor(home, "/Applications/Other.app/Contents/Resources/nyte")),
    ).toBe(true);
    expect(readFileSync(expectedPath, "utf8")).toContain(
      "<string>/Applications/Other.app/Contents/Resources/nyte</string>",
    );

    expect(uninstallLaunchAgent(home)).toEqual({ installed: false, path: expectedPath });
    expect(getLaunchAgentStatus(home)).toEqual({ installed: false, path: expectedPath });
  });
});
