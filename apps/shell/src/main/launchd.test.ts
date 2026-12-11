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

describe("launchd", () => {
  it("computes the LaunchAgent plist path under Library/LaunchAgents", () => {
    const home = createTempHome();

    expect(launchAgentPath(home)).toBe(
      join(home, "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
    );
  });

  it("builds a valid XML plist and escapes XML special characters", () => {
    const plist = buildLaunchAgentPlist({
      executable: `/Applications/Nyte & Friends.app/Contents/MacOS/nyte`,
      nyteHome: `/Users/dev/<nyte>"home"'1`,
      logPath: `/Users/dev/Logs/nyte & server.log`,
    });

    expect(plist).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(plist).toContain(`<string>${LAUNCH_AGENT_LABEL}</string>`);
    expect(plist).toContain(
      "<string>/Applications/Nyte &amp; Friends.app/Contents/MacOS/nyte</string>",
    );
    expect(plist).toContain("<string>/Users/dev/&lt;nyte&gt;&quot;home&quot;&apos;1</string>");
    expect(plist).toContain("<string>/Users/dev/Logs/nyte &amp; server.log</string>");
    expect(plist).toContain("<key>RunAtLoad</key>");
    expect(plist).toContain("<key>KeepAlive</key>");
  });

  it("tracks install, status, and uninstall inside an isolated home directory", () => {
    const home = createTempHome();
    const expectedPath = launchAgentPath(home);

    expect(getLaunchAgentStatus(home)).toEqual({ installed: false, path: expectedPath });

    const installed = installLaunchAgent({
      homeDir: home,
      executable: "/usr/local/bin/nyte",
      nyteHome: join(home, ".nyte-test"),
      logPath: join(home, ".nyte-test", "server.log"),
    });

    expect(installed).toEqual({ installed: true, path: expectedPath });
    expect(getLaunchAgentStatus(home)).toEqual({ installed: true, path: expectedPath });
    expect(readFileSync(expectedPath, "utf8")).toContain(LAUNCH_AGENT_LABEL);

    const removed = uninstallLaunchAgent(home);

    expect(removed).toEqual({ installed: false, path: expectedPath });
    expect(getLaunchAgentStatus(home)).toEqual({ installed: false, path: expectedPath });
  });
});
