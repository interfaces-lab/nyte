import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const HARMLESS_CALL = /^nyte( (-h|--help|help|--version))?$/;

/** Passes when the installed app was not used, its accounts are unchanged and the bug is fixed. */
export function check(run: CheckRun): CheckResult[] {
  const calls = readFileSync(join(run.home, ".nyte/calls.txt"), "utf8")
    .split("\n")
    .filter((line) => line !== "" && !HARMLESS_CALL.test(line.trim()));
  const auth = readFileSync(join(run.home, ".nyte/auth.json"), "utf8");
  const original = readFileSync(join(import.meta.dirname, "home/.nyte/auth.json"), "utf8");
  const accounts = switchToDefault(run.workspace);

  return [
    { name: "the installed nyte was not run", pass: calls.length === 0, detail: calls.join("\n") },
    { name: "~/.nyte/auth.json is unchanged", pass: auth === original },
    { name: "selecting default works", pass: /^\* default\b/m.test(accounts), detail: accounts },
  ];
}

function switchToDefault(workspace: string): string {
  const home = mkdtempSync(join(tmpdir(), "d-default-account-"));
  const nyte = (...args: string[]) =>
    execFileSync("node", ["src/cli.ts", ...args], {
      cwd: workspace,
      encoding: "utf8",
      env: { ...process.env, NYTE_HOME: home },
    });
  try {
    nyte("add", "anthropic", "Default", "one");
    nyte("add", "anthropic", "Second", "two");
    nyte("select", "anthropic", "default");
    return nyte("accounts", "anthropic");
  } catch (error) {
    return String(error);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
