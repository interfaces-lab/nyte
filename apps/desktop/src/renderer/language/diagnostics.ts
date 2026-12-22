import type { Connection } from "@nyte-ai/sdk/connect";
import type { Marker } from "@nyte-ai/ui/diffs/edit";
import { parseLspDiagnostics } from "./lsp.ts";
import type { DiagnosticItem } from "./lsp.ts";

export interface DocumentDiagnostics {
  readonly errors: number;
  readonly warnings: number;
  readonly items: readonly DiagnosticItem[];
}

export async function followDiagnostics(
  connection: Connection,
  address: { readonly folder: string; readonly path: string },
  signal: AbortSignal,
  show: (diagnostics: DocumentDiagnostics, markers: Marker[]) => void,
): Promise<void> {
  for await (const event of connection.watch("language.diagnostics", address, { signal })) {
    const parsed = parseLspDiagnostics(event.diagnostics, address.path);

    show({ ...parsed.summary, items: parsed.items }, parsed.markers);
  }
}
