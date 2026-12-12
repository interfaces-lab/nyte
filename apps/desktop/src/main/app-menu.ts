import { Menu, nativeImage } from "electron";
import type { NativeImage } from "electron";
import { applicationMenuTemplate } from "./app-menu-template.ts";
import type { AppMenuOptions } from "./app-menu-template.ts";

function createElectronMenuSymbol(name: string): NativeImage | undefined {
  try {
    return nativeImage.createMenuSymbol(name);
  } catch {
    return undefined;
  }
}

export function buildApplicationMenu(options: AppMenuOptions): Menu {
  return Menu.buildFromTemplate(
    applicationMenuTemplate({ ...options, createMenuSymbol: createElectronMenuSymbol }),
  );
}
