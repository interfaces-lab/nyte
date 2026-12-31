import { createContext } from "react";
import type { PreparedImage } from "../media/attachments.ts";

type AddCopy = (image: PreparedImage) => void;

/** The viewer and the composer share this chat's draft only while it can accept a photo. */
export const PhotoReply = createContext<ReturnType<typeof createPhotoReply> | undefined>(undefined);

/** Hands a prepared copy to the same chat after the photo viewer has dismissed. */
export function createPhotoReply() {
  let add: AddCopy | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    available: () => add !== undefined,
    registerAddCopy(next: AddCopy) {
      add = next;
      notify();
      return () => {
        if (add !== next) return;
        add = undefined;
        notify();
      };
    },
    async addCopy(prepare: () => Promise<PreparedImage>, discard: (uri: string) => void) {
      if (add === undefined) return;
      const image = await prepare();
      if (add === undefined) discard(image.uri);
      else add(image);
    },
  };
}
