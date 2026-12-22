import type { BrowserBridge } from "../../shared/browser-contract.ts";

declare global {
  interface Window {
    nyteBrowser?: BrowserBridge;
  }
}

export function browserBridge(): BrowserBridge | undefined {
  return typeof window === "undefined" ? undefined : window.nyteBrowser;
}
