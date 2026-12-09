import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import type { IdEntry } from "@nyte-ai/sdk/server";
import { FAKE_QUESTION, seed, settled, startStack } from "../e2e/stack.ts";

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

  await seed(stack, "Waiting on you", [{ lines: ["Check the folder."] }, FAKE_QUESTION]);
  await seed(stack, "Long output", [
    { lines: ["run seq 1 2000", "say Counted to 2000; ctrl+o shows every line."] },
  ]);
  const chat = await seed(stack, "Look around", [
    { lines: ["Look around the repo and tell me what's there."] },
    { lines: ["Write a note about what you found."] },
    { lines: ["Run the tests."] },
    { lines: ["Now break something on purpose."] },
  ]);

  const turns = (await stack.server.call("chats.read", { chat })).turns ?? [];
  const tests = turns.find((turn) => turn.text === "Run the tests.");

  if (tests !== undefined) {
    const id: IdEntry = `entry_${crypto.randomUUID()}`;

    await stack.server.call("chats.edit", {
      chat,
      id,
      entry: tests.id,
      text: "Run the build instead, and show me what changed.",
    });
    await settled(stack.server, chat, id);
  }

  process.stderr.write(
    [
      "",
      `  Home    ${stack.home}`,
      `  Folder  ${stack.folder}`,
      `  Log     ${stack.log}`,
      "",
      "Opening the TUI on a chat whose third message was edited, so it has two branches:",
      "esc esc opens them, /fork and /clone copy the chat. ctrl+r has a chat waiting on a",
      "question and one with long output for ctrl+o. / offers a review skill, @ finds docs/guide.md.",
      "",
      "The model is scripted. Write anything and it plays along: words such as look, status,",
      "tests, write, break, or a question with should or ship, make it run a command, write a",
      "file, fail or ask. Lines such as `say TEXT`, `think TEXT`, `run COMMAND`, `sleep 3`,",
      "`ask TEXT | A | B` or `fail TEXT` act out exactly that.",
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
