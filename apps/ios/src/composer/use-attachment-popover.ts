import { useReducer } from "react";
import { getPermissionsAsync } from "expo-media-library";
import { withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useCameraPermission } from "react-native-vision-camera";
import { prepareImage } from "../media/attachments.ts";
import type { PreparedImage } from "../media/attachments.ts";
import { pickImageFiles } from "../media/files-picker.ts";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { haptic } from "../ui/haptics.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import { INITIAL_POPOVER, popoverReducer } from "./attachment-popover-state.ts";
import type { FilesOutcome, Handoff, PanelMode } from "./attachment-popover-state.ts";
import { MORPH_SPRING } from "./composer-geometry.ts";
import type { Attachments } from "./use-attachments.ts";

const FAILURES: Record<Handoff, string> = {
  camera: "Couldn't open camera",
  photos: "Couldn't load photos",
  manage: "Couldn't load photos",
  files: "Couldn't open Files.",
};

/**
 * The attachment popover's steps: checking access, handing a prompt or a picker to the system,
 * growing into the camera or photos panel and back, and adding what was chosen.
 */
export function useAttachmentPopover(attachments: Attachments) {
  const [state, dispatch] = useReducer(popoverReducer, INITIAL_POPOVER);
  const camera = useCameraPermission();
  const { popover, recent } = attachments;
  const photos = recent === undefined || recent.kind === "denied" ? [] : recent.photos;
  const shared = new Set(photos.map((photo) => photo.id));
  const selected = state.selected.filter((photo) => shared.has(photo.id));
  const busy = state.task !== undefined || attachments.landing.active;
  const blocked = attachments.disabled || busy || !popover.open;

  const extend = (mode: PanelMode, notice: string | undefined) => {
    dispatch({ kind: "extend", mode, notice });
    popover.extend.set(withSpring(1, MORPH_SPRING));
  };

  const choose = async (handoff: Handoff) => {
    if (blocked) return;

    if (handoff === "files" || handoff === "manage") {
      dispatch({ kind: "present", handoff });

      return;
    }

    dispatch({ kind: "request", handoff });
    const access = await panelAccess(handoff, camera, attachments.loadRecent);

    if (access === "ask") {
      dispatch({ kind: "present", handoff });

      return;
    }

    extend(handoff, access === "failed" ? FAILURES[handoff] : undefined);
  };

  const handOff = async (handoff: Handoff): Promise<FilesOutcome> => {
    switch (handoff) {
      case "photos":
        await attachments.requestRecent();

        return { kind: "cancelled" };
      case "camera":
        if (camera.canRequestPermission) await camera.requestPermission();

        return { kind: "cancelled" };
      case "manage":
        await attachments.manageRecent();

        return { kind: "cancelled" };
      case "files":
        return pickImageFiles(attachments.remaining).then(
          (uris) => (uris.length === 0 ? { kind: "cancelled" } : { kind: "picked", uris }),
          () => ({ kind: "failed" }),
        );
      default: {
        const exhaustive: never = handoff;

        return exhaustive;
      }
    }
  };

  const finishFiles = (files: FilesOutcome) => {
    if (files.kind === "cancelled") return;
    popover.close();

    if (files.kind === "failed") attachments.reportError(FAILURES.files);
    else attachments.attachFiles(files.uris);
  };

  const addPhotos = async (chosen: readonly RecentPhoto[], from: AttachmentFrame | undefined) => {
    if (blocked || chosen.length === 0) return;
    dispatch({ kind: "begin", task: "adding" });

    const prepared = await attachments.prepare(
      chosen.filter((photo) => shared.has(photo.id)).map((photo) => () => prepareImage(photo.uri)),
    );

    dispatch({ kind: "end", notice: undefined });
    const single = prepared.length === 1 ? prepared[0] : undefined;

    if (single !== undefined && from !== undefined) {
      attachments.fly(single, from);

      return;
    }

    if (prepared.length === 0) return;
    attachments.add(prepared);
    popover.close();
  };

  return {
    state,
    photos,
    selected,
    busy,
    blocked,
    choose: (handoff: Handoff) => void choose(handoff),
    toggle: (photo: RecentPhoto) =>
      dispatch({ kind: "toggle", photo, remaining: attachments.remaining }),
    addPhotos,
    collapse: () => {
      dispatch({ kind: "collapse" });
      popover.extend.set(
        withSpring(0, MORPH_SPRING, (finished) => {
          "worklet";

          if (finished === true) scheduleOnRN(dispatch, { kind: "unmount" });
        }),
      );
    },
    capturing: (capturing: boolean) =>
      dispatch(
        capturing ? { kind: "begin", task: "capturing" } : { kind: "end", notice: undefined },
      ),
    captured: (prepared: PreparedImage) => {
      haptic("light");
      attachments.add([prepared]);
      popover.close();
    },
    runHandoff: async () => {
      if (state.task?.kind !== "presenting") return;
      const handoff = state.task.handoff;
      const files = await handOff(handoff).catch(() => undefined);
      dispatch({
        kind: "dismiss",
        files: files ?? { kind: "cancelled" },
        notice: files === undefined ? FAILURES[handoff] : undefined,
      });
    },
    finishHandoff: () => {
      if (state.task?.kind !== "dismissing") return;

      if (state.task.handoff === "files") finishFiles(state.task.files);
      dispatch({ kind: "return" });
    },
    reveal: () => {
      popover.reveal();

      if (state.task?.kind !== "returning") return;
      const handoff = state.task.handoff;

      if (handoff === "camera" || handoff === "photos") extend(handoff, state.notice);
      else dispatch({ kind: "end", notice: undefined });
    },
  };
}

export type AttachmentPopoverModel = ReturnType<typeof useAttachmentPopover>;

async function panelAccess(
  mode: PanelMode,
  camera: { hasPermission: boolean; canRequestPermission: boolean },
  readPhotos: () => Promise<void>,
): Promise<"ready" | "ask" | "failed"> {
  if (mode === "camera") {
    return camera.hasPermission || !camera.canRequestPermission ? "ready" : "ask";
  }

  const permission = await getPermissionsAsync(false, ["photo"]).catch(() => undefined);

  if (permission === undefined) return "failed";

  if (!permission.granted) return "ask";

  return readPhotos().then(
    () => "ready",
    () => "failed",
  );
}
