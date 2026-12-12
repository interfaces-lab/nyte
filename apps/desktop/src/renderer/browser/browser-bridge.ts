import type { BrowserBridge } from "../../shared/browser-contract.ts";

declare global {
  interface Window {
    nyteBrowser?: BrowserBridge;
  }
}

/** The integrated browser in main, or undefined where the app runs without it, as in a web page. */
export function browserBridge(): BrowserBridge | undefined {
  return typeof window === "undefined" ? undefined : window.nyteBrowser;
}
