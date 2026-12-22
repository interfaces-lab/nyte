import { join } from "node:path";
import process from "node:process";
import { app, nativeImage, systemPreferences } from "electron";
import type { GeneralSettingsStore } from "./general-settings.ts";

function resourceImage(name: string): Electron.NativeImage {
  return nativeImage.createFromPath(
    app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), "resources", name),
  );
}

export function followDockIcon(general: Pick<GeneralSettingsStore, "get" | "subscribe">): void {
  const dock = app.dock;

  if (dock === undefined) return;
  const day = resourceImage("icon-day.png");
  const night = resourceImage("icon.png");

  const update = (): void => {
    const choice = general.get().dockIcon ?? "system";
    // WARNING: nativeTheme answers for Nyte's own light or dark mode once one is chosen, not for macOS.
    const dark =
      choice === "system"
        ? systemPreferences.getUserDefault("AppleInterfaceStyle", "string") === "Dark"
        : choice === "night";

    if (choice === "system" && !dark && app.isPackaged) dock.setIcon(null);
    else dock.setIcon(dark ? night : day);
  };

  update();
  general.subscribe(update);
  systemPreferences.subscribeNotification("AppleInterfaceThemeChangedNotification", update);
}
