import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { askFootprint } from "./footprint.ts";

function install(script: string): string {
  const folder = mkdtempSync(join(tmpdir(), "nyte-footprint-"));

  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  });
  writeFileSync(join(folder, "footprint"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${folder}${delimiter}${process.env["PATH"] ?? ""}`);

  return folder;
}

test("a footprint that never answers is stopped, and the error says how to go on", async () => {
  const folder = install(`echo $$ > "$(dirname "$0")/pid"; exec sleep 600`);

  await expect(askFootprint(42, [], 500)).rejects.toThrow(
    /didn't read process 42 within 0\.5 s.*DevToolsSecurity -enable/u,
  );
  const pid = Number(readFileSync(join(folder, "pid"), "utf8"));

  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow("ESRCH"));
});

test("a footprint that fails reads nothing", async () => {
  install("exit 1");
  await expect(askFootprint(42)).resolves.toBeNull();
});
