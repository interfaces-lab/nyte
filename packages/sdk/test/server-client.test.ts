import { expect, it } from "vitest";
import { connect } from "../src/server/client.ts";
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
