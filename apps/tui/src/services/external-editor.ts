import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

function runEditor(command: string, file: string): Promise<void> {
  const [program = "", ...args] = command.trim().split(/\s+/u);

  if (program === "") throw new Error("External editor is empty");

  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, [...args, file], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else {
        reject(
          new Error(
            signal === null
              ? `External editor exited with code ${String(code)}`
              : `External editor exited from ${signal}`,
          ),
        );
      }
    });
  });
}

export async function editInExternalEditor(
  text: string,
  configured: string | null,
): Promise<string> {
  const fallback = process.platform === "win32" ? "notepad" : "nano";
  const command = configured ?? process.env["VISUAL"] ?? process.env["EDITOR"] ?? fallback;
  const directory = await mkdtemp(join(tmpdir(), "nyte-editor-"));

  try {
    const file = join(directory, "draft.md");
    await writeFile(file, text, "utf8");
    await runEditor(command, file);
    const edited = await readFile(file, "utf8");

    return edited.replace(/^\uFEFF/u, "").replace(/\r?\n$/u, "");
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
