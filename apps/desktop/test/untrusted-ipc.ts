import { fakeGuest, ipcMain } from "./fake-electron.ts";

export async function askAsStrangers(
  window: { readonly webContents: { readonly id: number } },
  args: Readonly<Record<string, readonly unknown[]>>,
): Promise<readonly string[]> {
  const guest = fakeGuest(window.webContents, "persist:nyte-agent");
  const strangers = [
    { name: "a Browser tab's page", sender: guest, frame: guest.mainFrame },
    { name: "a subframe of a Nyte window", sender: window.webContents, frame: {} },
  ];
  const answered: string[] = [];

  for (const { name, sender, frame } of strangers) {
    for (const channel of ipcMain.handlers.keys()) {
      await Promise.resolve()
        .then(() => ipcMain.invokeFrom(channel, sender, frame, ...(args[channel] ?? [])))
        .then(
          () => answered.push(`${channel} from ${name}`),
          (cause: unknown) => {
            if (!(cause instanceof Error) || !cause.message.startsWith("Only a Nyte window")) {
              answered.push(`${channel} from ${name}: ${String(cause)}`);
            }
          },
        );
    }
    for (const channel of ipcMain.eventNames()) {
      ipcMain.sendFrom(String(channel), sender, frame, ...(args[String(channel)] ?? []));
    }
  }

  return answered;
}
