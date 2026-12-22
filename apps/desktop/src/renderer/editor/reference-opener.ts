import type { ReferenceOpener } from "../composer/reference-opener.tsx";
import { browserBridge } from "../browser/browser-bridge.ts";
import { openUrl } from "../browser/browser-kind.ts";
import { referenceOpener } from "../editing/reference-opener.ts";
import { openFile } from "./open-file.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";

export function workbenchReferenceOpener(view: WorkbenchViewKey): ReferenceOpener {
  return referenceOpener({
    openFile: (path, lines, kind) => openFile(view, path, lines, kind),
    openUrl: browserBridge() === undefined ? undefined : (url) => openUrl(view, url),
  });
}
