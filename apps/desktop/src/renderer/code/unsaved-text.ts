import type { Connection } from "@nyte-ai/sdk/connect";
import type { DocumentSession } from "../editing/document-session.ts";
import { listenerSet } from "../lib/listener-set.ts";

type Holder = Pick<DocumentSession, "unsaved" | "subscribe">;

const holders = new Set<Holder>();
const listeners = listenerSet();

/** The documents this window has open. */
export const unsavedText = {
  follow: (holder: Holder): (() => void) => {
    const stop = holder.subscribe(listeners.notify);

    holders.add(holder);

    return () => {
      stop();
      holders.delete(holder);
      listeners.notify();
    };
  },
};

/** Reports whether this window has the only copy of unsaved text: a server that is up keeps it itself. */
export function reportUnsavedText(
  connection: Pick<Connection, "state">,
  report: (unsaved: boolean) => void,
): void {
  let told: boolean | undefined;

  const tell = (): void => {
    const unsaved =
      connection.state.get().kind !== "open" && [...holders].some((holder) => holder.unsaved());

    if (unsaved === told) return;
    told = unsaved;
    report(unsaved);
  };

  tell();
  listeners.subscribe(tell);
  connection.state.subscribe(tell);
}
