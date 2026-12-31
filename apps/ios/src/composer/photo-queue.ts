import type { PreparedImage } from "../media/attachments.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import type { PendingPhoto } from "./attachment-selection.ts";

/** Only a file picker, paste or drop gives us a temporary source that we own. */
export type PhotoInput =
  | {
      readonly kind: "library";
      readonly uri: string;
      readonly prepare: () => Promise<PreparedImage>;
    }
  | { readonly kind: "file"; readonly uri: string; readonly prepare: () => Promise<PreparedImage> }
  | { readonly kind: "prepared"; readonly uri: string };

type Outcome =
  | { readonly kind: "ready"; readonly pick: PendingPhoto; readonly original: PreparedImage }
  | { readonly kind: "failed"; readonly cause: unknown }
  | { readonly kind: "canceled" };

const MAX_PREPARING = 2;

/** Reserve a slot per pick and limit simultaneous decodes within this composer. */
export function createPhotoQueue(discard: (uri: string) => void) {
  const picks = new Map<string, PendingPhoto>();
  const waiting = new Map<string, () => void>();
  let running = 0;

  const releaseSlot = () => {
    const next = waiting.entries().next().value;
    if (next === undefined) {
      running -= 1;
      return;
    }
    const [key, start] = next;
    waiting.delete(key);
    start();
  };

  const preparePick = async (pick: PendingPhoto, input: PhotoInput): Promise<Outcome> => {
    if (input.kind === "prepared") return { kind: "ready", pick, original: { uri: input.uri } };
    if (running < MAX_PREPARING) running += 1;
    else {
      await new Promise<void>((resolve) => waiting.set(pick.key, resolve));
    }

    try {
      if (!picks.has(pick.key)) return { kind: "canceled" };
      return { kind: "ready", pick, original: await input.prepare() };
    } catch (cause) {
      return { kind: "failed", cause };
    } finally {
      if (input.kind === "file") discard(input.uri);
      const canceledWhileWaiting = waiting.delete(pick.key);
      if (!canceledWhileWaiting) releaseSlot();
    }
  };

  return {
    has: (key: string) => picks.has(key),
    pending: () => Array.from(picks.values()),
    cancel(key: string) {
      if (!picks.delete(key)) return false;
      waiting.get(key)?.();
      return true;
    },
    async add(key: string, photos: readonly StagedPhoto[], input: PhotoInput): Promise<Outcome> {
      const earlier = new Set(picks.keys());
      for (const photo of photos) earlier.add(photo.id);
      const source = input.kind === "library" ? input.uri : undefined;
      const pick = { key, uri: input.uri, source, earlier };
      picks.set(key, pick);
      const result = await preparePick(pick, input);
      if (picks.delete(key)) return result;
      if (result.kind === "ready") discard(result.original.uri);
      return { kind: "canceled" };
    },
  };
}
