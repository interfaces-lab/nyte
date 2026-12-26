import { dialog } from "electron";
import { installCli } from "./native/cli.ts";
import { errorMessage } from "../shared/error-message.ts";
import { lostText } from "./unsaved-files.ts";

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

export async function mayDropChanges(files: readonly string[]): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "Quit Nyte without saving?",
    detail: lostText(files),
    buttons: ["Quit Nyte", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  return response === 0;
}
