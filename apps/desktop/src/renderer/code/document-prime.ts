import type { Connection } from "@nyte-ai/sdk/connect";
import { openDocument } from "../editing/document-session.ts";
import type { DocumentOpening } from "../editing/document-session.ts";

const PRIME_WAIT_MS = 30;

const primed = new Map<string, DocumentOpening>();

/** Opens a document before its tab, and waits briefly so the tab can start with the text. */
export async function primeDocument(
  connection: Connection,
  folder: string,
  path: string,
): Promise<void> {
  const key = `${folder}\0${path}`;
  const opening = primed.get(key) ?? openDocument(connection, { folder, path });
  let timer: ReturnType<typeof setTimeout> | undefined;

  primed.set(key, opening);
  await Promise.race([
    opening.arrived,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PRIME_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** The document's opening, which is the caller's to stop. */
export function takePrimed(folder: string, path: string): DocumentOpening | undefined {
  const key = `${folder}\0${path}`;
  const opening = primed.get(key);

  primed.delete(key);

  return opening;
}
