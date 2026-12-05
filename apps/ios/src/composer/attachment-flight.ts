import { useState } from "react";
import {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { crossfadeTiming } from "../ui/motion.ts";
import { STRIP, slotOrigin } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";

export interface AttachmentFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

const EMPTY_FRAME: AttachmentFrame = { x: 0, y: 0, width: 0, height: 0, radius: 0 };

const TRAVEL = { duration: 560, easing: Easing.out(Easing.cubic) };

const LIFT_MS = 60;

/**
 * Flies a copy of a photo from the grid cell or tray tile it was tapped on into its slot in the
 * composer's strip. The slot's thumbnail, keyed `key`, stays hidden under the copy until it lands.
 * One copy flies at a time: a second tap lands the first at once. Under Reduce Motion the copy
 * fades in on its slot instead. While the attachment surface covers the strip, `landOn` names
 * what the copy lands on in its place.
 */
export function useAttachmentFlight(card: CardGeometry) {
  const reduced = useReducedMotion();
  const [photo, setPhoto] = useState<{ key: string; uri: string }>();
  const progress = useSharedValue(0);
  const source = useSharedValue(EMPTY_FRAME);
  const slot = useSharedValue(0);
  const cover = useSharedValue<AttachmentFrame | undefined>(undefined);

  const land = (key: string) => setPhoto((current) => (current?.key === key ? undefined : current));

  const run = (key: string, uri: string, from: AttachmentFrame, index: number) => {
    source.set(from);
    slot.set(index);
    progress.set(0);
    setPhoto({ key, uri });
    const arrived = (finished?: boolean) => {
      "worklet";

      if (finished === true) scheduleOnRN(land, key);
    };

    progress.set(
      reduced
        ? withTiming(1, crossfadeTiming, arrived)
        : withDelay(LIFT_MS, withTiming(1, TRAVEL, arrived)),
    );
  };

  const overlayStyle = useAnimatedStyle(() => {
    const from = source.get();
    const covered = cover.get();
    const origin = slotOrigin(card, slot.get());

    const to = covered ?? {
      ...origin,
      width: STRIP.thumb,
      height: STRIP.thumb,
      radius: STRIP.radius,
    };

    const amount = reduced ? 1 : progress.get();

    return {
      opacity: reduced ? progress.get() : 1,
      left: from.x + (to.x - from.x) * amount,
      top: from.y + (to.y - from.y) * amount,
      width: from.width + (to.width - from.width) * amount,
      height: from.height + (to.height - from.height) * amount,
      borderRadius: from.radius + (to.radius - from.radius) * amount,
    };
  });

  return {
    photo,
    overlayStyle,
    run,
    landOn: (frame: AttachmentFrame | undefined) => cover.set(frame),
  };
}
