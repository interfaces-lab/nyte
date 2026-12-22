export type TrayPhase = "hidden" | "holding" | "open" | "closing";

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

export function trayInteractive(phase: TrayPhase): boolean {
  return phase === "open";
}

export function swipeDismisses(distance: number, velocity: number, tileSize: number): boolean {
  "worklet";

  return distance > tileSize * 0.5 || velocity > 600;
}
