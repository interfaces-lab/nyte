import { readFileSync } from "node:fs";
import type { ShellTheme } from "../shared/bridge-contract.ts";
import { writeAtomically } from "./write-atomically.ts";

const THEMES: readonly ShellTheme[] = ["system", "light", "dark"];

/**
 * Saves the theme a window last chose, so the next launch applies it before any page paints. The
 * splash and the server's starting page draw before a window's script can choose again.
 */
export interface ThemeSource {
  /** The theme saved on disk, or `"system"` when none is. It updates once a `keep` write lands. */
  readonly kept: ShellTheme;
  /**
   * Saves `theme`. Writes run one after another, so the last theme chosen is the one kept. Rejects
   * when the write fails.
   */
  keep(theme: ShellTheme): Promise<void>;
}

/** Reads the theme saved in the text file at `path`, and returns a {@link ThemeSource} for it. */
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
