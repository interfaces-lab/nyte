import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

const trusted = new WeakSet<WebContents>();

/** Names `window` as one of the app's own, whose main frame main answers. */
export function trustAppWindow(window: BrowserWindow): void {
  trusted.add(window.webContents);
}

/**
 * Whether IPC came from the main frame of one of the app's windows. Every web contents shares
 * `ipcMain`: a Browser tab's page, and an iframe in an app window, can send on any channel.
 */
export function trustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const { sender, senderFrame } = event;

  return trusted.has(sender) && senderFrame !== null && senderFrame === sender.mainFrame;
}

/** `handler`, for `ipcMain.handle`, refusing what `trustedSender` doesn't trust. */
export function refuseUntrusted<Args extends unknown[], Result>(
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Result,
): (event: IpcMainInvokeEvent, ...args: Args) => Result {
  return (event, ...args) => {
    if (!trustedSender(event)) throw new Error("Only a Nyte window can ask for this.");

    return handler(event, ...args);
  };
}

/** `listener`, for `ipcMain.on`, ignoring what `trustedSender` doesn't trust. */
export function ignoreUntrusted<Args extends unknown[]>(
  listener: (event: IpcMainEvent, ...args: Args) => void,
): (event: IpcMainEvent, ...args: Args) => void {
  return (event, ...args) => {
    if (trustedSender(event)) listener(event, ...args);
  };
}
