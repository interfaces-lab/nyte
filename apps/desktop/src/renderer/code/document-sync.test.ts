import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events, Params } from "@nyte-ai/sdk/server";
import { afterEach, expect, test } from "vitest";
import { createDocument } from "./document-sync.ts";

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function open() {
  const sent: Params<"documents.change">[] = [];
  const events: ((event: Events<"documents.open">) => void)[] = [];
  const ready = Promise.withResolvers<void>();
  const stub = {
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (method === "documents.open") yield { version: 1, text: "# Notes\n\nOne\n", disk: "d" };
      while (method === "documents.open" && call?.signal?.aborted !== true) {
        yield await new Promise<Events<"documents.open">>((resolve) => events.push(resolve));
      }
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: Params<"documents.change">) => {
      if (method !== "documents.change") return new Promise(() => undefined);
      sent.push(params);

      return Promise.resolve({ version: params.version + 1 });
    },
  };
  const session = createDocument({
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls a document makes
    connection: stub as unknown as Connection,
    folder: "/repo",
    path: "notes.md",
    editor: () => undefined,
    viewer: () => null,
    actions: () => {
      throw new Error("no language features here");
    },
    onFocusRequest: () => undefined,
    onReady: () => ready.resolve(),
    onError: (message) => ready.reject(new Error(message)),
    onState: () => undefined,
    onMarkers: () => undefined,
    onSymbolsStale: () => undefined,
  });

  stops.push(session.start(undefined));

  return {
    session,
    sent,
    ready: ready.promise,
    push: (event: Events<"documents.open">) => events.shift()?.(event),
  };
}

test("edits to several runs of lines are sent last first, so each range holds", async () => {
  const { session, sent, ready } = open();

  await ready;
  session.buffer.edit("# Title\n\nOne!\n");
  await session.opened.flush();

  expect(sent[0]?.changes.map((change) => change.range?.start.line)).toEqual([2, 0]);
});

test("a whole text from the server reaches the document's listeners", async () => {
  const { session, ready, push } = open();
  const heard = Promise.withResolvers<string>();

  await ready;
  session.buffer.subscribe(() => heard.resolve(session.buffer.text()));
  push({ version: 2, text: "# Changed\n", origin: "disk", disk: "e" });

  expect(await heard.promise).toBe("# Changed\n");
});
