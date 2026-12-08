import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { FAKE_QUESTION, FAKE_TRANSCRIPT, seed, startStack } from "../e2e/stack.ts";

const tui = resolve(import.meta.dirname, "..");

process.stderr.write("Building the server and starting it with the engine…\n");
const stack = await startStack();

try {
  const skill = join(stack.folder, ".nyte", "skills", "review");

  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, "SKILL.md"),
    "---\nname: review\ndescription: Review a branch\n---\nRead the diff and list what to fix.\n",
  );
  mkdirSync(join(stack.folder, "docs"), { recursive: true });
  writeFileSync(join(stack.folder, "docs", "guide.md"), "# Guide\n");

  await seed(stack, "A short one", [
    { lines: ["say Hi. This chat is only here so the list has two."] },
  ]);
  await seed(stack, "Long output", [
    { lines: ["run seq 1 2000", "say Counted to 2000; ctrl+o shows every line."] },
  ]);
  const chat = await seed(stack, "Look around", [...FAKE_TRANSCRIPT, FAKE_QUESTION]);

  process.stderr.write(
    [
      "",
      `  Home    ${stack.home}`,
      `  Folder  ${stack.folder}`,
      `  Log     ${stack.log}`,
      "",
      "Opening the TUI on a chat with thinking, a shell call, an edit, a failed run and an",
      "open question. ctrl+r has a chat with clipped output for ctrl+o, / offers a review",
      "skill, and @ finds docs/guide.md. New chats answer with the scripted engine: write lines such as",
      "`say TEXT`, `think TEXT`, `run COMMAND`, `ask TEXT | A | B` or `fail TEXT`.",
      "Quitting the TUI stops the server and deletes the home.",
      "",
    ].join("\n"),
  );

  process.on("SIGINT", () => undefined);

  const opened = spawn(
    "bun",
    [
      "--preload",
      join(tui, "node_modules/@opentui/solid/scripts/preload.js"),
      join(tui, "src/index.ts"),
      "--home",
      stack.home,
      "--chat",
      chat,
    ],
    { cwd: stack.folder, stdio: "inherit", env: { ...process.env, NYTE_EXECUTABLE: stack.nyte } },
  );

  process.exitCode = await new Promise<number>((exited) =>
    opened.once("exit", (code) => exited(code ?? 1)),
  );
} finally {
  await stack.stop();
}
