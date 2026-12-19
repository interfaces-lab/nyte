import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createDefaultApp } from "./default-app.ts";
import type { CommandRunner } from "./default-app.ts";

const TYPES = ["public.source-code", "public.json", "org.golang.go"];

const SETTINGS = "/settings/com.apple.launchservices.secure.plist";

const OURS = Object.fromEntries(TYPES.map((type) => [type, "ai.nyte.desktop"]));

function runner(answer: object): {
  readonly run: CommandRunner;
  readonly calls: (readonly [string, readonly string[]])[];
} {
  const calls: (readonly [string, readonly string[]])[] = [];

  return {
    calls,
    run: async (executable, args) => {
      calls.push([executable, args]);

      return JSON.stringify(answer);
    },
  };
}

test("off macOS, or in a build with no bundle ID, nothing is asked and the row hides", async () => {
  const { run, calls } = runner({});

  for (const options of [
    { platform: "linux" as const, bundleId: "ai.nyte.desktop" },
    { platform: "darwin" as const, bundleId: undefined },
  ]) {
    const defaultApp = createDefaultApp({ ...options, run, types: TYPES });

    expect(await defaultApp.read()).toEqual({ kind: "unavailable" });
    expect(await defaultApp.claim()).toEqual({ kind: "unavailable" });
  }
  expect(calls).toEqual([]);
});

test("reading asks Launch Services for each type, passing every value as an argument after --", async () => {
  const { run, calls } = runner({
    handlers: {
      "public.source-code": "com.microsoft.VSCode",
      "public.json": "ai.nyte.desktop",
      "org.golang.go": null,
    },
    names: { "com.microsoft.VSCode": "/Applications/Visual Studio Code.app" },
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run,
    types: TYPES,
    settingsFile: SETTINGS,
  });

  expect(await defaultApp.read()).toEqual({ kind: "other", name: "Visual Studio Code" });

  const [executable, args] = calls[0] ?? ["", []];

  expect(executable).toBe("/usr/bin/osascript");
  expect(args.slice(0, 3)).toEqual(["-l", "JavaScript", "-e"]);
  expect(args.slice(4)).toEqual(["--", "read", "ai.nyte.desktop", SETTINGS, ...TYPES]);
  expect(args[3]).not.toContain("ai.nyte.desktop");
});

test("Nyte is the default once it handles every type, whatever the case of its bundle ID", async () => {
  const { run } = runner({
    handlers: Object.fromEntries(TYPES.map((type) => [type, "ai.nyte.Desktop"])),
    names: {},
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run,
    types: TYPES,
  });

  expect(await defaultApp.read()).toEqual({ kind: "nyte" });
});

test("when the representative type is Nyte's, the other app named is the first one left", async () => {
  const { run } = runner({
    handlers: {
      "public.source-code": "ai.nyte.desktop",
      "public.json": "com.apple.TextEdit",
      "org.golang.go": "dev.zed.Zed",
    },
    names: { "com.apple.TextEdit": "/System/Applications/TextEdit.app" },
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run,
    types: TYPES,
  });

  expect(await defaultApp.read()).toEqual({ kind: "other", name: "TextEdit" });
});

test("an app macOS can't find is left unnamed", async () => {
  const { run } = runner({
    handlers: { "public.source-code": "com.example.gone" },
    names: {},
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run,
    types: TYPES,
  });

  expect(await defaultApp.read()).toEqual({ kind: "other" });
});

test("an answer that isn't what the script prints is an error, not a guess", async () => {
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run: async () => "not json",
    types: TYPES,
  });

  await expect(defaultApp.read()).rejects.toThrow();
});

test("claiming writes the settings file, then restarts Launch Services so it reads them", async () => {
  const calls: string[] = [];
  const pids = ["669", undefined];
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    types: TYPES,
    settingsFile: SETTINGS,
    run: async (executable, args) => {
      if (executable === "/bin/launchctl") {
        const pid = pids.shift();
        calls.push("list");

        return pid === undefined ? "{\n};" : `{\n\t"PID" = ${pid};\n};`;
      }
      calls.push(executable === "/bin/kill" ? `kill ${args.join(" ")}` : (args[5] ?? ""));

      return JSON.stringify({ handlers: OURS, names: {} });
    },
  });

  expect(await defaultApp.claim()).toEqual({ kind: "nyte" });
  expect(calls).toEqual(["write", "list", "kill 669", "list", "read"]);
});

test.runIf(process.platform === "darwin")(
  "the script replaces each type's handlers in the settings file and keeps every other entry",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "nyte-default-app-"));
    const file = join(folder, "secure.plist");
    const types = ["public.json", "org.golang.go"];
    const run: CommandRunner = async (executable, args) => {
      if (executable === "/bin/launchctl") return "{\n};";
      if (args[5] === "write") {
        return execFileSync(executable, args, { encoding: "utf8", stdio: "pipe" });
      }

      return JSON.stringify({
        handlers: Object.fromEntries(types.map((type) => [type, "ai.nyte.desktop"])),
        names: {},
      });
    };
    const claim = (): Promise<unknown> =>
      createDefaultApp({
        platform: "darwin",
        bundleId: "ai.nyte.desktop",
        run,
        types,
        settingsFile: file,
      }).claim();
    const settings = (): unknown =>
      JSON.parse(
        execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], {
          encoding: "utf8",
        }),
      );
    const ours = (type: string) => ({
      LSHandlerContentType: type,
      LSHandlerRoleAll: "ai.nyte.desktop",
    });

    try {
      await claim();
      expect(settings()).toEqual({ LSHandlers: types.map(ours) });

      const iina = {
        LSHandlerContentType: "com.apple.quicktime-movie",
        LSHandlerRoleAll: "com.colliderli.iina",
      };
      const browser = { LSHandlerURLScheme: "https", LSHandlerRoleAll: "com.apple.Safari" };
      writeFileSync(
        file,
        JSON.stringify({
          LSHandlers: [
            iina,
            { LSHandlerContentType: "PUBLIC.JSON", LSHandlerRoleViewer: "com.apple.TextEdit" },
            browser,
          ],
        }),
      );
      execFileSync("/usr/bin/plutil", ["-convert", "binary1", file]);

      await claim();
      expect(settings()).toEqual({ LSHandlers: [iina, browser, ...types.map(ours)] });

      writeFileSync(file, "not a property list");
      await expect(claim()).rejects.toThrow();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
