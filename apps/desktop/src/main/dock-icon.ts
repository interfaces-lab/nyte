import { join } from "node:path";
import process from "node:process";
import { app, nativeImage, nativeTheme } from "electron";

function resourceImage(name: string): Electron.NativeImage {
  return nativeImage.createFromPath(
    app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), "resources", name),
  );
}

/**
 * Keeps the Dock icon on the mode Nyte shows. Following the system, a packaged app hands the Dock
 * back to its bundle icon, which macOS switches with the system and draws in its glass, tinted and
 * clear styles; a mode picked in Settings, or a build with no bundle icon, sets the matching
 * picture. Returns what reads the mode again: `nativeTheme` says nothing when the mode changes but
 * what shows doesn't, as from System to Dark on a dark Mac, so whoever sets the mode calls it.
 */
export function followDockIcon(): () => void {
  const dock = app.dock;

  if (dock === undefined) return () => undefined;
  const day = resourceImage("icon-day.png");
  const night = resourceImage("icon.png");

  const update = (): void => {
    if (nativeTheme.themeSource === "system" && app.isPackaged) dock.setIcon(null);
    else dock.setIcon(nativeTheme.shouldUseDarkColors ? night : day);
  };

  update();
  nativeTheme.on("updated", update);

  return update;
}
