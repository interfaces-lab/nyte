import { relaySocket } from "../relay/relay-socket";
import type { FoldState, Row } from "./use-live-fold";

/** Replays a journal from the old host and reports each new state. Returns a function that ends it. */
export function openJournal(method: string, report: (state: FoldState) => void): () => void {
  const rows = new Map<string, Row>();
  return relaySocket(method, {
    entry: (row) => {
      rows.set(row.id, row);
      report({ kind: "ready", rows: [...rows.values()] });
    },
    failed: (message) => report({ kind: "failed", message }),
  });
}
