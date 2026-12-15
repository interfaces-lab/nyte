import { registerCustomTheme } from "@nyte-ai/ui/diffs";
import {
  PIERRE_EDITOR_HIGHLIGHTER_OPTIONS,
  PIERRE_HIGHLIGHTER_OPTIONS,
} from "@nyte-ai/ui/worker-pool";
import { useSyncExternalStore } from "react";

/** A theme for code other than Nyte's: one Shiki bundles, by name, or a TextMate theme. */
export type SyntaxTheme =
  | { readonly kind: "bundled"; readonly name: string }
  | {
      readonly kind: "textmate";
      readonly theme: {
        readonly name: string;
        readonly type: "light" | "dark";
        readonly colors: Record<string, string>;
        readonly tokenColors: {
          name?: string;
          scope?: string | string[];
          settings: { foreground?: string; background?: string; fontStyle?: string };
        }[];
      };
    };

/** The highlighter and the light and dark themes a surface colors code with. */
export interface HighlighterOptions {
  readonly theme: { readonly light: string; readonly dark: string };
  readonly preferredHighlighter: "highlights" | "shiki-js";
}

const syntaxThemeNames = new Map<string, string>();

const syntaxListeners = new Set<() => void>();

let codeOptions: HighlighterOptions = {
  ...PIERRE_HIGHLIGHTER_OPTIONS,
  preferredHighlighter: "highlights",
};

let editorOptions: HighlighterOptions = {
  ...PIERRE_EDITOR_HIGHLIGHTER_OPTIONS,
  preferredHighlighter: "highlights",
};

let started = false;

/**
 * Colors code with the picked themes, or Nyte's where none is picked. Nyte's own themes run on the Highlights
 * backend, which parses a file several times faster than Shiki's TextMate grammars; a picked theme is a TextMate
 * theme, which only Shiki reads.
 */
export function setSyntaxThemes(themes: {
  readonly light: SyntaxTheme | null;
  readonly dark: SyntaxTheme | null;
}): void {
  const light = syntaxThemeName(themes.light);
  const dark = syntaxThemeName(themes.dark);
  const preferredHighlighter = light === null && dark === null ? "highlights" : "shiki-js";
  const restyled = started;

  started = true;

  const code = {
    light: light ?? PIERRE_HIGHLIGHTER_OPTIONS.theme.light,
    dark: dark ?? PIERRE_HIGHLIGHTER_OPTIONS.theme.dark,
  };

  if (code.light === codeOptions.theme.light && code.dark === codeOptions.theme.dark) return;

  // WARNING: Pierre runs one highlighter backend per page; a theme that needs the other one can only take a fresh page.
  if (restyled && preferredHighlighter !== codeOptions.preferredHighlighter) {
    location.reload();

    return;
  }

  codeOptions = { theme: code, preferredHighlighter };
  editorOptions = {
    preferredHighlighter,
    theme: {
      light: light ?? PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.light,
      dark: dark ?? PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.dark,
    },
  };

  for (const listener of syntaxListeners) listener();
}

/** The options for diffs, with the picked themes. */
export function codeHighlighterOptions(): HighlighterOptions {
  return codeOptions;
}

/** The options for the editor and its peeks, with the picked themes. */
export function editorHighlighterOptions(): HighlighterOptions {
  return editorOptions;
}

function subscribeSyntaxThemes(listener: () => void): () => void {
  syntaxListeners.add(listener);

  return () => syntaxListeners.delete(listener);
}

export function useCodeHighlighterOptions(): HighlighterOptions {
  return useSyncExternalStore(subscribeSyntaxThemes, codeHighlighterOptions);
}

export function useEditorHighlighterOptions(): HighlighterOptions {
  return useSyncExternalStore(subscribeSyntaxThemes, editorHighlighterOptions);
}

function syntaxThemeName(theme: SyntaxTheme | null): string | null {
  if (theme === null) return null;

  if (theme.kind === "bundled") return theme.name;
  const key = JSON.stringify(theme.theme);
  const known = syntaxThemeNames.get(key);

  if (known !== undefined) return known;
  const name = `nyte-user-${String(syntaxThemeNames.size)}`;

  syntaxThemeNames.set(key, name);
  registerCustomTheme(name, async () => ({ ...theme.theme, name }));

  return name;
}
