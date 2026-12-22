import { getShellBridge } from "../lib/shell-bridge.ts";
import type { OpenSection } from "./sections.ts";

export function openSettings(page?: OpenSection): void {
  getShellBridge().openSettings(page);
}
