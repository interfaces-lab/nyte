import type { ChatsEntry, ChatsReply, ChatsTurn, IdEntry } from "@nyte-ai/sdk/server";
import { clippedTexts, entryText } from "@nyte-ai/sdk/view";
import type { TurnSteps } from "@nyte-ai/sdk/view";
import { useEffect, useEffectEvent, useRef, useState } from "react";

type ReadEntry = (entry: IdEntry) => Promise<ChatsEntry>;

const KEPT_TEXTS = 200;

const NONE_READ: ReadonlyMap<string, string> = new Map();

const NONE_FAILED: ReadonlySet<string> = new Set();

const kept = new Map<string, string>();

function keep(key: string, text: string): void {
  kept.delete(key);
  kept.set(key, text);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_TEXTS) break;
    kept.delete(oldest);
  }
}

export interface WholeText {
  readonly texts: ReadonlyMap<string, string>;
  readonly failed: ReadonlySet<string>;
  readonly retry: () => void;
  readonly reply: ((reply: ChatsReply) => Promise<string>) | undefined;
}

export function useWholeText(
  read: ReadEntry | undefined,
  turns: readonly ChatsTurn[],
  work: ReadonlyMap<IdEntry, TurnSteps>,
): WholeText {
  const [texts, setTexts] = useState(NONE_READ);
  const [failed, setFailed] = useState(NONE_FAILED);
  const reads = useRef(new Map<IdEntry, Promise<ChatsEntry>>());

  const entry = (reader: ReadEntry, id: IdEntry): Promise<ChatsEntry> => {
    const going = reads.current.get(id);

    if (going !== undefined) return going;
    const reading = reader(id);

    reads.current.set(id, reading);
    reading.catch(() => reads.current.delete(id));

    return reading;
  };

  const clipped = clippedTexts(turns, work);
  const known = clipped.flatMap((text) => {
    const whole = texts.has(text.key) ? undefined : kept.get(text.key);

    return whole === undefined ? [] : [[text.key, whole] as const];
  });
  const shown = known.length === 0 ? texts : new Map([...texts, ...known]);
  const wanted = clipped.filter((text) => !shown.has(text.key));
  const load = useEffectEvent(() => {
    if (read === undefined) return;

    for (const text of wanted) {
      void entry(read, text.entry).then(
        (whole) => {
          const said = entryText(whole, text.part);

          keep(text.key, said);
          setTexts((current) =>
            current.get(text.key) === said ? current : new Map(current).set(text.key, said),
          );
        },
        () => setFailed((current) => new Set(current).add(text.key)),
      );
    }
  });
  const wantedKey = wanted.map((text) => text.key).join(" ");

  const [attempt, setAttempt] = useState(0);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads each cut-short text whole once it shows, and again when asked after a failure
  useEffect(() => {
    if (wantedKey !== "") load();
  }, [wantedKey, attempt]);

  return {
    texts: shown,
    failed,
    retry: () => {
      setFailed(NONE_FAILED);
      setAttempt((tried) => tried + 1);
    },
    reply:
      read === undefined
        ? undefined
        : async (reply) => entryText(await entry(read, reply.id), undefined),
  };
}
