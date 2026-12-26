import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageOff } from "@nyte-ai/sdk/server";
import type { Marker } from "@nyte-ai/ui/diffs/edit";
import { parseLspDiagnostics } from "./lsp.ts";
import type { DiagnosticItem } from "./lsp.ts";

export interface DocumentDiagnostics {
  readonly errors: number;
  readonly warnings: number;
  readonly items: readonly DiagnosticItem[];
  /** Why no language server is started for the file, while its folder isn't trusted. */
  readonly off?: LanguageOff;
}

export async function followDiagnostics(
  connection: Connection,
  address: { readonly folder: string; readonly path: string },
  signal: AbortSignal,
  show: (diagnostics: DocumentDiagnostics, markers: Marker[]) => void,
): Promise<void> {
  for await (const event of connection.watch("language.diagnostics", address, { signal })) {
    const parsed = parseLspDiagnostics(event.diagnostics, address.path);

    show(
      {
        ...parsed.summary,
        items: parsed.items,
        ...(event.off === undefined ? {} : { off: event.off }),
      },
      parsed.markers,
    );
  }
}

const AGAIN_MS = 5000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);

    signal.addEventListener("abort", end);
  });
}

/** Follows a file's problems, and again after its server failed or was missing, once it answers. */
export async function keepDiagnostics(
  connection: Connection,
  address: { readonly folder: string; readonly path: string },
  signal: AbortSignal,
  show: (diagnostics: DocumentDiagnostics, markers: Marker[]) => void,
): Promise<void> {
  const answers = async (): Promise<boolean | undefined> => {
    const { servers } = await connection.call("language.status", address, { signal });

    if (servers.length === 0) return undefined;

    return servers.some((server) => server.state === "ready" || server.state === "starting");
  };

  for (;;) {
    await followDiagnostics(connection, address, signal, show).catch(() => undefined);

    for (;;) {
      await pause(AGAIN_MS, signal);
      if (signal.aborted) return;
      const ready = await answers().catch(() => false);

      if (signal.aborted || ready === undefined) return;
      if (ready) break;
    }
  }
}
