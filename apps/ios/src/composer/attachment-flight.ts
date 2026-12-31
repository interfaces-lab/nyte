import { useState } from "react";
import {
  Easing,
  makeMutable,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { crossfadeTiming } from "../ui/motion.ts";
import type { SharedValue } from "react-native-reanimated";
import type { AttachmentFrame } from "./attachment-flight-geometry.ts";

export type { AttachmentFrame } from "./attachment-flight-geometry.ts";

/** Each selection keeps its own animation across picker and composer mounts. */
export interface FlyingAttachment {
  readonly key: string;
  readonly uri: string;
  readonly from: AttachmentFrame;
  readonly progress: SharedValue<number>;
}

const TRAVEL = { duration: 560, easing: Easing.out(Easing.cubic) };

const LIFT_MS = 60;

/** Tracks overlapping photo selections and dismisses only the one that landed or was removed. */
export function useAttachmentFlight() {
  const reduced = useReducedMotion();
  const [photos, setPhotos] = useState<readonly FlyingAttachment[]>([]);
  const cover = useSharedValue<AttachmentFrame | undefined>(undefined);

  const cancel = (key: string) =>
    setPhotos((current) => {
      const index = current.findIndex((item) => item.key === key);
      return index < 0 ? current : current.filter((item) => item.key !== key);
    });

  const run = (key: string, uri: string, from: AttachmentFrame) => {
    const progress = makeMutable(0);
    setPhotos((current) => [...current, { key, uri, from, progress }]);
    const arrived = (finished?: boolean) => {
      "worklet";

      if (finished === true) scheduleOnRN(cancel, key);
    };

    progress.set(
      reduced
        ? withTiming(1, crossfadeTiming, arrived)
        : withDelay(LIFT_MS, withTiming(1, TRAVEL, arrived)),
    );
  };

  return {
    photos,
    cover,
    run,
    cancel,
    landOn: (frame: AttachmentFrame | undefined) => cover.set(frame),
  };
}
