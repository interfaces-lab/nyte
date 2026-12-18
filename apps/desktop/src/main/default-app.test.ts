import { expect, test } from "vitest";
import { createDefaultApp } from "./default-app.ts";
import type { CommandRunner } from "./default-app.ts";

const TYPES = ["public.source-code", "public.json", "org.golang.go"];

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
    failed: [],
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run,
    types: TYPES,
  });

  expect(await defaultApp.read()).toEqual({ kind: "other", name: "Visual Studio Code" });

  const [executable, args] = calls[0] ?? ["", []];

  expect(executable).toBe("/usr/bin/osascript");
  expect(args.slice(0, 3)).toEqual(["-l", "JavaScript", "-e"]);
  expect(args.slice(4)).toEqual(["--", "read", "ai.nyte.desktop", ...TYPES]);
  expect(args[3]).not.toContain("ai.nyte.desktop");
});

test("Nyte is the default once it handles every type, whatever the case of its bundle ID", async () => {
  const { run } = runner({
    handlers: Object.fromEntries(TYPES.map((type) => [type, "ai.nyte.Desktop"])),
    names: {},
    failed: [],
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
    failed: [],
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
    failed: [],
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run,
    types: TYPES,
  });

  expect(await defaultApp.read()).toEqual({ kind: "other" });
});

test("claiming sets every type, and says which ones macOS refused", async () => {
  const claimed = runner({
    handlers: Object.fromEntries(TYPES.map((type) => [type, "ai.nyte.desktop"])),
    names: {},
    failed: [],
  });
  const defaultApp = createDefaultApp({
    platform: "darwin",
    bundleId: "ai.nyte.desktop",
    run: claimed.run,
    types: TYPES,
  });

  expect(await defaultApp.claim()).toEqual({ kind: "nyte" });
  expect(claimed.calls[0]?.[1].slice(4, 7)).toEqual(["--", "claim", "ai.nyte.desktop"]);

  const refused = runner({ handlers: {}, names: {}, failed: ["org.golang.go"] });

  await expect(
    createDefaultApp({
      platform: "darwin",
      bundleId: "ai.nyte.desktop",
      run: refused.run,
      types: TYPES,
    }).claim(),
  ).rejects.toThrow("macOS refused Nyte as the app for org.golang.go.");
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
