import type { WorkbenchViewKey } from "../workbench/model.ts";
import { fileAddress } from "../workbench/paths.ts";

export function fileUrl(path: string, view: WorkbenchViewKey, version?: string): string {
  const query = new URLSearchParams(fileAddress(path, view));

  if (version !== undefined) query.set("version", version);

  return `/api/files?${query.toString()}`;
}
