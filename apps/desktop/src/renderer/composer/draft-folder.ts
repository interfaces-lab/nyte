import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { composerDrafts } from "./drafts.ts";

const stored = persisted("nyte:composer:folder:v1", Type.Union([Type.String(), Type.Null()]), null);

function read(): string | undefined {
  return stored.get() ?? undefined;
}

function select(folder: string | undefined): void {
  stored.set(folder ?? null);
}

export function useLastFolder(): readonly [string | undefined, typeof select] {
  return [useSyncExternalStore(stored.subscribe, read, read), select];
}

export function chooseDraftFolder(draft: string, folder: string | undefined): void {
  composerDrafts.choose(`tab:${draft}`, { folder: folder ?? null });
}

export type DraftFolderOf = (draft: string | undefined) => string | undefined;

export function useDraftFolders(fallback: string | undefined): DraftFolderOf {
  const folders = useSyncExternalStore(composerDrafts.subscribe, composerDrafts.folders);

  return (draft) => {
    const own = draft === undefined ? undefined : folders.get(draft);

    return own === undefined ? fallback : (own ?? undefined);
  };
}
