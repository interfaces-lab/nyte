export interface ShownWork {
  readonly content: string | undefined;
  readonly renewal: number;
}

const DIMMED = -1;

/** What `next` asks of the activity. A refresh leaves one that is gone alone: the owner dismissed it. */
export function workChange(
  shown: ShownWork | undefined,
  next: ShownWork & { readonly content: string },
): "none" | "refresh" | "show" {
  if (shown?.content !== next.content) return "show";

  return shown.renewal === next.renewal ? "none" : "refresh";
}

/** Dimming keeps the content, so the same work after a drop is a refresh. `undefined` when it is dimmed already. */
export function dimmedWork(shown: ShownWork | undefined): ShownWork | undefined {
  return shown?.renewal === DIMMED ? undefined : { content: shown?.content, renewal: DIMMED };
}
