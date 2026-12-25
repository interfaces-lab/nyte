import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import { codeExtension } from "../src/extensions/code.ts";

test(
  "the skill for nyte code is short, and nyte has each command and option it names",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "nyte-code-skill-"));
    const running = await startServer();
    const nyte = join(dirname(running.socket), "bin", "nyte");

    try {
      codeExtension(folder);
      const skill = readFileSync(join(folder, "SKILL.md"), "utf8");
      const named = [...skill.matchAll(/`nyte (?<command>[a-z]+(?: [a-z]+)*)(?<rest>[^`]*)`/gu)];

      expect(Buffer.byteLength(skill)).toBeLessThanOrEqual(1200);
      expect(named.length).toBeGreaterThan(0);

      for (const { groups } of named) {
        const command = groups?.["command"] ?? "";
        const help = execFileSync(nyte, [...command.split(" "), "--help"], { encoding: "utf8" });

        expect(help).toContain(`Usage: nyte ${command} `);
        for (const [option] of (groups?.["rest"] ?? "").matchAll(/--[a-z]+/gu)) {
          expect(help, `nyte ${command} ${option}`).toMatch(new RegExp(`^ .*${option} `, "mu"));
        }
      }
    } finally {
      await running.stop();
      rmSync(folder, { recursive: true, force: true });
    }
  },
  SERVER_START_MS,
);
