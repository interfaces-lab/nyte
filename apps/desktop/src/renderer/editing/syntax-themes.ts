import { registerCustomTheme } from "@nyte-ai/ui/diffs";
import {
  PIERRE_EDITOR_HIGHLIGHTER_OPTIONS,
  PIERRE_HIGHLIGHTER_OPTIONS,
} from "@nyte-ai/ui/worker-pool";
import { useSyncExternalStore } from "react";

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

interface HighlighterOptions {
  readonly theme: { readonly light: string; readonly dark: string };
  readonly preferredHighlighter: "shiki-wasm";
}

const syntaxThemeNames = new Map<string, string>();

const syntaxListeners = new Set<() => void>();

let codeOptions: HighlighterOptions = PIERRE_HIGHLIGHTER_OPTIONS;

let editorOptions: HighlighterOptions = PIERRE_EDITOR_HIGHLIGHTER_OPTIONS;

export function setSyntaxThemes(themes: {
  readonly light: SyntaxTheme | null;
  readonly dark: SyntaxTheme | null;
}): void {
  const light = syntaxThemeName(themes.light);
  const dark = syntaxThemeName(themes.dark);
  const code = {
    light: light ?? PIERRE_HIGHLIGHTER_OPTIONS.theme.light,
    dark: dark ?? PIERRE_HIGHLIGHTER_OPTIONS.theme.dark,
  };

  if (code.light === codeOptions.theme.light && code.dark === codeOptions.theme.dark) return;

  codeOptions = { ...codeOptions, theme: code };
  editorOptions = {
    ...editorOptions,
    theme: {
      light: light ?? PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.light,
      dark: dark ?? PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.dark,
    },
  };

  for (const listener of syntaxListeners) listener();
}

export function codeHighlighterOptions(): HighlighterOptions {
  return codeOptions;
}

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
