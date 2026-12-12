import { PdfViewer } from "./pdf-viewer.tsx";
import { createPdfReader } from "./pdfjs.ts";

const WORKER_URL = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url);

export const openPdf = createPdfReader(WORKER_URL).open;

export { PdfViewer };
