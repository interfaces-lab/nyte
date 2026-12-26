import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { startWith } from "../src/harness/claude-start.ts";
import { tempFolder } from "./agents.ts";

test("a script comes with its interpreter, whichever way the SDK passes it, and what it says on stderr is kept", async () => {
  const folder = tempFolder();
  const script = join(folder, "claude");
  writeFileSync(script, "console.log(JSON.stringify(process.argv.slice(1))); console.error('no');");
  const said: string[] = [];
  const { pathToClaudeCodeExecutable, spawnClaudeCodeProcess } = startWith(
    [process.execPath, "--no-warnings", script],
    (text) => said.push(text),
  );

  expect(pathToClaudeCodeExecutable).toBe(script);
  for (const sent of [
    { command: script, args: ["--print", "x"] },
    { command: "node", args: ["--flag-of-the-sdk", script, "--print", "x"] },
  ]) {
    const started = spawnClaudeCodeProcess?.({
      ...sent,
      cwd: folder,
      env: process.env,
      signal: new AbortController().signal,
    });
    if (started === undefined) throw new Error("The SDK would start it.");
    const [out] = await once(started.stdout, "data");

    expect(JSON.parse(String(out))).toEqual([script, "--print", "x"]);
  }
  await expect.poll(() => said.join("")).toBe("no\nno\n");
});

test("a program is left to the SDK", () => {
  expect(startWith(["/bin/claude"], () => undefined)).toEqual({
    pathToClaudeCodeExecutable: "/bin/claude",
  });
});
