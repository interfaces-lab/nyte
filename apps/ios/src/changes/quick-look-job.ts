export interface QuickLookJob {
  readonly owner: string;
  readonly path: string;
  readonly phase: "loading" | "showing";
}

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

export function currentQuickLookJob(): QuickLookJob | undefined {
  return job;
}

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
