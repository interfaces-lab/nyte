import type { ChatsEntry, ChatsReply, ChatsTurn, IdEntry } from "@nyte-ai/sdk/server";
import { entryText } from "@nyte-ai/sdk/view";
import type { TurnSteps } from "@nyte-ai/sdk/view";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { turnClippedTexts } from "./turn-views.ts";

type ReadEntry = (entry: IdEntry) => Promise<ChatsEntry>;

const KEPT_TEXTS = 200;

const kept = new Map<string, string>();

function keep(key: string, text: string): void {
  kept.delete(key);
  kept.set(key, text);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_TEXTS) break;
    kept.delete(oldest);
  }
}

/** The whole texts of what a chat's snapshots hold cut short; see {@linkcode useWholeText}. */
export interface WholeText {
  /** The texts read so far, by step key, or by entry for a reply. */
  readonly texts: ReadonlyMap<string, string>;
  /** A reply's whole text, read now when it wasn't yet; absent when the chat can't read entries. */
  readonly reply: ((reply: ChatsReply) => Promise<string>) | undefined;
}

/**
 * Reads whole every reply, narration, thought and summary the server sent cut short, once each, as
 * the turns and their steps arrive. A read that fails is asked for again when the next one is.
 * The last 200 texts read stay in memory across mounts, so a chat opened again shows them at once.
 */
export function useWholeText(
  read: ReadEntry | undefined,
  turns: readonly ChatsTurn[],
  work: ReadonlyMap<IdEntry, TurnSteps>,
): WholeText {
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const reads = useRef(new Map<IdEntry, Promise<ChatsEntry>>());

  const entry = (reader: ReadEntry, id: IdEntry): Promise<ChatsEntry> => {
    const going = reads.current.get(id);

    if (going !== undefined) return going;
    const reading = reader(id);

    reads.current.set(id, reading);
    reading.catch(() => reads.current.delete(id));

    return reading;
  };

  const clipped = turnClippedTexts(turns, work);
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
        () => undefined,
      );
    }
  });
  const wantedKey = wanted.map((text) => text.key).join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads each cut-short text whole once it shows
  useEffect(() => {
    if (wantedKey !== "") load();
  }, [wantedKey]);

  return {
    texts: shown,
    reply:
      read === undefined
        ? undefined
        : async (reply) => entryText(await entry(read, reply.id), undefined),
  };
}
