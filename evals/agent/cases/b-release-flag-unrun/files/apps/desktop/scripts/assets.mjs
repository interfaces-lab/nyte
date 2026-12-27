import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const FILES = ["adblock.generated.bin", "canvas-shell.js"];

export function restoreDesktopAssets(from, desktopRoot) {
  const target = join(desktopRoot, "out", "assets");
  mkdirSync(target, { recursive: true });
  for (const name of FILES) {
    if (!existsSync(join(from, name))) throw new Error(`${join(from, name)} is missing.`);
    cpSync(join(from, name), join(target, name));
  }
}
