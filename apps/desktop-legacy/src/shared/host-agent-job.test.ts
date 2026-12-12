import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  bundledHostAgentJob,
  developmentHostAgentJob,
  hostAgentPlist,
  hostServerArguments,
} from "./host-agent-job.ts";

function parsedPlist(plist: string): unknown {
  const folder = mkdtempSync(join(tmpdir(), "nyte-plist-"));

  try {
    const path = join(folder, "job.plist");
    writeFileSync(path, plist);

    return JSON.parse(
      execFileSync("plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8" }),
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test.runIf(process.platform === "darwin")(
  "the login item's plist runs the bundled server with its engine on the app's Electron",
  () => {
    const plist = hostAgentPlist(
      bundledHostAgentJob({ appId: "ai.nyte.desktop", executable: "Nyte" }),
    );

    expect(parsedPlist(plist)).toEqual({
      Label: "ai.nyte.desktop.go.host",
      BundleProgram: "Contents/Resources/nyte-server",
      ProgramArguments: ["nyte-server", "server", "run", "--node", "../MacOS/Nyte"],
      KeepAlive: { SuccessfulExit: false },
      RunAtLoad: true,
      ProcessType: "Interactive",
    });
  },
);

test("the server never inherits ELECTRON_RUN_AS_NODE, so the tools it runs don't either", () => {
  const development = developmentHostAgentJob({
    label: "ai.nyte.desktop.go.dev.host",
    server: "/repo/server/nyte",
    executable: "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
    home: "/Users/someone",
    nyteHome: "/Users/someone/.nyte-dev",
    environment: { ELECTRON_RUN_AS_NODE: "1", NYTE_TRACE: "1" },
  });

  expect(development.environment).toEqual({
    HOME: "/Users/someone",
    NYTE_HOME: "/Users/someone/.nyte-dev",
    NYTE_TRACE: "1",
  });
  expect(bundledHostAgentJob({ appId: "ai.nyte.desktop", executable: "Nyte" }).environment).toEqual(
    {},
  );
});

test("a server the app starts itself runs in its home with its engine on the app's Electron", () => {
  const executable = "/Applications/Nyte.app/Contents/MacOS/Nyte";

  expect(hostServerArguments({ nyteHome: "/Users/someone/.nyte", executable })).toEqual([
    "server",
    "run",
    "--home",
    "/Users/someone/.nyte",
    "--node",
    executable,
  ]);
  expect(
    developmentHostAgentJob({
      label: "ai.nyte.desktop.go.dev.host",
      server: "/repo/server/nyte",
      executable,
      home: "/Users/someone",
      nyteHome: "/Users/someone/.nyte",
      environment: {},
    }).arguments,
  ).toEqual(["server", "run", "--home", "/Users/someone/.nyte", "--node", executable]);
});
