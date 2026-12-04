import { useRef, useState } from "react";
import { useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { MAX_ATTACHMENTS, prepareImage } from "../media/attachments.ts";
import type { StagedImage } from "../media/attachments.ts";
import { clearAnnotation } from "../media/annotations.ts";
import {
  chooseSharedPhotos,
  readRecentPhotos,
  requestPhotoAccess,
  stageRecentPhoto,
} from "../media/recent-photos.ts";
import type { PhotoAccess, RecentPhoto } from "../media/recent-photos.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useAttachmentFlight, useAttachmentLanding } from "./attachment-flight.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import { MORPH_SPRING } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";

const PHOTO_PAGE = 24;

type MenuPhase = "closed" | "open" | "closing" | "settled";

export function useComposerAttachments({
  blocked,
  card,
  reportError,
  onStaging,
}: {
  blocked: boolean;
  card: CardGeometry;
  reportError: (message: string | undefined) => void;
  onStaging: ((staging: boolean) => void) | undefined;
}) {
  const [images, setImages] = useState<StagedImage[]>([]);
  const [reserved, setReserved] = useState(false);
  const [phase, setPhase] = useState<MenuPhase>("closed");
  const [surfaceReady, setSurfaceReady] = useState(false);
  const [access, setAccess] = useState<PhotoAccess>();
  const [staging, setStaging] = useState(false);
  const progress = useSharedValue(0);
  const extend = useSharedValue(0);
  const closings = useRef(0);
  const landing = useAttachmentLanding();
  const flight = useAttachmentFlight(card);
  const remaining = MAX_ATTACHMENTS - images.length;
  const refused = blocked || staging || remaining <= 0;
  const disabled = refused || reserved || landing.active;
  const shown = phase === "open" || phase === "closing" || (phase === "settled" && landing.active);

  const loadPhotos = () =>
    readRecentPhotos(PHOTO_PAGE)
      .then(setAccess)
      .catch(() => setAccess({ kind: "denied" }));

  useMountEffect(() => {
    void loadPhotos();
  });

  const stage = async (
    sources: readonly (() => Promise<StagedImage>)[],
  ): Promise<readonly StagedImage[]> => {
    if (refused) return [];
    setStaging(true);
    onStaging?.(true);
    reportError(undefined);

    return Promise.all(sources.slice(0, remaining).map((source) => source()))
      .catch((cause: unknown) => {
        reportError(cause instanceof Error ? cause.message : "Couldn't attach photo.");
        throw cause;
      })
      .finally(() => {
        setStaging(false);
        onStaging?.(false);
      });
  };

  const prepare = (photos: readonly RecentPhoto[]) =>
    stage(photos.map((photo) => () => stageRecentPhoto(photo)));

  const add = (added: readonly StagedImage[]) =>
    setImages((current) => [...current, ...added].slice(0, MAX_ATTACHMENTS));

  const settle = (closing: number) => {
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

        scheduleOnRN(settle, closing);
      }),
    );
  };

  return {
    images,
    reserved,
    access,
    staging,
    disabled,
    remaining,
    progress,
    extend,
    flight,
    landing,
    shown,
    menuOpen: phase === "open",
    covered: shown && surfaceReady,
    open: () => {
      if (disabled || phase === "open" || phase === "closing") return;
      progress.set(0);
      extend.set(0);
      setSurfaceReady(false);
      setPhase("open");
      reportError(undefined);
    },
    close,
    cover: (ready: boolean) => {
      setSurfaceReady(ready);

      if (ready && phase === "open") progress.set(withSpring(1, MORPH_SPRING));
    },
    fly: (image: StagedImage, from: AttachmentFrame) => {
      const token = landing.begin();
      flight.run(image.uri, from, images.length, () => landing.arrive(token));
      add([image]);
      landing.commit(token, image.id);
      close();
    },
    pickRecent: (photo: RecentPhoto) => {
      const token = landing.begin();
      setReserved(true);
      void prepare([photo])
        .then(
          (staged) => staged[0],
          () => undefined,
        )
        .then((image) => {
          setReserved(false);

          if (image === undefined) {
            landing.cancel(token);

            return;
          }
          add([image]);
          landing.commit(token, image.id);
        });

      return token;
    },
    loadPhotos,
    reportError,
    requestPhotos: async () => {
      setAccess(await requestPhotoAccess(PHOTO_PAGE));
    },
    manageAccess: async () => {
      await chooseSharedPhotos();
      await loadPhotos();
    },
    prepare,
    attachFiles: (uris: readonly string[]) => {
      void stage(uris.map((uri) => () => prepareImage(uri))).then(add, () => undefined);
    },
    add,
    restore: (restored: readonly StagedImage[]) =>
      setImages((current) => [...restored, ...current]),
    remove: (id: string) => {
      clearAnnotation(id);
      setImages((current) => current.filter((item) => item.id !== id));
    },
    withdraw: (submitted: readonly StagedImage[]) =>
      setImages((current) => current.filter((image) => !submitted.includes(image))),
    release: (submitted: readonly StagedImage[]) => {
      for (const image of submitted) clearAnnotation(image.id);
    },
  };
}

export type ComposerAttachments = ReturnType<typeof useComposerAttachments>;
