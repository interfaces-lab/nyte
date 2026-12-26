import type { Connection } from "@nyte-ai/sdk/connect";
import { basename } from "@nyte-ai/sdk/view";

// WARNING: a server that has only just connected may still be getting back the text its windows hold.
const SETTLED_MS = 10_000;

const ON_ITS_WAY_MS = 500;

const ANSWER_MS = 3000;

export type UnsavedFiles = (claimed: boolean) => Promise<readonly string[] | undefined>;

/**
 * Asks the server, which holds the open documents, for the files with unsaved text. A window goes on
 * believing in one that was saved elsewhere. Answers undefined while the server can't say.
 */
export function followUnsavedFiles({
  call,
  state,
}: Pick<Connection, "call" | "state">): UnsavedFiles {
  let openSince = state.get().kind === "open" ? Date.now() : undefined;

  state.subscribe(() => {
    if (state.get().kind !== "open") openSince = undefined;
    else openSince ??= Date.now();
  });

  const ask = async (): Promise<readonly string[] | undefined> => {
    if (openSince === undefined || Date.now() - openSince < SETTLED_MS) return undefined;

    try {
      const work = await call("server.work", {}, { signal: AbortSignal.timeout(ANSWER_MS) });

      return work.documents?.map(({ path }) => path);
    } catch {
      return undefined;
    }
  };

  return async (claimed) => {
    const files = await ask();

    if (!claimed || files?.length !== 0) return files;
    await new Promise((resolve) => setTimeout(resolve, ON_ITS_WAY_MS));

    return ask();
  };
}

/** What the server says is unsaved, or what the windows claim while it can't say. */
export async function readUnsaved(
  claimed: boolean,
  ask: UnsavedFiles | undefined,
): Promise<{ readonly unsaved: boolean; readonly files: readonly string[] }> {
  const files = await ask?.(claimed);

  return { unsaved: files === undefined ? claimed : files.length > 0, files: files ?? [] };
}

const NAMED = 4;

export function lostText(files: readonly string[]): string {
  if (files.length === 0) {
    return "Files you changed in Nyte and haven't saved go back to how they were.";
  }
  const names = files.slice(0, NAMED).map((path) => basename(path));
  const more = files.length - names.length;
  const parts = more > 0 ? [...names, `${String(more)} more`] : names;
  const last = parts.at(-1) ?? "";
  const listed = parts.length === 1 ? last : `${parts.slice(0, -1).join(", ")} and ${last}`;

  return `Your unsaved changes in ${listed} will be lost.`;
}
