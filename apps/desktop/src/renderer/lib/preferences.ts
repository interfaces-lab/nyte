import type { HostsBridge } from "../../shared/hosts-contract.ts";

const SHARED: ReadonlySet<string> = new Set([
  "nyte:appearance:v1",
  "nyte:system-accent:v1",
  "nyte.desktop.editor.v1",
  "nyte.desktop.code.diff-style.v1",
  "nyte.desktop.code.developer-mode.v1",
]);

type PreferencesBridge = Pick<
  HostsBridge,
  "current" | "preferences" | "sharePreference" | "onPreference"
>;

export function sharePreference(key: string, value: string): void {
  if (SHARED.has(key)) window.nyteHosts?.sharePreference(key, value);
}

function adopt(key: string, value: string): void {
  if (!SHARED.has(key) || localStorage.getItem(key) === value) return;
  const oldValue = localStorage.getItem(key);

  localStorage.setItem(key, value);
  window.dispatchEvent(
    new StorageEvent("storage", { key, oldValue, newValue: value, storageArea: localStorage }),
  );
}

/** Call it before the theme is read, so a window opens in the user's own. */
export function followPreferences(bridge: PreferencesBridge | undefined = window.nyteHosts): void {
  if (bridge === undefined) return;

  if (bridge.preferences !== null) {
    for (const [key, value] of Object.entries(bridge.preferences)) adopt(key, value);
  }
  if (bridge.current === null) {
    for (const key of SHARED) {
      const value = localStorage.getItem(key);

      if (value !== null) bridge.sharePreference(key, value);
    }
  }
  bridge.onPreference(adopt);
}
