import type { CanvasLibrary } from "@nyte-ai/canvas/protocol";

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
