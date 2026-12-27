import { Type } from "typebox";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { CODE_LANGUAGES } from "./code-languages.ts";
import type { CodeLanguage } from "./code-languages.ts";

const NONE: Readonly<Record<string, string>> = {};

const chosen = persisted(
  "nyte.desktop.code.file-languages.v1",
  Type.Record(Type.String(), Type.String()),
  NONE,
);

/** Shows a file as a language whatever its name says, or by its name again. Kept on this Mac, by the file's absolute path. */
export function chooseFileLanguage(path: string, language: CodeLanguage | undefined): void {
  const { [path]: _, ...rest } = chosen.get();

  chosen.set(language === undefined ? rest : { ...rest, [path]: language.id });
}

/** The language chosen for a file, or undefined while it goes by its name. */
export function useFileLanguage(path: string): CodeLanguage | undefined {
  const id = usePersisted(chosen)[path];

  return id === undefined ? undefined : CODE_LANGUAGES.find((language) => language.id === id);
}
