import type { Row } from "../live/use-live-fold";

interface Handlers {
  readonly entry: (row: Row) => void;
  readonly failed: (message: string) => void;
}

/** Opens a socket to the old host through the relay. Returns a function that closes it. */
export function relaySocket(method: string, handlers: Handlers): () => void {
  const socket = new WebSocket(`wss://relay.invalid/${method}`);
  socket.onmessage = (event) => handlers.entry(JSON.parse(String(event.data)) as Row);
  socket.onerror = () => handlers.failed("The computer is not reachable");
  return () => socket.close();
}

/** What a call to the old host answered. */
export type HostAnswer =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "failed"; readonly message: string };

/** Sends one call to the old host through the relay and waits for its answer. */
export function hostCall(
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<HostAnswer> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`wss://relay.invalid/${method}`);
    socket.onopen = () => socket.send(JSON.stringify(params));
    socket.onmessage = (event) => {
      resolve({ kind: "ok", text: String(event.data) });
      socket.close();
    };
    socket.onerror = () => resolve({ kind: "failed", message: "The computer is not reachable" });
  });
}
