import type { ReferenceOpener } from "../composer/reference-opener.tsx";

export interface ReferenceTargets {
  readonly openFile: (
    path: string,
    lines?: { readonly start: number; readonly end: number },
    kind?: "file" | "folder",
  ) => void;
  readonly openUrl: ((url: string) => void) | undefined;
}

export function referenceOpener(targets: ReferenceTargets): ReferenceOpener {
  return (reference) => {
    switch (reference.kind) {
      case "file": {
        const file = reference.file;

        return () => targets.openFile(file.path.replace(/\/$/u, ""), reference.lines, file.kind);
      }

      case "skill":
        return reference.path === "" ? undefined : () => targets.openFile(reference.path);
      case "excerpt": {
        const source = reference.source;
        const openPage = targets.openUrl;

        if (source.kind === "browser" && openPage !== undefined) {
          return () => openPage(source.url);
        }

        if (source.kind !== "diff" || source.side === "old") return undefined;

        return () => targets.openFile(source.path, source);
      }

      case "mention":
      case "clipboard":
        return undefined;
      default: {
        const exhaustive: never = reference;

        return exhaustive;
      }
    }
  };
}
