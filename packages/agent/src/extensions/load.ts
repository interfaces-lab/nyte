import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Extension } from "@nyte-ai/sdk/server";
import { errorMessage } from "../read.ts";

export type LoadedExtension =
  | { readonly kind: "loaded"; readonly path: string; readonly extension: Extension }
  | { readonly kind: "failed"; readonly path: string; readonly reason: string };

/** Imports the extension files of each folder in order: a `.ts` file, or a folder's `index.ts`, whose default export is an extension. */
export async function loadExtensions(
  folders: readonly string[],
  taken: ReadonlySet<string>,
): Promise<LoadedExtension[]> {
  const names = new Set(taken);
  const results: LoadedExtension[] = [];

  for (const folder of folders) {
    for (const file of await extensionFiles(folder)) {
      const result = await loadFile(file, names);
      if (result.kind === "loaded") names.add(result.extension.manifest.name);
      results.push(result);
    }
  }

  return results;
}

async function extensionFiles(folder: string): Promise<string[]> {
  let entries: Dirent[];

  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }

  return entries
    .filter((entry) => entry.isDirectory() || (entry.isFile() && entry.name.endsWith(".ts")))
    .map((entry) => entry.name)
    .toSorted()
    .map((name) => path.join(folder, name, ...(name.endsWith(".ts") ? [] : ["index.ts"])));
}

async function loadFile(file: string, names: ReadonlySet<string>): Promise<LoadedExtension> {
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The server checks the manifest when it is registered.
    const { default: extension } = (await import(pathToFileURL(file).href)) as {
      readonly default: Extension;
    };
    const { name } = extension.manifest;
    if (names.has(name)) {
      return { kind: "failed", path: file, reason: `Another extension is already named ${name}.` };
    }
    return { kind: "loaded", path: file, extension };
  } catch (error) {
    return { kind: "failed", path: file, reason: errorMessage(error) };
  }
}
