import { join } from "node:path";
import { basename } from "@nyte-ai/sdk/view";
import type { ShellKeptText } from "../shared/bridge-contract.ts";
import type { KeptFiles } from "./kept-files.ts";

/** Asks before unsaved text is lost. Resolves to false when the owner would rather not go on. */
export type MayLose = (question: string) => Promise<boolean>;

const NAMED = 4;

function listFiles(files: readonly string[]): string {
  const names = files.slice(0, NAMED).map((path) => {
    const name = basename(path);
    const alike = files.filter((other) => basename(other) === name).length > 1;

    return alike ? path.split("/").slice(-2).join("/") : name;
  });
  const more = files.length - names.length;
  const parts = more > 0 ? [...names, `${String(more)} more`] : names;
  const last = parts.at(-1) ?? "";

  return parts.length === 1 ? last : `${parts.slice(0, -1).join(", ")} and ${last}`;
}

export function lossQuestion(lost: readonly string[]): string {
  return `Your unsaved changes${lost.length === 0 ? "" : ` in ${listFiles(lost)}`} will be lost.`;
}

/** The text that the windows alone have. One that is `silent` may have more. */
export interface WindowTexts {
  readonly texts: readonly ShellKeptText[];
  readonly silent: boolean;
}

/**
 * Writes the text that the windows alone have to disk, then does what closes them. Resolves to false
 * when the owner would rather not, or `act` says so. The windows then still have the text.
 */
export async function keepWhile(
  {
    windows,
    files,
    mayLose,
  }: {
    readonly windows: () => Promise<WindowTexts>;
    readonly files: Pick<KeptFiles, "keep" | "drop" | "sweep">;
    readonly mayLose: MayLose;
  },
  act: () => Promise<boolean>,
): Promise<boolean> {
  const ids: string[] = [];
  const lost = new Set<string>();

  await files.sweep();
  const { texts, silent } = await windows();

  for (const text of texts) {
    try {
      ids.push(await files.keep(text));
    } catch (cause) {
      const path = join(text.folder, text.path);

      console.error(`Couldn't keep the unsaved text of ${path}`, cause);
      lost.add(path);
    }
  }
  const question = [
    ...(lost.size === 0 ? [] : [lossQuestion([...lost].toSorted())]),
    ...(silent
      ? ["A window isn't responding. Unsaved changes that only it has will be lost."]
      : []),
  ].join(" ");

  if ((question === "" || (await mayLose(question))) && (await act())) {
    return true;
  }
  for (const id of ids) await files.drop(id);

  return false;
}
