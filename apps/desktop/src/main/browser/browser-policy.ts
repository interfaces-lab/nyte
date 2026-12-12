import type { BrowserKey, BrowserSurfaceState } from "../../shared/browser-contract.ts";

export const NET_ERROR_ABORTED = -3;

export const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Control", "Shift", "Alt", "Meta"]);

const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  "fullscreen",
  "clipboard-sanitized-write",
]);

export function webUrl(input: string): string | undefined {
  const url = URL.parse(input.trim());

  return url?.protocol === "https:" || url?.protocol === "http:" ? url.href : undefined;
}

export function permissionAllowed(permission: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission);
}

export function surfaceSecurity(url: string): BrowserSurfaceState["secure"] {
  if (url.startsWith("https:")) return "https";

  if (url.startsWith("http:")) return "http";

  return "none";
}

const CRASH_WINDOW_MS = 30_000;

const ZOOM_FACTORS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5,
];

export function nextZoomFactor(current: number, direction: "in" | "out"): number {
  if (direction === "in") return ZOOM_FACTORS.find((factor) => factor > current + 0.01) ?? current;

  return ZOOM_FACTORS.findLast((factor) => factor < current - 0.01) ?? current;
}

const CRASH_RETRY_LIMIT = 3;

export function crashRetryDelay(crashes: readonly number[], now: number): number | undefined {
  const recent = crashes.filter((at) => now - at < CRASH_WINDOW_MS).length;

  return recent > CRASH_RETRY_LIMIT ? undefined : 250 * 2 ** (recent - 1);
}

const PRESSED_LIMIT = 8;

export function rememberPressedKey(pressed: BrowserKey[], key: BrowserKey): void {
  if (MODIFIER_KEYS.has(key.key)) return;
  pressed.push(key);
  pressed.splice(0, pressed.length - PRESSED_LIMIT);
}

export function takePressedKey(pressed: BrowserKey[], key: BrowserKey): boolean {
  const index = pressed.findIndex(
    (candidate) =>
      candidate.code === key.code &&
      candidate.ctrlKey === key.ctrlKey &&
      candidate.shiftKey === key.shiftKey &&
      candidate.altKey === key.altKey &&
      candidate.metaKey === key.metaKey,
  );

  if (index === -1) return false;
  pressed.splice(0, index + 1);

  return true;
}
