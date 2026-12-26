import type { Connection } from "@nyte-ai/sdk/connect";
import { openDocument } from "../editing/document-session.ts";
import type { DocumentOpening } from "../editing/document-session.ts";
import { absolutePath, fileAddress } from "../workbench/paths.ts";
import type { TextPlace } from "./document-dom.ts";

const PRIME_WAIT_MS = 30;

interface Primed {
  readonly opening: DocumentOpening;
  /** Whether the document takes the keyboard focus as it opens. */
  readonly focus: boolean;
  readonly place: TextPlace | undefined;
}

const primed = new Map<string, Primed>();

/** Opens a document before its tab, and waits briefly so the tab can start with the text. */
export async function primeDocument(
  connection: Connection,
  folder: string,
  path: string,
  { focus, place }: Pick<Primed, "focus" | "place">,
): Promise<void> {
  const key = `${folder}\0${path}`;
  const waiting = primed.get(key);
  const opening =
    waiting?.opening ?? openDocument(connection, fileAddress(absolutePath(path, folder), folder));
  let timer: ReturnType<typeof setTimeout> | undefined;

  primed.set(key, { opening, focus: focus || waiting?.focus === true, place });
  await Promise.race([
    opening.arrived,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PRIME_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** The document's opening, which is the caller's to stop. */
export function takePrimed(folder: string, path: string): Primed | undefined {
  const key = `${folder}\0${path}`;
  const taken = primed.get(key);

  primed.delete(key);

  return taken;
}
