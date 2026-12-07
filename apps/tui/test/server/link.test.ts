// oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-assertion -- a fake server answers every method with one shape, which no cast-free object can type against the SDK's per-method results
import { expect, test } from "bun:test";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Server } from "@nyte-ai/sdk/server";
import { openLink } from "../../src/server/link.ts";
import type { LinkState } from "../../src/server/link.ts";

interface Fake {
  readonly server: Server;
  readonly watched: object[];
  push(event: object): void;
  drop(): void;
}

function lost(): ServerError {
  return new ServerError("unavailable", "The connection to the server closed.");
}

function fakeServer(start: { readonly dead?: boolean } = {}): Fake {
  const watched: object[] = [];
  const queue: object[] = [];
  let wake = Promise.withResolvers<void>();
  let dropped = start.dead === true;
  const server = {
    async call(method: string) {
      if (dropped) throw lost();

      return method === "server.version"
        ? { version: "1", build: "b", id: "server_1", name: "test" }
        : {};
    },
    async *watch(_method: string, params: object, options?: { readonly signal?: AbortSignal }) {
      watched.push(params);
      options?.signal?.addEventListener("abort", () => wake.resolve());

      for (;;) {
        if (options?.signal?.aborted === true) return;

        if (dropped) throw lost();
        const next = queue.shift();

        if (next === undefined) {
          await wake.promise;
          wake = Promise.withResolvers<void>();
        } else yield next;
      }
    },
    close() {
      dropped = true;
      wake.resolve();
    },
  };

  return {
    server: server as unknown as Server,
    watched,
    push(event) {
      queue.push(event);
      wake.resolve();
    },
    drop() {
      dropped = true;
      wake.resolve();
    },
  };
}

test("a followed stream picks up after the last cursor it saw when the connection comes back", async () => {
  const servers = [fakeServer(), fakeServer()];
  let dials = 0;
  const link = openLink(() => servers[dials++]?.server ?? fakeServer().server);
  const states: LinkState["kind"][] = [];
  link.onState((state) => states.push(state.kind));
  const stop = new AbortController();
  const seen: unknown[] = [];

  const following = (async () => {
    const events = link.follow(
      "terminals.watch",
      (after) => (after === undefined ? {} : { after }),
      stop.signal,
    );

    for await (const event of events) {
      seen.push(event.cursor);

      if (event.cursor === "7") servers[0]?.drop();

      if (event.cursor === "8") stop.abort();
    }
  })();

  servers[0]?.push({ cursor: "7", terminals: [] });
  servers[1]?.push({ cursor: "8", terminals: [] });
  await following;
  link.close();

  expect(seen).toEqual(["7", "8"]);
  expect(servers[0]?.watched).toEqual([{}]);
  expect(servers[1]?.watched).toEqual([{ after: "7" }]);
  expect(states).toEqual(["open", "away", "open"]);
});

test("a call waits for a server that isn't up yet, and says away meanwhile", async () => {
  const servers = [fakeServer({ dead: true }), fakeServer()];
  let dials = 0;
  const link = openLink(() => servers[dials++]?.server ?? fakeServer().server);
  const states: LinkState["kind"][] = [];
  link.onState((state) => states.push(state.kind));

  expect(await link.call("server.version", {})).toMatchObject({ name: "test" });
  expect(states).toEqual(["away", "open"]);
  link.close();
});

function flaky(): { readonly dial: () => Server; readonly sent: string[] } {
  const sent: string[] = [];
  let dials = 0;

  return {
    sent,
    dial() {
      const fake = fakeServer();
      const first = dials++ === 0;

      return {
        ...fake.server,
        async call(method: string, params: object) {
          if (method !== "server.version") sent.push(method);

          if (first && method !== "server.version") throw new ServerError("unavailable", "gone");

          return fake.server.call(method as "server.version", params);
        },
      } as unknown as Server;
    },
  };
}

test("a call the connection dropped is sent again only when the caller says it is safe to", async () => {
  const once = flaky();
  const strict = openLink(once.dial);

  const refused = await strict.call("runs.stop", { chat: "chat_1", run: "run_1" }).then(
    () => null,
    (cause: unknown) => cause,
  );

  expect(refused).toBeInstanceOf(ServerError);
  expect(once.sent).toEqual(["runs.stop"]);
  strict.close();

  const twice = flaky();
  const resending = openLink(twice.dial);

  await resending.call(
    "chats.send",
    { chat: "chat_1", id: "entry_1", text: "hi" },
    { resend: true },
  );
  expect(twice.sent).toEqual(["chats.send", "chats.send"]);
  resending.close();
});
