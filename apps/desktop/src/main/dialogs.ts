import { basename, dirname } from "node:path";
import { dialog, shell } from "electron";
import type { BrowserWindow, MessageBoxOptions } from "electron";
import { installCli } from "./native/cli.ts";
import { errorMessage } from "../shared/error-message.ts";
import type { AsideFile } from "./set-aside.ts";

export async function installStagedCli(
  home: string,
  nyteHome: string,
  staged: Promise<string>,
): Promise<void> {
  try {
    const detail = await installCli(home, nyteHome, await staged, process.env["SHELL"]);
    await dialog.showMessageBox({ type: "info", message: "Installed the nyte command.", detail });
  } catch (cause) {
    dialog.showErrorBox("Couldn't install the nyte command", errorMessage(cause));
  }
}

export async function mayLoseText(
  confirm: string,
  detail: string,
  window: BrowserWindow | null = null,
): Promise<boolean> {
  const question: MessageBoxOptions = {
    type: "warning",
    message: `${confirm} without saving?`,
    detail,
    buttons: [confirm, "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const { response } =
    window === null || window.isDestroyed()
      ? await dialog.showMessageBox(question)
      : await dialog.showMessageBox(window, question);

  return response === 0;
}

export async function tellAside(files: readonly AsideFile[]): Promise<"keep" | "discard"> {
  const [first] = files;

  if (first === undefined) return "keep";
  const one = files.length === 1;
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: one
      ? `Your unsaved changes in ${basename(first.path)} have no file to go back to.`
      : `Your unsaved changes in ${String(files.length)} files have no file to go back to.`,
    detail: `${files.map(({ path, why, file }) => `${path}\n${why}\nThe text is in ${basename(file)}.`).join("\n\n")}\n\nNyte keeps ${one ? "it" : "them"} in ${dirname(first.file)}.`,
    buttons: ["Show in Finder", "Keep Text", "Discard Text"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });

  if (response === 0) shell.showItemInFolder(first.file);

  return response === 2 ? "discard" : "keep";
}
