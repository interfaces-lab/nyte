import { toast } from "@nyte-ai/ui/toast";
import { mentionFileAt } from "../lib/use-folder-files.ts";
import { addToChat, NO_CHAT } from "../shared/add-to-chat.ts";
import { baseName } from "./format.ts";

export function stripTrailingSlash(path: string): string {
  return path.replace(/\/+$/u, "");
}

export function parentDirectory(path: string): string {
  const clean = stripTrailingSlash(path);
  const slash = clean.lastIndexOf("/");

  return slash <= 0 ? "" : clean.slice(0, slash);
}

export function joinAbsolutePath(folder: string, relative: string): string {
  const root = stripTrailingSlash(folder);
  const clean = stripTrailingSlash(relative);

  return clean.length === 0 ? root : `${root}/${clean}`;
}

export function addPathToChat(path: string, kind: "file" | "folder"): void {
  if (addToChat({ reference: { kind: "file", file: mentionFileAt(path, kind) } })) return;
  toast.add({
    type: "error",
    title: `Couldn’t add ${baseName(path)} to the chat`,
    description: NO_CHAT,
  });
}
