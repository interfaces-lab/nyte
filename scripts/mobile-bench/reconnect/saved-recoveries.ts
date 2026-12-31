const STEPS = ["node", "dial", "socket", "heard", "open", "feed"] as const;

type Step = (typeof STEPS)[number];

/** How one return went, as the app's recovery log keeps it. */
export interface SavedRecovery {
  readonly at: number;
  readonly reason: "launch" | "foreground" | "path";
  readonly awayMs: number;
  readonly steps: Readonly<Partial<Record<Step, number>>>;
  readonly dials: number;
  readonly shown: readonly { readonly label: string; readonly ms: number }[];
}

/**
 * How the first return of this kind since then went, timed from its start. iOS can bring the app forward twice,
 * and a network can change on the way: the log starts anew then, and the wait goes on.
 */
export function recoveredSince(
  recoveries: readonly SavedRecovery[],
  since: number,
  reason: SavedRecovery["reason"],
): SavedRecovery | undefined {
  const start = recoveries.findIndex((each) => each.at >= since && each.reason === reason);
  const first = recoveries[start];
  if (first === undefined) return undefined;
  const after = recoveries.slice(start);
  const heard = after.findIndex(({ steps }) => steps.heard !== undefined);
  const entries = heard < 0 ? after : after.slice(0, heard + 1);
  const steps: Partial<Record<Step, number>> = {};
  for (const entry of entries) {
    for (const step of STEPS) {
      const ms = entry.steps[step];
      if (ms !== undefined) steps[step] ??= entry.at - first.at + ms;
    }
  }

  return {
    ...first,
    steps,
    dials: entries.reduce((sum, { dials }) => sum + dials, 0),
    shown: entries.flatMap(({ at, shown }) =>
      shown.map(({ label, ms }) => ({ label, ms: at - first.at + ms })),
    ),
  };
}

const KEY = Buffer.from("\nrecoveries");

/** The recoveries in an MMKV file. MMKV can leave older values in it, so the one that goes on longest counts. */
export function savedRecoveries(file: Buffer): readonly SavedRecovery[] {
  let latest: readonly SavedRecovery[] = [];
  for (let key = file.indexOf(KEY); key >= 0; key = file.indexOf(KEY, key + 1)) {
    const [, value] = varint(file, key + KEY.length);
    const [length, text] = varint(file, value);
    const found = parsed(file.toString("utf8", text, text + length));
    if ((found.at(-1)?.at ?? 0) >= (latest.at(-1)?.at ?? 0)) latest = found;
  }

  return latest;
}

function parsed(text: string): readonly SavedRecovery[] {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}

function varint(bytes: Buffer, at: number): readonly [value: number, next: number] {
  let value = 0;
  for (let shift = 0; ; shift += 7, at += 1) {
    const byte = bytes[at] ?? 0;
    value += (byte & 127) * 2 ** shift;
    if (byte < 128) return [value, at + 1];
  }
}
