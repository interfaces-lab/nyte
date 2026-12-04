import { useRef, useState } from "react";
import { router } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { SessionId } from "@nyte-ai/sdk";
import { MAX_ATTACHMENTS, prepareImage } from "../media/attachments.ts";
import type { PreparedImage } from "../media/attachments.ts";
import {
  chooseSharedPhotos,
  readRecentPhotos,
  requestPhotoAccess,
} from "../media/recent-photos.ts";
import type { PhotoAccess, RecentPhoto } from "../media/recent-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useAttachmentFlight, useAttachmentLanding } from "./attachment-flight.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import type { ComposerAction } from "./composer-state.ts";
import { MORPH_SPRING } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import type { PhotosUpdate } from "./drafts.ts";

const RECENT_PHOTOS = 24;

type PopoverPhase = "closed" | "open" | "closing" | "settled";

/**
 * The composer's photos: the staged list, the drawn attachment popover that adds to it, and the
 * photo that flies or lands from the popover or the hold tray into the strip.
 */
export function useAttachments({
  sessionId,
  photos,
  updatePhotos,
  idle,
  dispatch,
  card,
}: {
  sessionId: SessionId | undefined;
  photos: readonly StagedPhoto[];
  updatePhotos: (next: PhotosUpdate) => void;
  /** Whether the composer is free to take photos: not dictating, preparing or sending. */
  idle: boolean;
  dispatch: (action: ComposerAction) => void;
  card: CardGeometry;
}) {
  const [phase, setPhase] = useState<PopoverPhase>("closed");
  const [recent, setRecent] = useState<PhotoAccess>();
  const progress = useSharedValue(0);
  const extend = useSharedValue(0);
  const closings = useRef(0);
  const landing = useAttachmentLanding();
  const flight = useAttachmentFlight(card);
  const remaining = MAX_ATTACHMENTS - photos.length;
  const full = remaining <= 0;
  const disabled = !idle || full || landing.active;

  const loadRecent = () =>
    readRecentPhotos(RECENT_PHOTOS)
      .then(setRecent)
      .catch(() => setRecent({ kind: "denied" }));

  useMountEffect(() => {
    void loadRecent();
  });

  const add = (prepared: readonly PreparedImage[]): readonly StagedPhoto[] => {
    const staged = prepared.map((original) => ({ id: randomUUID(), original }));
    updatePhotos((current) => [...current, ...staged].slice(0, MAX_ATTACHMENTS));

    return staged;
  };

  const prepare = async (
    sources: readonly (() => Promise<PreparedImage>)[],
    reserved = false,
  ): Promise<readonly PreparedImage[]> => {
    if (!idle || full) return [];
    dispatch({ kind: "stage", reserved });

    const prepared = await Promise.all(sources.slice(0, remaining).map((source) => source())).catch(
      (cause: unknown) => {
        dispatch({ kind: "fail", text: errorText(cause, "Couldn't attach the photo.") });

        return undefined;
      },
    );

    if (prepared === undefined) return [];
    dispatch({ kind: "settle" });

    return prepared;
  };

  const stage = async (
    sources: readonly (() => Promise<PreparedImage>)[],
    reserved = false,
  ): Promise<readonly StagedPhoto[]> => add(await prepare(sources, reserved));

  const markClosed = (closing: number) => {
    if (closings.current !== closing) return;
    setPhase((current) => (current === "closing" ? "settled" : current));
  };

  const close = () => {
    if (phase !== "open") return;
    closings.current += 1;
    const closing = closings.current;
    setPhase("closing");
    extend.set(withSpring(0, MORPH_SPRING));
    progress.set(
      withSpring(0, MORPH_SPRING, () => {
        "worklet";

        scheduleOnRN(markClosed, closing);
      }),
    );
  };

  return {
    photos,
    recent,
    remaining,
    disabled,
    landing,
    flight,
    popover: {
      progress,
      extend,
      shown: phase === "open" || phase === "closing" || (phase === "settled" && landing.active),
      open: phase === "open",
      show: () => {
        if (disabled || phase === "open" || phase === "closing") return;
        progress.set(0);
        extend.set(0);
        setPhase("open");
      },
      reveal: () => {
        if (phase === "open") progress.set(withSpring(1, MORPH_SPRING));
      },
      close,
    },
    prepare,
    loadRecent,
    requestRecent: async () => setRecent(await requestPhotoAccess(RECENT_PHOTOS)),
    manageRecent: async () => {
      await chooseSharedPhotos();
      await loadRecent();
    },
    add,
    attachFiles: (uris: readonly string[]) => {
      void stage(uris.map((uri) => () => prepareImage(uri)));
    },
    fly: (prepared: PreparedImage, from: AttachmentFrame) => {
      const token = landing.begin();
      flight.run(prepared.uri, from, photos.length, () => landing.arrive(token));
      const photo = add([prepared])[0];

      if (photo !== undefined) landing.commit(token, photo.id);
      close();
    },
    pickRecent: (recentPhoto: RecentPhoto): number => {
      const token = landing.begin();

      void stage([() => prepareImage(recentPhoto.uri)], true).then((staged) => {
        const photo = staged[0];

        if (photo === undefined) landing.cancel(token);
        else landing.commit(token, photo.id);
      });

      return token;
    },
    reportError: (text: string) => dispatch({ kind: "fail", text }),
    remove: (id: string) => updatePhotos((current) => current.filter((photo) => photo.id !== id)),
    markUp: (id: string) =>
      router.push({
        pathname: "/annotate",
        params: sessionId === undefined ? { photo: id } : { photo: id, chat: sessionId },
      }),
  };
}

export type Attachments = ReturnType<typeof useAttachments>;

export function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}
