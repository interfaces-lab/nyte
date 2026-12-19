import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

const trusted = new WeakSet<WebContents>();

/**
 * Marks `window` as one of the app's own, so IPC from its main frame passes {@link trustedSender}.
 * Call it for every window that loads the app's renderer.
 */
export function trustAppWindow(window: BrowserWindow): void {
  trusted.add(window.webContents);
}

/**
 * Reports whether an IPC message came from the main frame of one of the app's windows. Every web
 * contents shares `ipcMain`, so a Browser tab's page, or an iframe inside an app window, can send
 * on any channel. Check this before acting on a message.
 */
export function trustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const { sender, senderFrame } = event;

  return trusted.has(sender) && senderFrame !== null && senderFrame === sender.mainFrame;
}

/**
 * Wraps an `ipcMain.handle` handler so it throws, and the caller's promise rejects, unless
 * {@link trustedSender} trusts the message.
 */
export function refuseUntrusted<Args extends unknown[], Result>(
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Result,
): (event: IpcMainInvokeEvent, ...args: Args) => Result {
  return (event, ...args) => {
    if (!trustedSender(event)) throw new Error("Only a Nyte window can ask for this.");

    return handler(event, ...args);
  };
}

/** Wraps an `ipcMain.on` listener so it drops any message {@link trustedSender} doesn't trust. */
export function ignoreUntrusted<Args extends unknown[]>(
  listener: (event: IpcMainEvent, ...args: Args) => void,
): (event: IpcMainEvent, ...args: Args) => void {
  return (event, ...args) => {
    if (trustedSender(event)) listener(event, ...args);
  };
}
