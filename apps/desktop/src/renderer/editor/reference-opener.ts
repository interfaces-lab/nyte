import type { ReferenceOpener } from "../composer/reference-opener.tsx";
import { openFile } from "../workbench/commands.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";

/** Opens what an @-mention in a chat names: a file in the folder's Editor, a folder in its explorer. */
export function workbenchReferenceOpener(view: WorkbenchViewKey): ReferenceOpener {
  return (reference) => {
    switch (reference.kind) {
      case "file": {
        const file = reference.file;

        return () => openFile(view, file.path.replace(/\/$/u, ""), reference.lines, file.kind);
      }

      case "skill":
        return reference.path === "" ? undefined : () => openFile(view, reference.path);
      case "excerpt": {
        const source = reference.source;

        if (source.kind !== "diff" || source.side === "old") return undefined;

        return () => openFile(view, source.path, source);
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
