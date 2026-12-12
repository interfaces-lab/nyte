import type { CanvasLibrary } from "@nyte-ai/canvas/protocol";

/**
 * NEW GLUE: where the old desktop served the shell's files from a host of its own, this window
 * loads the shell inlined, as the old phone app did, from a blob URL with an opaque origin once
 * sandboxed. Its fonts ride inside it, and it asks for each library by message.
 */
export interface CanvasShell {
  readonly url: string;
  readonly libraries: Readonly<Record<CanvasLibrary, string>>;
}

let loading: Promise<CanvasShell> | undefined;

export function loadCanvasShell(): Promise<CanvasShell> {
  loading ??= import("@nyte-ai/canvas/shell-inline").then(({ shell }) => ({
    url: URL.createObjectURL(new Blob([shell.html], { type: "text/html" })),
    libraries: shell.libraries,
  }));

  return loading;
}
