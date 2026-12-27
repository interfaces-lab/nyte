import { EXTENSION_TO_FILE_FORMAT } from "@nyte-ai/ui/diffs";
import type { SupportedLanguages } from "@nyte-ai/ui/diffs";
import { bundledLanguagesInfo } from "shiki/langs";

export interface CodeLanguage {
  readonly id: SupportedLanguages;
  readonly name: string;
  /** A file name of the language, which its icon is drawn for. */
  readonly file: string;
}

const EXTENSIONS = Object.entries(EXTENSION_TO_FILE_FORMAT);

/** Every language a file can be shown as: plain text, then the rest by name. */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  { id: "text", name: "Plain Text", file: "a.txt" },
  ...bundledLanguagesInfo
    .map(({ id, name }) => ({
      id,
      name,
      file: `a.${EXTENSIONS.find(([, language]) => language === id)?.[0] ?? id}`,
    }))
    .toSorted((left, right) => left.name.localeCompare(right.name)),
];
