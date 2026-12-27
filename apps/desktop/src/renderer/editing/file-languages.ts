import { Type } from "typebox";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { codeLanguage } from "./code-languages.ts";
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

  return id === undefined ? undefined : codeLanguage(id);
}

/** Carries the languages chosen for a file, or for the files in a folder, to where it moved. */
export function moveFileLanguages(from: string, to: string): void {
  const entries = Object.entries(chosen.get());
  const moves = (path: string): boolean => path === from || path.startsWith(`${from}/`);

  if (!entries.some(([path]) => moves(path))) return;
  chosen.set(
    Object.fromEntries(
      entries.map(([path, id]) => [moves(path) ? `${to}${path.slice(from.length)}` : path, id]),
    ),
  );
}
