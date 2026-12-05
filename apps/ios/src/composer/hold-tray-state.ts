/**
 * Where the hold tray is. `holding` is a finger on the + before the hold fires, `open` stays
 * through every finger-up until something dismisses it, and `closing` is the tiles going back.
 */
export type TrayPhase = "hidden" | "holding" | "open" | "closing";

/**
 * What moves the tray: a finger lands on the + (`press`), the hold fires (`activate`), the finger
 * lifts (`release`), VoiceOver asks for it (`show`), anything puts it away (`dismiss`), and the
 * closing animation ends (`settle`). A `release` only ends a hold that never fired: an open tray
 * stays open.
 */
export type TrayEvent = "press" | "activate" | "release" | "show" | "dismiss" | "settle";

export function trayReducer(phase: TrayPhase, event: TrayEvent): TrayPhase {
  switch (event) {
    case "press":
      return phase === "hidden" || phase === "closing" ? "holding" : phase;
    case "activate":
      return phase === "holding" ? "open" : phase;
    case "release":
      return phase === "holding" ? "hidden" : phase;
    case "show":
      return phase === "open" ? phase : "open";
    case "dismiss":
      if (phase === "open") return "closing";

      return phase === "holding" ? "hidden" : phase;
    case "settle":
      return phase === "closing" ? "hidden" : phase;
    default: {
      const exhaustive: never = event;

      return exhaustive;
    }
  }
}

/** Whether the tray's tiles take taps and VoiceOver reads them. */
export function trayInteractive(phase: TrayPhase): boolean {
  return phase === "open";
}

/** Whether a swipe that moved the tray `distance` down at `velocity` puts it away. */
export function swipeDismisses(distance: number, velocity: number, tileSize: number): boolean {
  "worklet";

  return distance > tileSize * 0.5 || velocity > 600;
}
