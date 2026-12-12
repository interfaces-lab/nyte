import type { HeadView } from "@nyte-ai/sdk/client";
import { updatesLiveText } from "../computers/chat-frame.ts";
import { messageRow } from "./message-rows.ts";
import { transcriptRows } from "./transcript.ts";
import type { TranscriptRow } from "./transcript.ts";

interface Item {
  readonly messageId: string;
  readonly row: TranscriptRow;
  readonly afterWork: boolean;
}

interface Projection {
  readonly view: HeadView;
  readonly items: readonly Item[];
  readonly subagent: boolean;
}

function replaceTail(previous: Projection, view: HeadView): readonly Item[] | undefined {
  if (!updatesLiveText(previous.view, view)) return undefined;
  const message = view.messages.at(-1);
  if (!message) return undefined;
  const index = previous.items.findLastIndex((item) => item.messageId === message.id);
  const item = previous.items[index];
  if (!item || item.row.kind !== "answer" || !item.row.streaming) return undefined;
  const row = messageRow(message, previous.subagent);
  if (row?.kind !== "answer") return undefined;
  const items = previous.items.slice();
  items[index] = { ...item, row };
  return items;
}

/** One last snapshot per mounted transcript. Reusing a wrapper also preserves the list's size estimate. */
export function createTranscriptItems() {
  let previous: Projection | undefined;
  return (view: HeadView, subagent: boolean): readonly Item[] => {
    const prior = previous?.subagent === subagent ? previous : undefined;
    if (prior?.view === view) return prior.items;
    const tail = prior && replaceTail(prior, view);
    if (tail) {
      previous = { view, items: tail, subagent };
      return tail;
    }

    const known = new Map(prior?.items.map((item) => [item.messageId, item]));
    const rows = transcriptRows(view, { subagent });
    const items = rows.map((row, index) => {
      const afterWork = rows[index - 1]?.kind === "work";
      const old = known.get(row.id);
      if (
        old &&
        afterWork === old.afterWork &&
        (old.row === row ||
          (row.kind === "time" && old.row.kind === "time" && old.row.at === row.at) ||
          (row.kind === "marker" && old.row.kind === "marker" && old.row.text === row.text))
      ) {
        return old;
      }
      return { messageId: row.id, row, afterWork };
    });
    previous = { view, items, subagent };
    return items;
  };
}
