const LOCK = "nyte.desktop.drafts:";

/** The app's windows, which all write the same drafts. */
export interface DraftWindows {
  readonly id: string;
  readonly whenGone: (id: string, then: () => void) => void;
}

/** Joins the windows. The lock lasts as long as the page, so a crash frees it too. */
export function joinDraftWindows(locks: Pick<LockManager, "request"> | undefined): DraftWindows {
  const id = crypto.randomUUID();

  void locks?.request(`${LOCK}${id}`, () => new Promise(() => undefined)).catch(() => undefined);

  return {
    id,
    whenGone: (gone, then) => void locks?.request(`${LOCK}${gone}`, then).catch(() => undefined),
  };
}
