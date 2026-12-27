import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { loadExtensions } from "../src/extensions/load.ts";
import type { LoadedExtension } from "../src/extensions/load.ts";

const SHIPPED = fileURLToPath(new URL("../extensions/", import.meta.url));

function extensionFile(name: string): string {
  return `import type { Extension } from "@nyte-ai/sdk/server";\n\nexport default { manifest: { name: "${name}" } } satisfies Extension;\n`;
}

function writeFolder(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "nyte-extensions-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, ".."), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
  return folder;
}

function outcomes(results: readonly LoadedExtension[]): string[] {
  return results.map((result) =>
    result.kind === "loaded"
      ? `${result.path}: ${result.extension.manifest.name}`
      : `${result.path}: ${result.reason}`,
  );
}

describe("loadExtensions", () => {
  test("the extensions Nyte ships as files load as a user's would", async () => {
    expect(outcomes(await loadExtensions([SHIPPED], new Set()))).toEqual([
      `${join(SHIPPED, "browser.ts")}: browser`,
      `${join(SHIPPED, "question.ts")}: question`,
      `${join(SHIPPED, "secrets.ts")}: secrets`,
    ]);
  });

  test("a .ts file and a folder's index.ts load, in name order, and nothing else does", async () => {
    const folder = writeFolder({
      "b.ts": extensionFile("second"),
      "a/index.ts": extensionFile("first"),
      "notes.md": "# Not an extension",
    });

    expect(outcomes(await loadExtensions([folder], new Set()))).toEqual([
      `${join(folder, "a", "index.ts")}: first`,
      `${join(folder, "b.ts")}: second`,
    ]);
  });

  test("a file that fails is reported, and the files after it still load", async () => {
    const folder = writeFolder({
      "a.ts": 'throw new Error("broken on purpose");\n',
      "b.ts": "export default { name: 'no manifest' };\n",
      "c.ts": extensionFile("taken"),
      "d.ts": extensionFile("works"),
      "e.ts": extensionFile("works"),
      "f/readme.md": "No index.ts here.",
    });

    expect(outcomes(await loadExtensions([folder], new Set(["taken"])))).toEqual([
      `${join(folder, "a.ts")}: broken on purpose`,
      `${join(folder, "b.ts")}: Cannot destructure property 'name' of 'extension.manifest' as it is undefined.`,
      `${join(folder, "c.ts")}: Another extension is already named taken.`,
      `${join(folder, "d.ts")}: works`,
      `${join(folder, "e.ts")}: Another extension is already named works.`,
      expect.stringMatching(/^.+\/f\/index\.ts: Cannot find module/u),
    ]);
  });

  test("a folder that doesn't exist holds no extensions", async () => {
    await expect(
      loadExtensions([join(tmpdir(), "nyte-no-such-folder")], new Set()),
    ).resolves.toEqual([]);
  });
});
