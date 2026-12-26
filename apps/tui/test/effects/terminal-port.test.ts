import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { createTestRenderer } from "@opentui/core/testing";
import { afterEach, expect, test } from "bun:test";
import { terminalPort } from "../../src/effects/terminal-port.ts";
import { createProgramReports } from "../../src/lib/program-reports.ts";

const { VISUAL, EDITOR } = env;
const folder = mkdtempSync(join(tmpdir(), "nyte-editor-test-"));

function setEditors(visual = "", editor = ""): void {
  env["VISUAL"] = visual;
  env["EDITOR"] = editor;
}

afterEach(() => setEditors(VISUAL, EDITOR));

function script(name: string, body: string): string {
  const path = join(folder, name);

  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);

  return path;
}

test("ctrl+g opens the editor that is set and says when it fails", async () => {
  const setup = await createTestRenderer({ width: 20, height: 5 });
  await setup.renderer.setupTerminal();
  const port = terminalPort(setup.renderer, {
    reports: createProgramReports({
      write: () => undefined,
      token: null,
      pid: 1,
      windows: false,
      now: () => 0,
    }),
    relaunch: () => {
      throw new Error("Nothing is relaunched here.");
    },
  });

  try {
    setEditors("", script("append", 'echo " edited" >> "$1"'));
    expect(await port.edit("text")).toBe("text edited");

    setEditors(join(folder, "missing"));
    await expect(port.edit("text")).rejects.toThrow("Couldn't find the editor");

    setEditors(script("refuse", "exit 3"));
    await expect(port.edit("text")).rejects.toThrow("ended with exit code 3");
  } finally {
    await port.dispose();
    await setup.dispose();
    rmSync(folder, { recursive: true, force: true });
  }
});
