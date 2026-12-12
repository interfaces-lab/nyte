import { dialog } from "electron";
import { installCli } from "./native/cli.ts";

export async function installStagedCli(
  home: string,
  nyteHome: string,
  staged: Promise<string>,
): Promise<void> {
  try {
    const detail = await installCli(home, nyteHome, await staged, process.env["SHELL"]);
    await dialog.showMessageBox({ type: "info", message: "Installed the nyte command.", detail });
  } catch (cause) {
    dialog.showErrorBox(
      "Couldn't install the nyte command",
      cause instanceof Error ? cause.message : String(cause),
    );
  }
}
