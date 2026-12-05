/** The one file Quick Look is fetching or showing, and who asked for it. */
export interface QuickLookJob {
  /** Who started it, so only that view shows it busy. */
  readonly owner: string;
  readonly path: string;
  /** `loading` while the bytes stream from the host, `showing` once Quick Look has them. */
  readonly phase: "loading" | "showing";
}

/** `busy` when another file was already loading or showing, which leaves that one alone. */
export type QuickLookOutcome = "closed" | "busy";

let job: QuickLookJob | undefined;

const listeners = new Set<() => void>();

function setJob(next: QuickLookJob | undefined): void {
  job = next;

  for (const listener of listeners) listener();
}

export function subscribeQuickLookJob(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** The file Quick Look is fetching or showing, or undefined while it is idle. */
export function currentQuickLookJob(): QuickLookJob | undefined {
  return job;
}

/**
 * Loads a file, then shows it, as the only Quick Look job. Quick Look keeps one local copy, so a
 * call made while another file loads or shows starts nothing and resolves `busy`. A failure in
 * either step rejects and frees the job.
 */
export async function runQuickLookJob<Loaded>({
  owner,
  path,
  load,
  show,
}: {
  owner: string;
  path: string;
  load: () => Promise<Loaded>;
  show: (loaded: Loaded) => Promise<void>;
}): Promise<QuickLookOutcome> {
  if (job !== undefined) return "busy";
  setJob({ owner, path, phase: "loading" });

  try {
    const loaded = await load();

    setJob({ owner, path, phase: "showing" });
    await show(loaded);

    return "closed";
  } finally {
    setJob(undefined);
  }
}
