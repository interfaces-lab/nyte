import { EXTENSION_TO_FILE_FORMAT } from "@nyte-ai/ui/diffs";
import type { SupportedLanguages } from "@nyte-ai/ui/diffs";
import { bundledLanguagesInfo } from "shiki/langs";

export interface CodeLanguage {
  readonly id: SupportedLanguages;
  readonly name: string;
  /** The other names it goes by, such as yml for YAML. */
  readonly aliases: readonly string[];
  /** A file name of the language, which its icon is drawn for. */
  readonly file: string;
}

const EXTENSIONS = Object.entries(EXTENSION_TO_FILE_FORMAT);

/** Every language a file can be shown as: plain text, then the rest by name. */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  { id: "text", name: "Plain Text", aliases: [], file: "a.txt" },
  ...bundledLanguagesInfo
    .map(({ id, name, aliases = [] }) => ({
      id,
      name,
      aliases,
      file: `a.${EXTENSIONS.find(([, language]) => language === id)?.[0] ?? id}`,
    }))
    .toSorted((left, right) => left.name.localeCompare(right.name)),
];

/** The language of an ID or of one of its other names. */
export function codeLanguage(id: string): CodeLanguage | undefined {
  return CODE_LANGUAGES.find((language) => language.id === id || language.aliases.includes(id));
}

/** The ID a language server knows a language by, which is the highlighter's but for TSX and JSX. */
export function lspLanguageId(id: SupportedLanguages): string {
  return id === "tsx" ? "typescriptreact" : id === "jsx" ? "javascriptreact" : id;
}
