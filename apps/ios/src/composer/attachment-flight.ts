import { useRef, useState } from "react";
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

interface Landing {
  readonly token: number;
  readonly imageId: string | undefined;
  readonly arrived: boolean;
}

/**
 * One photo on its way into the attachment strip. It ends when the photo has been staged into the
 * composer and the moving copy has reached its slot, in either order. Until then the slot's
 * thumbnail stays hidden under the moving copy.
 */
export function useAttachmentLanding() {
  const [landing, setLanding] = useState<Landing>();
  const tokens = useRef(0);

  const update = (token: number, next: (current: Landing) => Landing | undefined) =>
    setLanding((current) => (current?.token === token ? next(current) : current));

  return {
    active: landing !== undefined,
    hiddenId: landing?.imageId,
    begin: () => {
      tokens.current += 1;
      setLanding({ token: tokens.current, imageId: undefined, arrived: false });

      return tokens.current;
    },
    commit: (token: number, imageId: string) =>
      update(token, (current) => (current.arrived ? undefined : { ...current, imageId })),
    arrive: (token: number) =>
      update(token, (current) =>
        current.imageId === undefined ? { ...current, arrived: true } : undefined,
      ),
    cancel: (token: number) => update(token, () => undefined),
  };
}

export type AttachmentLanding = ReturnType<typeof useAttachmentLanding>;

/**
 * Flies a photo from its grid cell into its slot in the composer's attachment strip. Under Reduce
 * Motion the copy fades in on its slot instead.
 */
export function useAttachmentFlight(card: CardGeometry) {
  const reduced = useReducedMotion();
  const [photo, setPhoto] = useState<{ uri: string }>();
  const progress = useSharedValue(0);
  const source = useSharedValue(EMPTY_FRAME);
  const slot = useSharedValue(0);

  const land = (onArrive: () => void) => {
    setPhoto(undefined);
    onArrive();
  };

  const run = (uri: string, from: AttachmentFrame, index: number, onArrive: () => void) => {
    source.set(from);
    slot.set(index);
    progress.set(0);
    setPhoto({ uri });
    const arrived = () => {
      "worklet";

      scheduleOnRN(land, onArrive);
    };

    progress.set(
      reduced
        ? withTiming(1, crossfadeTiming, arrived)
        : withDelay(LIFT_MS, withTiming(1, TRAVEL, arrived)),
    );
  };

  const overlayStyle = useAnimatedStyle(() => {
    const from = source.get();
    const to = slotOrigin(card, slot.get());
    const amount = reduced ? 1 : progress.get();

    return {
      opacity: reduced ? progress.get() : 1,
      left: from.x + (to.x - from.x) * amount,
      top: from.y + (to.y - from.y) * amount,
      width: from.width + (STRIP.thumb - from.width) * amount,
      height: from.height + (STRIP.thumb - from.height) * amount,
      borderRadius: from.radius + (STRIP.radius - from.radius) * amount,
    };
  });

  return { photo, overlayStyle, run };
}

export type AttachmentFlight = ReturnType<typeof useAttachmentFlight>;
