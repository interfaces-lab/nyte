import { dialog } from "electron";
import { installCli } from "./native/cli.ts";
import { errorMessage } from "../shared/error-message.ts";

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
