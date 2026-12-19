import { systemPreferences } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { broadcast } from "./settings-verbs.ts";

/**
 * Reads the system's accent colour as `#rrggbb`. Electron reports `RRGGBBAA`, so the alpha is
 * dropped. Returns `null` on a platform or desktop that has no accent colour to read.
 */
export function systemAccentColor(): string | null {
  try {
    return `#${systemPreferences.getAccentColor().slice(0, 6).toLowerCase()}`;
  } catch {
    return null;
  }
}

const MAC_NOTIFICATIONS = [
  "AppleColorPreferencesChangedNotification",
  "AppleAquaColorVariantChanged",
];

/**
 * Sends every window the system's accent colour each time it changes. macOS reports the change
 * through distributed notifications, and Windows and Linux through `accent-color-changed`.
 * Returns a function that stops watching.
 */
export function watchAccentColor(): () => void {
  const send = (): void => broadcast(SHELL_CHANNELS.onAccentColorChange, systemAccentColor());

  if (process.platform === "darwin") {
    const ids = MAC_NOTIFICATIONS.map((name) =>
      systemPreferences.subscribeNotification(name, send),
    );

    return () => {
      for (const id of ids) systemPreferences.unsubscribeNotification(id);
    };
  }

  systemPreferences.on("accent-color-changed", send);

  return () => systemPreferences.off("accent-color-changed", send);
}
