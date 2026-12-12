import type { DeferredRuntimes } from "../markdown/lazy-modules.tsx";
import type { PdfFile } from "./pdf/pdfjs.ts";

/**
 * Reads a PDF's bytes from `GET /api/files` and opens it, the old `pdfQuery` without its query
 * cache: `hold` gets the document's close, which the caller runs once it is done with it.
 */
export async function readPdf(
  url: string,
  openPdf: DeferredRuntimes["pdf"]["openPdf"],
  hold: (close: () => void) => void,
  signal: AbortSignal,
): Promise<PdfFile> {
  const response = await fetch(url, { signal });

  if (!response.ok) throw new Error(`The server answered ${String(response.status)}.`);

  return await openPdf(await response.bytes(), hold);
}
