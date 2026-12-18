import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

/** The pages main answers IPC from: the app's own windows, not a Browser tab's page or a canvas preview. */
export interface AppWindows {
  has(contents: WebContents): boolean;
}

const trusted = new WeakSet<WebContents>();

/** Every window main made for the app's own pages, as `trustAppWindow` named them. */
export const appWindows: AppWindows = { has: (contents) => trusted.has(contents) };

/** Names `window` as one of the app's own, whose main frame main answers. */
export function trustAppWindow(window: BrowserWindow): void {
  trusted.add(window.webContents);
}

/**
 * Whether IPC came from the main frame of one of the app's windows. Every web contents shares
 * `ipcMain`: a Browser tab's page, and an iframe in an app window, can send on any channel.
 */
export function trustedSender(
  event: IpcMainEvent | IpcMainInvokeEvent,
  windows: AppWindows = appWindows,
): boolean {
  const { sender, senderFrame } = event;

  return windows.has(sender) && senderFrame !== null && senderFrame === sender.mainFrame;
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
