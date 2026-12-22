import { deferred } from "../lib/deferred.ts";

export const pdfRuntime = deferred(() => import("./pdf/pdf.deferred.ts"));

export type PdfRuntime = Awaited<ReturnType<typeof pdfRuntime.load>>;
