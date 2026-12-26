import type { Connection } from "@nyte-ai/sdk/connect";
import type { DocumentSession } from "../editing/document-session.ts";

type Holder = Pick<DocumentSession, "unsaved" | "subscribe">;

const holders = new Set<Holder>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** The documents this window has open. */
export const unsavedText = {
  any: (): boolean => [...holders].some((holder) => holder.unsaved()),
  follow: (holder: Holder): (() => void) => {
    const stop = holder.subscribe(changed);

    holders.add(holder);

    return () => {
      stop();
      holders.delete(holder);
      changed();
    };
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
};

/** Whether this window has the only copy of unsaved text: a server that is up keeps it itself. */
export function holdsOnlyCopy(connection: Pick<Connection, "state">): boolean {
  return unsavedText.any() && connection.state.get().kind !== "open";
}

export function reportUnsavedText(
  connection: Pick<Connection, "state">,
  report: (unsaved: boolean) => void,
): void {
  let told: boolean | undefined;

  const tell = (): void => {
    const unsaved = holdsOnlyCopy(connection);

    if (unsaved === told) return;
    told = unsaved;
    report(unsaved);
  };

  tell();
  unsavedText.subscribe(tell);
  connection.state.subscribe(tell);
}
