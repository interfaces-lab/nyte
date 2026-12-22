import type { WebContents } from "electron";
import { NO_EMULATION } from "../../shared/browser-contract.ts";
import type { BrowserEmulation } from "../../shared/browser-contract.ts";
import { ensureDebugger } from "./browser-runtime.ts";

const TOUCH_POINTS = 5;

/**
 * Tells the page the screen and colour scheme to believe in. A page that was never told anything
 * is left without a debugger.
 */
export async function applyEmulation(
  contents: WebContents,
  { device, scheme }: BrowserEmulation,
): Promise<void> {
  if (device === null && scheme === null && !contents.debugger.isAttached()) return;
  ensureDebugger(contents);
  const send = (method: string, params: object): Promise<unknown> =>
    contents.debugger.sendCommand(method, params);

  await Promise.all([
    device === null
      ? send("Emulation.clearDeviceMetricsOverride", {})
      : send("Emulation.setDeviceMetricsOverride", { ...device, deviceScaleFactor: 0 }),
    send("Emulation.setTouchEmulationEnabled", {
      enabled: device?.mobile === true,
      maxTouchPoints: TOUCH_POINTS,
    }),
    send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme ?? "" }],
    }),
  ]);
}

/** Whether the page is told anything at all. */
export function emulates({ device, scheme }: BrowserEmulation): boolean {
  return device !== NO_EMULATION.device || scheme !== NO_EMULATION.scheme;
}
