import { systemPreferences } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { broadcast } from "./settings-verbs.ts";

/** The system's accent colour as `#rrggbb`, from the `RRGGBBAA` Electron reports, or `null` where it can't read one. */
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
 * Sends every window the system's accent colour when it changes. macOS posts a distributed
 * notification; Windows and Linux emit `accent-color-changed`. Returns what stops it.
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
