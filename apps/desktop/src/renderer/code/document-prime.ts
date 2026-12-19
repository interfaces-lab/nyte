import type { Connection } from "@nyte-ai/sdk/connect";

const PRIME_WAIT_MS = 30;

const primed = new Map<string, string>();

/**
 * Reads a file's text ahead of the tab that will show it, so the tab mounts with its text instead of asking for it
 * once mounted, a frame later. Settles when the text arrives, or gives up after a moment without it. It never
 * rejects.
 */
export async function primeDocument(
  connection: Connection,
  folder: string,
  path: string,
): Promise<void> {
  const stop = new AbortController();
  const reading = connection.call("documents.read", { folder, path }, { signal: stop.signal }).then(
    (revision) => {
      if (!stop.signal.aborted) primed.set(`${folder}\0${path}`, revision.text);
    },
    () => undefined,
  );

  let timer: ReturnType<typeof setTimeout> | undefined;

  await Promise.race([
    reading,
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        stop.abort();
        resolve();
      }, PRIME_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** Forgets a primed text once its tab has mounted, or turned out to be open already. */
export function dropPrimed(folder: string, path: string): void {
  primed.delete(`${folder}\0${path}`);
}

/** The text primed for `path` in `folder`, if it arrived. */
export function readPrimed(folder: string, path: string): string | undefined {
  return primed.get(`${folder}\0${path}`);
}
