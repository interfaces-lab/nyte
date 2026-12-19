import { getShellBridge } from "../lib/shell-bridge.ts";
import type { OpenSection } from "./sections.ts";

/** Opens the Settings window that Nyte and Nyte Code share, on `page` or the page it last showed. */
export function openSettings(page?: OpenSection): void {
  getShellBridge().openSettings(page);
}
