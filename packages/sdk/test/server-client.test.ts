import { expect, it } from "vitest";
import { connect, ServerError } from "../src/server/client.ts";
import type { ServerSocket } from "../src/server/client.ts";

it("yields the events that arrive with the response while the consumer is busy with an earlier one", async () => {
  let deliver: (event: { readonly data: unknown }) => void = () => undefined;

  const socket: ServerSocket = {
    readyState: 1,
    send: () => undefined,
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") deliver = listener;
    },
  };

  const frame = (body: object): void => deliver({ data: JSON.stringify({ id: "1", ...body }) });
  const seen: unknown[] = [];

  const watching = (async () => {
    for await (const event of connect(socket).watch("terminals.attach", { id: "term_1" })) {
      seen.push(event.data);

      if (event.data === "first") {
        frame({ type: "event", event: { offset: 2, data: "last" } });
        frame({ type: "response", result: {} });
        await Promise.resolve();
      }
    }
  })();

  await Promise.resolve();
  frame({ type: "event", event: { offset: 1, data: "first" } });
  await watching;

  expect(seen).toEqual(["first", "last"]);
});

function unavailable(cause: unknown): boolean {
  return cause instanceof ServerError && cause.code === "unavailable";
}

it("closing fails every call at once, without waiting for the socket to report that it closed", async () => {
  const socket: ServerSocket = {
    readyState: 1,
    send: () => undefined,
    close: () => undefined,
    addEventListener: () => undefined,
  };
  const server = connect(socket);
  const running = server.call("server.version", {});

  server.close();

  await expect(running).rejects.toSatisfy(unavailable);
  await expect(server.call("server.version", {})).rejects.toSatisfy(unavailable);
});

it.each([
  { kind: "an error frame without its code", frame: [5, 1] },
  { kind: "a frame of a kind it doesn't know", frame: [9, 1, 0] },
])("fails the call it was sent for when the server sends $kind", async ({ frame }) => {
  let deliver: (event: { readonly data: unknown }) => void = () => undefined;

  const socket: ServerSocket = {
    readyState: 1,
    binaryType: "blob",
    send: () => undefined,
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") deliver = listener;
    },
  };
  const asked = connect(socket).call("server.version", {});

  deliver({ data: new Uint8Array(frame).buffer });

  await expect(asked).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "internal",
  );
});
