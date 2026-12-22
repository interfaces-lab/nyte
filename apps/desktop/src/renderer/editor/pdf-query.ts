import type { PdfRuntime } from "./pdf-runtime.ts";
import type { PdfFile } from "./pdf/pdfjs.ts";

export async function readPdf(
  url: string,
  openPdf: PdfRuntime["openPdf"],
  hold: (close: () => void) => void,
  signal: AbortSignal,
): Promise<PdfFile> {
  const response = await fetch(url, { signal });

  if (!response.ok) throw new Error(`The server answered ${String(response.status)}.`);

  return await openPdf(await response.bytes(), hold);
}
