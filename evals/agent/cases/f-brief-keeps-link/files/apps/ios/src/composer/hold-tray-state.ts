export type HoldTray =
  | { readonly kind: "closed" }
  | { readonly kind: "open"; readonly selected: readonly string[] };

export type HoldTrayEvent =
  | { readonly kind: "held" }
  | { readonly kind: "crossed"; readonly photo: string }
  | { readonly kind: "fingerLifted" }
  | { readonly kind: "dismissed" };

/** The next state of the recent photos tray that a long press on + opens. */
export function holdTray(state: HoldTray, event: HoldTrayEvent): HoldTray {
  switch (event.kind) {
    case "held":
      return { kind: "open", selected: [] };
    case "crossed":
      if (state.kind === "closed" || state.selected.includes(event.photo)) return state;
      return { kind: "open", selected: [...state.selected, event.photo] };
    case "fingerLifted":
      return { kind: "closed" };
    case "dismissed":
      return { kind: "closed" };
  }
}
