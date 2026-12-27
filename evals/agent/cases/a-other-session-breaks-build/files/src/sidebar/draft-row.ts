export interface Draft {
  readonly id: string;
  readonly status: "editing" | "starting";
}

export interface HostRow {
  readonly draftId: string;
}

export type Indicator = "draft" | "working";

/** What the sidebar shows beside a draft, given the row the host has made for it so far. */
export function draftIndicator(draft: Draft, row: HostRow | undefined): Indicator {
  return row?.draftId === draft.id ? "working" : "draft";
}
