// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Params } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { DocumentView } from "./document.tsx";
import type { DocumentHandle } from "./document.tsx";
import { deviceSettings } from "./settings/device.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const unmount: (() => void)[] = [];

afterEach(() => {
  for (const done of unmount.splice(0)) done();
});

function typed(character: number, text: string) {
  return [
    {
      start: character,
      end: character,
      range: { start: { line: 0, character }, end: { line: 0, character } },
      text,
    },
  ];
}

async function open(changed: (params: Params<"documents.change">) => Promise<{ version: number }>) {
  const sent: Params<"documents.change">[] = [];
  const read: number[] = [];
  const events: ((event: Events<"documents.open">) => void)[] = [];
  const stub = {
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (method === "documents.open") yield { version: 1, text: "hello", disk: "d" };
      while (method === "documents.open" && call?.signal?.aborted !== true) {
        yield await new Promise<Events<"documents.open">>((resolve) => events.push(resolve));
      }
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: Params<"documents.change">) => {
      if (method === "documents.change") {
        sent.push(params);
        return changed(params);
      }
      if (method === "documents.read") {
        read.push(1);
        return Promise.resolve({ version: 3, text: "server", disk: "d" });
      }
      return new Promise(() => undefined);
    },
  };
  let handle: DocumentHandle | undefined;
  const root = createRoot(document.createElement("div"));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root.render(
      <DocumentView
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls a document makes
        connection={stub as unknown as Connection}
        folder="/repo"
        path="a.ts"
        settings={deviceSettings}
        onState={() => undefined}
        onOpened={(opened) => {
          handle = opened;
        }}
      />,
    );
  });
  unmount.push(() => act(() => root.unmount()));
  if (handle === undefined) throw new Error("the document didn't open");

  return { handle, sent, read, push: (event: Events<"documents.open">) => events.shift()?.(event) };
}

test("after a change fails, the editor reads the server's text before it sends another", async () => {
  const failed = Promise.withResolvers<{ version: number }>();
  const { handle, sent, read } = await open(() => failed.promise);

  handle.edited(typed(5, "A"));
  handle.edited(typed(6, "B"));
  failed.reject(new ServerError("unavailable", "The connection to the server closed."));
  await act(() => handle.flush());

  expect(read).toHaveLength(1);
  expect(sent.map((call) => call.version)).toEqual([1]);
});

test("a whole text that arrives while a change is in flight drops the edits queued behind it", async () => {
  const answered = Promise.withResolvers<{ version: number }>();
  const { handle, sent, read, push } = await open(() => answered.promise);

  handle.edited(typed(5, "A"));
  handle.edited(typed(6, "B"));
  await act(async () => push({ version: 3, text: "EXTERNAL", origin: "disk", disk: "e" }));
  answered.resolve({ version: 2 });
  await act(() => handle.flush());

  expect(sent).toHaveLength(1);
  expect(read).toHaveLength(1);
});
