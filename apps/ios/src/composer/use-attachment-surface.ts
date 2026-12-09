import { useEffect, useReducer, useRef } from "react";
import { getPermissionsAsync } from "expo-media-library";
import { scheduleOnRN } from "react-native-worklets";
import { useCameraPermission } from "react-native-vision-camera";
import type { PreparedImage } from "../media/attachments.ts";
import { pickFiles } from "../media/files-picker.ts";
import { haptic } from "../ui/haptics.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { INITIAL_SURFACE, surfaceReducer } from "./attachment-surface-state.ts";
import type { Handoff, PanelMode, SurfaceState } from "./attachment-surface-state.ts";
import type { Attachments } from "./use-attachments.ts";

const FAILURES: Record<Handoff, string> = {
  camera: "Couldn't open camera",
  photos: "Couldn't load photos",
  manage: "Couldn't load photos",
  files: "Couldn't open Files.",
  paste: "Couldn't paste.",
};

/**
 * The attachment surface's steps. Camera and Photos grow the menu into their panel on the tap
 * when access is already known; otherwise they check it first, letting iOS ask the first time,
 * then grow either way and say so there when access is off. Files,
 * Paste and managing shared photos hand over to something iOS presents, which the surface's window
 * over the keyboard would cover, so the surface first shrinks back into the + and the system
 * takes over once it is gone. A photo picked in the panel goes straight into the strip and the
 * panel stays open; a photo taken with the camera goes into the strip and the surface closes.
 * `onExtended` runs once a panel has finished growing.
 */
export function useAttachmentSurface(attachments: Attachments, onExtended: () => void) {
  const initialMode = attachments.surface.initialMode;
  const initialState: SurfaceState =
    initialMode === undefined
      ? INITIAL_SURFACE
      : { panel: { mode: initialMode, extended: true }, task: undefined, notice: undefined };
  const [state, dispatch] = useReducer(surfaceReducer, initialState);
  const camera = useCameraPermission();
  const { surface, recent } = attachments;
  const photos =
    recent === undefined || recent.kind === "denied" || recent.kind === "undetermined"
      ? []
      : recent.photos;
  const busy = state.task !== undefined;
  const blocked = attachments.disabled || busy || !surface.open;
  const openRef = useRef(surface.open);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps latest surface open flag readable after async permission prompts
  useEffect(() => {
    openRef.current = surface.open;
  }, [surface.open]);

  useMountEffect(() => {
    if (initialMode === "photos") void attachments.loadRecent();
    if (initialMode !== undefined) onExtended();

    return () => {
      openRef.current = false;
    };
  });

  const extend = (mode: PanelMode, notice: string | undefined) => {
    dispatch({ kind: "extend", mode, notice });
    surface.extend.set(
      surface.morphTo(1, (finished) => {
        "worklet";

        if (finished === true) scheduleOnRN(onExtended);
      }),
    );
  };

  const openPanel = async (mode: PanelMode) => {
    const known = mode === "camera" ? camera.hasPermission : photos.length > 0;

    if (known) {
      extend(mode, undefined);
      if (mode === "photos") void attachments.loadRecent();

      return;
    }

    dispatch({ kind: "ask", handoff: mode });
    const access = await panelAccess(mode, camera, attachments);

    if (!openRef.current) return;
    extend(mode, access === "failed" ? FAILURES[mode] : undefined);
  };

  const attachPicked = async () => {
    const picked = await pickFiles(attachments.remaining).catch(() => undefined);

    if (picked === undefined) attachments.reportError(FAILURES.files);
    else attachments.attachFiles(picked);
  };

  const choose = (handoff: Handoff) => {
    if (blocked) return;

    switch (handoff) {
      case "camera":
      case "photos":
        void openPanel(handoff);

        return;
      case "files":
        surface.close(() => void attachPicked());

        return;
      case "paste":
        surface.close(() => void attachments.pasteAttachments());

        return;
      case "manage":
        surface.close(
          () =>
            void attachments.manageRecent().catch(() => attachments.reportError(FAILURES.manage)),
        );

        return;
      default: {
        const exhaustive: never = handoff;

        return exhaustive;
      }
    }
  };

  return {
    state,
    photos,
    busy,
    blocked,
    choose,
    collapse: () => {
      attachments.flight.landOn(undefined);
      dispatch({ kind: "collapse" });
      surface.extend.set(
        surface.morphTo(0, (finished) => {
          "worklet";

          if (finished === true) scheduleOnRN(dispatch, { kind: "unmount" });
        }),
      );
    },
    capturing: (capturing: boolean) => dispatch({ kind: capturing ? "capture" : "end" }),
    captured: (prepared: PreparedImage) => {
      haptic("light");
      attachments.addPrepared(prepared);
      surface.close();
    },
    requestPhotos: () => {
      void attachments.requestRecent();
    },
  };
}

export type AttachmentSurfaceModel = ReturnType<typeof useAttachmentSurface>;

async function panelAccess(
  mode: PanelMode,
  camera: {
    hasPermission: boolean;
    canRequestPermission: boolean;
    requestPermission: () => Promise<boolean>;
  },
  attachments: Pick<Attachments, "loadRecent" | "requestRecent">,
): Promise<"ready" | "failed"> {
  if (mode === "camera") {
    if (!camera.hasPermission && camera.canRequestPermission) {
      await camera.requestPermission().catch(() => false);
    }

    return "ready";
  }

  const permission = await getPermissionsAsync(false, ["photo"]).catch(() => undefined);

  if (permission === undefined) return "failed";

  const load = permission.granted ? attachments.loadRecent() : attachments.requestRecent();

  return load.then(
    () => "ready",
    () => "failed",
  );
}
