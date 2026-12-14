import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";

const stored = persisted("nyte:composer:folder:v1", Type.Union([Type.String(), Type.Null()]), null);

function read(): string | undefined {
  return stored.get() ?? undefined;
}

function select(folder: string | undefined): void {
  stored.set(folder ?? null);
}

/**
 * The folder a new chat starts in, kept across new tabs and relaunches until another is picked.
 * Home is `undefined`.
 */
export function useDraftFolder(): readonly [string | undefined, typeof select] {
  return [useSyncExternalStore(stored.subscribe, read, read), select];
}
