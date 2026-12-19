import type { ReferenceOpener } from "../composer/reference-opener.tsx";
import { browserBridge } from "../browser/browser-bridge.ts";
import { openFile, openUrl } from "../workbench/commands.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";

/** Where a window opens what a reference names. */
export interface ReferenceTargets {
  /** Opens a file, selecting `lines` when given, or shows a folder when `kind` is `folder`. */
  readonly openFile: (
    path: string,
    lines?: { readonly start: number; readonly end: number },
    kind?: "file" | "folder",
  ) => void;
  /** Opens a page a browser excerpt came from; undefined where the window has no browser of its own. */
  readonly openUrl: ((url: string) => void) | undefined;
}

/** Opens what an @-mention in a chat names: a file in the folder's Editor, a folder in its explorer. */
export function workbenchReferenceOpener(view: WorkbenchViewKey): ReferenceOpener {
  return referenceOpener({
    openFile: (path, lines, kind) => openFile(view, path, lines, kind),
    openUrl: browserBridge() === undefined ? undefined : (url) => openUrl(view, url),
  });
}

/** Opens what an @-mention in a chat names, through the window's own `targets`. */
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
