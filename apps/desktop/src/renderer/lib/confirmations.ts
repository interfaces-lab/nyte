import { Type } from "typebox";
import { persisted } from "./persisted.ts";
import type { Persisted } from "./persisted.ts";

function confirmation(key: string): Persisted<boolean> {
  return persisted(`nyte.desktop.confirm.${key}.v1`, Type.Boolean(), true);
}

export const confirmations = {
  removeFolder: confirmation("remove-folder"),
  deleteFile: confirmation("delete-file"),
};
