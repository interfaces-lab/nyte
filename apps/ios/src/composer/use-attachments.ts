import { useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { IdChat } from "@nyte-ai/sdk/server";
import {
  fileRefusal,
  intakeRefusal,
  MAX_ATTACHMENTS,
  videoRefusal,
} from "../media/attachment-limits.ts";
import { prepareImage } from "../media/attachments.ts";
import type { PreparedImage } from "../media/attachments.ts";
import { discardAttachment } from "../media/files-picker.ts";
import type { PickedFile } from "../media/files-picker.ts";
import { pasteboardHoldsAttachments, readPastedAttachments } from "../media/pasteboard.ts";
import type { Intake } from "../media/pasteboard.ts";
import {
  chooseSharedPhotos,
  readRecentPhotos,
  requestPhotoAccess,
} from "../media/recent-photos.ts";
import type { PhotoAccess, RecentPhoto } from "../media/recent-photos.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { photoCopies } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { cancelVideoExport, exportFailure, exportVideo } from "../media/video-export.ts";
import { needsVideoExport } from "../media/videos.ts";
import { haptic } from "../ui/haptics.ts";
import { crossfadeTiming } from "../ui/motion.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useAttachmentFlight } from "./attachment-flight.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import {
  selectionRoom,
  sourceMark,
  sourceOrder,
  stripFiles,
  toggleSource,
} from "./attachment-selection.ts";
import type {
  ExportingVideo,
  PendingPhoto,
  Selection,
  SourceMark,
} from "./attachment-selection.ts";
import type { ComposerAction } from "./composer-state.ts";
import { SURFACE_SPRINGS } from "./attachment-morph.ts";
import type { PanelMode } from "./attachment-surface-state.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import type { FilesUpdate, PhotosUpdate } from "./drafts.ts";
import { useHoldTray } from "./use-hold-tray.ts";

const RECENT_PHOTOS = 24;

const CLOSE_FALLBACK_MS = 450;

type SurfacePhase = "closed" | "open" | "closing";

interface VideoPick {
  readonly source: string | undefined;
  readonly uri: string;
  readonly name: string;
  readonly poster: string | undefined;
}

/**
 * The composer's attachments: the staged photos and files, the photos still on their way in, the
 * surface the capsule grows into to add them, the hold tray, and the photo that flies into the
 * strip. Choosing never waits for a confirmation: a tapped photo goes straight into the strip and
 * the surface or tray it came from stays open. A photo shows as a pending thumbnail at once and its
 * prepared JPEG takes that thumbnail's key, so the strip keeps one view. `remove` folds a photo's
 * thumbnail away and `removed` then drops it; `dismiss` puts the surface and the tray away and
 * leaves what is staged.
 *
 * A video, from the library, Files, a paste or a drop, shows as a chip with its progress while it
 * exports small enough to send, and stages as a file once it does; removing the chip cancels the
 * export. `files` is the strip's chips: staged files and videos, then the videos still exporting,
 * and `preparing` holds Send back while any photo or video is still being made ready.
 *
 * A paste or a drop stages through the same path as Files, and refuses what is past the room
 * left. `pasteOffered` says whether the pasteboard held an image, a video or a file when the
 * surface last opened, for the menu's Paste row; checking reads only the pasteboard's types, so iOS
 * doesn't ask. `pasteAttachments` stages what the pasteboard holds, and iOS asks the person to
 * allow pasting from another app, so call it only from their choice. `dropZone` feeds the view
 * around the capsule that takes drops and the field's pastes.
 */
export function useAttachments({
  sessionId,
  photos,
  files,
  updatePhotos,
  updateFiles,
  idle,
  dispatch,
  card,
}: {
  sessionId: IdChat | undefined;
  photos: readonly StagedPhoto[];
  files: readonly StagedFile[];
  updatePhotos: (next: PhotosUpdate) => void;
  updateFiles: (next: FilesUpdate) => void;
  /** Whether the composer is free to take attachments: not dictating or sending. */
  idle: boolean;
  dispatch: (action: ComposerAction) => void;
  card: CardGeometry;
}) {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<SurfacePhase>("closed");
  const [initialMode, setInitialMode] = useState<PanelMode>();
  const [recent, setRecent] = useState<PhotoAccess>();
  const [pending, setPending] = useState<readonly PendingPhoto[]>([]);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [exporting, setExporting] = useState<readonly ExportingVideo[]>([]);
  const [dropHover, setDropHover] = useState(false);
  const [pasteOffered, setPasteOffered] = useState(false);
  const progress = useSharedValue(0);
  const extend = useSharedValue(0);
  const closings = useRef(0);
  const closeFallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const afterClose = useRef<() => void>(undefined);
  const dropped = useRef(new Set<string>());
  const activeExports = useRef(new Set<string>());
  const counts = useRef({ photos: photos.length, files: files.length });

  const clearCloseFallback = () => {
    if (closeFallback.current !== undefined) {
      clearTimeout(closeFallback.current);
      closeFallback.current = undefined;
    }
  };

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps latest attachment counts readable inside async preparation callbacks
  useEffect(() => {
    counts.current = { photos: photos.length, files: files.length };
  }, [photos.length, files.length]);
  const flight = useAttachmentFlight(card);
  const tray = useHoldTray();
  const selection: Selection = { photos, pending, files, exporting };
  const remaining = selectionRoom(selection);
  const disabled = !idle || remaining <= 0;

  const loadRecent = () =>
    readRecentPhotos(RECENT_PHOTOS)
      .then(setRecent)
      .catch(() => setRecent({ kind: "denied" }));

  const checkPasteboard = () => setPasteOffered(pasteboardHoldsAttachments());

  useMountEffect(() => {
    void loadRecent();
    checkPasteboard();

    return () => {
      clearCloseFallback();
      for (const id of activeExports.current) {
        dropped.current.add(id);
        cancelVideoExport(id);
      }
      activeExports.current.clear();
    };
  });

  const fail = (cause: unknown, fallback: string) =>
    dispatch({ kind: "fail", text: errorText(cause, fallback) });

  const addPhoto = (
    photo: { source: string | undefined; uri: string },
    prepared: () => Promise<PreparedImage>,
    from?: AttachmentFrame,
    slotIndex?: number,
  ) => {
    if (!idle || remaining <= 0) return;
    const key = randomUUID();
    const targetSlot = slotIndex ?? photos.length + pending.length;
    setPending((current) => [...current, { key, source: photo.source, uri: photo.uri }]);

    if (from !== undefined) flight.run(key, photo.uri, from, targetSlot);

    void prepared().then(
      (original) => {
        setPending((current) => current.filter((item) => item.key !== key));

        if (dropped.current.delete(key)) {
          discardAttachment(original.uri);

          return;
        }

        updatePhotos((current) => {
          const cap = Math.max(0, MAX_ATTACHMENTS - counts.current.files);

          return [...current, { id: key, source: photo.source, original }].slice(0, cap);
        });
      },
      (cause: unknown) => {
        setPending((current) => current.filter((item) => item.key !== key));

        if (dropped.current.delete(key)) return;
        fail(cause, "Couldn't attach the photo.");
      },
    );
  };

  const leaveExport = (id: string) =>
    setExporting((current) => current.filter((video) => video.id !== id));

  const addVideo = (video: VideoPick) => {
    if (!idle || remaining <= 0) return;
    const id = randomUUID();
    const kept = video.source === undefined ? video.uri : undefined;
    const entry: ExportingVideo = { ...video, id, progress: 0 };
    activeExports.current.add(id);
    setExporting((current) => [...current, entry]);

    const progressed = (progress: number) =>
      setExporting((current) =>
        current.map((item) => (item.id === id ? { ...item, progress } : item)),
      );

    void exportVideo(id, video.uri, progressed)
      .then(
        (exported) => {
          activeExports.current.delete(id);
          leaveExport(id);

          if (dropped.current.delete(id)) {
            discardAttachment(exported.uri);

            return;
          }

          updateFiles((current) => {
            const cap = Math.max(0, MAX_ATTACHMENTS - counts.current.photos);

            return [
              ...current,
              {
                id,
                name: exported.name,
                mime: exported.mime,
                size: exported.size,
                uri: exported.uri,
                source: video.source,
                poster: exported.poster,
                seconds: exported.seconds,
              },
            ].slice(0, cap);
          });
        },
        (cause: unknown) => {
          activeExports.current.delete(id);
          leaveExport(id);
          dropped.current.delete(id);
          const failure = exportFailure(cause);

          if (failure === "cancelled") return;

          dispatch({
            kind: "fail",
            text:
              failure === "too-large"
                ? videoRefusal(video.source === undefined ? video.name : "This video")
                : "Couldn't attach the video.",
          });
        },
      )
      .finally(() => {
        if (kept !== undefined) discardAttachment(kept);
      });
  };

  const attachFiles = (
    picked: readonly { uri: string; name: string; mime: string; size: number }[],
  ) => {
    const taken = picked.slice(0, remaining);
    for (const file of picked.slice(remaining)) discardAttachment(file.uri);
    const kept: StagedFile[] = [];
    let nextSlot = photos.length + pending.length;

    for (const file of taken) {
      if (file.mime.startsWith("image/")) {
        addPhoto(
          { source: undefined, uri: file.uri },
          () => prepareImage(file.uri).finally(() => discardAttachment(file.uri)),
          undefined,
          nextSlot,
        );
        nextSlot += 1;
        continue;
      }

      if (needsVideoExport(file.mime)) {
        addVideo({ source: undefined, uri: file.uri, name: file.name, poster: undefined });
        continue;
      }

      const refusal = fileRefusal(file);

      if (refusal === undefined) {
        kept.push({ id: randomUUID(), ...file });
        continue;
      }

      discardAttachment(file.uri);
      dispatch({ kind: "fail", text: refusal });
    }

    if (kept.length > 0) {
      updateFiles((current) => {
        const cap = Math.max(0, MAX_ATTACHMENTS - counts.current.photos);

        return [...current, ...kept].slice(0, cap);
      });
    }
  };

  const receive = (intake: Intake) => {
    if (!idle) {
      for (const file of intake.files) discardAttachment(file.uri);

      return;
    }

    if (intake.files.length > 0) haptic("light");
    attachFiles(intake.files);
    const refusal = intakeRefusal(intake);

    if (refusal !== undefined) dispatch({ kind: "fail", text: refusal });
  };

  const removeFile = (id: string) => {
    if (exporting.some((video) => video.id === id)) {
      dropped.current.add(id);
      activeExports.current.delete(id);
      cancelVideoExport(id);
      leaveExport(id);

      return;
    }

    const file = files.find((candidate) => candidate.id === id);

    if (file !== undefined) discardAttachment(file.uri);
    updateFiles((current) => current.filter((candidate) => candidate.id !== id));
  };

  const markClosed = (closing: number) => {
    if (closings.current !== closing) return;
    clearCloseFallback();
    extend.set(0);
    setInitialMode(undefined);
    setPhase((current) => (current === "closing" ? "closed" : current));
    const then = afterClose.current;
    afterClose.current = undefined;
    then?.();
  };

  const springTo = (
    target: number,
    spring: (typeof SURFACE_SPRINGS)[keyof typeof SURFACE_SPRINGS],
    done?: (finished?: boolean) => void,
  ) => (reduced ? withTiming(target, crossfadeTiming, done) : withSpring(target, spring, done));

  const morphTo = (target: number, done?: (finished?: boolean) => void) =>
    springTo(target, SURFACE_SPRINGS.extend, done);

  const close = (then?: () => void) => {
    if (phase !== "open") return;
    closings.current += 1;
    const closing = closings.current;
    afterClose.current = then;
    setPhase("closing");
    clearCloseFallback();
    closeFallback.current = setTimeout(() => markClosed(closing), CLOSE_FALLBACK_MS);
    extend.set(springTo(0, SURFACE_SPRINGS.close));
    progress.set(
      springTo(0, SURFACE_SPRINGS.close, () => {
        "worklet";

        scheduleOnRN(markClosed, closing);
      }),
    );
  };

  const reset = () => {
    clearCloseFallback();
    closings.current += 1;
    afterClose.current = undefined;
    progress.set(0);
    extend.set(0);
    setInitialMode(undefined);
    setPhase("closed");
    tray.close();
    for (const item of pending) dropped.current.add(item.key);
    for (const id of activeExports.current) {
      dropped.current.add(id);
      cancelVideoExport(id);
    }
    activeExports.current.clear();
    setPending([]);
    setExporting([]);
    setLeaving(new Set());
    setDropHover(false);
  };

  const removePhoto = (id: string) => {
    if (pending.some((item) => item.key === id)) {
      dropped.current.add(id);
      setPending((current) => current.filter((item) => item.key !== id));

      return;
    }

    setLeaving((current) => new Set(current).add(id));
  };

  return {
    photos,
    files: stripFiles(files, exporting),
    pending,
    exporting,
    preparing: pending.length > 0 || exporting.length > 0,
    leaving,
    recent,
    remaining,
    disabled,
    flight,
    tray,
    surface: {
      progress,
      extend,
      initialMode,
      shown: phase !== "closed",
      open: phase === "open",
      morphTo,
      show: (mode?: PanelMode) => {
        if (disabled || phase !== "closed") return;
        checkPasteboard();
        tray.close();
        progress.set(0);
        extend.set(mode !== undefined ? 1 : 0);
        setInitialMode(mode);
        setPhase("open");
      },
      reveal: () => {
        if (phase === "open") progress.set(springTo(1, SURFACE_SPRINGS.open));
      },
      close,
    },
    dismiss: () => {
      close();
      tray.close();
    },
    reset,
    loadRecent,
    requestRecent: async () => setRecent(await requestPhotoAccess(RECENT_PHOTOS)),
    manageRecent: async () => {
      await chooseSharedPhotos();
      await loadRecent();
    },
    mark: (photo: RecentPhoto): SourceMark => sourceMark(photo.id, selection),
    order: sourceOrder(selection),
    toggleRecent: (photo: RecentPhoto, from?: AttachmentFrame) => {
      const toggle = toggleSource(photo.id, selection);

      if (toggle.kind === "remove") {
        if (toggle.from === "photos") removePhoto(toggle.id);
        else removeFile(toggle.id);

        return;
      }

      if (toggle.kind !== "add") return;

      if (photo.kind === "video") {
        addVideo({ source: photo.id, uri: photo.uri, name: "Video", poster: photo.uri });

        return;
      }

      addPhoto({ source: photo.id, uri: photo.uri }, () => prepareImage(photo.uri), from);
    },
    addPrepared: (prepared: PreparedImage) =>
      addPhoto({ source: undefined, uri: prepared.uri }, () => Promise.resolve(prepared)),
    attachFiles: (picked: readonly PickedFile[]) => attachFiles(picked),
    pasteOffered,
    checkPasteboard,
    pasteAttachments: async () => {
      if (!idle || remaining <= 0) return;
      const intake = await readPastedAttachments(remaining).catch(() => undefined);
      checkPasteboard();

      if (intake === undefined) {
        dispatch({ kind: "fail", text: "Couldn't paste." });

        return;
      }

      if (intake.files.length + intake.skipped + intake.failed === 0) {
        dispatch({ kind: "fail", text: "There's nothing to attach on the clipboard." });

        return;
      }

      receive(intake);
    },
    dropZone: {
      room: remaining,
      accepting: idle,
      hovering: dropHover,
      onHover: setDropHover,
      onReceive: receive,
    },
    reportError: (text: string) => dispatch({ kind: "fail", text }),
    remove: removePhoto,
    removed: (id: string) => {
      setLeaving((current) => {
        const next = new Set(current);
        next.delete(id);

        return next;
      });
      const photo = photos.find((candidate) => candidate.id === id);

      if (photo !== undefined) for (const uri of photoCopies(photo)) discardAttachment(uri);
      updatePhotos((current) => current.filter((candidate) => candidate.id !== id));
    },
    removeFile,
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
