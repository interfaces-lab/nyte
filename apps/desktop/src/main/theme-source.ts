import { readFileSync } from "node:fs";
import type { ShellTheme } from "../shared/bridge-contract.ts";
import { writeAtomically } from "./write-atomically.ts";

const THEMES: readonly ShellTheme[] = ["system", "light", "dark"];

/**
 * Keeps the theme a window last asked for, so the next launch sets it before any page paints: the
 * splash and the server's starting page draw before a window's script can ask again.
 */
export interface ThemeSource {
  /** The theme kept on disk, or `"system"` when none is. */
  readonly kept: ShellTheme;
  /** Writes `theme` after any write still going, so the last asked for is the one kept. */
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
