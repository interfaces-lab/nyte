import { stopServer } from "./server-process.ts";

/** The dialogs a quit can show. */
export type QuitDialogs = {
  readonly confirmUnsaved: () => Promise<boolean>;
  readonly showError: (title: string, detail: string) => void;
};

/** Stops the server and resolves to whether the app may quit. */
export async function quitWithServer(command: string, dialogs: QuitDialogs): Promise<boolean> {
  try {
    if (await stopServer(command, { ifSaved: true })) return true;
    if (!(await dialogs.confirmUnsaved())) return false;

    return await stopServer(command, { ifSaved: false });
  } catch (error) {
    dialogs.showError("Couldn't stop the Nyte server", String(error));

    return false;
  }
}
