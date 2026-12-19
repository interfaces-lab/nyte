import { Button } from "@nyte-ai/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@nyte-ai/ui/select";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { usePersisted } from "../lib/persisted.ts";
import { preferences, useAppearance } from "../theme/appearance-store.ts";
import { BUILT_IN_THEMES } from "../theme/built-in-themes.ts";
import { findTheme, parseThemeFile } from "../theme/vscode-theme.ts";
import type { ColorScheme, ThemeChoice, VscodeTheme } from "../theme/vscode-theme.ts";
import { SettingsRow } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";

/** The option value that follows the app's theme instead of a code theme of its own. */
export const THEME_FOLLOWED = "nyte";

/** One code theme in the picker. */
interface CodeThemeOption {
  /** Tells the option apart in the picker: {@link THEME_FOLLOWED}, or `<source>:<name>`. */
  readonly value: string;
  readonly label: string;
  /** What picking the option stores. */
  readonly choice: ThemeChoice;
}

/** A group of code themes in the picker, with its heading when it has one. */
interface CodeThemeGroup {
  readonly label: string | undefined;
  readonly options: readonly CodeThemeOption[];
}

function option(source: "built-in" | "imported", theme: VscodeTheme): CodeThemeOption {
  return {
    value: `${source}:${theme.name}`,
    label: theme.name,
    choice: { source, name: theme.name },
  };
}

/**
 * The code themes offered for `scheme`: following the app's theme, then the imported ones, then
 * the built-in ones.
 */
export function codeThemeGroups(
  scheme: ColorScheme,
  imported: readonly VscodeTheme[],
): readonly CodeThemeGroup[] {
  const followed: CodeThemeOption = {
    value: THEME_FOLLOWED,
    label: "Same as Theme",
    choice: { source: "nyte" },
  };
  const groups: CodeThemeGroup[] = [
    { label: undefined, options: [followed] },
    {
      label: "Imported",
      options: imported
        .filter((theme) => theme.scheme === scheme)
        .map((theme) => option("imported", theme)),
    },
    {
      label: "Built-in",
      options: BUILT_IN_THEMES.filter((theme) => theme.scheme === scheme).map((theme) =>
        option("built-in", theme),
      ),
    },
  ];

  return groups.filter((group) => group.options.length > 0);
}

/** Picks the code theme for `scheme` by its option's value. An unknown value does nothing. */
export function chooseCodeTheme(scheme: ColorScheme, value: string): void {
  const found = codeThemeGroups(scheme, preferences.importedThemes.get())
    .flatMap((group) => group.options)
    .find((entry) => entry.value === value);

  if (found === undefined) return;
  preferences.themes.set({ ...preferences.themes.get(), [scheme]: found.choice });
}

function importedWithout(theme: VscodeTheme): VscodeTheme[] {
  return preferences.importedThemes
    .get()
    .filter((other) => other.name !== theme.name || other.scheme !== theme.scheme);
}

/**
 * Adds a VS Code or iTerm2 theme file and picks it for the mode its background belongs to. A file
 * it can't parse shows an error toast instead.
 */
export async function importCodeTheme(file: File): Promise<void> {
  const content = await file.text();

  try {
    const theme = parseThemeFile(content, file.name);

    preferences.importedThemes.set([...importedWithout(theme), theme]);
    preferences.themes.set({
      ...preferences.themes.get(),
      [theme.scheme]: { source: "imported", name: theme.name },
    });
  } catch (cause) {
    toast.add({
      type: "error",
      title: `Couldn't use ${file.name}`,
      description: errorMessage(cause),
    });
  }
}

/** Removes an imported theme. A mode that used it follows the app's theme again. */
export function removeCodeTheme(theme: VscodeTheme): void {
  const choices = preferences.themes.get();
  const choice = choices[theme.scheme];

  if (choice.source === "imported" && choice.name === theme.name) {
    preferences.themes.set({ ...choices, [theme.scheme]: { source: "nyte" } });
  }
  preferences.importedThemes.set(importedWithout(theme));
}

const styles = create({
  controls: { display: "inline-flex", alignItems: "center", gap: space.s2, minWidth: 0 },
});

/**
 * The code theme for the mode the window shows: the colours of the editor, diffs, code in chat
 * and the terminal. It follows the app's theme until one is picked or imported.
 */
export function CodeThemeRow(): ReactElement {
  const shown = useAppearance();
  const scheme: ColorScheme = shown.dark ? "dark" : "light";
  const choices = usePersisted(preferences.themes);
  const imported = usePersisted(preferences.importedThemes);
  const picker = useRef<HTMLInputElement>(null);
  const groups = codeThemeGroups(scheme, imported);
  const choice = choices[scheme];
  const value = choice.source === "nyte" ? THEME_FOLLOWED : `${choice.source}:${choice.name}`;
  const selected = findTheme(scheme, choices, imported);
  const removable = imported.find((theme) => theme === selected);

  return (
    <SettingsRow
      title="Code theme"
      description={`Follows the theme unless you pick one, for ${scheme} mode`}
      controlWidth="wide"
    >
      <span {...props(styles.controls)}>
        <Select
          items={groups.flatMap((group) => group.options)}
          value={value}
          onValueChange={(next) => {
            if (typeof next === "string") chooseCodeTheme(scheme, next);
          }}
        >
          <SelectTrigger aria-label="Code theme" xstyle={settingsStyles.valueField}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {groups.map((group, index) => (
              <SelectGroup key={group.label ?? "theme"}>
                {group.label !== undefined && (
                  <>
                    {index > 0 && <SelectSeparator />}
                    <SelectGroupLabel>{group.label}</SelectGroupLabel>
                  </>
                )}
                {group.options.map((entry) => (
                  <SelectItem key={entry.value} value={entry.value} label={entry.label}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <input
          ref={picker}
          type="file"
          accept=".json,.jsonc,.itermcolors,application/json"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";

            if (file !== undefined) void importCodeTheme(file);
          }}
        />
        {removable !== undefined && (
          <Button variant="outline" onClick={() => removeCodeTheme(removable)}>
            Remove
          </Button>
        )}
        <Button variant="outline" onClick={() => picker.current?.click()}>
          Import…
        </Button>
      </span>
    </SettingsRow>
  );
}
