import { Menu, nativeImage } from "electron";
import type { NativeImage } from "electron";
import { applicationMenuTemplate } from "./app-menu-template.ts";
import type { AppMenuOptions } from "./app-menu-template.ts";

export { applicationMenuTemplate } from "./app-menu-template.ts";
export type { AppMenuOptions } from "./app-menu-template.ts";

function createElectronMenuSymbol(name: string): NativeImage | undefined {
  if (typeof nativeImage.createMenuSymbol !== "function") return undefined;

  try {
    return nativeImage.createMenuSymbol(name);
  } catch {
    return undefined;
  }
}

export function buildApplicationMenu(options: AppMenuOptions): Menu {
  return Menu.buildFromTemplate(
    applicationMenuTemplate({
      ...options,
      createMenuSymbol: options.createMenuSymbol ?? createElectronMenuSymbol,
    }),
  );
}
