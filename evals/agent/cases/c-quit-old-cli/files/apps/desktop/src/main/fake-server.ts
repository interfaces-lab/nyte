import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export type FakeServer = { readonly command: string; readonly calls: () => readonly string[] };

/** Installs a `nyte-server` that runs `body` as a shell script and records its arguments. */
export function fakeServer(test: TestContext, body: string): FakeServer {
  const folder = mkdtempSync(join(tmpdir(), "nyte-server-"));
  const command = join(folder, "nyte-server");
  const log = join(folder, "calls");

  test.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(log, "");
  writeFileSync(command, `#!/bin/sh\necho "$*" >> "${log}"\n${body}\n`);
  chmodSync(command, 0o755);

  return { command, calls: () => readFileSync(log, "utf8").trim().split("\n") };
}
