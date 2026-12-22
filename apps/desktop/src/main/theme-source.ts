import { readFileSync } from "node:fs";
import type { ShellTheme } from "../shared/bridge-contract.ts";
import { writeAtomically } from "./write-atomically.ts";

const THEMES: readonly ShellTheme[] = ["system", "light", "dark"];

export interface ThemeSource {
  readonly kept: ShellTheme;
  keep(theme: ShellTheme): Promise<void>;
}

export function themeSource(path: string): ThemeSource {
  let kept: ShellTheme = "system";

  try {
    const read = readFileSync(path, "utf8").trim();

    kept = THEMES.find((theme) => theme === read) ?? "system";
  } catch {
    kept = "system";
  }

  let asked = kept;
  let writing: Promise<void> = Promise.resolve();

  return {
    get kept() {
      return kept;
    },
    async keep(theme) {
      if (theme === asked && theme === kept) return;
      asked = theme;
      const write = writing.catch(() => undefined).then(() => writeAtomically(path, theme));

      writing = write;
      await write;
      kept = theme;
    },
  };
}
