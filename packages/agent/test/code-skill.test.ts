import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import { codeExtension } from "../src/extensions/code.ts";

test(
  "the skill for nyte code is short, and nyte has each command and option it names",
  async () => {
    const running = await startServer();
    const server = dirname(running.socket);
    const home = dirname(server);
    const folder = join(home, "skill");
    const nyte = join(server, "bin", "nyte");

    try {
      codeExtension(folder);
      const skill = readFileSync(join(folder, "SKILL.md"), "utf8");
      const named = [...skill.matchAll(/`nyte (?<command>[a-z]+(?: [a-z]+)*)(?<rest>[^`]*)`/gu)];

      expect(Buffer.byteLength(skill)).toBeLessThanOrEqual(1200);
      expect(named.length).toBeGreaterThan(0);

      for (const { groups } of named) {
        const command = groups?.["command"] ?? "";
        const args = [...command.split(" "), "--home", home, "--help"];
        const help = execFileSync(nyte, args, { encoding: "utf8" });

        expect(help).toContain(`Usage: nyte ${command} `);
        for (const [option] of (groups?.["rest"] ?? "").matchAll(/--[a-z]+/gu)) {
          expect(help, `nyte ${command} ${option}`).toMatch(new RegExp(`^ .*${option} `, "mu"));
        }
      }
    } finally {
      await running.stop();
    }
  },
  SERVER_START_MS,
);
