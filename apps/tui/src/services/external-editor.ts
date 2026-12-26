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

    child.once("error", (cause) =>
      reject(
        new Error(
          "code" in cause && cause.code === "ENOENT"
            ? `Couldn't find the editor ${program}.`
            : `Couldn't start the editor ${program}: ${cause.message}`,
        ),
      ),
    );
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else {
        reject(
          new Error(
            signal === null
              ? `The editor ${program} ended with exit code ${String(code)}, so the message is unchanged.`
              : `The editor ${program} was ended by ${signal}, so the message is unchanged.`,
          ),
        );
      }
    });
  });
}

export async function editInExternalEditor(text: string): Promise<string> {
  const fallback = process.platform === "win32" ? "notepad" : "nano";
  const command =
    [process.env["VISUAL"], process.env["EDITOR"]].find((named) => (named?.trim() ?? "") !== "") ??
    fallback;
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
