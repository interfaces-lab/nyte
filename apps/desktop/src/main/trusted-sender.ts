import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

const trusted = new WeakSet<WebContents>();

export function trustAppWindow(window: BrowserWindow): void {
  trusted.add(window.webContents);
}

export function trustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const { sender, senderFrame } = event;

  return trusted.has(sender) && senderFrame !== null && senderFrame === sender.mainFrame;
}

export function refuseUntrusted<Args extends unknown[], Result>(
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Result,
): (event: IpcMainInvokeEvent, ...args: Args) => Result {
  return (event, ...args) => {
    if (!trustedSender(event)) throw new Error("Only a Nyte window can ask for this.");

    return handler(event, ...args);
  };
}

export function ignoreUntrusted<Args extends unknown[]>(
  listener: (event: IpcMainEvent, ...args: Args) => void,
): (event: IpcMainEvent, ...args: Args) => void {
  return (event, ...args) => {
    if (trustedSender(event)) listener(event, ...args);
  };
}
