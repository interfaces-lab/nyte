/** Window coordinates of a picker cell, a strip thumbnail or the landing spot on Done. */
export interface AttachmentFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

/** The panel hands its landing spot back to the composer as it closes. */
export function landingFrame(
  destination: AttachmentFrame,
  cover: AttachmentFrame | undefined,
  extent: number,
  origin?: { x: number; y: number },
): AttachmentFrame {
  "worklet";
  if (cover !== undefined && extent >= 1) return cover;
  const slot =
    origin === undefined
      ? destination
      : {
          ...destination,
          x: destination.x + origin.x,
          y: destination.y + origin.y,
        };
  if (cover === undefined || extent <= 0) return slot;
  return {
    x: slot.x + (cover.x - slot.x) * extent,
    y: slot.y + (cover.y - slot.y) * extent,
    width: slot.width + (cover.width - slot.width) * extent,
    height: slot.height + (cover.height - slot.height) * extent,
    radius: slot.radius + (cover.radius - slot.radius) * extent,
  };
}

/** Moves a square photo between centers without laying out its image on each frame. */
export function flightTransform(from: AttachmentFrame, to: AttachmentFrame, amount: number) {
  "worklet";
  const scale = 1 + (to.width / from.width - 1) * amount;
  return {
    transform: [
      { translateX: (to.x - from.x + (to.width - from.width) / 2) * amount },
      { translateY: (to.y - from.y + (to.height - from.height) / 2) * amount },
      { scale },
    ],
    borderRadius: (from.radius + (to.radius - from.radius) * amount) / scale,
  };
}
