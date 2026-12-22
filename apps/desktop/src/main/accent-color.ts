import { systemPreferences } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { broadcast } from "./settings-verbs.ts";

/**
 * Electron reports `RRGGBBAA`, so the alpha is
 * dropped.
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
